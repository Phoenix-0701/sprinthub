import { randomUUID } from 'node:crypto';
import { MailWorker } from '../src/mail/mail.worker.js';
import { ResultWorker } from '../src/results/result-worker.js';
import Excel from 'exceljs';
import type { registrationFixture } from './registration.scenarios.js';
import type { resultFixture } from './results.scenarios.js';
import type { Response as TestResponse } from 'supertest';
function binary(
  res: TestResponse,
  cb: (error: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (v: Buffer) => chunks.push(v));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}
export const data = {
  fields: [
    'fullName',
    'bib',
    'raceName',
    'eventDate',
    'distance',
    'gunTime',
    'chipTime',
    'pace',
    'version',
  ].map((key, i) => ({ key, x: 80, y: 60 + i * 40 })),
};
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=',
  'base64',
);

export function reportingScenarios(
  fixture: ReturnType<typeof resultFixture>,
  env: Parameters<typeof registrationFixture>[0],
  active: Parameters<typeof registrationFixture>[1],
) {
  it('UC11 scoped dispatch, read-only inbox, ownership and repeatable read marks', async () => {
    const s = await fixture(),
      worker = env().app.get(MailWorker);
    const group = await s.prisma.ageGroup.findFirstOrThrow({
      where: { distanceId: s.dist.id },
    });
    const send = (scope: string, ids?: string[], token = s.auth) =>
      s.http
        .post(s.base + '/organizer/races/' + s.race.id + '/notifications')
        .set('Authorization', token)
        .send({
          tieuDe: 'Nhắc giờ',
          noiDung: 'Tập trung tại vạch START',
          phamVi: scope,
          targetIds: ids,
        });
    await send('ALL', undefined, s.other).expect(403);
    await send('BY_DISTANCE', [randomUUID()]).expect(400);
    await send('BY_WAVE', []).expect(400);
    expect((await send('PERSONNEL').expect(201)).body.soNguoiNhan).toBe(0);
    for (const [scope, ids] of [
      ['BY_AGE_GROUP', [group.id]],
      ['BY_WAVE', [s.wave.id]],
      ['BY_DISTANCE', [s.dist.id]],
      ['ALL', undefined],
    ] as const) {
      expect(
        (await send(scope, ids ? [...ids] : undefined).expect(201)).body
          .soNguoiNhan,
      ).toBe(1);
    }
    for (let i = 0; i < 30; i++) await worker.runOnce();
    const path = s.base + '/users/me/notifications';
    const inbox = () =>
      s.http
        .get(path)
        .set('Authorization', s.other)
        .query({ unreadOnly: 'true' });
    const first = (await inbox().expect(200)).body;
    expect(
      first.items.filter((n: { title: string }) => n.title === 'Nhắc giờ'),
    ).toHaveLength(4);
    expect((await inbox()).body.unreadCount).toBe(first.unreadCount);
    const url = path + '/' + first.items[0].id + '/read';
    await s.http.patch(url).set('Authorization', s.auth).expect(404);
    const mark = () => s.http.patch(url).set('Authorization', s.other);
    expect((await mark().expect(200)).body.readAt).toEqual(
      (await mark().expect(200)).body.readAt,
    );
    expect((await inbox()).body.unreadCount).toBe(first.unreadCount - 1);
    await s.http
      .patch(path + '/read-all')
      .set('Authorization', s.other)
      .expect(200);
    expect((await inbox()).body.unreadCount).toBe(0);
  }, 40000);
  it('UC12 same report filters, restricted exports, scoped versions and public ranking', async () => {
    const s = await fixture(),
      staff = await active('stats@uc12.invalid'),
      token = 'Bearer ' + staff.session.accessToken;
    await s.prisma.raceStaff.create({
      data: {
        id: staff.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
      },
    });
    await s.prisma.staffAssignment.create({
      data: {
        staffId: staff.user.id,
        raceId: s.race.id,
        grantedRights: ['VIEW_STATISTICS'],
      },
    });
    const stats = s.operator + '/races/' + s.race.id + '/statistics',
      exp = s.base + '/organizer/races/' + s.race.id + '/reports/export';
    const filters = { maCuLy: s.dist.id, maWave: s.wave.id, gioiTinh: 'MALE' };
    expect(
      (
        await s.http
          .get(stats)
          .set('Authorization', token)
          .query(filters)
          .expect(200)
      ).body.totals,
    ).toMatchObject({
      started: 1,
      finished: 1,
      registered: 1,
      completionPercent: 100,
    });
    expect(
      (
        await s.http
          .get(stats)
          .set('Authorization', token)
          .query({ ...filters, gioiTinh: 'FEMALE' })
      ).body.totals.completionPercent,
    ).toBeNull();
    await s.http
      .get(exp)
      .set('Authorization', token)
      .query({ format: 'pdf' })
      .expect(403);
    const x = await s.http
      .get(exp)
      .set('Authorization', s.auth)
      .query({ ...filters, format: 'excel' })
      .buffer(true)
      .parse(binary)
      .expect(200);
    const wb = new Excel.Workbook();
    await wb.xlsx.load(Uint8Array.from(x.body as Buffer).buffer);
    expect(wb.worksheets[1].getRow(2).getCell(4).value).toBe(1);
    const pdf = await s.http
      .get(exp)
      .set('Authorization', s.auth)
      .query({ format: 'pdf' })
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const pub = s.base + '/public/distances/' + s.dist.id,
      versions = pub + '/result-versions',
      q = { rankingType: 'OVERALL_GUN', gioiTinh: 'MALE' };
    expect((await s.http.get(versions).expect(200)).body.items).toEqual([]);
    expect(
      (await s.http.get(versions).set('Authorization', token)).body.items,
    ).toEqual([]);
    expect(
      (await s.http.get(versions).set('Authorization', s.auth)).body.items[0]
        .status,
    ).toBe('PROVISIONAL');
    await s.prisma.staffAssignment.update({
      where: { staffId_raceId: { staffId: staff.user.id, raceId: s.race.id } },
      data: { grantedRights: ['VIEW_PROVISIONAL_RESULTS'] },
    });
    expect(
      (await s.http.get(versions).set('Authorization', token)).body.items[0]
        .status,
    ).toBe('PROVISIONAL');
    await s.http.get(versions).set('Authorization', 'Bearer bad').expect(401);
    await s.http
      .get(pub + '/leaderboard')
      .query({ ...q, version: 1 })
      .expect(404);
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đối soát' })
      .expect(200);
    await s.publish().expect(200);
    const publishedVersions = (await s.http.get(versions).expect(200)).body;
    expect(publishedVersions.items).toEqual([
      expect.objectContaining({ status: 'PUBLISHED', versionNumber: 1 }),
    ]);
    const board = (
      await s.http
        .get(pub + '/leaderboard')
        .query(q)
        .expect(200)
    ).body;
    expect(board.items[0]).toMatchObject({ hang: 1, gunTimeRoundedSec: 60 });
    const item = (
      await s.http.get(pub + '/leaderboard').query({
        ...q,
        rankingType: 'AGE_GROUP_CHIP',
        soBIB: board.items[0].soBIB,
      })
    ).body.items[0];
    expect(item.hang).toBe(1);
    expect(Object.keys(item).sort()).toEqual(
      [
        'soBIB',
        'hoTen',
        'cuLy',
        'gioiTinh',
        'maNhomTuoi',
        'nhomTuoi',
        'ttThiDau',
        'gunTimeRoundedSec',
        'chipTimeRoundedSec',
        'hangGioiTinh',
        'hangNhomTuoi',
        'hang',
        'pace',
      ].sort(),
    );
    const spec = (await s.http.get('/docs-json').expect(200)).body;
    const history =
      spec.paths['/api/v1/public/distances/{maCuLy}/result-versions'].get;
    expect(history.security).toEqual([{ bearer: [] }, {}]);
    expect(spec.components.securitySchemes.bearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    const apis = Object.values(
      spec.paths as Record<string, Record<string, { summary?: string }>>,
    )
      .flatMap(Object.values)
      .map((o) => o.summary?.split(' ')[0]);
    for (let n = 78; n <= 90; n++) expect(apis).toContain('API-' + n);
  }, 40000);
  it('08: race-scoped BIB lookup follows the published version, even with live tracking disabled', async () => {
    const s = await fixture();
    const bib = (
      await s.prisma.registrationOrder.findUniqueOrThrow({
        where: { id: s.reg },
      })
    ).bibNumber!;
    const lookup = (race: string, value = bib) =>
      s.http
        .get(s.base + '/public/races/' + race + '/leaderboard')
        .query({ soBIB: value });
    const off = (await lookup(s.race.id).expect(200)).body;
    // Same BIB is valid in a second public race; it must reveal only that runner.
    const other = await s.prisma.race.create({
      data: {
        name: 'Second',
        organizerId: s.a.user.id,
        status: 'APPROVED',
        rulesVersion: '1',
        registrationOpensAt: s.race.registrationOpensAt,
        registrationDeadline: s.race.registrationDeadline,
        eventDate: s.race.eventDate,
        distances: {
          create: {
            name: 'Other distance',
            startWaves: { create: { scheduledStartTime: s.race.eventDate } },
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
                },
              ],
            },
            distanceKm: 5,
            entryFee: 0,
            ageGroups: {
              create: {
                label: 'Open',
                minAge: 0,
                maxAge: 125,
                genderCategory: 'MALE',
              },
            },
          },
        },
      },
      include: { distances: true },
    });
    const id = (
      await s.http
        .post(s.base + '/registrations')
        .set('Authorization', s.auth)
        .set('Idempotency-Key', randomUUID())
        .send({ ...s.fields, maCuLy: other.distances[0].id })
        .expect(201)
    ).body.maDangKy;
    const assigned = await s.http
      .post(s.base + '/organizer/registrations/' + id + '/approve')
      .set('Authorization', s.auth)
      .send({})
      .expect(200);
    expect(assigned.body.soBib).toBe(bib);
    await s.prisma.race.update({
      where: { id: other.id },
      data: { status: 'IN_PROGRESS', liveTrackingEnabled: true },
    });
    expect((await lookup(other.id).expect(200)).body).toMatchObject({
      trangThai: 'TAM_THOI',
      maCuLy: other.distances[0].id,
      mocQuaTram: [],
    });
    const hiddenRace = await s.prisma.race.create({
      data: {
        name: 'Draft',
        organizerId: s.a.user.id,
        liveTrackingEnabled: true,
      },
    });
    await lookup(hiddenRace.id).expect(404);
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đã đối soát' })
      .expect(200);
    expect((await lookup(s.race.id).expect(200)).body).toEqual(off);
    const published = (await s.publish().expect(200)).body.firstPublishedAt;
    const first = (await lookup(s.race.id).expect(200)).body;
    expect(first).toMatchObject({
      trangThai: 'CHINH_THUC',
      maCuLy: s.dist.id,
      version: { versionNumber: 1 },
      gunTimeRoundedSec: 60,
      hangGioiTinh: 1,
    });
    expect(first.mocQuaTram.map((p: { maTram: string }) => p.maTram)).toEqual([
      s.start.id,
      s.finish.id,
    ]);
    expect(
      (await s.http.get(first.ketQuaChinhThucUrl).expect(200)).body.items[0],
    ).toMatchObject({ soBIB: bib, hang: 1 });
    expect((await lookup(s.race.id, 'other-bib').expect(200)).body).toEqual(
      off,
    );
    await s
      .correct(1, {
        action: 'UPDATE_STATION_TIME',
        maDangKy: s.reg,
        maTram: s.finish.id,
        timestampMoi: new Date(s.gunTime + 65000).toISOString(),
      })
      .expect(201);
    const corrected = (await lookup(s.race.id).expect(200)).body;
    expect(corrected).toMatchObject({
      trangThai: 'DA_CAP_NHAT',
      version: { versionNumber: 2 },
      gunTimeRoundedSec: 65,
      maGiai: s.race.id,
    });
    expect(corrected.mocQuaTram.at(-1).quaLuc).toBe(
      new Date(s.gunTime + 65000).toISOString(),
    );
    expect(
      (await s.http.get(first.ketQuaChinhThucUrl).expect(200)).body.items[0]
        .gunTimeRoundedSec,
    ).toBe(60);
    expect(
      (
        await s.prisma.raceDistance.findUniqueOrThrow({
          where: { id: s.dist.id },
        })
      ).firstPublishedAt?.toISOString(),
    ).toBe(published);
    expect((await lookup(other.id).expect(200)).body.trangThai).toBe(
      'TAM_THOI',
    );
    const spec = (await s.http.get('/docs-json').expect(200)).body;
    expect(
      Object.values(
        spec.paths as Record<string, Record<string, { summary?: string }>>,
      )
        .flatMap(Object.values)
        .filter((op) => op.summary?.startsWith('API-90 ')),
    ).toHaveLength(1);
    const defs = Object.values(
      spec.paths as Record<string, Record<string, { summary?: string }>>,
    ).flatMap(Object.values);
    const numbers = new Set(
      defs.flatMap((op) => op.summary?.match(/^API-(\d+)\b/)?.[1] ?? []),
    );
    // 104 cấu hình chuyển khoản, 105–107 Google Identity Services.
    expect(numbers).toEqual(
      new Set(
        Array.from({ length: 107 }, (_, i) => String(i + 1).padStart(2, '0')),
      ),
    );
    const operation = spec.paths['/api/v1/public/{scope}/{id}/leaderboard'].get;
    expect(
      operation.responses['200'].content['application/json'].schema.oneOf,
    ).toHaveLength(4);
  }, 40000);
  it.each(['DNF', 'DNS', 'DSQ'])(
    'P1-15: %s with finish evidence has no public finish time in either scope',
    async (status) => {
      const s = await fixture();
      await s.verify().expect(200);
      await s
        .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đối soát' })
        .expect(200);
      await s.publish().expect(200);
      const bib = (
        await s.prisma.registrationOrder.findUniqueOrThrow({
          where: { id: s.reg },
        })
      ).bibNumber!;
      await s
        .correct(1, {
          action: 'UPDATE_COMPETITION_STATUS',
          maDangKy: s.reg,
          ttThiDauMoi: status,
        })
        .expect(201);
      const race = (
        await s.http
          .get(s.base + '/public/races/' + s.race.id + '/leaderboard')
          .query({ soBIB: bib })
          .expect(200)
      ).body;
      const board = (await s.http.get(race.ketQuaChinhThucUrl).expect(200)).body
        .items[0];
      for (const view of [race, board])
        expect(view).toMatchObject({
          ttThiDau: status,
          gunTimeRoundedSec: null,
          chipTimeRoundedSec: null,
          pace: null,
          hangGioiTinh: null,
          hangNhomTuoi: null,
        });
      expect(race.choXacMinh).toBe(false);
      expect(board.hang).toBeNull();
      expect(race.mocQuaTram).toHaveLength(2);
      expect(
        (
          await s.prisma.athleteResult.findUniqueOrThrow({
            where: { id: s.resultId },
          })
        ).gunTimeSeconds,
      ).toBe(60);
    },
    40000,
  );
  it('P1-16/17: corrections wait for the template, partial batches, delayed and exhausted jobs, unchanged runner', async () => {
    const s = await fixture(false, active);
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đã đối soát' })
      .expect(200);
    await s.publish().expect(200);
    const root = s.base + '/organizer/distances/' + s.dist.id + '/certificates';
    const batch = () =>
      s.http
        .post(root + '/generate-batch')
        .set('Authorization', s.auth)
        .expect(202);
    const status = async () =>
      (
        await s.http
          .get(root + '/batch-status')
          .set('Authorization', s.auth)
          .expect(200)
      ).body;
    const get = (id: string, token = s.other) =>
      s.http
        .get(s.base + '/runner/results/' + id + '/certificate')
        .set('Authorization', token);
    const correction = (v: number, seconds: number) =>
      s
        .correct(v, {
          action: 'UPDATE_STATION_TIME',
          maDangKy: s.reg,
          maTram: s.finish.id,
          timestampMoi: new Date(s.gunTime + seconds * 1000).toISOString(),
        })
        .expect(201);
    expect((await correction(1, 58)).body).toMatchObject({
      certificateTemplateRequired: true,
      certificateJobCount: 0,
    });
    expect((await status()).status).toBe('TEMPLATE_REQUIRED');
    expect(
      await s.prisma.outboxJob.count({ where: { type: 'GENERATE_CERT_PDF' } }),
    ).toBe(0);
    await s.http
      .put(s.base + '/organizer/races/' + s.race.id + '/certificate-template')
      .set('Authorization', s.auth)
      .field('layoutConfigJson', JSON.stringify(data))
      .attach('backgroundImage', png, 'official.png')
      .expect(200);
    const current = async (id: string) =>
      (
        await s.prisma.leaderboardEntry.findFirstOrThrow({
          where: { registrationId: id },
          orderBy: { leaderboardVersion: { versionNumber: 'desc' } },
        })
      ).athleteResultId;
    const peer = await current(s.peer!.id);
    const original = (await get(peer, s.peer!.token).expect(200)).body;
    expect(await status()).toMatchObject({
      status: 'PARTIAL',
      generatedActiveCount: 1,
      totalEligibleFinishers: 2,
    });
    await batch();
    const id = await current(s.reg);
    const where = { deduplicationKey: 'result-cert:' + id };
    await s.prisma.outboxJob.update({
      where,
      data: { status: 'CANCELED', attempts: 1, completedAt: new Date() },
    });
    expect((await get(id).expect(409)).body.code).toBe('CERT_ADMIN_REQUIRED');
    expect(await status()).toMatchObject({ failedCount: 1, status: 'FAILED' });
    await batch();
    expect(await s.prisma.outboxJob.findUnique({ where })).toMatchObject({
      status: 'PENDING',
      completedAt: null,
      attempts: 0,
      leaseToken: null,
      lockedBy: null,
      leaseExpiresAt: null,
    });
    const later = new Date(Date.now() + 120000);
    await s.prisma.outboxJob.update({ where, data: { availableAt: later } });
    expect((await get(id).expect(503)).body.code).toBe('CERT_RETRY_WAIT');
    await s.prisma.outboxJob.update({
      where,
      data: {
        status: 'PROCESSING',
        lockedBy: 'worker',
        leaseExpiresAt: later,
        leaseToken: randomUUID(),
        attempts: 1,
        maxAttempts: 1,
      },
    });
    expect((await get(id).expect(503)).body.code).toBe('CERT_PROCESSING');
    await s.prisma.outboxJob.update({
      where,
      data: { leaseExpiresAt: new Date(Date.now() - 60000) },
    });
    expect((await get(id).expect(409)).body.code).toBe('CERT_ADMIN_REQUIRED');
    await batch();
    const results = await Promise.all([get(id), get(id)]);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(
      results.every(
        (r) => r.status === 200 || r.body.code === 'CERT_PROCESSING',
      ),
    ).toBe(true);
    expect(await status()).toMatchObject({
      status: 'COMPLETED',
      generatedActiveCount: 2,
    });
    expect((await correction(2, 56)).body.certificateJobCount).toBe(1);
    await batch();
    const retained = await get(await current(s.peer!.id), s.peer!.token).expect(
      200,
    );
    expect(retained.body).toMatchObject({
      id: original.id,
      issuedVersion: 2,
      currentVersion: 3,
    });
    expect(await status()).toMatchObject({
      generatedActiveCount: 1,
      queuedCount: 1,
    });
    await get(await current(s.reg)).expect(200);
    expect(
      await s.prisma.eCertificate.count({ where: { validityStatus: 'VALID' } }),
    ).toBe(2);
    expect(
      await s.prisma.eCertificate.count({
        where: { validityStatus: 'REVOKED' },
      }),
    ).toBe(1);
  }, 40000);
  it('UC12 runner obtains their first PDF on demand after publication', async () => {
    const s = await fixture();
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đã đối soát' })
      .expect(200);
    await s.publish().expect(200);
    const path = s.base + '/runner/results/' + s.resultId + '/certificate';
    await s.http.get(path).set('Authorization', s.auth).expect(404);
    expect(
      (await s.http.get(path).set('Authorization', s.other).expect(409)).body
        .code,
    ).toBe('CERT_TEMPLATE_REQUIRED');
    await s.http
      .put(s.base + '/organizer/races/' + s.race.id + '/certificate-template')
      .set('Authorization', s.auth)
      .field('layoutConfigJson', JSON.stringify(data))
      .attach('backgroundImage', png, 'nen.png')
      .expect(200);
    expect(
      (await s.http.get(path).set('Authorization', s.other).expect(200)).body
        .validityStatus,
    ).toBe('ACTIVE');
    await s.http
      .get(path)
      .set('Authorization', s.other)
      .query({ download: 'true' })
      .expect(200);
    expect(await s.prisma.certificateBatch.count()).toBe(1);
    expect(
      await s.prisma.outboxJob.count({
        where: { type: 'GENERATE_CERT_PDF', athleteResultId: s.resultId },
      }),
    ).toBe(1);
  }, 40000);
  it('UC12 certificate batch pins template, supports retries, owner access, replacement and revocation', async () => {
    const s = await fixture(),
      worker = env().app.get(ResultWorker),
      root = s.base + '/organizer/distances/' + s.dist.id + '/certificates',
      tmpl = s.base + '/organizer/races/' + s.race.id + '/certificate-template';
    const batch = () =>
      s.http.post(root + '/generate-batch').set('Authorization', s.auth);
    const status = () =>
      s.http.get(root + '/batch-status').set('Authorization', s.auth);
    const cert = (id = s.resultId, token = s.other) =>
      s.http
        .get(s.base + '/runner/results/' + id + '/certificate')
        .set('Authorization', token);
    await batch().expect(409);
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Đã đối soát' })
      .expect(200);
    expect((await batch().expect(409)).body.code).toBe(
      'CERT_TEMPLATE_REQUIRED',
    );
    const put = (cfg: object, img = png) =>
      s.http
        .put(tmpl)
        .set('Authorization', s.auth)
        .field('layoutConfigJson', JSON.stringify(cfg))
        .attach('backgroundImage', img, 'mau.png');
    await put({ fields: [] }).expect(400);
    await put(data, Buffer.from('hỏng')).expect(400);
    await put(data).expect(200);
    expect(
      (
        await s.http
          .get(tmpl + '/preview')
          .set('Authorization', s.auth)
          .buffer(true)
          .parse(binary)
          .expect(200)
      ).body
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    const first = (await batch().expect(202)).body;
    expect((await batch().expect(202)).body.batchJobId).toBe(first.batchJobId);
    expect((await status().expect(200)).body).toMatchObject({
      totalEligibleFinishers: 1,
      queuedCount: 1,
      status: 'IN_PROGRESS',
    });
    await s.prisma.outboxJob.update({
      where: { deduplicationKey: 'result-cert:' + s.resultId },
      data: {
        status: 'DEAD_LETTER',
        attempts: 3,
        lastError: 'RESULT_POST_PROCESS_FAILED',
      },
    });
    expect((await status().expect(200)).body).toMatchObject({
      status: 'FAILED',
      failedResults: [{ athleteResultId: s.resultId }],
    });
    await batch().expect(202);
    await worker.runOnce();
    await cert().expect(404);
    expect((await status().expect(200)).body).toMatchObject({
      generatedActiveCount: 1,
      status: 'COMPLETED',
    });
    await s.publish().expect(200);
    await cert(s.resultId, s.auth).expect(404);
    expect((await cert().expect(200)).body.validityStatus).toBe('ACTIVE');
    expect(
      (
        await cert()
          .query({ download: 'true' })
          .buffer(true)
          .parse(binary)
          .expect(200)
      ).body
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    await s
      .correct(1, {
        action: 'UPDATE_STATION_TIME',
        maDangKy: s.reg,
        maTram: s.finish.id,
        timestampMoi: new Date(s.gunTime + 70000).toISOString(),
      })
      .expect(201);
    expect((await cert().expect(200)).body.replacedByCertificateId).toBeNull();
    for (let i = 0; i < 8; i++) await worker.runOnce();
    expect((await cert().expect(200)).body.replacedByCertificateId).toEqual(
      expect.any(String),
    );
    await s
      .correct(2, {
        action: 'UPDATE_COMPETITION_STATUS',
        maDangKy: s.reg,
        ttThiDauMoi: 'DNF',
      })
      .expect(201);
    expect(
      (await cert().query({ download: 'true' }).expect(410)).body,
    ).toMatchObject({
      code: 'CERTIFICATE_REVOKED_NOT_ELIGIBLE',
      replacedByCertificateId: null,
    });
  }, 40000);
}
