import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { MailWorker } from '../src/mail/mail.worker.js';
import { MailService } from '../src/mail/mail.service.js';

type Account = { user: { id: string }; session: { accessToken: string } };
export function raceScenarios(
  env: () => { app: NestExpressApplication; prisma: PrismaClient },
  active: (email: string) => Promise<Account>,
) {
  it('API-12..21: owner, private draft, clone boundaries, Word, direct and pending proof, cancellation delivery', async () => {
    const { app, prisma } = env(),
      http = request(app.getHttpServer()),
      base = '/api/v1/organizer/races',
      pub = '/api/v1/public/races';
    const owner = await active('owner@test.invalid'),
      other = await active('other@test.invalid');
    const token = 'Bearer ' + owner.session.accessToken,
      outsider = 'Bearer ' + other.session.accessToken;
    const d = {
      tenGiai: 'Giải thử',
      moTa: 'Cộng đồng',
      dieuLeUrl: 'https://example.org/rules',
      phienBanDieuLe: '1',
      diaDiem: 'Huế',
      thoiGianToChuc: '2099-10-05T00:00:00Z',
      hanMoDangKy: '2099-08-01T00:00:00Z',
      hanDongDangKy: '2099-10-01T00:00:00Z',
      donViToChuc: 'BTC',
      quyMoDuKien: 200,
      thongTinLienHe: 'BTC@example.org',
    };
    const agreed = { ...d, dongYDieuKhoan: true };
    await http.post(base).send(agreed).expect(401);
    await http.post(base).set('Authorization', token).send(agreed).expect(403);
    await prisma.organizer.create({ data: { id: owner.user.id } });
    await http
      .post(base)
      .set('Authorization', token)
      .send({ ...agreed, hanMoDangKy: d.thoiGianToChuc })
      .expect(400);
    // Tạo giải bắt buộc BTC đồng ý điều khoản; bằng chứng nằm trong audit log.
    await http.post(base).set('Authorization', token).send(d).expect(400);
    const id = (
      await http.post(base).set('Authorization', token).send(agreed).expect(201)
    ).body.maGiai as string;
    expect(
      await prisma.auditLog.count({
        where: { entityId: id, action: 'ACCEPT_ORGANIZER_TERMS' },
      }),
    ).toBe(1);
    const url = base + '/' + id;
    const staff = await active('specialist@test.invalid');
    const specialist = 'Bearer ' + staff.session.accessToken;
    await prisma.raceStaff.create({
      data: {
        id: staff.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
      },
    });
    const scope = { staffId: staff.user.id, raceId: id };
    await prisma.staffAssignment.create({
      data: { ...scope, grantedRights: [] },
    });
    expect(
      (await http.get(base).set('Authorization', specialist).expect(200)).body
        .total,
    ).toBe(1);
    await http.get(url).set('Authorization', specialist).expect(404);
    await prisma.staffAssignment.update({
      where: { staffId_raceId: scope },
      data: { grantedRights: ['VIEW_PROVISIONAL_RESULTS'] },
    });
    await http.get(url).set('Authorization', specialist).expect(200);
    await http.put(url).set('Authorization', specialist).send(d).expect(404);
    await prisma.staffAssignment.update({
      where: { staffId_raceId: scope },
      data: { permissionStatus: 'REVOKED' },
    });
    await http.get(url).set('Authorization', specialist).expect(404);
    await http.get(pub + '/' + id).expect(404);
    await http.put(url).set('Authorization', outsider).send(d).expect(404);
    await http
      .put(url)
      .set('Authorization', token)
      .send({ ...d, tenGiai: 'Giải A', choPhepTheoDoiTrucTiep: true })
      .expect(200);
    expect(
      (await http.get(base).set('Authorization', token).expect(200)).body.total,
    ).toBe(1);
    await http
      .post(url + '/dossier/pending-word')
      .set('Authorization', token)
      .expect(400);
    const c = await prisma.raceDistance.create({
      data: {
        raceId: id,
        name: '5 km',
        distanceKm: 5,
        entryFee: 0,
        ageGroups: {
          create: {
            label: '18+',
            minAge: 18,
            maxAge: 99,
            genderCategory: 'MALE',
          },
        },
        startWaves: { create: { name: 'W1' } },
        checkpoints: {
          create: [
            {
              sequenceOrder: 1,
              cumulativeDistanceKm: 0,
              checkpointType: 'START',
            },
            {
              sequenceOrder: 2,
              cutoffDurationSeconds: 7200,
              cumulativeDistanceKm: 5,
              checkpointType: 'FINISH',
            },
          ],
        },
      },
      include: { ageGroups: true },
    });
    const cloneData = {
      tenGiaiMoi: 'B',
      hanMoDangKyMoi: d.hanMoDangKy,
      hanDongDangKyMoi: d.hanDongDangKy,
      thoiGianToChucMoi: d.thoiGianToChuc,
    };
    const copy = (body: object) =>
      http
        .post(url + '/clone')
        .set('Authorization', token)
        .send(body);
    await copy(cloneData).expect(400);
    await copy({ ...cloneData, dongYDieuKhoan: false }).expect(400);
    expect(await prisma.race.count({ where: { sourceRaceId: id } })).toBe(0);
    const clone = (
      await copy({ ...cloneData, dongYDieuKhoan: true }).expect(201)
    ).body.maGiai as string;
    const evidence = await prisma.auditLog.findMany({
      where: { entityId: clone, action: 'ACCEPT_ORGANIZER_TERMS' },
    });
    expect(evidence).toHaveLength(1);
    expect(evidence[0].actorUserId).toBe(owner.user.id);
    expect(evidence[0].afterData).toMatchObject({
      phienBanDieuKhoan: expect.any(String),
    });
    const cd = (
      await http
        .get(base + '/' + clone)
        .set('Authorization', token)
        .expect(200)
    ).body.cuLy[0];
    expect(
      (await http.get(url).set('Authorization', token).expect(200)).body
        .choPhepTheoDoiTrucTiep,
    ).toBe(true);
    // QR nhận tiền của BTC: chỉ chủ giải được tải/gỡ; ảnh phải đúng chữ ký PNG/JPEG/WEBP.
    const account = {
      tenNganHang: 'Ngân hàng A',
      soTaiKhoan: '00123456',
      daXacNhan: true,
    };
    const bankUrl = url + '/payment-account';
    const save = (body: object) =>
      http.put(bankUrl).set('Authorization', token).send(body);
    await http
      .put(bankUrl)
      .set('Authorization', outsider)
      .send(account)
      .expect(404);
    await save({ ...account, daXacNhan: false }).expect(400);
    await save({ ...account, tenNganHang: ' ' }).expect(400);
    await save({ ...account, soTaiKhoan: 123456 }).expect(400);
    await save({ ...account, soTaiKhoan: '123abc' }).expect(400);
    const bank = await save(account).expect(200);
    expect(bank.body.soTaiKhoan).toBe('00123456');
    const png = await sharp({
      create: { width: 96, height: 96, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    await http
      .put(url + '/payment-qr')
      .set('Authorization', token)
      .attach('anhQR', png.subarray(0, 10), 'qr.png')
      .expect(400);
    await http
      .put(url + '/payment-qr')
      .set('Authorization', outsider)
      .attach('anhQR', png, 'qr.png')
      .expect(404);
    await http
      .put(url + '/payment-qr')
      .set('Authorization', token)
      .attach('anhQR', Buffer.from('<svg/>'), 'qr.png')
      .expect(400);
    await http
      .put(url + '/payment-qr')
      .set('Authorization', token)
      .attach('anhQR', png, 'qr.png')
      .expect(200);
    expect(
      (await http.get(url).set('Authorization', token).expect(200)).body
        .maQRThanhToan,
    ).toBe('data:image/png;base64,' + png.toString('base64'));
    await http
      .delete(url + '/payment-qr')
      .set('Authorization', token)
      .expect(200);
    expect(
      (await http.get(url).set('Authorization', token).expect(200)).body
        .maQRThanhToan,
    ).toBeNull();
    expect(
      (
        await http
          .get(base + '/' + clone)
          .set('Authorization', token)
          .expect(200)
      ).body.choPhepTheoDoiTrucTiep,
    ).toBe(false);
    const qrLogs = await prisma.auditLog.findMany({
      where: {
        entityId: id,
        action: { in: ['SET_PAYMENT_QR', 'REMOVE_PAYMENT_QR'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(qrLogs).toHaveLength(2);
    expect(qrLogs[0].actorUserId).toBe(owner.user.id);
    expect(qrLogs[0].afterData).toEqual({
      qrSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(qrLogs[1].beforeData).toEqual(qrLogs[0].afterData);
    expect(qrLogs[1].afterData).toEqual({ qrSha256: null });
    await http
      .put(url + '/payment-qr')
      .set('Authorization', token)
      .attach('anhQR', png, 'qr.png')
      .expect(200);
    await save(account).expect(200);
    expect(
      (await prisma.race.findUniqueOrThrow({ where: { id } })).paymentQrImage,
    ).not.toBeNull();
    await save({ ...account, soTaiKhoan: '00654321' }).expect(200);
    expect(
      (await prisma.race.findUniqueOrThrow({ where: { id } })).paymentQrImage,
    ).toBeNull();
    const bankLogs = await prisma.auditLog.findMany({
      where: { entityId: id, action: 'SET_PAYMENT_ACCOUNT' },
    });
    expect(bankLogs).toHaveLength(2);
    expect(JSON.stringify(bankLogs)).not.toContain(account.soTaiKhoan);
    expect(cd.tram).toHaveLength(2);
    expect(cd.wave).toHaveLength(0);
    expect(cd.maCuLy).not.toBe(c.id);
    await prisma.startWave.create({ data: { distanceId: cd.maCuLy } });
    const word = await http
      .post(url + '/dossier/pending-word')
      .set('Authorization', token)
      .expect(200);
    expect(word.headers['content-disposition']).toContain('.docx');
    const bytes = (
      await prisma.approvalDossier.findUniqueOrThrow({ where: { raceId: id } })
    ).wordContent!;
    expect(strFromU8(unzipSync(bytes)['word/document.xml'])).toContain(
      'Giải A',
    );
    const submit = (rid: string, consent: string, buf: Buffer) =>
      http
        .post(base + '/' + rid + '/dossier/submit-proof')
        .set('Authorization', token)
        .field('camKet100', consent)
        .attach('fileDauMoc', buf, 'signed.docx');
    await submit(id, 'false', Buffer.from(bytes)).expect(400);
    await submit(id, 'true', Buffer.from('wrong')).expect(400);
    await submit(id, 'true', Buffer.from(bytes)).expect(200);
    await http
      .put(url)
      .set('Authorization', token)
      .send({ ...d, tenGiai: 'Tên đã khác' })
      .expect(409);
    await http
      .put(url)
      .set('Authorization', token)
      .send({ choPhepTheoDoiTrucTiep: false })
      .expect(200);
    const approved = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'APPROVE_DOSSIER' },
    });
    expect(approved.afterData).toMatchObject({
      snapshot: { tenGiai: 'Giải A' },
    });
    await submit(clone, 'true', Buffer.from(bytes)).expect(200);
    expect(
      (await http.get(pub + '?keyword=Giải&status=APPROVED').expect(200)).body
        .total,
    ).toBe(1);
    const detail = (await http.get(pub + '/' + id).expect(200)).body;
    expect(detail.hoSo).toBeUndefined();
    const managed = (
      await http.get(url).set('Authorization', token).expect(200)
    ).body;
    for (const response of [detail, managed]) {
      expect(
        response.cuLy[0].tram.map(
          (p: { gioiHanCotPhut: number | null }) => p.gioiHanCotPhut,
        ),
      ).toEqual([null, 120]);
      expect(response.cuLy[0].tram[1]).not.toHaveProperty(
        'cutoffDurationSeconds',
      );
    }
    await prisma.checkpoint.updateMany({
      where: { distanceId: c.id, sequenceOrder: 2 },
      data: { cutoffDurationSeconds: 90 },
    });
    expect(
      (await http.get(pub + '/' + id).expect(200)).body.cuLy[0].tram[1]
        .gioiHanCotPhut,
    ).toBe(1.5);
    expect(detail.cuLy[0].tram).toHaveLength(2);
    await prisma.registrationOrder.create({
      data: {
        raceId: id,
        amountDue: 0,
        snapshotCapturedAt: new Date(),
        ageOnRaceDaySnapshot: 30,
        genderCategorySnapshot: 'MALE',
        ageGroupIdSnapshot: c.ageGroups[0].id,
        ageGroupLabelSnapshot: '18+',
        ageGroupMinSnapshot: 18,
        ageGroupMaxSnapshot: 99,
        paymentExpiresAt: new Date(Date.now() + 600000),
        registrationEntry: {
          create: { runnerId: other.user.id, distanceId: c.id },
        },
      },
    });
    const cancel = () =>
      http
        .patch(url + '/cancel')
        .set('Authorization', token)
        .send({ lyDoHuy: 'Thời tiết' });
    expect((await cancel().expect(200)).body.soNguoiNhan).toBe(1);
    await cancel().expect(409);
    await http.get(pub + '/' + id).expect(404);
    const note = await prisma.raceNotification.findFirstOrThrow({
      where: { userId: other.user.id, raceId: id },
    });
    const deliver = vi
      .spyOn(app.get(MailService), 'deliver')
      .mockResolvedValue(undefined);
    await prisma.outboxJob.updateMany({
      where: { deduplicationKey: { startsWith: 'auth-mail:' } },
      data: { status: 'CANCELED' },
    });
    await app.get(MailWorker).runOnce();
    expect(deliver).toHaveBeenCalledWith(
      expect.any(String),
      'other@test.invalid',
      expect.any(String),
      note.message,
    );
    await prisma.race.update({
      where: { id: clone },
      data: { status: 'IN_PROGRESS' },
    });
    const locked = await http
      .put(base + '/' + clone)
      .set('Authorization', token)
      .send({ ...d, diaDiem: 'Hà Nội' })
      .expect(409);
    expect(locked.body.code).toBe('RACE_CONFIG_LOCKED');
    for (const status of ['COMPLETED', 'CANCELED'] as const) {
      await prisma.race.update({
        where: { id: clone },
        data: { status, paymentQrImage: 'unchanged' },
      });
      const qrUrl = base + '/' + clone + '/payment-qr';
      await http
        .put(base + '/' + clone + '/payment-account')
        .set('Authorization', token)
        .send(account)
        .expect(409);
      await http
        .put(qrUrl)
        .set('Authorization', token)
        .attach('anhQR', png, 'qr.png')
        .expect(409);
      await http.delete(qrUrl).set('Authorization', token).expect(409);
      expect(
        (await prisma.race.findUniqueOrThrow({ where: { id: clone } }))
          .paymentQrImage,
      ).toBe('unchanged');
      expect(
        await prisma.auditLog.count({
          where: {
            entityId: clone,
            action: { in: ['SET_PAYMENT_QR', 'REMOVE_PAYMENT_QR'] },
          },
        }),
      ).toBe(0);
    }
  }, 30000);
}
