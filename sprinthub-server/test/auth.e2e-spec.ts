import { registrationScenarios } from './registration.scenarios.js';
import { configurationScenarios } from './configuration.scenarios.js';
import { raceScenarios } from './races.scenarios.js';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup-app.js';
import { MailService } from '../src/mail/mail.service.js';
import { MailWorker } from '../src/mail/mail.worker.js';
import { opaqueToken, tokenHash } from '../src/auth/token.service.js';
import { decodeJwt, SignJWT } from 'jose';

const password = 'ChayBoMoiNgay!2026';
describe('11 auth APIs with real Prisma + isolated PostgreSQL/PGlite', () => {
  let db: PGlite, socket: PGLiteSocketServer, prisma: PrismaClient;
  let app: NestExpressApplication, mail: MailService;
  let restoreThrottle: () => void;
  beforeAll(async () => {
    db = await PGlite.create();
    const root = new URL('../prisma/migrations/', import.meta.url);
    for (const name of (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort())
      await db.exec(
        await readFile(new URL(`${name}/migration.sql`, root), 'utf8'),
      );
    const reserved = createServer();
    await new Promise<void>((resolve) =>
      reserved.listen(0, '127.0.0.1', resolve),
    );
    const address = reserved.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing local port');
    await new Promise<void>((resolve) => reserved.close(() => resolve()));
    socket = new PGLiteSocketServer({
      db,
      host: '127.0.0.1',
      port: address.port,
      maxConnections: 1,
    });
    await socket.start();
    // Never use DATABASE_URL: this URL always points to our in-memory loopback database.
    prisma = new PrismaClient({
      datasources: {
        db: {
          url: `postgresql://postgres:postgres@127.0.0.1:${address.port}/postgres?connection_limit=1&sslmode=disable`,
        },
      },
    });
    await prisma.$connect();
  }, 60000);
  beforeEach(async () => {
    const throttle = vi
      .spyOn(ThrottlerGuard.prototype, 'canActivate')
      .mockResolvedValue(true);
    restoreThrottle = () => throttle.mockRestore();
    await prisma.$executeRawUnsafe('TRUNCATE users, outbox_jobs CASCADE');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    await setupApp(app);
    mail = app.get(MailService);
  });
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await socket?.stop();
    await db?.close();
  });
  const post = (path: string) =>
    request(app.getHttpServer()).post(`/api/v1/auth/${path}`);
  const bearer = (token: string) => `Bearer ${token}`;
  async function latestMail(
    email: string,
    purpose: 'VERIFY_EMAIL' | 'RESET_PASSWORD' = 'VERIFY_EMAIL',
  ) {
    const token = await prisma.authToken.findFirstOrThrow({
      where: { email, purpose, consumedAt: null, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const job = await prisma.outboxJob.findUniqueOrThrow({
      where: { deduplicationKey: `auth-mail:${token.id}` },
    });
    return { token, job, raw: mail.decrypt(job.payload).token };
  }
  async function register(email = 'runner@test.invalid') {
    await post('register')
      .send({
        email,
        password,
        confirmPassword: password,
        hoTen: 'Nguyễn An',
        sdt: '0901234567',
      })
      .expect(201);
    return prisma.user.findUniqueOrThrow({ where: { email } });
  }
  async function login(email = 'runner@test.invalid', pass = password) {
    return (await post('login').send({ email, password: pass }).expect(200))
      .body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string; roles: string[] };
      assignedRaces: unknown[];
    };
  }
  async function active(email = 'runner@test.invalid') {
    const user = await register(email);
    await post('verify-email')
      .send({ token: (await latestMail(email)).raw })
      .expect(200);
    return { user, session: await login(email) };
  }
  registrationScenarios(() => ({ app, prisma }), active);
  configurationScenarios(() => ({ app, prisma }), active);
  raceScenarios(() => ({ app, prisma }), active);
  it('registers pending User + Runner + encrypted mail atomically, normalizes email, hides secrets', async () => {
    const res = await post('register')
      .send({
        email: ' RUNNER@Test.Invalid ',
        password,
        confirmPassword: password,
        hoTen: 'An',
        sdt: '0901234567',
      })
      .expect(201);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'runner@test.invalid' },
      include: { runner: true },
    });
    expect(user.accountStatus).toBe('PENDING_VERIFICATION');
    expect(user.runner).not.toBeNull();
    expect(user.passwordHash).toMatch(/^scrypt\$/);
    const queued = await latestMail(user.email);
    expect(JSON.stringify(queued.job.payload)).not.toContain(queued.raw);
    expect(JSON.stringify(queued.job.payload)).not.toContain(user.email);
    expect(queued.token.tokenHash).toBe(tokenHash(queued.raw));
    expect(res.text).not.toContain('password');
    expect(res.text).not.toContain(queued.raw);
    await post('register')
      .send({
        email: 'RUNNER@test.invalid',
        password,
        confirmPassword: password,
        hoTen: 'An',
        sdt: '0901234567',
      })
      .expect(409);
  });
  it('rejects invalid DTOs, password mismatch and self-assigned roles', async () => {
    await post('register')
      .send({
        email: 'wrong',
        password: 'short',
        confirmPassword: 'short',
        hoTen: '',
        sdt: '123',
      })
      .expect(400);
    const body = {
      email: 'runner@test.invalid',
      password,
      confirmPassword: password,
      hoTen: 'An',
      sdt: '0901234567',
    };
    await post('register')
      .send({ ...body, role: 'ORGANIZER' })
      .expect(400);
    expect(
      (
        await post('register')
          .send({ ...body, confirmPassword: 'DifferentPassword123!' })
          .expect(400)
      ).body.code,
    ).toBe('PASSWORD_MISMATCH');
    expect(await prisma.user.count()).toBe(0);
  });
  it('rejects unverified login, verifies exactly once and returns safe login/profile fields', async () => {
    await register();
    expect(
      (
        await post('login')
          .send({ email: 'runner@test.invalid', password })
          .expect(403)
      ).body.code,
    ).toBe('EMAIL_NOT_VERIFIED');
    const { raw } = await latestMail('runner@test.invalid');
    await post('verify-email').send({ token: raw }).expect(200);
    await post('verify-email').send({ token: raw }).expect(400);
    const session = await login(' RUNNER@Test.Invalid ');
    expect(session.user.roles).toEqual(['RUNNER']);
    const claims = decodeJwt(session.accessToken);
    expect(claims.exp! - claims.iat!).toBe(900);
    const res = await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Authorization', bearer(session.accessToken))
      .expect(200);
    expect(res.body.email).toBe('runner@test.invalid');
    expect(res.body.passwordHash).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('resend revokes old token; neutral responses and persistent per-email issuance budget', async () => {
    await register();
    const old = await latestMail('runner@test.invalid');
    const known = await post('resend-verification')
      .send({ email: 'runner@test.invalid' })
      .expect(200);
    const unknown = await post('resend-verification')
      .send({ email: 'unknown@test.invalid' })
      .expect(200);
    expect(known.body).toEqual(unknown.body);
    await post('verify-email').send({ token: old.raw }).expect(400);
    const current = await latestMail('runner@test.invalid');
    expect(current.raw).not.toBe(old.raw);
    await post('resend-verification')
      .send({ email: 'runner@test.invalid' })
      .expect(200);
    await post('resend-verification')
      .send({ email: 'runner@test.invalid' })
      .expect(200);
    expect(await prisma.authToken.count()).toBe(3);
  });
  it('rejects expired verification tokens', async () => {
    await register();
    const { raw, token } = await latestMail('runner@test.invalid');
    await prisma.authToken.update({
      where: { id: token.id },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await post('verify-email').send({ token: raw }).expect(400);
  });
  it('rotation preserves history; replay revocation commits and invalidates access immediately', async () => {
    const { session } = await active();
    const rotated = await post('refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(200);
    expect(rotated.body.refreshToken).not.toBe(session.refreshToken);
    expect(await prisma.refreshToken.count()).toBe(2);
    expect(
      (
        await post('refresh')
          .send({ refreshToken: session.refreshToken })
          .expect(401)
      ).body.code,
    ).toBe('REFRESH_TOKEN_REUSED');
    await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Authorization', bearer(rotated.body.accessToken))
      .expect(401);
    expect((await prisma.authSession.findFirstOrThrow()).revokeReason).toBe(
      'REFRESH_TOKEN_REUSE',
    );
  });
  it('logout binds token to current session; current-device and all-device logout work', async () => {
    const { session: one } = await active();
    const two = await login();
    await post('logout')
      .set('Authorization', bearer(one.accessToken))
      .send({ refreshToken: two.refreshToken, allDevices: true })
      .expect(401);
    await post('logout')
      .set('Authorization', bearer(one.accessToken))
      .send({ refreshToken: one.refreshToken })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Authorization', bearer(one.accessToken))
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Authorization', bearer(two.accessToken))
      .expect(200);
    const three = await login();
    await post('logout')
      .set('Authorization', bearer(two.accessToken))
      .send({ refreshToken: two.refreshToken, allDevices: true })
      .expect(200);
    await post('refresh')
      .send({ refreshToken: three.refreshToken })
      .expect(401);
  });
  it('forgot/reset is purpose-bound, single-use, changes hash and revokes all sessions', async () => {
    const { session } = await active();
    const known = await post('forgot-password')
      .send({ email: 'runner@test.invalid' })
      .expect(200);
    const unknown = await post('forgot-password')
      .send({ email: 'unknown@test.invalid' })
      .expect(200);
    expect(known.body).toEqual(unknown.body);
    const { raw } = await latestMail('runner@test.invalid', 'RESET_PASSWORD');
    await post('verify-email').send({ token: raw }).expect(400);
    const body = {
      token: raw,
      newPassword: 'MatKhauMoiAnToan!2026',
      confirmPassword: 'MatKhauMoiAnToan!2026',
    };
    await post('reset-password').send(body).expect(200);
    await post('reset-password').send(body).expect(400);
    await post('refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/users/me/profile')
      .set('Authorization', bearer(session.accessToken))
      .expect(401);
    await post('login')
      .send({ email: 'runner@test.invalid', password })
      .expect(401);
    await login('runner@test.invalid', body.newPassword);
  });
  it('profile updates validated fields with audit, rejects future birthdays and privilege fields', async () => {
    const { session } = await active();
    const route = () =>
      request(app.getHttpServer())
        .put('/api/v1/users/me/profile')
        .set('Authorization', bearer(session.accessToken));
    await route().send({ ngaySinh: '2099-01-01' }).expect(400);
    await route()
      .send({ email: 'hijack@test.invalid', accountStatus: 'ACTIVE' })
      .expect(400);
    const res = await route()
      .send({
        hoTen: 'Tên mới',
        ngaySinh: '1998-05-20',
        gioiTinh: 'FEMALE',
        cauLacBo: 'Sprinthub',
        tenLHKC: 'Người thân',
        sdtLHKC: '0902223333',
      })
      .expect(200);
    expect(res.body.hoTen).toBe('Tên mới');
    expect(res.body.ngaySinh).toBe('1998-05-20');
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'UPDATE_PROFILE' },
    });
    expect(JSON.stringify(audit)).not.toContain('passwordHash');
  });
  it('guard rejects missing, tampered, expired JWT and locked accounts', async () => {
    const { user, session } = await active();
    const route = () =>
      request(app.getHttpServer()).get('/api/v1/users/me/profile');
    await route().expect(401);
    await route()
      .set('Authorization', bearer(session.accessToken + 'tampered'))
      .expect(401);
    const expired = await new SignJWT({
      sid: decodeJwt(session.accessToken).sid,
      tokenUse: 'access',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('sprinthub-server')
      .setAudience('sprinthub-api')
      .setIssuedAt(1)
      .setExpirationTime(2)
      .sign(Buffer.from('a'.repeat(64), 'hex'));
    await route().set('Authorization', bearer(expired)).expect(401);
    await prisma.user.update({
      where: { id: user.id },
      data: { accountStatus: 'LOCKED' },
    });
    await route().set('Authorization', bearer(session.accessToken)).expect(401);
    await post('refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
  });
  async function invite(
    email: string,
    role: 'TECHNICAL_SPECIALIST' | 'FIELD_STAFF' = 'TECHNICAL_SPECIALIST',
  ) {
    const organizer = await prisma.user.create({
      data: {
        email: `${randomUUID()}@org.invalid`,
        fullName: 'Organizer',
        organizer: { create: {} },
      },
    });
    const race = await prisma.race.create({
      data: { name: 'Test Race', organizerId: organizer.id },
    });
    const raw = opaqueToken();
    const invitation = await prisma.staffInvitation.create({
      data: {
        raceId: race.id,
        email,
        role,
        dutyType: role === 'FIELD_STAFF' ? 'KIT_COUNTER' : null,
        grantedRights:
          role === 'TECHNICAL_SPECIALIST' ? ['HANDLE_COMPLAINTS'] : [],
        invitedByOrganizerId: organizer.id,
        tokenHash: tokenHash(raw),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return { raw, invitation, race };
  }
  it('invitation requires login and exact verified email; creates subtype and assignment atomically', async () => {
    const invited = await invite('runner@test.invalid');
    await post('accept-invitation')
      .send({ invitationToken: invited.raw })
      .expect(401);
    const { session } = await active('other@test.invalid');
    await post('accept-invitation')
      .set('Authorization', bearer(session.accessToken))
      .send({ invitationToken: invited.raw })
      .expect(403);
    const correct = await active();
    await post('accept-invitation')
      .set('Authorization', bearer(correct.session.accessToken))
      .send({ invitationToken: invited.raw })
      .expect(200);
    await post('accept-invitation')
      .set('Authorization', bearer(correct.session.accessToken))
      .send({ invitationToken: invited.raw })
      .expect(400);
    expect(await prisma.technicalSpecialist.count()).toBe(1);
    expect(
      (await prisma.staffAssignment.findFirstOrThrow()).grantedRights,
    ).toEqual(['HANDLE_COMPLAINTS']);
    expect((await login()).assignedRaces).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          maGiai: invited.race.id,
          quyenChuyenMon: ['HANDLE_DISPUTE'],
        }),
      ]),
    );
  });
  it('rejects specialist invitation for a runner in the same race and rolls back', async () => {
    const { user, session } = await active();
    const invited = await invite(user.email);
    const distance = await prisma.raceDistance.create({
      data: {
        name: '10k',
        distanceKm: 10,
        entryFee: 0,
        raceId: invited.race.id,
      },
    });
    const ageGroup = await prisma.ageGroup.create({
      data: {
        label: '18-39',
        minAge: 18,
        maxAge: 39,
        genderCategory: 'MALE',
        distanceId: distance.id,
      },
    });
    await prisma.$transaction(async (tx) => {
      const order = await tx.registrationOrder.create({
        data: {
          raceId: invited.race.id,
          amountDue: 0,
          snapshotCapturedAt: new Date(),
          genderCategorySnapshot: 'MALE',
          ageOnRaceDaySnapshot: 25,
          ageGroupIdSnapshot: ageGroup.id,
          ageGroupLabelSnapshot: '18-39',
          ageGroupMinSnapshot: 18,
          ageGroupMaxSnapshot: 39,
          paymentExpiresAt: new Date(Date.now() + 3600_000),
        },
      });
      await tx.registrationEntry.create({
        data: {
          registrationId: order.id,
          runnerId: user.id,
          distanceId: distance.id,
        },
      });
    });
    const res = await post('accept-invitation')
      .set('Authorization', bearer(session.accessToken))
      .send({ invitationToken: invited.raw })
      .expect(409);
    expect(res.body.code).toBe('CONFLICT_OF_INTEREST_PTCM');
    expect(await prisma.raceStaff.count()).toBe(0);
    expect(
      (
        await prisma.staffInvitation.findUniqueOrThrow({
          where: { id: invited.invitation.id },
        })
      ).status,
    ).toBe('PENDING');
  });
  it('mail worker processes valid jobs, cancels revoked tokens and retries failed delivery', async () => {
    await register();
    const first = await latestMail('runner@test.invalid');
    await post('resend-verification')
      .send({ email: 'runner@test.invalid' })
      .expect(200);
    const current = await latestMail('runner@test.invalid');
    const send = vi.spyOn(mail, 'send').mockResolvedValue();
    const worker = app.get(MailWorker);
    await worker.runOnce();
    expect(
      (
        await prisma.outboxJob.findUniqueOrThrow({
          where: { id: first.job.id },
        })
      ).status,
    ).toBe('CANCELED');
    send.mockRejectedValueOnce(new Error('private-provider-data'));
    await worker.runOnce();
    const pending = await prisma.outboxJob.findUniqueOrThrow({
      where: { id: current.job.id },
    });
    expect(pending.status).toBe('PENDING');
    expect(pending.lastError).toBe('MAIL_DELIVERY_FAILED');
    expect(pending.leaseToken).toBeNull();
    await prisma.outboxJob.update({
      where: { id: current.job.id },
      data: { availableAt: new Date(0) },
    });
    await worker.runOnce();
    expect(
      (
        await prisma.outboxJob.findUniqueOrThrow({
          where: { id: current.job.id },
        })
      ).status,
    ).toBe('COMPLETED');
  });
  it('publishes UC06 operations, authenticated routes and optional BIB bounds in Swagger', async () => {
    const doc = (
      await request(app.getHttpServer()).get('/docs-json').expect(200)
    ).body;
    const operations = Object.values(
      doc.paths as Record<
        string,
        Record<
          string,
          { summary: string; tags?: string[]; security?: unknown[] }
        >
      >,
    )
      .flatMap(Object.values)
      .filter((op) => op.tags?.includes('Đối soát, BIB & Race-kit'));
    expect(
      operations
        .map((op) => op.summary.split(' ')[0])
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(Array.from({ length: 11 }, (_, i) => 'API-' + (45 + i)));
    expect(operations.every((op) => op.security?.length)).toBe(true);
    const distance = doc.components.schemas.DistanceInput;
    expect(distance.properties.bibTu.default).toBe(1);
    expect(distance.required).not.toContain('bibTu');
    expect(distance.required).not.toContain('bibDen');
  });
  it('Swagger publishes all 11 operations and protects only authenticated routes', async () => {
    const doc = (
      await request(app.getHttpServer()).get('/docs-json').expect(200)
    ).body;
    for (const name of [
      'register',
      'verify-email',
      'resend-verification',
      'login',
      'refresh',
      'logout',
      'forgot-password',
      'reset-password',
      'accept-invitation',
    ])
      expect(doc.paths[`/api/v1/auth/${name}`].post).toBeDefined();
    expect(doc.paths['/api/v1/users/me/profile'].get.security).toBeDefined();
    expect(doc.paths['/api/v1/users/me/profile'].put).toBeDefined();
    expect(doc.paths['/api/v1/auth/login'].post.security).toBeUndefined();
  });
  it('registration rolls back User and Runner when enqueue preparation fails', async () => {
    vi.spyOn(mail, 'encrypt').mockImplementationOnce(() => {
      throw new Error('Simulated encryption failure');
    });
    await post('register')
      .send({
        email: 'rollback@test.invalid',
        password,
        confirmPassword: password,
        hoTen: 'An',
        sdt: '0901234567',
      })
      .expect(500);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.runner.count()).toBe(0);
    expect(await prisma.authToken.count()).toBe(0);
  });
  it('two simultaneous verification requests cannot consume the token twice', async () => {
    await register();
    const { raw } = await latestMail('runner@test.invalid');
    const responses = await Promise.all([
      post('verify-email').send({ token: raw }),
      post('verify-email').send({ token: raw }),
    ]);
    expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
      200, 400,
    ]);
  });
  it('resend IP throttle rejects a fourth request within 15 minutes', async () => {
    restoreThrottle();
    for (let i = 0; i < 3; i++)
      await post('resend-verification')
        .send({ email: 'absent@test.invalid' })
        .expect(200);
    await post('resend-verification')
      .send({ email: 'absent@test.invalid' })
      .expect(429);
  });
  it('checkpoint invitation must belong to the same race; acceptance grants only selected checkpoint', async () => {
    const { user, session } = await active();
    const invited = await invite(user.email, 'FIELD_STAFF');
    const elsewhere = await invite('elsewhere@test.invalid');
    const distance = await prisma.raceDistance.create({
      data: {
        name: '5k',
        distanceKm: 5,
        entryFee: 0,
        raceId: elsewhere.race.id,
      },
    });
    const cp = await prisma.checkpoint.create({
      data: {
        distanceId: distance.id,
        sequenceOrder: 1,
        cumulativeDistanceKm: 0,
        checkpointType: 'START',
      },
    });
    await prisma.staffInvitation.update({
      where: { id: invited.invitation.id },
      data: {
        dutyType: 'CHECKPOINT_STATION',
        checkpoints: { create: { checkpointId: cp.id } },
      },
    });
    const call = () =>
      post('accept-invitation')
        .set('Authorization', bearer(session.accessToken))
        .send({ invitationToken: invited.raw });
    expect((await call().expect(409)).body.code).toBe(
      'INVALID_INVITATION_SCOPE',
    );
    expect(await prisma.raceStaff.count()).toBe(0);
    const localDistance = await prisma.raceDistance.create({
      data: { name: '5k', distanceKm: 5, entryFee: 0, raceId: invited.race.id },
    });
    const localCp = await prisma.checkpoint.create({
      data: {
        distanceId: localDistance.id,
        sequenceOrder: 1,
        cumulativeDistanceKm: 0,
        checkpointType: 'START',
      },
    });
    await prisma.staffInvitationCheckpoint.deleteMany({
      where: { invitationId: invited.invitation.id },
    });
    await prisma.staffInvitationCheckpoint.create({
      data: { invitationId: invited.invitation.id, checkpointId: localCp.id },
    });
    await call().expect(200);
    expect(
      (await prisma.staffCheckpointAssignment.findMany()).map(
        (row) => row.checkpointId,
      ),
    ).toEqual([localCp.id]);
  });
});
