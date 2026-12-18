import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { registrationFixture } from './registration.scenarios.js';
import { timingFixture } from './timing.scenarios.js';

export function rfidBridgeScenario(
  setup: ReturnType<typeof registrationFixture>,
  env: Parameters<typeof registrationFixture>[0],
) {
  const prepare = async () => {
    const s = await timingFixture(setup)();
    await s.prisma.checkpoint.update({
      where: { id: s.finish.id },
      data: { sequenceOrder: 2 },
    });
    const cp = await s.prisma.checkpoint.create({
      data: {
        name: 'CP1',
        distanceId: s.dist.id,
        sequenceOrder: 1,
        checkpointType: 'CP',
        isMandatory: true,
        cumulativeDistanceKm: 2.5,
      },
    });
    const helper = new URL('../scripts/station-credential.mjs', import.meta.url)
      .href;
    const { provisionStationKey } = await import(/* @vite-ignore */ helper);
    const devices = [];
    for (const [i, point] of [s.start, cp, s.finish].entries()) {
      const box = 'D-' + (7001 + i);
      const key: string = await provisionStationKey(s.prisma, point.id, {
        bridge: box,
        rotate: point.id !== cp.id,
      });
      devices.push({ box, checkpoint: point.id, key });
    }
    const app = env().app;
    await app.listen(0, '127.0.0.1');
    const target = {
      baseUrl: (await app.getUrl()) + s.base,
      raceId: s.race.id,
      devices,
    };
    return { s, target };
  };
  async function runner(
    s: Awaited<ReturnType<typeof prepare>>['s'],
    token: string,
    chip: string,
  ) {
    const registration = await s.register(token, chip);
    const order = await s.prisma.registrationOrder.findUniqueOrThrow({
      where: { id: registration },
    });
    expect(order).toMatchObject({
      paymentStatus: 'PAID',
      approvalStatus: 'APPROVED',
      waveId: s.wave.id,
      bibNumber: expect.any(String),
    });
    return { registration, chip, bib: order.bibNumber! };
  }

  // START uses a bridge, FINISH is a legacy station in the same distance.
  async function mixedStations(withPeer = false) {
    const s = await timingFixture(setup)();
    const chip = 'BRIDGE-' + s.race.id;
    const registration = await s.register(s.other, chip);
    const peerChip = 'PEER-' + s.race.id;
    const peer = withPeer ? await s.register(s.auth, peerChip) : null;
    await s.prisma.checkpoint.update({
      where: { id: s.start.id },
      data: { bridgeReaderId: 'R' },
    });
    let previous = {};
    const beat = async (seq: number, closedAt?: string, offsetMs = 0) => {
      const t1 = new Date().toISOString();
      const response = (
        await s.http
          .post(s.rfid + '/stations/' + s.start.id + '/heartbeat')
          .set('X-Station-Api-Key', s.start.key)
          .send({
            maDauDoc: 'R',
            t1ClientSendTime: t1,
            ...previous,
            lastCapturedSeq: seq,
            lastAckedSeq: seq,
            pendingBufferCount: 0,
            isReady: !closedAt,
            reconciledForCloseAt: closedAt,
            decoder: {
              tcpConnected: true,
              observedAt: t1,
              mode: closedAt ? 'TEST' : 'OPERATION',
              readerHealthy: true,
              antennas: '11111111',
              mappingReady: true,
              clockRunning: true,
              timeSource: 'MANUAL',
              clockBasis: 'CALENDAR',
              offsetMs,
              uncertaintyMs: 1,
            },
          })
          .expect(200)
      ).body;
      previous = {
        prevT1: t1,
        prevT2: response.t2ServerReceiveTime,
        prevT3: response.t3ServerTransmitTime,
        prevT4ClientReceiveTime: new Date().toISOString(),
      };
      return response;
    };
    await beat(0);
    await beat(0);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const gun = Date.now() - 120000;
    await s.adjust(gun).expect(200);
    const live = (row: object, maDauDoc = 'R') =>
      s.http
        .post(s.rfid + '/reads')
        .set('X-Station-Api-Key', s.start.key)
        .send({
          maTram: s.start.id,
          maDauDoc,
          ...row,
          nguonDongBo: 'ONLINE_READER',
        });
    const batch = (rows: object[], maDauDoc = 'R') =>
      s.http
        .post(s.rfid + '/reads/batch-sync')
        .set('X-Station-Api-Key', s.start.key)
        .send({
          maTram: s.start.id,
          maDauDoc,
          reads: rows.map((row) => ({ ...row, nguonDongBo: 'OFFLINE_BUFFER' })),
        });
    const read = (seqNo: number, ms: number) => ({
      maLuotDoc: chip + '-' + seqNo,
      maChip: chip,
      seqNo,
      timestampGoc: new Date(gun + ms).toISOString(),
    });
    return {
      s,
      chip,
      gun,
      beat,
      live,
      batch,
      read,
      registration,
      peer,
      peerChip,
    };
  }

  it('P0-08: an earlier offline START and its bounces cannot silently reverse the age podium', async () => {
    const {
      s,
      registration,
      chip,
      gun,
      live,
      read,
      batch,
      beat,
      peer,
      peerChip,
    } = await mixedStations(true);
    const s1 = read(1, -4000);
    await live(s1).expect(200);
    await s.live(s.finish, 'end-' + chip, chip, gun + 60000).expect(200);
    await s.adjust(gun - 30000).expect(200);
    await live({
      ...read(2, 1000),
      maLuotDoc: peerChip + '-2',
      maChip: peerChip,
    }).expect(200);
    await s
      .live(s.finish, 'end-' + peerChip, peerChip, gun + 71000)
      .expect(200);
    expect(await s.result(registration)).toMatchObject({
      chipTimeMs: 64000n,
      ageGroupRank: 1,
    });
    expect(await s.result(peer!)).toMatchObject({
      chipTimeMs: 70000n,
      ageGroupRank: 2,
    });
    const s0 = read(3, -18000),
      bounce = read(4, -17900);
    expect(
      (await batch([s0, bounce]).expect(200)).body.items.map(
        (x: { code: string }) => x.code,
      ),
    ).toEqual(['MULTIPLE_PASSAGES', 'DEBOUNCED']);
    expect((await batch([bounce]).expect(200)).body.items[0].code).toBe(
      'ALREADY_RECORDED',
    );
    expect((await live(s1).expect(200)).body.evidenceOnly).toBe(true);
    await s.http
      .post(s.operator + '/distances/' + s.dist.id + '/recalculate')
      .set('Authorization', s.auth)
      .expect(200);
    const { closedAt, maPhienBan } = (await s.close().expect(200)).body;
    await s.ready(s.finish);
    await beat(4, closedAt);
    expect((await beat(4, closedAt)).allDataSynced).toBe(true);
    expect(
      await s.prisma.checkpointScan.findFirstOrThrow({
        where: { chipId: chip, checkpointId: s.start.id },
      }),
    ).toMatchObject({
      scanCode: s0.maLuotDoc,
      passageStatus: 'NEEDS_VERIFICATION',
      isAbnormal: true,
    });
    expect(await s.result(registration)).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
      ageGroupRank: null,
    });
    expect(
      (
        await s.http
          .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
          .set('Authorization', s.auth)
          .expect(409)
      ).body.code,
    ).toBe('UNRESOLVED_ANOMALIES_REMAIN');
    await s.http
      .post(s.base + '/organizer/result-boards/' + maPhienBan + '/finalize')
      .set('Authorization', s.auth)
      .send({})
      .expect(409);
    expect(
      await s.prisma.rawChipRead.count({
        where: { chipId: chip, checkpointId: s.start.id },
      }),
    ).toBe(3);
  }, 40000);

  it('P0-08: moving the gun later excludes a previously recovered START', async () => {
    const { s, registration, chip, gun, live, read, batch } =
      await mixedStations();
    await live(read(1, -4000)).expect(200);
    await s.live(s.finish, 'end-' + chip, chip, gun + 60000).expect(200);
    await s.adjust(gun - 30000).expect(200);
    await batch([read(2, -18000), read(3, -17900)]).expect(200);
    await s.adjust(gun).expect(200);
    const onCourse = read(4, 15000);
    await live(onCourse).expect(200);
    expect(
      await s.prisma.checkpointScan.findFirstOrThrow({
        where: { checkpointId: s.start.id },
      }),
    ).toMatchObject({
      scanCode: onCourse.maLuotDoc,
      passageStatus: 'VALID',
      isAbnormal: false,
    });
    expect(await s.result(registration)).toMatchObject({
      competitionStatus: 'FINISHED',
      chipTimeMs: 45000n,
    });
    // Moving back again must not undo the operator's explicit choice.
    await s.http
      .put(s.operator + '/waves/' + s.wave.id + '/adjust-gun-start')
      .set('Authorization', s.auth)
      .send({
        gunStartTimeMoi: new Date(gun - 5000).toISOString(),
        lyDoHieuChinh: 'Giữ lượt đã đối chiếu camera',
        maLuotDocStartDaChon: [onCourse.maLuotDoc],
      })
      .expect(200);
    await live(read(5, 15100)).expect(200);
    expect(await s.result(registration)).toMatchObject({
      competitionStatus: 'FINISHED',
      chipTimeMs: 45000n,
    });
  }, 40000);

  it('P0+06: a bounce on a second passage cannot erase an audited START or clear review', async () => {
    const { s, registration, chip, gun, live, read } = await mixedStations();
    const first = read(1, -4000);
    await live(first).expect(200);
    await s.live(s.finish, 'end-' + chip, chip, gun + 60000).expect(200);
    await s.adjust(gun - 5000).expect(200);
    expect(await s.result(registration)).toMatchObject({
      competitionStatus: 'FINISHED',
      chipTimeMs: 64000n,
    });
    expect((await live(read(2, 30000)).expect(200)).body.code).toBe(
      'MULTIPLE_PASSAGES',
    );
    for (const row of [read(3, 30100), read(4, 30200)]) {
      await live(row).expect(200);
      expect(
        await s.prisma.checkpointScan.findFirstOrThrow({
          where: { checkpointId: s.start.id },
        }),
      ).toMatchObject({
        scanCode: first.maLuotDoc,
        passageStatus: 'NEEDS_VERIFICATION',
        isAbnormal: true,
        rfidReview: null,
      });
      expect(await s.result(registration)).toMatchObject({
        competitionStatus: 'NEEDS_VERIFICATION',
        genderRank: null,
        ageGroupRank: null,
        chipTimeMs: 64000n,
      });
    }
    expect((await live(first).expect(200)).body).toMatchObject({
      status: 'DUPLICATE',
      evidenceOnly: true,
    });
  }, 40000);
  it.each([-300, -4000])(
    'P0-06: recover one newly eligible START at %i ms and keep the original ACK',
    async (delta) => {
      const { s, registration, chip, gun, live, read } = await mixedStations();
      const warm = read(1, -30000),
        first = read(2, delta);
      await live(warm).expect(200);
      await live(first).expect(200);
      await s.live(s.finish, 'end-' + chip, chip, gun + 60000).expect(200);
      const updated = (await s.adjust(gun - 5000).expect(200)).body;
      expect(updated.doiChieuStart).toEqual({
        khoiPhuc: [first.maLuotDoc],
        canXacMinh: [],
      });
      expect(await s.result(registration)).toMatchObject({
        competitionStatus: 'FINISHED',
        chipTimeMs: BigInt(60000 - delta),
        gunTimeMs: BigInt(65000),
        genderRank: 1,
        ageGroupRank: 1,
      });
      expect((await live(first).expect(200)).body).toMatchObject({
        status: 'DUPLICATE',
        evidenceOnly: true,
      });
      await live(read(3, 120)).expect(200);
      expect(
        await s.prisma.checkpointScan.findFirstOrThrow({
          where: { checkpointId: s.start.id },
        }),
      ).toMatchObject({
        scanCode: first.maLuotDoc,
        passageStatus: 'VALID',
        rawTimestamp: new Date(first.timestampGoc),
      });
      expect(
        await s.prisma.auditLog.count({
          where: { entityId: registration, action: 'START_REEVALUATED' },
        }),
      ).toBe(1);
    },
    40000,
  );

  it('P0-06: a choice is required for competing STARTs and cannot move the wrong wave', async () => {
    const { s, gun, live, read } = await mixedStations();
    const a = read(1, -2500),
      b = read(2, -300);
    await live(a).expect(200);
    await live(b).expect(200);
    const response = await s.adjust(gun - 4000).expect(409);
    expect(response.body.code).toBe('START_SELECTION_REQUIRED');
    expect(response.body.candidates[0].luotDoc).toHaveLength(2);
    const retry = (codes: string[]) =>
      s.http
        .put(s.operator + '/waves/' + s.wave.id + '/adjust-gun-start')
        .set('Authorization', s.auth)
        .send({
          gunStartTimeMoi: new Date(gun - 4000).toISOString(),
          lyDoHieuChinh: 'Kiểm tra video',
          maLuotDocStartDaChon: codes,
        });
    await retry(['unknown']).expect(409);
    await retry([a.maLuotDoc, b.maLuotDoc]).expect(409);
    expect(
      (await s.prisma.startWave.findUniqueOrThrow({ where: { id: s.wave.id } }))
        .gunStartTime,
    ).toEqual(new Date(gun));
    await retry([b.maLuotDoc]).expect(200);
    expect(await s.prisma.checkpointScan.findFirstOrThrow()).toMatchObject({
      scanCode: b.maLuotDoc,
      passageStatus: 'VALID',
    });
  }, 40000);

  it.each([true, false])(
    'P0-06: choose between an early and an existing automatic START (retain current = %s)',
    async (retain) => {
      const { s, gun, live, read } = await mixedStations();
      const early = read(1, -300),
        current = read(2, 120);
      await live(early).expect(200);
      await live(current).expect(200);
      const error = (await s.adjust(gun - 500).expect(409)).body;
      expect(error.code).toBe('START_SELECTION_REQUIRED');
      expect(error.candidates[0].luotDoc).toHaveLength(2);
      const selected = retain ? current : early;
      await s.http
        .put(s.operator + '/waves/' + s.wave.id + '/adjust-gun-start')
        .set('Authorization', s.auth)
        .send({
          gunStartTimeMoi: new Date(gun - 500).toISOString(),
          lyDoHieuChinh: 'Đối chiếu camera cả hai lượt',
          maLuotDocStartDaChon: [selected.maLuotDoc],
        })
        .expect(200);
      expect(await s.prisma.checkpointScan.findFirstOrThrow()).toMatchObject({
        scanCode: selected.maLuotDoc,
        passageStatus: 'VALID',
      });
      expect(
        await s.prisma.auditLog.count({
          where: { action: retain ? 'START_RETAINED' : 'START_REEVALUATED' },
        }),
      ).toBe(1);
    },
    40000,
  );
  it('P0-06: a gate conflict survives recovery and an operator override wins on the next adjustment', async () => {
    const { s, registration, gun, batch, read } = await mixedStations();
    const a = read(1, -2000);
    await batch([{ ...a, gateConflict: true }, read(2, -8000)]).expect(200);
    expect(
      (await s.adjust(gun - 4000).expect(200)).body.doiChieuStart.canXacMinh,
    ).toEqual([a.maLuotDoc]);
    expect(await s.prisma.checkpointScan.findFirstOrThrow()).toMatchObject({
      rfidReview: 'SHARED_GATE_CONFLICT',
    });
    const result = await s.result(registration);
    await s.http
      .put(s.operator + '/results/' + result.id + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({
        action: 'UPDATE_STATION_TIME',
        maTram: s.start.id,
        timestampBoSung: new Date(gun - 1000).toISOString(),
        lyDo: 'Đã xem video',
      })
      .expect(200);
    await s.adjust(gun - 9000).expect(200);
    expect(await s.prisma.checkpointScan.findFirstOrThrow()).toMatchObject({
      passageStatus: 'OVERRIDDEN',
      rawTimestamp: new Date(gun - 1000),
      verifiedByUserId: s.a.user.id,
    });
  }, 40000);

  it('P0-06: a bad decoder clock requires review even after the time moves inside the wave', async () => {
    const { s, gun, live, read } = await mixedStations();
    await live(read(1, -1200)).expect(200);
    await s.prisma.stationClockSample.create({
      data: {
        checkpointId: s.start.id,
        readerId: 'R',
        sourceBox: 'R',
        observedAt: new Date(gun),
        receivedAt: new Date(),
        offsetMs: 1400,
        uncertaintyMs: 1,
        reviewFrom: new Date(gun - 3000),
      },
    });
    await s.adjust(gun - 2000).expect(200);
    expect(await s.prisma.checkpointScan.findFirstOrThrow()).toMatchObject({
      passageStatus: 'NEEDS_VERIFICATION',
      rfidReview: 'DECODER_CLOCK_DRIFT',
    });
  }, 40000);

  it.each([true, false])(
    'P0-06: API-77 restores START only in a new version (via complaint = %s)',
    async (disputed) => {
      const { s, gun, live, read, beat, registration } = await mixedStations();
      const a = read(1, -2500);
      await live(a).expect(200);
      if (disputed) await live(read(2, -2100)).expect(200);
      const { closedAt, maPhienBan } = (await s.close().expect(200)).body;
      const old = await s.result(registration);
      await s.http
        .put(s.operator + '/results/' + old.id + '/resolve-anomaly')
        .set('Authorization', s.auth)
        .send({ action: 'CONFIRM_DNF', lyDo: 'Bỏ cuộc theo biên bản' })
        .expect(200);
      await s.ready(s.finish);
      await beat(disputed ? 2 : 1, closedAt);
      await beat(disputed ? 2 : 1, closedAt);
      await s.http
        .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
        .set('Authorization', s.auth)
        .expect(200);
      await s.http
        .post(s.base + '/organizer/result-boards/' + maPhienBan + '/finalize')
        .set('Authorization', s.auth)
        .send({})
        .expect(200);
      const key = randomUUID();
      const proposed = {
        action: 'UPDATE_GUN_START',
        maWave: s.wave.id,
        gunStartTimeMoi: new Date(gun - 3000).toISOString(),
      };
      const change = disputed
        ? { ...proposed, maLuotDocStartDaChon: [a.maLuotDoc] }
        : proposed;
      let maKhieuNai: string | undefined;
      if (disputed) {
        maKhieuNai = (
          await s.http
            .post(s.base + '/runner/disputes')
            .set('Authorization', s.other)
            .field('maKQ_VDV', old.id)
            .field('loaiKhieuNai', 'TIMING')
            .field('moTa', 'Kiểm tra giờ xuất phát')
            .attach('tepMinhChungs[]', Buffer.from('start'), 'gun.txt')
            .expect(201)
        ).body.maKhieuNai;
        const decide = (duLieuDeXuatSua: object) =>
          s.http
            .post(s.operator + '/disputes/' + maKhieuNai + '/resolve')
            .set('Authorization', s.auth)
            .send({
              quyetDinh: 'ACCEPTED',
              lyDoQuyetDinh: 'Đối chiếu giờ',
              duLieuDeXuatSua,
            });
        expect((await decide(proposed).expect(409)).body.code).toBe(
          'START_SELECTION_REQUIRED',
        );
        await decide(change).expect(200);
        expect(await s.prisma.checkpointScan.count()).toBe(0);
        expect(
          (
            await s.prisma.startWave.findUniqueOrThrow({
              where: { id: s.wave.id },
            })
          ).gunStartTime,
        ).toEqual(new Date(gun));
      }
      const correct = () =>
        s.http
          .post(s.base + '/organizer/distances/' + s.dist.id + '/corrections')
          .set('Authorization', s.auth)
          .set('Idempotency-Key', key)
          .send({
            expectedVersion: 1,
            lyDoHieuChinh: 'Kiểm tra đồng hồ',
            maKhieuNai,
            thayDoi: change,
          });
      const res = (await correct().expect(201)).body;
      expect(res.doiChieuStart.khoiPhuc).toEqual([a.maLuotDoc]);
      expect((await correct().expect(201)).body).toEqual(res);
      const versions = await s.prisma.leaderboardEntry.findMany({
        where: { registrationId: registration },
        orderBy: { leaderboardVersion: { versionNumber: 'asc' } },
        include: { athleteResult: true },
      });
      expect(versions.map((v) => v.athleteResult.competitionStatus)).toEqual([
        'DNF',
        'DNF',
      ]);
      expect(versions[0].athleteResult.timingEvidence).toMatchObject({
        passages: [],
      });
      expect(versions[1].athleteResult.timingEvidence).toMatchObject({
        passages: [{ timestamp: a.timestampGoc }],
      });
    },
    40000,
  );

  it('T13 preserves early evidence, replays once and replaces a provisional START with a valid timestamp', async () => {
    const { s, chip, live, batch, read } = await mixedStations();
    const before = read(1, -4000),
      near = read(2, -150),
      valid = read(3, 80);
    expect((await live(before).expect(200)).body.code).toBe(
      'PRESTART_EVIDENCE',
    );
    expect(
      await s.prisma.checkpointScan.count({ where: { chipId: chip } }),
    ).toBe(0);
    const report = await batch([near, near]).expect(200);
    expect(report.body.items.map((i: { code: string }) => i.code)).toEqual([
      'START_CLOCK_REVIEW',
      'ALREADY_RECORDED',
    ]);
    expect(
      report.body.items.map((i: { evidenceOnly?: boolean }) => i.evidenceOnly),
    ).toEqual([true, true]);
    const current = () =>
      s.prisma.checkpointScan.findFirstOrThrow({ where: { chipId: chip } });
    expect(await current()).toMatchObject({
      passageStatus: 'NEEDS_VERIFICATION',
      isAbnormal: true,
    });
    const logs = await s.prisma.auditLog.findMany({
      where: { action: 'START_CLOCK_REVIEW' },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0].afterData).toMatchObject({
      deltaMs: -150,
      original: near.timestampGoc,
    });
    await live(valid).expect(200);
    expect(await current()).toMatchObject({
      passageStatus: 'VALID',
      isAbnormal: false,
      scanCode: valid.maLuotDoc,
    });
    expect(
      await s.prisma.rawChipRead.count({
        where: { chipId: chip, evidenceOnly: true },
      }),
    ).toBe(2);
  }, 40000);

  it('RFID 01 · two stations at one gate cannot turn a 10 ms crossing into a ranked finish', async () => {
    const { s, chip, registration, gun, live, read } = await mixedStations();
    await s.prisma.checkpoint.update({
      where: { id: s.finish.id },
      data: { bridgeReaderId: 'R' },
    });
    // Older bridge with no gateConflict field, backup sent in reverse order.
    await s.live(s.finish, 'end-' + chip, chip, gun + 5005).expect(200);
    await live(read(1, 4995)).expect(200);
    const { maPhienBan } = (await s.close().expect(200)).body;
    const r = await s.result(registration);
    expect(r).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
      ageGroupRank: null,
    });
    expect(r.timingEvidence).toMatchObject({
      flags: expect.arrayContaining(['SHARED_GATE_CONFLICT']),
    });
    expect(
      await s.prisma.checkpointScan.count({
        where: { chipId: chip, rfidReview: 'SHARED_GATE_CONFLICT' },
      }),
    ).toBe(2);
    await s.http
      .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
      .set('Authorization', s.auth)
      .expect(409);
    await s.http
      .put(s.operator + '/results/' + r.id + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({ action: 'CONFIRM_FINISHED', lyDo: 'Kiểm tra cùng cổng' })
      .expect(409);
  }, 40000);

  it('RFID 01 · a debounced gate conflict survives replay and recomputation', async () => {
    const { s, chip, batch, read, registration } = await mixedStations();
    const rows = [read(1, 4995), { ...read(2, 5005), gateConflict: true }];
    await batch(rows).expect(200);
    await batch(rows).expect(200);
    await s.close().expect(200);
    expect(await s.prisma.rawChipRead.count({ where: { chipId: chip } })).toBe(
      2,
    );
    expect(
      await s.prisma.checkpointScan.findMany({ where: { chipId: chip } }),
    ).toMatchObject([
      {
        checkpointId: s.start.id,
        passageStatus: 'NEEDS_VERIFICATION',
        rfidReview: 'SHARED_GATE_CONFLICT',
      },
    ]);
    expect((await s.result(registration)).competitionStatus).toBe(
      'NEEDS_VERIFICATION',
    );
  }, 40000);

  it.each([true, false])(
    'RFID 02 · alarm survives recovery and protects the timing interval (read before alarm=%s)',
    async (before) => {
      const { s, chip, registration, beat, gun, read, batch } =
        await mixedStations();
      const timestamp = Date.now() - gun;
      const start = read(1, timestamp);
      if (before) await batch([start]).expect(200);
      await beat(before ? 1 : 0, undefined, -1400);
      await beat(before ? 1 : 0);
      if (!before) await batch([start]).expect(200);
      await s.live(s.finish, 'fin-' + chip, chip, Date.now()).expect(200);
      const { maPhienBan } = (await s.close().expect(200)).body;
      const result = await s.result(registration);
      expect(result).toMatchObject({
        competitionStatus: 'NEEDS_VERIFICATION',
        genderRank: null,
        ageGroupRank: null,
      });
      expect(result.timingEvidence).toMatchObject({
        flags: expect.arrayContaining(['DECODER_CLOCK_DRIFT']),
      });
      const point = () =>
        s.prisma.checkpointScan.findFirstOrThrow({
          where: { chipId: chip, checkpointId: s.start.id },
        });
      expect(await point()).toMatchObject({
        rfidReview: 'DECODER_CLOCK_DRIFT',
        isAbnormal: true,
      });
      const verify = () =>
        s.http
          .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
          .set('Authorization', s.auth);
      await verify().expect(409);
      await s.http
        .post(s.base + '/organizer/result-boards/' + maPhienBan + '/finalize')
        .set('Authorization', s.auth)
        .send({ chotBatChap: true, lyDoChotBatChap: 'Đã đồng bộ' })
        .expect(409);
      const resolve = (body: object) =>
        s.http
          .put(s.operator + '/results/' + result.id + '/resolve-anomaly')
          .set('Authorization', s.auth)
          .send(body);
      await resolve({
        action: 'CONFIRM_FINISHED',
        lyDo: 'Đã nhận đủ dữ liệu',
      }).expect(409);
      await resolve({
        action: 'UPDATE_STATION_TIME',
        maTram: s.start.id,
        timestampBoSung: new Date(gun + 1000).toISOString(),
        lyDo: 'Đối chiếu biên bản giờ chuẩn',
      }).expect(200);
      expect(await point()).toMatchObject({
        rfidReview: null,
        isAbnormal: false,
        passageStatus: 'OVERRIDDEN',
      });
      expect(await s.result(registration)).toMatchObject({
        competitionStatus: 'FINISHED',
        genderRank: 1,
      });
      await verify().expect(200);
    },
    40000,
  );

  it('RFID 02 · a late alarm reopens a VERIFIED board, including the operator evidence and manual replay', async () => {
    const { s, chip, registration, beat, gun, read, batch } =
      await mixedStations();
    const start = read(1, Date.now() - gun - 1000);
    await batch([start]).expect(200);
    await s.live(s.finish, 'end-' + chip, chip, Date.now()).expect(200);
    const { maPhienBan, closedAt } = (await s.close().expect(200)).body;
    const verify = () =>
      s.http
        .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
        .set('Authorization', s.auth);
    await verify().expect(200);
    expect((await s.result(registration)).genderRank).toBe(1);
    await beat(1, closedAt, -1400);
    await beat(1, closedAt);
    const board = await s.prisma.leaderboardVersion.findUniqueOrThrow({
      where: { id: maPhienBan },
    });
    expect(board.status).toBe('PROVISIONAL');
    const result = await s.result(registration);
    expect(result).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
    });
    await verify().expect(409);
    const issues = await s.http
      .get(
        s.operator +
          '/distances/' +
          s.dist.id +
          '/anomalies?flagType=DECODER_CLOCK_DRIFT',
      )
      .set('Authorization', s.auth)
      .expect(200);
    expect(issues.body.total).toBe(1);
    const logs = await s.http
      .get(s.operator + '/registrations/' + registration + '/read-logs')
      .set('Authorization', s.auth)
      .expect(200);
    expect(logs.body.mocQuaTram).toContainEqual(
      expect.objectContaining({
        rfidReview: 'DECODER_CLOCK_DRIFT',
        scanCode: start.maLuotDoc,
      }),
    );
    expect(logs.body.auditLog).toContainEqual(
      expect.objectContaining({
        action: 'DECODER_CLOCK_DRIFT',
        afterData: expect.objectContaining({
          maTram: s.start.id,
          sourceBox: 'R',
        }),
      }),
    );
    await s.http
      .put(s.operator + '/results/' + result.id + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({
        action: 'UPDATE_STATION_TIME',
        maTram: s.start.id,
        timestampBoSung: new Date(gun + 1500).toISOString(),
        lyDo: 'Biên bản độc lập',
      })
      .expect(200);
    const extra = read(2, Date.now() - gun - 1500);
    const ack = await batch([extra, extra]).expect(200);
    expect(ack.body.items).toMatchObject([
      { code: 'RAW_EVIDENCE_ONLY', evidenceOnly: true },
      { code: 'ALREADY_RECORDED', evidenceOnly: true },
    ]);
    await verify().expect(200);
  }, 40000);

  it('RFID 02 · a fast clock still qualifies for review on delayed delivery after recovery during the race', async () => {
    const { s, chip, gun, read, batch, beat } = await mixedStations();
    await beat(0, undefined, 1400);
    const split = read(1, Date.now() - gun + 1000);
    await beat(0);
    const reply = await batch([split]).expect(200);
    expect(reply.body.items[0]).toMatchObject({
      status: 'ACCEPTED',
      code: 'DECODER_CLOCK_DRIFT',
    });
    expect(
      await s.prisma.checkpointScan.findFirstOrThrow({
        where: { chipId: chip, checkpointId: s.start.id },
      }),
    ).toMatchObject({
      passageStatus: 'NEEDS_VERIFICATION',
      rfidReview: 'DECODER_CLOCK_DRIFT',
    });
  }, 40000);

  it('RFID C · wrong reader rejects live and entire batch, organizer backup stays audited', async () => {
    const { s, live, batch, read } = await mixedStations();
    const rows = Array.from({ length: 21 }, (_, i) => read(i + 1, 2000 + i));
    expect((await live(rows[0], 'D-OLD').expect(403)).body.code).toBe(
      'BRIDGE_READER_REQUIRED',
    );
    expect((await batch(rows, 'D-OLD').expect(403)).body.code).toBe(
      'BRIDGE_READER_REQUIRED',
    );
    expect(
      await s.prisma.rawChipRead.count({ where: { checkpointId: s.start.id } }),
    ).toBe(0);
    const reason = 'Khôi phục thẻ nhớ đầu đọc dự phòng';
    const backup = await s.http
      .post(s.operator + '/rfid/import-backup-file')
      .set('Authorization', s.auth)
      .field('maTram', s.start.id)
      .field('maDauDoc', 'D-OLD')
      .field('lyDoImport', reason)
      .attach(
        'fileLuotDoc',
        Buffer.from(JSON.stringify([rows[0]])),
        'backup.json',
      )
      .expect(200);
    expect(backup.body.items[0].status).toBe('ACCEPTED');
    expect(
      await s.prisma.auditLog.findFirst({
        where: { action: 'IMPORT_BACKUP_FILE', entityId: s.start.id },
      }),
    ).toMatchObject({
      reason,
      actorUserId: expect.any(String),
      afterData: { reader: 'D-OLD' },
    });
  }, 40000);

  it('RFID D · a new raw read revokes reconciliation until covered, replays preserve it', async () => {
    const { s, chip, gun, beat, live, batch, read } = await mixedStations();
    const start = read(1, 2000);
    await live(start).expect(200);
    await s.live(s.finish, 'finish-' + chip, chip, gun + 30000).expect(200);
    const { closedAt, maPhienBan } = (await s.close().expect(200)).body;
    await s.ready(s.finish);
    await beat(1, closedAt);
    expect((await beat(1, closedAt)).allDataSynced).toBe(true);
    const dashboard = async () =>
      (await s.dashboard().expect(200)).body.cuLy[0].tram[0];
    const missing = async () =>
      (
        await s.http
          .get(s.operator + '/distances/' + s.dist.id + '/anomalies')
          .set('Authorization', s.auth)
          .expect(200)
      ).body.tramChuaDongBo;
    const finalize = () =>
      s.http
        .post(s.base + '/organizer/result-boards/' + maPhienBan + '/finalize')
        .set('Authorization', s.auth)
        .send({});
    expect((await batch([start]).expect(200)).body.items[0].code).toBe(
      'ALREADY_RECORDED',
    );
    expect((await dashboard()).allDataSynced).toBe(true);

    const earlier = read(2, 1980);
    expect((await batch([earlier]).expect(200)).body.items[0].status).toBe(
      'ACCEPTED',
    );
    expect(
      await s.prisma.checkpointScan.findFirst({
        where: { checkpointId: s.start.id },
      }),
    ).toMatchObject({ scanCode: earlier.maLuotDoc });
    const where = {
      checkpointId_readerId: { checkpointId: s.start.id, readerId: 'R' },
    };
    expect(
      (await s.prisma.stationHeartbeat.findUniqueOrThrow({ where }))
        .reconciledForCloseAt,
    ).toBeNull();
    expect((await dashboard()).allDataSynced).toBe(false);
    expect(await missing()).toEqual([s.start.id]);
    expect((await beat(1, closedAt)).allDataSynced).toBe(false);
    await s.http
      .post(s.operator + '/result-boards/' + maPhienBan + '/verify')
      .set('Authorization', s.auth)
      .expect(200);
    expect((await finalize().expect(409)).body.code).toBe(
      'INCOMPLETE_STATION_SYNC',
    );

    // Even a stale proof already persisted before the fix cannot unlock this board.
    await s.prisma.stationHeartbeat.update({
      where,
      data: { reconciledForCloseAt: new Date(closedAt) },
    });
    expect(await dashboard()).toMatchObject({
      allDataSynced: false,
      dauDoc: [{ reconciledForCloseAt: null }],
    });
    expect(await missing()).toEqual([s.start.id]);
    expect((await finalize().expect(409)).body.code).toBe(
      'INCOMPLETE_STATION_SYNC',
    );
    expect((await beat(2, closedAt)).allDataSynced).toBe(true);
    const bounce = read(3, 2100);
    expect((await live(bounce).expect(200)).body.code).toBe('DEBOUNCED');
    expect((await dashboard()).allDataSynced).toBe(false);
    expect((await beat(3, closedAt)).allDataSynced).toBe(true);
    expect((await live(bounce).expect(200)).body.code).toBe('ALREADY_RECORDED');
    expect((await dashboard()).allDataSynced).toBe(true);
    expect(await missing()).toEqual([]);
    expect((await finalize().expect(200)).body.ttBang).toBe('FINAL');
  }, 40000);

  it.each(['normal', 'lan', 'http'] as const)(
    'T09 · two runners · %s',
    async (scenario) => {
      const { s, target } = await prepare();
      const runners = [
        await runner(s, s.other, 'A-' + s.race.id),
        await runner(s, s.auth, 'B-' + s.race.id),
      ];
      const script = new URL(
        '../../sprinthub-rfid/scripts/acceptance/t09.mjs',
        import.meta.url,
      ).href;
      const { runAcceptance } = await import(/* @vite-ignore */ script);
      const evidence = await runAcceptance({
        scenario,
        target,
        runners,
        token: s.auth,
        distance: s.dist.id,
        wave: s.wave.id,
      });
      // Count persisted results as well as the rows visible through the two ranking views.
      const entries = await s.prisma.leaderboardEntry.findMany({
        where: { registrationId: { in: runners.map((r) => r.registration) } },
        select: {
          leaderboardVersionId: true,
          registrationId: true,
          athleteResultId: true,
          athleteResult: { select: { competitionStatus: true } },
        },
      });
      expect(entries).toHaveLength(2);
      expect(
        entries.every(
          (e) =>
            e.leaderboardVersionId === evidence.board &&
            e.athleteResult.competitionStatus === 'FINISHED',
        ),
      ).toBe(true);
      expect(new Set(entries.map((e) => e.athleteResultId)).size).toBe(2);
      process.stdout.write(JSON.stringify(evidence) + '\n');
    },
    165000,
  );

  it('T08 · one runner, bridge clock, real TCP/HTTP, two rankings and reconciliation after closing', async () => {
    const { s, target } = await prepare();
    const { registration, chip, bib } = await runner(s, s.other, 'T08-RUNNER');
    const script = fileURLToPath(
      new URL('../../sprinthub-rfid/scripts/demo-t08.mjs', import.meta.url),
    );
    const child = spawn(process.execPath, [script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const output: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => output.push(chunk));
    const ended = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
      child.stdin.on('error', reject);
    });
    const deadline = setTimeout(() => child.kill(), 75000);
    try {
      child.stdin.end(
        JSON.stringify({
          target,
          token: s.auth,
          wave: s.wave.id,
          distance: s.dist.id,
          registration,
          chip,
          bib,
        }),
      );
      const code = await ended;
      const transcript = Buffer.concat(output).toString('utf8');
      expect(code, transcript).toBe(0);
      process.stdout.write(transcript.trim() + '\n');
    } finally {
      clearTimeout(deadline);
      if (child.exitCode === null && !child.killed) child.kill();
    }
  }, 90000);
}
