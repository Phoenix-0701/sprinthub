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
  async function mixedStations() {
    const s = await timingFixture(setup)();
    const chip = 'BRIDGE-' + s.race.id;
    await s.register(s.other, chip);
    await s.prisma.checkpoint.update({
      where: { id: s.start.id },
      data: { bridgeReaderId: 'R' },
    });
    let previous = {};
    const beat = async (seq: number, closedAt?: string) => {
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
              clockRunning: true,
              timeSource: 'MANUAL',
              clockBasis: 'CALENDAR',
              offsetMs: 0,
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
    return { s, chip, gun, beat, live, batch, read };
  }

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
