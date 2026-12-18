// Opt-in integration check. Build first and set SPRINTHUB_TEST_PG_BIN to a
// PostgreSQL bin directory. No application connection string is ever used.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { strict as assert } from 'node:assert';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  existsSync,
  realpathSync,
  writeFileSync,
  unlinkSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { CorrectionsService } from '../dist/results/corrections.service.js';
import { ReadsService } from '../dist/timing/reads.service.js';
import { OperatorService } from '../dist/timing/operator.service.js';
import { recordHeartbeat } from '../dist/timing/heartbeat.js';
import { transact } from '../dist/registrations/transactions.js';
import { CourseService } from '../dist/configuration/course.service.js';
import { RegistrationService } from '../dist/registrations/registration.service.js';
import { OrderManagement } from '../dist/operations/order-management.service.js';
import { InvitationsService } from '../dist/auth/invitations.service.js';
import { PersonnelService } from '../dist/configuration/personnel.service.js';
import { AuthService } from '../dist/auth/auth.service.js';
import { tokenHash } from '../dist/auth/token.service.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const bin = process.env.SPRINTHUB_TEST_PG_BIN;
if (!bin)
  throw new Error('Set SPRINTHUB_TEST_PG_BIN to the PostgreSQL bin directory.');
const host = '127.0.0.1';
const temp = realpathSync(tmpdir());
const dir = mkdtempSync(join(temp, 'sprinthub-transaction-test-'));
const data = join(dir, 'pgdata'),
  pw = join(dir, 'password');
const secret = randomBytes(30).toString('hex');
const windows = process.platform === 'win32';

function pg(name, args) {
  const exec = join(bin, name + (windows ? '.exe' : ''));
  const result = spawnSync(exec, args, {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 40000,
    stdio: name === 'pg_ctl' ? 'ignore' : 'pipe',
    env: {
      SystemRoot: process.env.SystemRoot,
      COMSPEC: process.env.COMSPEC,
      LANG: 'C',
      PATH: windows
        ? bin + ';' + process.env.SystemRoot + '\\System32'
        : process.env.PATH,
      USERPROFILE: process.env.USERPROFILE,
      TEMP: dir,
      TMP: dir,
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(name + ' failed: ' + (result.stderr || result.status));
}

async function localPostgres() {
  const reserve = createServer();
  reserve.listen(0, host);
  await once(reserve, 'listening');
  const port = reserve.address().port;
  reserve.close();
  await once(reserve, 'close');
  writeFileSync(pw, secret + '\n', { mode: 0o600 });
  pg('initdb', [
    '-D',
    data,
    '-U',
    'testlocal',
    '--pwfile=' + pw,
    '-A',
    'scram-sha-256',
    '--locale=C',
    '-E',
    'UTF8',
    '--no-sync',
  ]);
  unlinkSync(pw);
  pg('pg_ctl', [
    '-D',
    data,
    '-l',
    join(dir, 'database.log'),
    '-o',
    '-h ' +
      host +
      ' -p ' +
      port +
      ' -c timezone=UTC -c deadlock_timeout=300ms -c statement_timeout=12000',
    '-w',
    '-t',
    '20',
    'start',
  ]);
  const url =
    'postgresql://testlocal:' +
    secret +
    '@' +
    host +
    ':' +
    port +
    '/postgres?sslmode=disable&connection_limit=8';
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/prisma/build/index.js',
      'migrate',
      'deploy',
      '--schema',
      'prisma/schema.prisma',
    ],
    {
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(result.stderr.replaceAll(secret, '***'));
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const [pgInfo] =
      await db.$queryRaw`SELECT current_setting('server_version') AS version, count(*)::int AS migrations FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`;
    console.log('Local PostgreSQL', pgInfo);
    await runChecks(db);
  } finally {
    await db.$disconnect();
  }
}

const expiresAt = () => new Date(Date.now() + 3600000);
async function runner(db) {
  const user = await db.user.create({
    data: {
      email: randomUUID() + '@race.invalid',
      fullName: 'Runner',
      gender: 'MALE',
      dateOfBirth: new Date('1998-08-20'),
      accountStatus: 'ACTIVE',
      emailVerifiedAt: new Date(),
      runner: { create: {} },
      authSessions: { create: { expiresAt: expiresAt() } },
    },
    include: { authSessions: true },
  });
  return {
    ...user,
    identity: { userId: user.id, sessionId: user.authSessions[0].id },
  };
}

async function setup(db, owner, user) {
  const eventDate = new Date(Date.now() + 2 * 86400000);
  const race = await db.race.create({
    data: {
      name: randomUUID(),
      organizerId: owner,
      status: 'APPROVED',
      rulesVersion: '1',
      registrationOpensAt: new Date(Date.now() - 86400000),
      registrationDeadline: new Date(Date.now() + 86400000),
      eventDate,
    },
  });
  const distance = await db.raceDistance.create({
    data: {
      raceId: race.id,
      name: '5K',
      distanceKm: 5,
      entryFee: 0,
      minAge: 12,
      capacity: 20,
      startWaves: { create: { scheduledStartTime: eventDate } },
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
            cumulativeDistanceKm: 5,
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
    include: { startWaves: true },
  });
  const raw = randomUUID();
  const invitation = await db.staffInvitation.create({
    data: {
      raceId: race.id,
      email: user.email,
      role: 'TECHNICAL_SPECIALIST',
      grantedRights: ['HANDLE_COMPLAINTS'],
      invitedByOrganizerId: owner,
      tokenHash: tokenHash(raw),
      expiresAt: expiresAt(),
    },
  });
  const body = {
    coAo: 'M',
    dongYDieuLe: true,
    phienBanDieuLe: '1',
    maCuLy: distance.id,
  };
  return {
    raceId: race.id,
    distanceId: distance.id,
    waveId: distance.startWaves[0].id,
    accept: (client) =>
      new InvitationsService(client).accept(user.identity, raw),
    revoke: (client) =>
      new PersonnelService(client).change(owner, race.id, invitation.id),
    group: (client) =>
      new RegistrationService(client).group(user.id, body, [
        { coAo: 'M', email: user.email },
      ]),
    register: (client, id = user.id) =>
      new RegistrationService(client).create(id, body, randomUUID()),
  };
}

// Pause a real interactive transaction at a known lock, or just before its
// commit. Wait for PostgreSQL itself to confirm contention on connection 2.
async function overlap(db, first, second, afterLock) {
  const held = Promise.withResolvers(),
    release = Promise.withResolvers();
  let paused = false;
  const pause = async () => {
    if (paused) return;
    paused = true;
    held.resolve();
    await release.promise;
  };
  const firstClient = {
    $transaction: (fn, options) =>
      db.$transaction(async (tx) => {
        const guarded = new Proxy(tx, {
          get(t, k) {
            if (k !== '$queryRaw') return t[k];
            return async (query, ...values) => {
              const result = await t.$queryRaw(query, ...values);
              if (afterLock?.test(query.join('?'))) await pause();
              return result;
            };
          },
        });
        const result = await fn(guarded);
        if (!afterLock) await pause();
        return result;
      }, options),
  };
  const left = first(firstClient);
  await Promise.race([
    held.promise,
    left.then(() => {
      throw Error('Expected lock not acquired');
    }),
  ]);
  const both = Promise.allSettled([left, second(db)]);
  let blocked = false;
  try {
    for (let i = 0; i < 160 && !blocked; i++) {
      const [row] =
        await db.$queryRaw`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
       WHERE datname=current_database() AND pid<>pg_backend_pid()
       AND state='active' AND wait_event_type='Lock') AS blocked`;
      blocked = row.blocked;
      if (!blocked) await delay(15);
    }
  } finally {
    release.resolve();
  }
  const [a, b] = await both;
  if (a.status === 'rejected') throw a.reason;
  assert.ok(blocked, 'Missing expected database lock wait');
  if (b.status === 'fulfilled') return { first: a.value, second: b.value };
  if (b.reason.getStatus?.() === 409 && !b.reason.response?.code)
    return { first: a.value, conflict: b.reason.message };
  if (!b.reason.response?.code) throw b.reason;
  return { first: a.value, error: b.reason.response.code };
}
async function runChecks(db) {
  const owner = (await runner(db)).id;
  await db.organizer.create({ data: { id: owner } });
  const user = await runner(db),
    other = await runner(db);
  for (const group of [false, true])
    for (const acceptFirst of [false, true]) {
      const s = await setup(db, owner, user);
      const register = group ? s.group : s.register;
      const attempt = await overlap(
        db,
        ...(acceptFirst ? [s.accept, register] : [register, s.accept]),
      );
      assert.equal(attempt.error, 'CONFLICT_OF_INTEREST_PTCM');
      const count = await db.registrationEntry.count({
        where: { runnerId: user.id, distance: { raceId: s.raceId } },
      });
      const staff = await db.staffAssignment.count({
        where: {
          raceId: s.raceId,
          staffId: user.id,
          permissionStatus: 'ACTIVE',
        },
      });
      assert.deepEqual([count, staff], acceptFirst ? [0, 1] : [1, 0]);
      console.log(
        'K01',
        group ? 'group' : 'individual',
        acceptFirst ? 'accept first' : 'registration first',
        'OK',
      );
    }
  for (const status of ['CANCELED', 'REJECTED']) {
    const s = await setup(db, owner, user);
    const order = await s.register(db);
    await db.registrationOrder.update({
      where: { id: order.maDangKy },
      data: { approvalStatus: status, reservationStatus: 'RELEASED' },
    });
    await s.accept(db);
    assert.equal(
      await db.staffAssignment.count({
        where: {
          raceId: s.raceId,
          staffId: user.id,
          permissionStatus: 'ACTIVE',
        },
      }),
      1,
    );
    console.log('K01 closed order', status, 'OK');
  }
  const input = {
    tenCuLy: '5K',
    chieuDaiKm: 5,
    lePhi: 0,
    sucChua: 20,
    tuoiToiThieu: 12,
  };
  for (const editFirst of [false, true]) {
    const s = await setup(db, owner, user);
    await s.register(db, other.id);
    const shrink = (c) =>
      new CourseService(c).editDistance(owner, s.distanceId, {
        ...input,
        sucChua: 1,
      });
    const result = await overlap(
      db,
      ...(editFirst ? [shrink, s.register] : [s.register, shrink]),
    );
    if (editFirst) assert.equal(result.error, 'DISTANCE_FULL');
    else assert.match(result.conflict, /Sức chứa/);
    const saved = await db.raceDistance.findUniqueOrThrow({
      where: { id: s.distanceId },
    });
    const taken = await db.registrationOrder.count({
      where: { raceId: s.raceId, reservationStatus: 'CONFIRMED' },
    });
    assert.equal(taken, editFirst ? 1 : 2);
    assert.equal(saved.capacity, editFirst ? 1 : 20);

    const b = await setup(db, owner, user);
    const order = await b.register(db);
    const approve = (c) =>
      new OrderManagement(c).approve(owner, order.maDangKy, {
        maWave: b.waveId,
      });
    const range = (c) =>
      new CourseService(c).editDistance(owner, b.distanceId, {
        ...input,
        bibTu: 2,
        bibDen: 100,
      });
    const pair = await overlap(
      db,
      ...(editFirst ? [range, approve] : [approve, range]),
    );
    if (!editFirst) assert.match(pair.conflict, /BIB/);
    const distance = await db.raceDistance.findUniqueOrThrow({
      where: { id: b.distanceId },
    });
    const issued = await db.registrationOrder.findUniqueOrThrow({
      where: { id: order.maDangKy },
    });
    assert.equal(distance.bibStart, editFirst ? 2 : 1);
    assert.equal(Number(issued.bibNumber), distance.bibStart);
    console.log('P0-02a capacity + BIB, edit first', editFirst, 'OK');
  }
  const raceLock = /FROM races WHERE .*FOR UPDATE/i;
  const invitation = await setup(db, owner, other);
  const invite = (c) =>
    new PersonnelService(c, { encrypt: () => ({ channel: 'TEST' }) }).invite(
      owner,
      invitation.raceId,
      { email: user.email, quyenChuyenMon: ['VIEW_PROVISIONAL'] },
    );
  const invited = await overlap(
    db,
    (c) => invitation.register(c, user.id),
    invite,
  );
  assert.equal(invited.error, 'CONFLICT_OF_INTEREST_PTCM');
  assert.equal(
    await db.staffInvitation.count({
      where: { raceId: invitation.raceId, email: user.email },
    }),
    0,
  );
  const fk = await setup(db, owner, user);
  const pending = await fk.register(db);
  const fkResult = await overlap(
    db,
    (c) =>
      new OrderManagement(c).approve(owner, pending.maDangKy, {
        maWave: fk.waveId,
      }),
    (c) => fk.register(c, owner),
    raceLock,
  );
  assert.equal(fkResult.first.ttDuyet, 'APPROVED');
  assert.ok(fkResult.second?.maDangKy);

  const correction = await setup(db, owner, user);
  // Business guards run after locking. Both must reject without a deadlock.
  const pair = await overlap(
    db,
    (c) =>
      new CorrectionsService(c)
        .correct(owner, correction.distanceId, randomUUID(), {
          expectedVersion: 1,
          thayDoi: {
            action: 'UPDATE_GUN_START',
            maWave: correction.waveId,
            gunStartTimeMoi: new Date().toISOString(),
          },
          lyDoHieuChinh: 'test',
        })
        .catch((e) => e.response?.code),
    (c) =>
      new OperatorService(c).gun(owner, correction.waveId, randomUUID(), {
        expectedWaveStatus: 'WAITING',
      }),
    /FROM race_distances WHERE .*FOR UPDATE/,
  );
  assert.equal(pair.first, 'RESULT_BOARD_VERSION_CONFLICT');
  assert.equal(pair.error, 'STATIONS_NOT_READY_FOR_START');

  const course = await setup(db, owner, user);
  await db.race.update({
    where: { id: course.raceId },
    data: { status: 'DRAFT' },
  });
  const cp = (
    await db.checkpoint.findFirstOrThrow({
      where: { distanceId: course.distanceId, checkpointType: 'FINISH' },
    })
  ).id;
  const beat = (c) =>
    transact(c, (tx) =>
      recordHeartbeat(
        tx,
        cp,
        {
          maDauDoc: 'R',
          t1ClientSendTime: new Date().toISOString(),
          lastAckedSeq: 0,
          lastCapturedSeq: 0,
          pendingBufferCount: 0,
          isReady: true,
        },
        new Date(),
        true,
      ),
    );
  await overlap(
    db,
    (c) =>
      new CourseService(c).editDistance(owner, course.distanceId, {
        ...input,
        chieuDaiKm: 6,
      }),
    beat,
    /FROM race_distances WHERE .*FOR UPDATE/,
  );
  const staff = await runner(db),
    token = randomUUID();
  await db.staffInvitation.create({
    data: {
      raceId: course.raceId,
      email: staff.email,
      role: 'FIELD_STAFF',
      grantedRights: [],
      dutyType: 'CHECKPOINT_STATION',
      invitedByOrganizerId: owner,
      tokenHash: tokenHash(token),
      expiresAt: expiresAt(),
      checkpoints: { create: [{ checkpointId: cp }] },
    },
  });
  const waitForLocks = async (n) => {
    for (let i = 0; i < 160; i++) {
      const [row] =
        await db.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND wait_event_type='Lock'`;
      if (row.n >= n) return;
      await delay(15);
    }
    throw Error('Expected waiting transactions: ' + n);
  };
  let both;
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM race_distances WHERE id=${course.distanceId} FOR UPDATE`;
      const first = beat(db);
      await waitForLocks(1);
      both = Promise.allSettled([
        first,
        new InvitationsService(db).accept(staff.identity, token),
      ]);
      await waitForLocks(2);
      // No transaction waiting for the parent may already hold the checkpoint.
      await db.$queryRaw`SELECT id FROM checkpoints WHERE id=${cp} FOR UPDATE NOWAIT`;
    },
    { timeout: 10000 },
  );
  for (const task of await both)
    if (task.status === 'rejected') throw task.reason;
  const read = await overlap(
    db,
    (client) =>
      new ReadsService(client).ingest(
        cp,
        'R',
        [
          {
            maChip: 'unassigned',
            maLuotDoc: randomUUID(),
            timestampGoc: new Date().toISOString(),
            seqNo: 1,
          },
        ],
        'RFID_READER_LIVE',
      ),
    beat,
    /FROM race_distances WHERE .*FOR UPDATE/,
  );
  assert.equal(read.first.items[0].code, 'CHIP_NOT_ASSIGNED');
  assert.ok(read.second);
  const revoked = await overlap(
    db,
    (client) =>
      new PersonnelService(client).change(owner, course.raceId, staff.id),
    (client) =>
      new ReadsService(client).note(staff.id, {
        maTram: cp,
        soBibQuanSat: '1',
        thoiDiemQuanSat: new Date().toISOString(),
        loaiGhiChu: 'CHECK',
        ghiChu: 'test',
      }),
    raceLock,
  );
  assert.equal(revoked.error, 'CHECKPOINT_SCOPE_MISMATCH');
  console.log(
    'P1-01/02b corrections, FK, personnel, course, reads, revocation and heartbeat OK',
  );

  const a = await setup(db, owner, user);
  const same = await overlap(
    db,
    a.register,
    a.group,
    /FROM users .*FOR NO KEY UPDATE/i,
  );
  assert.equal(same.error, 'ALREADY_REGISTERED');
  assert.equal(
    await db.registrationOrder.count({ where: { raceId: a.raceId } }),
    1,
  );
  console.log('K02 registration vs group OK');
  const approval = await overlap(
    db,
    (client) =>
      new OrderManagement(client).approve(owner, same.first.maDangKy, {
        maWave: a.waveId,
      }),
    (client) => a.register(client, other.id),
    /FROM races WHERE .*FOR UPDATE/i,
  );
  assert.equal(approval.first.ttDuyet, 'APPROVED');
  assert.ok(approval.second?.maDangKy);
  console.log('K02 approval vs registration OK');
  const b = await setup(db, owner, user);
  const changed = await overlap(
    db,
    b.revoke,
    b.accept,
    /FROM races WHERE .*FOR UPDATE/i,
  );
  assert.equal(changed.error, 'INVITATION_EXPIRED_OR_USED');
  assert.equal(
    await db.staffAssignment.count({ where: { raceId: b.raceId } }),
    0,
  );
  console.log('K02 revoke vs accept OK');
  // A read-only listing must finish while another connection holds the race lock.
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM races WHERE id=${b.raceId} FOR UPDATE`;
      const list = await new PersonnelService(db).list(owner, b.raceId, {});
      assert.equal(list.items[0].status, 'REVOKED');
    },
    { timeout: 4000 },
  );
  console.log('API-33 list with race write lock held OK');
  const c = await setup(db, owner, user),
    d = await setup(db, owner, user);
  await Promise.all([c.accept(db), d.accept(db)]);
  assert.equal(
    await db.staffAssignment.count({
      where: { staffId: user.id, raceId: { in: [c.raceId, d.raceId] } },
    }),
    2,
  );
  const auth = new AuthService(db, null, {
    encrypt: () => ({ channel: 'TEST' }),
  });
  await Promise.all(
    [1, 2].map(() => auth.requestEmail(user.email, 'RESET_PASSWORD')),
  );
  assert.equal(
    await db.authToken.count({
      where: {
        userId: user.id,
        purpose: 'RESET_PASSWORD',
        consumedAt: null,
        revokedAt: null,
      },
    }),
    1,
  );
  console.log('Concurrent invitations across races and reset tokens OK');
  for (const zone of ['UTC', 'Asia/Ho_Chi_Minh']) {
    const s = await setup(db, owner, user);
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('TimeZone',${zone},true)`;
      const board = await tx.leaderboardVersion.create({
        data: {
          distanceId: s.distanceId,
          versionNumber: 1,
          createdByUserId: owner,
        },
      });
      for (const status of ['VERIFIED', 'FINAL', 'PUBLISHED'])
        await tx.leaderboardVersion.update({
          where: { id: board.id },
          data: { status },
        });
      const [row] =
        await tx.$queryRaw`SELECT current_setting('TimeZone') AS zone,
        v.finalized_at=(now() AT TIME ZONE 'UTC')::timestamp(3) AS correct,
        v.published_at=v.finalized_at AND d.first_published_at=v.published_at AS published
        FROM leaderboard_versions v JOIN race_distances d ON d.id=v.distance_id WHERE v.id=${board.id}`;
      assert.deepEqual(row, { zone, correct: true, published: true });
    });
    console.log(
      'P1-03 UTC publication and caller timezone preserved',
      zone,
      'OK',
    );
  }
  const [stats] =
    await db.$queryRaw`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname=current_database()`;
  assert.equal(stats.n, 0);
  console.log('PostgreSQL deadlocks', stats.n);
}
try {
  await localPostgres();
} finally {
  const pid = join(data, 'postmaster.pid');
  if (existsSync(pid))
    pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', '-t', '20', 'stop']);
  const resolved = realpathSync(dir);
  if (
    !existsSync(pid) &&
    resolved === dir &&
    dirname(resolved) === temp &&
    basename(resolved).startsWith('sprinthub-transaction-test-')
  ) {
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
  }
}
