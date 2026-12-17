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
  const a = await setup(db, owner, user);
  const same = await overlap(
    db,
    a.register,
    a.group,
    /FROM users .*FOR UPDATE/i,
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
