import { createHash, randomUUID } from 'node:crypto';
import type { registrationFixture } from './registration.scenarios.js';
export function timingFixture(setup: ReturnType<typeof registrationFixture>) {
  return async function fixture(fee = 0) {
    const s = await setup(fee, 5, false),
      prisma = s.prisma;
    const wave = await prisma.startWave.create({
      data: { distanceId: s.dist.id, scheduledStartTime: s.race.eventDate },
    });
    async function point(checkpointType: 'START' | 'FINISH', index: number) {
      const key = randomUUID(),
        p = await prisma.checkpoint.create({
          data: {
            distanceId: s.dist.id,
            name: checkpointType,
            checkpointType,
            sequenceOrder: index,
            cumulativeDistanceKm: index * 5,
            cutoffDurationSeconds: 7200,
            credential: {
              create: {
                keyHash: createHash('sha256').update(key).digest('hex'),
              },
            },
          },
        });
      return { ...p, key };
    }
    const start = await point('START', 0),
      finish = await point('FINISH', 1);
    const operator = s.base + '/operator',
      rfid = s.base + '/rfid',
      wavePath = operator + '/waves/' + wave.id,
      distPath = operator + '/distances/' + s.dist.id;
    const gun = (key = randomUUID(), token = s.auth) =>
      s.http
        .post(wavePath + '/gun-start')
        .set('Authorization', token)
        .set('Idempotency-Key', key)
        .send({ expectedWaveStatus: 'WAITING' });
    async function ready(p: typeof start, offset = 0) {
      const beat = (d: object) =>
        s.http
          .post(rfid + '/stations/' + p.id + '/heartbeat')
          .set('X-Station-Api-Key', p.key)
          .send(d);
      const t1 = new Date(Date.now() - offset - 100).toISOString();
      const fields = {
        maDauDoc: 'R',
        isReady: true,
        pendingBufferCount: 0,
        lastCapturedSeq: 0,
        lastAckedSeq: 0,
      };
      const first = (
        await beat({ ...fields, t1ClientSendTime: t1 }).expect(200)
      ).body;
      expect(first.clockOffsetMs).toBeNull();
      expect(first.isReadyEffective).toBe(false);
      const t4 =
        Date.parse(first.t3ServerTransmitTime) +
        Date.parse(first.t2ServerReceiveTime) -
        Date.parse(t1) -
        2 * offset;
      const second = (
        await beat({
          ...fields,
          t1ClientSendTime: new Date(t4 + 2).toISOString(),
          prevT4ClientReceiveTime: new Date(t4).toISOString(),
          prevT1: t1,
          prevT2: first.t2ServerReceiveTime,
          prevT3: first.t3ServerTransmitTime,
        }).expect(200)
      ).body;
      expect(second.clockOffsetMs).toBe(offset);
      return second;
    }
    async function register(token: string, chip: string) {
      const id = (await s.register(token).expect(201)).body.maDangKy;
      await s.http
        .post(s.base + '/organizer/registrations/' + id + '/approve')
        .set('Authorization', s.auth)
        .send({ maWave: wave.id })
        .expect(200);
      await s.http
        .post(s.base + '/staff/race-kit/bind-chip')
        .set('Authorization', s.auth)
        .send({ maDangKy: id, maChip: chip })
        .expect(201);
      return id as string;
    }
    const adjust = (t: number) =>
      s.http
        .put(wavePath + '/adjust-gun-start')
        .set('Authorization', s.auth)
        .send({
          gunStartTimeMoi: new Date(t).toISOString(),
          lyDoHieuChinh: 'Biên bản xuất phát',
        });
    const close = () =>
      s.http.post(distPath + '/close').set('Authorization', s.auth);
    const dashboard = (token = s.auth) =>
      s.http
        .get(operator + '/races/' + s.race.id + '/dashboard')
        .set('Authorization', token);
    const live = (
      p: typeof start,
      code: string,
      chip: string,
      ms: number,
      key = p.key,
    ) =>
      s.http
        .post(rfid + '/reads')
        .set('X-Station-Api-Key', key)
        .send({
          maLuotDoc: code,
          maChip: chip,
          maTram: p.id,
          maDauDoc: 'R',
          timestampGoc: new Date(ms).toISOString(),
          seqNo: 1,
          nguonDongBo: 'ONLINE_READER',
        });
    const result = async (id: string) =>
      (
        await prisma.leaderboardEntry.findFirstOrThrow({
          where: { registrationId: id },
          include: { athleteResult: true },
        })
      ).athleteResult;
    return {
      ...s,
      newOrder: s.register,
      start,
      finish,
      wave,
      ready,
      gun,
      register,
      adjust,
      close,
      dashboard,
      live,
      result,
      operator,
      rfid,
    };
  };
}
export function timingScenarios(setup: ReturnType<typeof registrationFixture>) {
  const fixture = timingFixture(setup);
  it('P2+82: age-group ID, kit handover eligibility, valid START and DNS use the same population for both reports', async () => {
    const s = await fixture();
    const stats = async () =>
      (
        await s.http
          .get(s.operator + '/races/' + s.race.id + '/statistics')
          .set('Authorization', s.auth)
          .expect(200)
      ).body;
    const a = await s.register(s.auth, 'chip1');
    const order = await s.prisma.registrationOrder.findUniqueOrThrow({
      where: { id: a },
    });
    await s.prisma.ageGroup.update({
      where: { id: order.ageGroupIdSnapshot! },
      data: { label: 'Renamed' },
    });
    const b = (await s.newOrder(s.other).expect(201)).body.maDangKy;
    const report = await stats();
    expect(report.groups).toMatchObject([
      { ageGroup: 'Renamed', registered: 2, kitPending: 1, started: 0 },
    ]);
    await s.prisma.registrationOrder.update({
      where: { id: b },
      data: { approvalStatus: 'REJECTED', reservationStatus: 'RELEASED' },
    });
    expect((await stats()).totals.kitPending).toBe(1);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const gun = Date.now() - 120000;
    await s.adjust(gun).expect(200);
    await s.live(s.start, randomUUID(), 'chip1', gun + 600).expect(200);
    expect((await stats()).totals).toMatchObject({ kitPending: 0, started: 1 });
    await s.close().expect(200);
    await s.http
      .put(
        s.operator + '/results/' + (await s.result(a)).id + '/resolve-anomaly',
      )
      .set('Authorization', s.auth)
      .send({ action: 'CONFIRM_DNS', lyDo: 'Đã kiểm tra camera' })
      .expect(200);
    expect((await stats()).totals).toMatchObject({
      started: 0,
      dns: 1,
      completionPercent: null,
    });
  }, 30000);
  it('P1-04: first gun closes a free pending order exactly once without a refund', async () => {
    const s = await fixture();
    const id = (await s.newOrder(s.other).expect(201)).body.maDangKy;
    const approved = await s.register(s.auth, randomUUID());
    await s.ready(s.start);
    await s.ready(s.finish);
    const key = randomUUID();
    await s.gun(key).expect(200);
    await s.gun(key).expect(200);
    expect(
      await s.prisma.registrationOrder.findUnique({ where: { id } }),
    ).toMatchObject({
      approvalStatus: 'REJECTED',
      reservationStatus: 'RELEASED',
      settledPaymentTransactionId: null,
    });
    expect(
      (
        await s.prisma.registrationOrder.findUniqueOrThrow({
          where: { id: approved },
        })
      ).approvalStatus,
    ).toBe('APPROVED');
    expect(await s.prisma.paymentRefund.count()).toBe(0);
    expect(
      await s.prisma.auditLog.count({
        where: { entityId: id, action: 'REGISTRATION_REJECTED' },
      }),
    ).toBe(1);
    const notices = await s.prisma.raceNotification.findMany({
      where: { eventKey: 'REJECTED:' + id },
    });
    expect(notices).toHaveLength(1);
    expect(
      await s.prisma.outboxJob.count({
        where: { deduplicationKey: 'registration-notice:' + notices[0].id },
      }),
    ).toBe(1);
    const stats = await s.http
      .get(s.operator + '/races/' + s.race.id + '/statistics')
      .set('Authorization', s.auth)
      .expect(200);
    expect(stats.body.totals.pending).toBe(0);
  }, 30000);

  it('P0+02: first gun queues outstanding balance of paid but unapproved registrations once', async () => {
    const s = await fixture(100000);
    const later = await s.prisma.raceDistance.create({
      data: {
        raceId: s.race.id,
        name: '10K',
        distanceKm: 10,
        entryFee: 100000,
        minAge: 12,
        capacity: 5,
        bibPrefix: 'B',
        startWaves: {
          create: {
            scheduledStartTime: new Date(+s.race.eventDate! + 3600000),
          },
        },
        checkpoints: {
          create: [
            {
              sequenceOrder: 0,
              checkpointType: 'START',
              cumulativeDistanceKm: 0,
            },
            {
              sequenceOrder: 1,
              checkpointType: 'FINISH',
              cumulativeDistanceKm: 10,
              cutoffDurationSeconds: 7200,
            },
          ],
        },
        ageGroups: {
          create: {
            label: '12+',
            genderCategory: 'MALE',
            minAge: 12,
            maxAge: 125,
          },
        },
      },
    });
    const id = (
      await s
        .newOrder(s.auth, randomUUID(), { ...s.fields, maCuLy: later.id })
        .expect(201)
    ).body.maDangKy;
    const ref = (await s.online(id).expect(201)).body.maGiaoDich;
    expect(
      (await s.http.get(s.hook).query(s.callback(ref, '814')).expect(200)).body
        .RspCode,
    ).toBe('00');
    await s.ready(s.start);
    await s.ready(s.finish);
    const key = randomUUID();
    await s.gun(key).expect(200);
    await s.gun(key).expect(200);
    const queue = await s.http
      .get(
        s.base +
          '/organizer/races/' +
          s.race.id +
          '/payments/pending-reconciliation',
      )
      .set('Authorization', s.auth)
      .query({ type: 'REFUND_PENDING', maCuLy: later.id })
      .expect(200);
    expect(queue.body).toMatchObject({
      total: 1,
      items: [
        { maGiaoDich: ref, lyDoHoan: 'LATE_PAYMENT_REGISTRATION_LOCKED' },
      ],
    });
    expect(await s.prisma.paymentRefund.findMany()).toMatchObject([
      {
        transactionId: ref,
        reason: 'LATE_PAYMENT_REGISTRATION_LOCKED',
        status: 'REQUESTED',
      },
    ]);
    expect(
      await s.prisma.registrationOrder.findUnique({ where: { id } }),
    ).toMatchObject({
      approvalStatus: 'REJECTED',
      reservationStatus: 'RELEASED',
      paymentStatus: 'PAID',
    });
  }, 30000);
  it('P1-09: export physical tags from current assignment only and reject a delayed scan of the replaced chip', async () => {
    const s = await fixture();
    const helper = new URL(
      '../scripts/export-rfid-mapping.mjs',
      import.meta.url,
    ).href;
    const { exportMapping } = await import(/* @vite-ignore */ helper);
    const race = s.race.id;
    const inventory = {
      assignments: [
        {
          race,
          box: 'D-1',
          station: s.start.id,
          fromFile: 1,
          offset: '+07:00',
        },
      ],
      tags: ['OLD', 'NEW'].map((chip, i) => ({
        race,
        chip,
        code: '00' + i,
        bibSet: '77',
      })),
    };
    const load = () => exportMapping(s.prisma, race, inventory);
    expect((await load()).tags).toHaveLength(0);
    const id = await s.register(s.other, 'OLD');
    await expect(
      exportMapping(s.prisma, race, { ...inventory, tags: [] }),
    ).rejects.toThrow('MISSING_CHIP');
    await expect(
      exportMapping(s.prisma, race, {
        ...inventory,
        tags: [...inventory.tags, { ...inventory.tags[0], code: '011' }],
      }),
    ).rejects.toThrow('DUPLICATE_CHIP');
    const before = await load();
    expect(before.tags).toEqual([
      expect.objectContaining({ chip: 'OLD', code: '000' }),
    ]);
    await s.http
      .put(s.base + '/staff/race-kit/replace-chip')
      .set('Authorization', s.auth)
      .send({
        maDangKy: id,
        maChipMoi: 'NEW',
        lyDoThayChip: 'Kiểm thử trước giờ chạy',
      })
      .expect(200);
    const after = await load();
    expect(after.tags).toEqual([
      expect.objectContaining({
        chip: 'NEW',
        code: '001',
        holder: before.tags[0].holder,
      }),
    ]);
    expect(after.snapshot.version).not.toBe(before.snapshot.version);
    expect(JSON.stringify(after)).not.toContain(id);
    expect(
      (await s.live(s.start, randomUUID(), 'OLD', Date.now()).expect(409)).body
        .code,
    ).toBe('CHIP_NOT_ASSIGNED');
    expect(await s.prisma.rawChipRead.count()).toBe(0);
  });
  it('P1-18: protect station history, require drained retirement, rotate and revoke without losing records', async () => {
    const s = await fixture();
    const url = new URL('../scripts/station-credential.mjs', import.meta.url)
      .href;
    const { provisionStationKey } = await import(/* @vite-ignore */ url);
    const station = s.start;
    await s.ready(station);
    const where = {
      checkpointId_readerId: { checkpointId: station.id, readerId: 'R' },
    };
    const change = (options: object) =>
      provisionStationKey(s.prisma, station.id, options);
    const retire = () =>
      change({ retireReader: 'R', reason: 'Đổi đầu đọc thử nghiệm' });
    await s.prisma.stationHeartbeat.update({
      where,
      data: { pendingBufferCount: 1, lastCapturedSeq: 1 },
    });
    await expect(retire()).rejects.toThrow('PENDING_READS');
    await s.prisma.stationHeartbeat.update({
      where,
      data: { pendingBufferCount: 0, lastCapturedSeq: 0 },
    });
    await retire();
    expect(
      (await s.prisma.stationHeartbeat.findUniqueOrThrow({ where })).retiredAt,
    ).toBeInstanceOf(Date);
    const send = () => s.live(station, randomUUID(), 'RF-P1', Date.now());
    expect((await send().expect(409)).body.code).toBe('READER_RETIRED');
    await change({
      rotate: true,
      bridge: 'D-001',
      reason: 'Đổi máy trước thi đấu',
    });
    await change({ revoke: true, reason: 'Ngừng trạm' });
    expect(
      (
        await s.prisma.stationCredential.findUniqueOrThrow({
          where: { checkpointId: station.id },
        })
      ).revokedAt,
    ).toBeInstanceOf(Date);
    await send().expect(401);
    expect(
      await s.prisma.auditLog.count({
        where: { entityId: station.id, action: 'REVOKE_STATION_KEY' },
      }),
    ).toBe(1);
    await expect(
      s.prisma.checkpoint.delete({ where: { id: station.id } }),
    ).rejects.toThrow();
  });
  it('P1-18: archive expired and revoked invitation links, protect active ones', async () => {
    const s = await fixture();
    const cp = await s.prisma.checkpoint.create({
      data: {
        distanceId: s.dist.id,
        sequenceOrder: 3,
        checkpointType: 'CP',
        cumulativeDistanceKm: 3,
      },
    });
    const url = s.base + '/organizer/checkpoints/' + cp.id;
    const remove = () => s.http.delete(url).set('Authorization', s.auth);
    const invite = async (email: string, ms: number) =>
      s.prisma.staffInvitation.create({
        data: {
          raceId: s.race.id,
          email,
          role: 'FIELD_STAFF',
          dutyType: 'CHECKPOINT_STATION',
          invitedByOrganizerId: s.a.user.id,
          tokenHash: createHash('sha256').update(email).digest('hex'),
          createdAt: new Date(Date.now() - 120000),
          expiresAt: new Date(Date.now() + ms),
          checkpoints: { create: { checkpointId: cp.id } },
        },
      });
    const current = await invite('new@test.invalid', 60000);
    await invite('old@test.invalid', -60000);
    await remove().expect(409);
    await s.prisma.staffInvitation.update({
      where: { id: current.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await remove().expect(200);
    expect(
      await s.prisma.auditLog.count({
        where: { action: 'ARCHIVE_INVITATION_CHECKPOINT' },
      }),
    ).toBe(2);
    expect(
      await s.prisma.staffInvitation.count({ where: { raceId: s.race.id } }),
    ).toBe(2);
  });
  it('P1-07: station limit and Retry-After are independent of reader-supplied ids, other stations and read operations', async () => {
    const s = await fixture();
    const beat = (p: typeof s.start) =>
      s.http
        .post(s.rfid + '/stations/' + p.id + '/heartbeat')
        .set('X-Station-Api-Key', p.key)
        .send({
          maDauDoc: 'Q',
          t1ClientSendTime: new Date().toISOString(),
          isReady: true,
          pendingBufferCount: 0,
          lastCapturedSeq: 0,
          lastAckedSeq: 0,
        });
    for (let i = 0; i < 120; i++) await beat(s.start).expect(200);
    const blocked = await beat(s.start).expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    await beat(s.finish).expect(200);
    const read = await s.live(s.start, randomUUID(), 'RF-P1', Date.now());
    expect(read.status).not.toBe(429);
  }, 30000);
  it('10: COT warning on course, review at finish and proposal at close use original milliseconds', async () => {
    const s = await fixture(),
      chip = 'COT-10',
      id = await s.register(s.auth, chip),
      key = randomUUID();
    await s.prisma.checkpoint.update({
      where: { id: s.finish.id },
      data: { sequenceOrder: 2 },
    });
    const cp = {
      ...(await s.prisma.checkpoint.create({
        data: {
          distanceId: s.dist.id,
          name: 'CP1',
          sequenceOrder: 1,
          checkpointType: 'CP',
          isMandatory: true,
          cumulativeDistanceKm: 2,
          cutoffDurationSeconds: 60,
          credential: {
            create: { keyHash: createHash('sha256').update(key).digest('hex') },
          },
        },
      })),
      key,
    };
    for (const p of [s.start, cp, s.finish]) await s.ready(p);
    await s.gun().expect(200);
    const gun = Date.now() - 150000;
    const anomalies = (query: object = {}) =>
      s.http
        .get(s.operator + '/distances/' + s.dist.id + '/anomalies')
        .set('Authorization', s.auth)
        .query(query);
    await s.adjust(gun).expect(200);
    await s.live(s.start, 'cot-start', chip, gun + 2000).expect(200);
    await s.live(cp, 'cot-late', chip, gun + 60001).expect(200);
    expect(await s.result(id)).toMatchObject({
      competitionStatus: 'STARTED',
      genderRank: null,
      timingEvidence: { flags: ['COT_EXCEEDED'] },
    });
    for (const q of [{}, { ttThiDau: 'STARTED', flagType: 'COT_EXCEEDED' }])
      expect((await anomalies(q).expect(200)).body.items[0].maDangKy).toBe(id);
    await s.adjust(gun + 1).expect(200);
    expect((await anomalies().expect(200)).body.total).toBe(0);
    await s.adjust(gun).expect(200);
    await s.live(s.finish, 'cot-finish', chip, gun + 120000).expect(200);
    expect(await s.result(id)).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
    });
    await s.close().expect(200);
    expect(await s.result(id)).toMatchObject({
      competitionStatus: 'DNF_PROPOSED',
      genderRank: null,
      timingEvidence: { flags: ['COT_EXCEEDED'] },
    });
    const sync = await s.http
      .post(s.rfid + '/reads/batch-sync')
      .set('X-Station-Api-Key', cp.key)
      .send({
        maTram: cp.id,
        maDauDoc: 'R',
        reads: [
          {
            maLuotDoc: 'cot-on-time',
            maChip: chip,
            timestampGoc: new Date(gun + 60000).toISOString(),
            seqNo: 2,
            nguonDongBo: 'OFFLINE_BUFFER',
          },
        ],
      })
      .expect(200);
    expect(sync.body.items[0].status).toBe('ACCEPTED');
    expect(await s.result(id)).toMatchObject({
      competitionStatus: 'FINISHED',
      genderRank: 1,
      timingEvidence: { flags: [] },
    });
  }, 40000);
  it.each([false, true])(
    '11: waiting wave requires an explicit decision, real chip evidence=%s',
    async (evidence) => {
      const s = await fixture(),
        chipA = randomUUID(),
        chipB = randomUUID(),
        a = await s.register(s.auth, chipA),
        b = await s.register(s.other, chipB);
      const waveB = await s.prisma.startWave.create({
        data: {
          distanceId: s.dist.id,
          name: 'Wave B',
          scheduledStartTime: new Date(+s.race.eventDate! + 60000),
        },
      });
      const move = (id: string, wave: string, bib: string) =>
        s.http
          .put(s.base + '/organizer/registrations/' + id + '/change-bib')
          .set('Authorization', s.auth)
          .send({
            soBibMoi: bib,
            maWaveMoi: wave,
            lyDoThayDoi: 'Chuyển wave theo danh sách',
          })
          .expect(200);
      await move(b, waveB.id, '11');
      const refused = (bib: string, wave: string) =>
        s.http
          .put(s.base + '/organizer/registrations/' + b + '/change-bib')
          .set('Authorization', s.auth)
          .send({ soBibMoi: bib, maWaveMoi: wave, lyDoThayDoi: 'Đổi tại quầy' })
          .expect(409);
      expect((await refused('OUT-1', waveB.id)).body.code).toBe(
        'BIB_OUT_OF_RANGE',
      );
      expect((await refused('15', s.wave.id)).body.code).toBe(
        'WAVE_MUST_BE_LATER',
      );
      await s.ready(s.start);
      await s.ready(s.finish);
      await s.gun().expect(200);
      const gun = Date.now() - 120000;
      await s.adjust(gun).expect(200);
      await s.live(s.start, randomUUID(), chipA, gun + 1000).expect(200);
      await s.live(s.finish, randomUUID(), chipA, gun + 60000).expect(200);
      if (evidence) {
        expect(
          (await s.live(s.start, randomUUID(), chipB, gun + 2000).expect(200))
            .body.code,
        ).toBe('RAW_EVIDENCE_ONLY');
        expect(await s.result(b)).toMatchObject({
          competitionStatus: 'NEEDS_VERIFICATION',
          timingEvidence: { flags: ['WAVE_PARTICIPATION_UNCONFIRMED'] },
        });
        expect(
          await s.prisma.checkpointScan.count({ where: { chipId: chipB } }),
        ).toBe(0);
      }
      expect((await s.close().expect(409)).body).toMatchObject({
        code: 'DISTANCE_HAS_WAITING_WAVES',
        pendingWaves: [{ maWave: waveB.id, tenWave: 'Wave B' }],
      });
      expect(
        (
          await s.prisma.raceDistance.findUniqueOrThrow({
            where: { id: s.dist.id },
          })
        ).timingClosedAt,
      ).toBeNull();
      const cancel = {
        action: 'CANCEL_WAVE',
        maWave: waveB.id,
        lyDoHuy: 'BTC ngừng wave vì thời tiết',
      };
      await s
        .close()
        .send({ ...cancel, lyDoHuy: ' ' })
        .expect(400);
      await s
        .close()
        .send({ ...cancel, maWave: s.wave.id })
        .expect(409);
      await s.close().set('Authorization', s.other).send(cancel).expect(404);
      expect(
        (await s.close().send(cancel).expect(200)).body.soDonAnhHuong,
      ).toBe(1);
      expect(
        (await s.close().send(cancel).expect(200)).body.alreadyCanceled,
      ).toBe(true);
      const audits = await s.prisma.auditLog.findMany({
        where: { action: 'CANCEL_WAVE', entityId: waveB.id },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        actorUserId: s.a.user.id,
        reason: cancel.lyDoHuy,
        afterData: { affectedRegistrations: [{ maDangKy: b, soBIB: '11' }] },
      });
      await s.close().expect(200);
      expect(await s.result(a)).toMatchObject({
        competitionStatus: 'FINISHED',
        genderRank: 1,
      });
      expect(await s.result(b)).toMatchObject({
        competitionStatus: evidence ? 'NEEDS_VERIFICATION' : 'WAVE_CANCELED',
        genderRank: null,
        ageGroupRank: null,
      });
      const stats = await s.http
        .get(s.operator + '/races/' + s.race.id + '/statistics')
        .set('Authorization', s.auth)
        .expect(200);
      expect(stats.body.totals).toMatchObject({
        started: 1,
        finished: 1,
        dns: 0,
        waveCanceled: evidence ? 0 : 1,
        needsVerification: evidence ? 1 : 0,
      });
      const board = await s.prisma.leaderboardVersion.findFirstOrThrow({
        where: { distanceId: s.dist.id },
      });
      const verify = s.http
        .post(s.operator + '/result-boards/' + board.id + '/verify')
        .set('Authorization', s.auth);
      if (evidence) {
        expect((await verify.expect(409)).body.code).toBe(
          'UNRESOLVED_ANOMALIES_REMAIN',
        );
        const resolve = (result: string) =>
          s.http
            .put(s.operator + '/results/' + result + '/resolve-anomaly')
            .set('Authorization', s.auth)
            .send({
              action: 'CONFIRM_WAVE_CANCELED',
              lyDo: 'Đã đối chiếu phiếu trạm và BIB, VĐV không xuất phát.',
            });
        await resolve((await s.result(a)).id).expect(409);
        await s.prisma.athleteResult.update({
          where: { id: (await s.result(b)).id },
          data: {
            waveIdSnapshot: s.wave.id,
            gunStartTimeSnapshot: new Date(gun),
          },
        });
        const canceledId = (await s.result(b)).id;
        await resolve(canceledId).expect(200);
        // Simulate legacy timing surviving a manual cancellation.
        await s.prisma.athleteResult.update({
          where: { id: canceledId },
          data: { chipTimeMs: 69000n, chipTimeSeconds: 69 },
        });
        const verifyAgain = () =>
          s.http
            .post(s.operator + '/result-boards/' + board.id + '/verify')
            .set('Authorization', s.auth);
        expect((await verifyAgain().expect(409)).body.code).toBe(
          'CANCELED_WAVE_SNAPSHOT_MISMATCH',
        );
        await s.prisma.leaderboardVersion.update({
          where: { id: board.id },
          data: { status: 'VERIFIED' },
        });
        const finalize = await s.http
          .post(s.base + '/organizer/result-boards/' + board.id + '/finalize')
          .set('Authorization', s.auth)
          .send({})
          .expect(409);
        expect(finalize.body.code).toBe('CANCELED_WAVE_SNAPSHOT_MISMATCH');
        await s.prisma.athleteResult.update({
          where: { id: canceledId },
          data: {
            gunStartTimeSnapshot: new Date(gun),
            chipTimeMs: null,
            chipTimeSeconds: null,
          },
        });
        for (const [p, offset] of [
          [s.start, 3000],
          [s.finish, 72000],
        ] as const) {
          await s.prisma.checkpointScan.create({
            data: {
              checkpointId: p.id,
              chipId: chipB,
              scanCode: randomUUID(),
              rawTimestamp: new Date(gun + offset),
            },
          });
        }
        await s.http
          .post(s.operator + '/distances/' + s.dist.id + '/recalculate')
          .set('Authorization', s.auth)
          .expect(200);
        expect(await s.result(b)).toMatchObject({
          competitionStatus: 'NEEDS_VERIFICATION',
          statusConfirmedById: null,
          chipTimeMs: null,
          chipTimeSeconds: null,
          gunTimeSeconds: null,
          gunTimeMs: null,
          genderRank: null,
          ageGroupRank: null,
        });
        await verifyAgain().expect(409);
        expect(
          await s.prisma.checkpointScan.count({ where: { chipId: chipB } }),
        ).toBe(2);
        await resolve(canceledId).expect(200);
        expect(await s.result(b)).toMatchObject({
          waveIdSnapshot: waveB.id,
          gunStartTimeSnapshot: null,
        });
        expect(await s.result(b)).toMatchObject({
          competitionStatus: 'WAVE_CANCELED',
          statusConfirmedById: s.a.user.id,
        });
        await s.http
          .post(s.operator + '/result-boards/' + board.id + '/verify')
          .set('Authorization', s.auth)
          .expect(200);
      } else await verify.expect(200);
      const path = s.base + '/organizer/result-boards/' + board.id;
      await s.http
        .post(path + '/finalize')
        .set('Authorization', s.auth)
        .send({ chotBatChap: true, lyDoChotBatChap: 'Đã đối soát các trạm' })
        .expect(200);
      await s.http
        .post(path + '/publish')
        .set('Authorization', s.auth)
        .expect(200);
      expect(
        (await s.live(s.start, randomUUID(), chipB, gun + 1000).expect(409))
          .body.code,
      ).toBe('RESULT_BOARD_LOCKED_USE_CORRECTION');
      expect(await s.result(b)).toMatchObject({
        competitionStatus: 'WAVE_CANCELED',
      });
    },
    40000,
  );
  it('UC07 serves the nine OpenAPI operations and scopes console and station staff separately', async () => {
    const s = await fixture(),
      doc = (await s.http.get('/docs-json').expect(200)).body;
    const ops = Object.values(
      doc.paths as Record<
        string,
        Record<string, { tags?: string[]; summary: string }>
      >,
    )
      .flatMap(Object.values)
      .filter((op) => op.tags?.includes('Điều hành & RFID'));
    expect(
      ops
        .map((op) => op.summary.split(' ')[0])
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([
      ...Array.from({ length: 9 }, (_, i) => 'API-' + (i + 56)),
      'API-92',
      'API-93',
      'API-94',
      'API-95',
    ]);
    expect(doc.components.securitySchemes.stationKey.name).toBe(
      'X-Station-Api-Key',
    );
    await s.prisma.raceStaff.create({
      data: {
        id: s.b.user.id,
        title: 'FIELD_STAFF',
        fieldStaff: { create: {} },
      },
    });
    await s.prisma.staffAssignment.create({
      data: {
        staffId: s.b.user.id,
        raceId: s.race.id,
        grantedRights: [],
        dutyType: 'CHECKPOINT_STATION',
        checkpointAssignments: { create: { checkpointId: s.start.id } },
      },
    });
    const fields = {
      maDauDoc: 'R',
      isReady: true,
      pendingBufferCount: 0,
      lastCapturedSeq: 1,
      lastAckedSeq: 0,
      t1ClientSendTime: new Date().toISOString(),
    };
    const beat = (id: string) =>
      s.http
        .post(s.rfid + '/stations/' + id + '/heartbeat')
        .set('Authorization', s.other)
        .send(fields);
    await beat(s.start.id).expect(200);
    await beat(s.finish.id).expect(403);
    await s.dashboard(s.other).expect(404);
    await s.prisma.raceStaff.create({
      data: {
        id: s.a.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
      },
    });
    const race = await s.prisma.race.create({
      data: { name: 'Second race', organizer: { create: { id: s.b.user.id } } },
    });
    await s.prisma.staffAssignment.create({
      data: {
        staffId: s.a.user.id,
        raceId: race.id,
        grantedRights: ['VIEW_PROVISIONAL_RESULTS'],
      },
    });
    const path = s.operator + '/races/' + race.id + '/dashboard';
    await s.http.get(path).set('Authorization', s.auth).expect(200);
    await s.prisma.staffAssignment.update({
      where: { staffId_raceId: { staffId: s.a.user.id, raceId: race.id } },
      data: { grantedRights: [] },
    });
    await s.http.get(path).set('Authorization', s.auth).expect(404);
  }, 30000);
  it('UC08 ranks finishers across waves on rounded gun and chip seconds separately', async () => {
    const s = await fixture(),
      a = await s.register(s.auth, 'RANK-A'),
      b = await s.register(s.other, 'RANK-B');
    const wave2 = await s.prisma.startWave.create({
      data: {
        distanceId: s.dist.id,
        name: 'Wave B',
        scheduledStartTime: new Date(+s.race.eventDate! + 60000),
      },
    });
    await s.http
      .put(s.base + '/organizer/registrations/' + b + '/change-bib')
      .set('Authorization', s.auth)
      .send({ soBibMoi: '12', maWaveMoi: wave2.id, lyDoThayDoi: 'Chia wave' })
      .expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const at = new Date(Date.now() + 20 * 60000).toISOString();
    const move = (body: object, token = s.auth) =>
      s.http
        .put(s.base + '/organizer/waves/' + wave2.id)
        .set('Authorization', token)
        .send(body);
    const delay = { gioDuKien: at, lyDo: 'Trạm đích yêu cầu dời lịch' };
    const firstGun = (
      await s.prisma.startWave.findUniqueOrThrow({ where: { id: s.wave.id } })
    ).gunStartTime;
    await move(delay, s.other).expect(404);
    await move({ gioDuKien: at }).expect(400);
    await move({ ...delay, tenWave: 'Tên khác' }).expect(409);
    await move(delay).expect(200);
    await move(delay).expect(200);
    const audits = await s.prisma.auditLog.findMany({
      where: { entityId: wave2.id, action: 'RESCHEDULE_WAVE' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: s.a.user.id,
      reason: delay.lyDo,
      beforeData: { gioDuKien: wave2.scheduledStartTime!.toISOString() },
      afterData: { gioDuKien: at },
    });
    expect(
      (await s.prisma.startWave.findUniqueOrThrow({ where: { id: s.wave.id } }))
        .gunStartTime,
    ).toEqual(firstGun);
    const jobs = await s.prisma.outboxJob.findMany({
      where: { payload: { path: ['channel'], equals: 'RACE_ANNOUNCEMENT' } },
    });
    expect(jobs.map((j) => j.payload)).toEqual([
      expect.objectContaining({ userIds: [s.b.user.id] }),
    ]);
    await s.http
      .post(s.operator + '/waves/' + wave2.id + '/gun-start')
      .set('Authorization', s.auth)
      .set('Idempotency-Key', randomUUID())
      .send({ expectedWaveStatus: 'WAITING' })
      .expect(200);
    await move(delay).expect(409);
    const ga = Date.now() - 80000,
      gb = ga + 10000,
      adjustB = (ms: number) =>
        s.http
          .put(s.operator + '/waves/' + wave2.id + '/adjust-gun-start')
          .set('Authorization', s.auth)
          .send({
            gunStartTimeMoi: new Date(ms).toISOString(),
            lyDoHieuChinh: 'Đối chiếu giờ',
          });
    await s.adjust(ga).expect(200);
    await adjustB(gb).expect(200);
    await s.live(s.start, 'rank-as', 'RANK-A', ga + 1000).expect(200);
    await s.live(s.finish, 'rank-af', 'RANK-A', ga + 30100).expect(200);
    await s.live(s.start, 'rank-bs', 'RANK-B', gb + 6000).expect(200);
    await s.live(s.finish, 'rank-bf', 'RANK-B', gb + 30500).expect(200);
    expect(await s.result(a)).toMatchObject({ genderRank: 1, ageGroupRank: 2 });
    expect(await s.result(b)).toMatchObject({ genderRank: 1, ageGroupRank: 1 });
    const finisher = await s.result(b);
    await s.http
      .put(s.operator + '/results/' + finisher.id + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({ action: 'CONFIRM_FINISHED', lyDo: 'Đã kiểm tra lượt qua trạm' })
      .expect(200);
    await adjustB(gb - 10000).expect(200);
    expect(await s.result(b)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 41,
      chipTimeSeconds: 25,
      genderRank: 2,
      ageGroupRank: 1,
      statusConfirmedById: s.a.user.id,
    });
    expect(await s.result(a)).toMatchObject({
      gunTimeSeconds: 31,
      chipTimeSeconds: 30,
      genderRank: 1,
      ageGroupRank: 2,
    });
  }, 30000);
  it('03: raw-only evidence is visible to the reviewer and prevents a DNS proposal', async () => {
    const s = await fixture();
    const id = await s.register(s.auth, 'RAW-ONLY');
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    await s.prisma.rawChipRead.create({
      data: {
        chipId: 'RAW-ONLY',
        checkpointId: s.start.id,
        readerId: 'R',
        scanCode: 'disputed-read',
        deviceTimestamp: new Date(),
      },
    });
    await s.close().expect(200);
    const queue = await s.http
      .get(s.operator + '/distances/' + s.dist.id + '/anomalies')
      .set('Authorization', s.auth)
      .query({ flagType: 'UNRESOLVED_READS' })
      .expect(200);
    expect(queue.body.items).toMatchObject([
      { maDangKy: id, ttThiDau: 'NEEDS_VERIFICATION' },
    ]);
    const logs = await s.http
      .get(s.operator + '/registrations/' + id + '/read-logs')
      .set('Authorization', s.auth)
      .expect(200);
    expect(logs.body.luotDocGoc).toMatchObject([{ scanCode: 'disputed-read' }]);
    expect(logs.body.mocQuaTram).toEqual([]);
  }, 30000);
  it('08: public BIB progress requires owner opt-in and stops at the first missing mandatory passage', async () => {
    const s = await fixture(),
      chip = 'TRACK-PRIVATE-CHIP',
      reg = await s.register(s.other, chip);
    const bib = (
      await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id: reg } })
    ).bibNumber!;
    const track = (value = bib) =>
      s.http
        .get(s.base + '/public/races/' + s.race.id + '/leaderboard')
        .query({ soBIB: value });
    const settings = s.base + '/organizer/races/' + s.race.id;
    const toggle = (value: unknown, token = s.auth) =>
      s.http
        .put(settings)
        .set('Authorization', token)
        .send({ choPhepTheoDoiTrucTiep: value });
    const disabled = (await track().expect(200)).body;
    expect(disabled.trangThai).toBe('CHUA_MO');
    expect((await track('KhongTonTai').expect(200)).body).toEqual(disabled);
    await toggle(true, s.other).expect(404);
    await toggle('true').expect(400);
    await toggle(null).expect(400);
    await s.http
      .put(settings)
      .set('Authorization', s.auth)
      .send({ choPhepTheoDoiTrucTiep: true, tenGiai: 'incomplete' })
      .expect(400);
    await toggle(true).expect(200);
    await toggle(true).expect(200);
    expect(
      await s.prisma.auditLog.count({
        where: { action: 'CHANGE_LIVE_TRACKING', entityId: s.race.id },
      }),
    ).toBe(1);
    expect((await track().expect(200)).body).toEqual(disabled);
    await s.prisma.checkpoint.update({
      where: { id: s.finish.id },
      data: { sequenceOrder: 4 },
    });
    const points = [];
    for (const seq of [1, 2, 3]) {
      const key = randomUUID();
      const cp = await s.prisma.checkpoint.create({
        data: {
          distanceId: s.dist.id,
          name: 'CP' + seq,
          sequenceOrder: seq,
          checkpointType: 'CP',
          isMandatory: seq !== 2,
          cumulativeDistanceKm: seq,
          credential: {
            create: { keyHash: createHash('sha256').update(key).digest('hex') },
          },
        },
      });
      points.push({ ...cp, key });
    }
    const [cp1, , cp3] = points;
    for (const cp of [s.start, ...points, s.finish]) await s.ready(cp);
    await s.gun().expect(200);
    const gun = Date.now() - 120000;
    await s.adjust(gun).expect(200);
    await s.live(s.start, 'track-start', chip, gun + 1000).expect(200);
    await s.live(cp3, 'track-cp3', chip, gun + 61000).expect(200);
    const gap = await track().expect(200);
    expect(gap.headers['cache-control']).toContain('no-store');
    expect(gap.body).toMatchObject({
      trangThai: 'TAM_THOI',
      soBIB: bib,
      choXacMinh: true,
      daQuaKm: 0,
      pace: null,
    });
    expect(
      gap.body.mocQuaTram.map((p: { maTram: string }) => p.maTram),
    ).toEqual([s.start.id]);
    await s.live(cp1, 'track-cp1', chip, gun + 21000).expect(200);
    const progress = (await track().expect(200)).body;
    expect(progress).toMatchObject({
      daQuaKm: 3,
      choXacMinh: false,
      chipTimeRoundedSec: 60,
      gunTimeRoundedSec: 61,
      pace: '0:20 /km',
    });
    expect(
      progress.mocQuaTram.map((p: { maTram: string }) => p.maTram),
    ).toEqual([s.start.id, cp1.id, cp3.id]);
    expect(Object.keys(progress).sort()).toEqual(
      [
        'trangThai',
        'maGiai',
        'maCuLy',
        'cuLy',
        'chieuDaiKm',
        'soBIB',
        'hoTen',
        'daQuaKm',
        'mocQuaTram',
        'choXacMinh',
        'chipTimeRoundedSec',
        'gunTimeRoundedSec',
        'pace',
      ].sort(),
    );
    expect(Object.keys(progress.mocQuaTram[0]).sort()).toEqual(
      ['maTram', 'tenTram', 'thuTu', 'loaiTram', 'km', 'quaLuc'].sort(),
    );
    await s.live(cp1, 'track-cp1-disputed', chip, gun + 41000).expect(200);
    const disputed = (await track().expect(200)).body;
    expect(disputed.choXacMinh).toBe(true);
    expect(
      disputed.mocQuaTram.map((p: { maTram: string }) => p.maTram),
    ).toEqual([s.start.id]);
    await toggle(false).expect(200);
    expect((await track().expect(200)).body).toEqual(disabled);
    expect((await track('KhongTonTai').expect(200)).body).toEqual(disabled);
    await s.http
      .get(s.base + '/public/races/' + s.race.id + '/leaderboard')
      .expect(400);
  }, 40000);
  it('07: the last outstanding distance must finish or be explicitly canceled', async () => {
    const s = await fixture();
    const second = await s.prisma.raceDistance.create({
      data: {
        raceId: s.race.id,
        name: '10K',
        distanceKm: 10,
        entryFee: 0,
        startWaves: { create: { name: 'W2' } },
      },
    });
    const cancel = (id: string, body: object, token = s.auth) =>
      s.http
        .post(s.operator + '/distances/' + id + '/close')
        .set('Authorization', token)
        .send(body);
    const body = { action: 'CANCEL', lyDoHuy: 'Đường 10K bị ngập' };
    const list = (status: string) =>
      s.http.get(s.base + '/public/races').query({ status });
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    await cancel(s.dist.id, body).expect(409);
    await s.close().expect(200);
    expect((await list('RUNNING').expect(200)).body.total).toBe(1);
    expect((await list('FINISHED').expect(200)).body.total).toBe(0);
    await cancel(second.id, { action: 'CANCEL', lyDoHuy: ' ' }).expect(400);
    await cancel(second.id, { action: 'CANCEL' }).expect(400);
    await cancel(second.id, body, s.other).expect(404);
    expect(
      (await cancel(second.id, body).expect(200)).body.alreadyCanceled,
    ).toBe(false);
    expect(
      (await cancel(second.id, body).expect(200)).body.alreadyCanceled,
    ).toBe(true);
    expect((await s.close().expect(200)).body.alreadyClosed).toBe(true);
    expect((await list('FINISHED').expect(200)).body.total).toBe(1);
    expect(
      (
        await s.prisma.raceDistance.findUniqueOrThrow({
          where: { id: s.dist.id },
        })
      ).firstPublishedAt,
    ).toBeNull();
    expect(
      await s.prisma.leaderboardVersion.count({
        where: { distanceId: second.id },
      }),
    ).toBe(0);
    expect(
      await s.prisma.auditLog.findMany({
        where: { action: 'CANCEL_DISTANCE' },
      }),
    ).toMatchObject([
      { entityId: second.id, reason: body.lyDoHuy, actorUserId: s.a.user.id },
    ]);
    expect(
      await s.prisma.auditLog.count({ where: { action: 'COMPLETE_RACE' } }),
    ).toBe(1);
  }, 30000);
  it('07: when every distance is canceled the public race is CANCELLED', async () => {
    const s = await fixture();
    await s
      .close()
      .send({ action: 'CANCEL', lyDoHuy: 'Thời tiết nguy hiểm' })
      .expect(200);
    expect(
      (
        await s.http
          .get(s.base + '/public/races')
          .query({ status: 'CANCELLED' })
          .expect(200)
      ).body.total,
    ).toBe(1);
    expect(
      (
        await s.http
          .get(s.base + '/public/races')
          .query({ status: 'FINISHED' })
          .expect(200)
      ).body.total,
    ).toBe(0);
    await s.http.get(s.base + '/public/races/' + s.race.id).expect(200);
    await s.http
      .post(s.base + '/registrations')
      .set('Authorization', s.auth)
      .set('Idempotency-Key', randomUUID())
      .send(s.fields)
      .expect(409);
    expect(
      await s.prisma.registrationOrder.count({ where: { raceId: s.race.id } }),
    ).toBe(0);
    await s.gun().expect(409);
  }, 30000);
  it('07: simultaneous closures finish a two-distance race exactly once', async () => {
    const s = await fixture();
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const second = await s.prisma.raceDistance.create({
      data: {
        raceId: s.race.id,
        name: '10K',
        distanceKm: 10,
        entryFee: 0,
        startWaves: { create: { gunStartTime: new Date(), status: 'RUNNING' } },
      },
    });
    const responses = await Promise.all([
      s.close(),
      s.http
        .post(s.operator + '/distances/' + second.id + '/close')
        .set('Authorization', s.auth),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(
      (await s.prisma.race.findUniqueOrThrow({ where: { id: s.race.id } }))
        .status,
    ).toBe('COMPLETED');
    expect(
      await s.prisma.auditLog.count({ where: { action: 'COMPLETE_RACE' } }),
    ).toBe(1);
  }, 30000);
  it('UC07 56–59: scoped dashboard, TTL, measured drift and one timestamp for concurrent retries', async () => {
    const s = await fixture();
    await s.dashboard(s.other).expect(404);
    await s.gun(randomUUID(), s.other).expect(404);
    expect((await s.gun().expect(409)).body.code).toBe(
      'STATIONS_NOT_READY_FOR_START',
    );
    await s.ready(s.start);
    await s.ready(s.finish, 2501);
    expect((await s.gun().expect(409)).body.code).toBe(
      'STATION_CLOCK_OUT_OF_SYNC',
    );
    await s.ready(s.finish, 500);
    await s.prisma.stationHeartbeat.updateMany({
      where: { checkpointId: s.start.id },
      data: { receivedAt: new Date(Date.now() - 61000) },
    });
    expect((await s.gun().expect(409)).body.code).toBe(
      'STATIONS_NOT_READY_FOR_START',
    );
    await s.ready(s.start, 2000);
    const key = randomUUID(),
      replies = await Promise.all([s.gun(key), s.gun(key)]);
    expect(replies.map((r) => r.status)).toEqual([200, 200]);
    expect(replies.filter((r) => r.body.alreadyStarted)).toHaveLength(1);
    expect(replies[0].body.gunStartTime).toBe(replies[1].body.gunStartTime);
    expect((await s.dashboard().expect(200)).body.cuLy[0].waves[0].status).toBe(
      'RUNNING',
    );
    expect(
      await s.prisma.auditLog.count({ where: { action: 'GUN_START' } }),
    ).toBe(1);
  }, 30000);
  it('UC08 60–64: races, replay, debounce, mixed offline rows, import audit, close and late recoverable evidence', async () => {
    const s = await fixture(),
      a = await s.register(s.auth, 'CHIP-T-A'),
      b = await s.register(s.other, 'CHIP-T-B');
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const gun = Date.now() - 60000;
    await s.adjust(gun).expect(200);
    await s
      .live(s.finish, 'live1', 'CHIP-T-A', gun + 30100, s.start.key)
      .expect(403);
    const read = () => s.live(s.finish, 'live1', 'CHIP-T-A', gun + 30100);
    await read().expect(200);
    expect((await read().expect(200)).body.status).toBe('DUPLICATE');
    expect(
      (await s.live(s.finish, 'live1', 'CHIP-T-A', gun + 30101).expect(409))
        .body.code,
    ).toBe('CONFLICT_PAYLOAD');
    expect(
      (await s.live(s.finish, 'bounce', 'CHIP-T-A', gun + 30200).expect(200))
        .body.code,
    ).toBe('DEBOUNCED');
    const note = {
      maTram: s.start.id,
      soBibQuanSat: '1',
      thoiDiemQuanSat: new Date().toISOString(),
      loaiGhiChu: 'CHIP_FAILURE',
      ghiChu: 'Không hiện tín hiệu',
    };
    await s.http
      .post(s.rfid + '/station-backup-note')
      .set('Authorization', s.other)
      .send(note)
      .expect(403);
    await s.http
      .post(s.rfid + '/station-backup-note')
      .set('Authorization', s.auth)
      .send(note)
      .expect(201);
    expect((await s.close().expect(200)).body.phanLoai).toEqual({
      NEEDS_VERIFICATION: 1,
      PROPOSED_DNS: 1,
    });
    expect((await s.result(a)).timingEvidence).toMatchObject({
      flags: ['MISSING_START'],
    });
    expect((await s.result(b)).competitionStatus).toBe('DNS_PROPOSED');
    const dns = () =>
      s.http
        .get(s.operator + '/distances/' + s.dist.id + '/anomalies')
        .set('Authorization', s.auth)
        .query({ ttThiDau: 'PROPOSED_DNS', flagType: 'NO_READS_ON_COURSE' });
    const queue = (await dns().expect(200)).body;
    expect(queue.total).toBe(1);
    expect(queue.items[0].maDangKy).toBe(b);
    expect(queue.tramChuaDongBo).toContain(s.finish.id);
    const buffered = {
      maLuotDoc: 'offline1',
      maChip: 'CHIP-T-A',
      timestampGoc: new Date(gun + 1000).toISOString(),
      seqNo: 5,
      nguonDongBo: 'OFFLINE_BUFFER',
    };
    const sync = (reads: unknown[]) =>
      s.http
        .post(s.rfid + '/reads/batch-sync')
        .set('X-Station-Api-Key', s.start.key)
        .send({ maTram: s.start.id, maDauDoc: 'R', reads });
    expect(
      (
        await sync([
          buffered,
          buffered,
          { ...buffered, maChip: 'CHIP-T-B' },
          null,
        ]).expect(200)
      ).body.items.map((i: { status: string }) => i.status),
    ).toEqual(['ACCEPTED', 'DUPLICATE', 'CONFLICT_PAYLOAD', 'REJECTED']);
    expect(await s.result(a)).toMatchObject({
      competitionStatus: 'FINISHED',
      genderRank: 1,
      ageGroupRank: 1,
      gunTimeSeconds: 31,
      chipTimeSeconds: 30,
    });
    const csv =
      'maLuotDoc,maChip,timestampGoc,seqNo\r\nstart-b,CHIP-T-B,' +
      new Date(gun + 2000).toISOString() +
      ',6';
    const file = (token: string) =>
      s.http
        .post(s.operator + '/rfid/import-backup-file')
        .set('Authorization', token)
        .field('maTram', s.start.id)
        .field('maDauDoc', 'R')
        .field('lyDoImport', 'Khôi phục thẻ nhớ')
        .attach('fileLuotDoc', Buffer.from(csv), 'backup.csv');
    await file(s.other).expect(404);
    expect((await file(s.auth).expect(200)).body.items[0].status).toBe(
      'ACCEPTED',
    );
    expect((await file(s.auth).expect(200)).body.items[0].status).toBe(
      'DUPLICATE',
    );
    expect((await s.result(b)).competitionStatus).toBe('DNF_PROPOSED');
    expect((await dns().expect(200)).body.total).toBe(0);
    const hb = await s.ready(s.start);
    expect((await dns().expect(200)).body.tramChuaDongBo).not.toContain(
      s.start.id,
    );
    expect(hb.allDataSynced).toBe(true);
    expect(
      (await s.dashboard().expect(200)).body.cuLy[0].tram[0].soVDVQuaTram,
    ).toBe(2);
    const board = await s.prisma.leaderboardVersion.findFirstOrThrow({
      where: { distanceId: s.dist.id },
    });
    await s.prisma.leaderboardVersion.update({
      where: { id: board.id },
      data: { status: 'VERIFIED' },
    });
    await s.adjust(gun - 1000).expect(200);
    expect((await s.result(a)).gunTimeSeconds).toBe(32);
    expect(
      (
        await s.prisma.leaderboardVersion.findUniqueOrThrow({
          where: { id: board.id },
        })
      ).status,
    ).toBe('PROVISIONAL');
    const manual = await s.result(b);
    await s.prisma.athleteResult.update({
      where: { id: manual.id },
      data: { competitionStatus: 'DNS', statusConfirmedById: s.a.user.id },
    });
    await s.adjust(gun - 2000).expect(200);
    expect((await s.result(b)).competitionStatus).toBe('DNS');
    await s.prisma.leaderboardVersion.update({
      where: { id: board.id },
      data: { status: 'VERIFIED' },
    });
    await s.prisma.leaderboardVersion.update({
      where: { id: board.id },
      data: { status: 'FINAL' },
    });
    const snapshot = await s.result(b);
    const late = () =>
      s.live(s.start, 'late-after-final', 'CHIP-T-B', gun + 2500);
    for (let i = 0; i < 2; i++)
      expect((await late().expect(409)).body.code).toBe(
        'RESULT_BOARD_LOCKED_USE_CORRECTION',
      );
    const logs = (
      await s.http
        .get(s.operator + '/registrations/' + b + '/read-logs')
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(
      logs.luotDocGoc.filter(
        (r: { scanCode: string }) => r.scanCode === 'late-after-final',
      ),
    ).toHaveLength(1);
    expect(
      logs.auditLog.filter(
        (r: { action: string }) => r.action === 'LATE_READ_REQUIRES_CORRECTION',
      ),
    ).toHaveLength(1);
    expect(logs.mocQuaTram[0].rawTimestamp).toBe(
      new Date(gun + 2000).toISOString(),
    );
    expect(await s.result(b)).toEqual(snapshot);
    expect((await s.adjust(gun).expect(409)).body.code).toBe(
      'RESULT_BOARD_LOCKED_USE_CORRECTION',
    );
  }, 30000);
}
