import { resultScenarios } from './results.scenarios.js';
import { rfidBridgeScenario } from './rfid-bridge.scenario.js';
import { timingScenarios } from './timing.scenarios.js';
import { operationsScenarios } from './operations.scenarios.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import Excel from 'exceljs';
import { MailWorker } from '../src/mail/mail.worker.js';
import { MailService } from '../src/mail/mail.service.js';
type Active = (email: string) => Promise<{
  user: { id: string };
  session: { accessToken: string; refreshToken: string };
}>;
const secret = 'uc05_only_for_tests_0123456789ABCDEF';
function sign(fields: Record<string, string>) {
  const encoded = Object.keys(fields)
    .sort()
    .map(
      (k) =>
        encodeURIComponent(k) +
        '=' +
        encodeURIComponent(fields[k]).replaceAll('%20', '+'),
    )
    .join('&');
  return createHmac('sha512', secret).update(encoded).digest('hex');
}
export function registrationFixture(
  env: () => { app: NestExpressApplication; prisma: PrismaClient },
  active: Active,
) {
  return async function setup(fee = 100000, capacity = 5, complete = true) {
    const { app, prisma } = env(),
      http = request(app.getHttpServer()),
      base = '/api/v1';
    const a = await active('a@uc05.invalid'),
      b = await active('b@uc05.invalid');
    await prisma.user.updateMany({
      where: { id: { in: [a.user.id, b.user.id] } },
      data: { gender: 'MALE', dateOfBirth: new Date('1998-08-20') },
    });
    await prisma.organizer.create({ data: { id: a.user.id } });
    const race = await prisma.race.create({
      data: {
        organizerId: a.user.id,
        name: 'UC05',
        paymentBankName: 'Ngân hàng thử nghiệm',
        paymentAccountNumber: '00123456',
        status: 'APPROVED',
        rulesVersion: '1',
        registrationOpensAt: new Date(Date.now() - 86400000),
        registrationDeadline: new Date(Date.now() + 86400000),
        eventDate: new Date(Date.now() + 2 * 86400000),
      },
    });
    const dist = await prisma.raceDistance.create({
      data: {
        raceId: race.id,
        name: '5K',
        distanceKm: 5,
        entryFee: fee,
        capacity,
        minAge: 12,
        ...(complete
          ? {
              startWaves: { create: { scheduledStartTime: race.eventDate } },
              checkpoints: {
                create: [
                  {
                    sequenceOrder: 0,
                    checkpointType: 'START' as const,
                    cumulativeDistanceKm: 0,
                  },
                  {
                    sequenceOrder: 1,
                    checkpointType: 'FINISH' as const,
                    cumulativeDistanceKm: 5,
                    cutoffDurationSeconds: 7200,
                  },
                ],
              },
            }
          : {}),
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
    const fields = {
      coAo: 'M',
      dongYDieuLe: true,
      phienBanDieuLe: '1',
      maCuLy: dist.id,
    };
    const auth = 'Bearer ' + a.session.accessToken,
      other = 'Bearer ' + b.session.accessToken;
    const register = (
      token = auth,
      key = randomUUID(),
      body: object = fields,
    ) =>
      http
        .post(base + '/registrations')
        .set('Authorization', token)
        .set('Idempotency-Key', key)
        .send(body);
    const online = (id: string, key = randomUUID(), token = auth) =>
      http
        .post(base + '/payments/online/create')
        .set('Authorization', token)
        .set('Idempotency-Key', key)
        .send({
          maDangKy: id,
          returnUrl: 'http://localhost:3000/payments/return',
        });
    const callback = (
      ref: string,
      no: string,
      response = '00',
      amount = '10000000',
      paidAt?: string,
    ) => {
      const p = {
        ...(paidAt ? { vnp_PayDate: paidAt } : {}),
        vnp_TmnCode: 'TESTUC05',
        vnp_TxnRef: ref,
        vnp_TransactionNo: no,
        vnp_Amount: amount,
        vnp_ResponseCode: response,
        vnp_TransactionStatus: response === '00' ? '00' : '02',
      };
      return { ...p, vnp_SecureHash: sign(p) };
    };
    const hook = base + '/payments/online/webhook';
    return {
      prisma,
      http,
      base,
      a,
      b,
      race,
      dist,
      fields,
      auth,
      other,
      register,
      online,
      callback,
      hook,
    };
  };
}
export function registrationScenarios(
  env: Parameters<typeof registrationFixture>[0],
  active: Active,
) {
  const setup = registrationFixture(env, active);
  operationsScenarios(setup);
  it('API-38/41: paid registrations require a bank account, only the owner of the order can read it', async () => {
    const s = await setup();
    const bank = {
      paymentBankName: 'Ngân hàng thử nghiệm',
      paymentAccountNumber: '00123456',
    };
    const where = { id: s.race.id };
    await s.prisma.race.update({
      where,
      data: { paymentBankName: null, paymentAccountNumber: null },
    });
    const blocked = await s.register().expect(409);
    expect(blocked.body.code).toBe('PAYMENT_ACCOUNT_REQUIRED');
    expect(await s.prisma.registrationOrder.count()).toBe(0);
    await s.prisma.race.update({ where, data: bank });
    const publicRace = await s.http
      .get(s.base + '/public/races/' + s.race.id)
      .expect(200);
    expect(publicRace.body.coTaiKhoanNhanTien).toBe(true);
    expect(JSON.stringify(publicRace.body)).not.toContain(
      bank.paymentAccountNumber,
    );
    const entry = await s.register().expect(201);
    const path = s.base + '/runner/registrations/' + entry.body.maDangKy;
    await s.http.get(path).set('Authorization', s.other).expect(404);
    const result = await s.http
      .get(path)
      .set('Authorization', s.auth)
      .expect(200);
    expect(result.body.chuyenKhoan).toEqual({
      tenNganHang: bank.paymentBankName,
      soTaiKhoan: bank.paymentAccountNumber,
      maQRThanhToan: null,
    });
  }, 30000);
  it('P0-01: inclusive 29/30 boundary follows the race date in Vietnam', async () => {
    const s = await setup();
    const year = new Date().getUTCFullYear() + 1;
    // Jan 2, 00:15 in Vietnam, still Jan 1 UTC.
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { eventDate: new Date(Date.UTC(year, 0, 1, 17, 15)) },
    });
    await s.prisma.ageGroup.updateMany({
      where: { distanceId: s.dist.id },
      data: { maxAge: 29, label: '12–29' },
    });
    await s.prisma.ageGroup.create({
      data: {
        distanceId: s.dist.id,
        minAge: 30,
        maxAge: 125,
        genderCategory: 'MALE',
        label: '30+',
      },
    });
    for (const [user, token, day, age, label] of [
      [s.a.user.id, s.auth, 3, 29, '12–29'],
      [s.b.user.id, s.other, 2, 30, '30+'],
    ] as const) {
      await s.prisma.user.update({
        where: { id: user },
        data: { dateOfBirth: new Date(Date.UTC(year - 30, 0, day)) },
      });
      const id = (await s.register(token).expect(201)).body.maDangKy;
      expect(
        await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({
        ageOnRaceDaySnapshot: age,
        ageGroupLabelSnapshot: label,
      });
    }
  }, 30000);
  it('P0-01: protect used ranges and race-day ages, retain historical labels', async () => {
    const s = await setup();
    const path = s.base + '/organizer/distances/' + s.dist.id + '/age-groups';
    const edit = (ageGroups: object[]) =>
      s.http.put(path).set('Authorization', s.auth).send({ ageGroups });
    const g = await s.prisma.ageGroup.findFirstOrThrow({
      where: { distanceId: s.dist.id },
    });
    const row = {
      maNhomTuoi: g.id,
      tenNhom: 'New label',
      gioiTinhPhanHang: 'MALE',
      tuoiMin: 12,
      tuoiMax: 125,
    };
    const id = (await s.register().expect(201)).body.maDangKy;
    await edit([{ ...row, tuoiMax: 105 }]).expect(409);
    await edit([{ ...row, gioiTinhPhanHang: 'FEMALE' }]).expect(409);
    await edit([row]).expect(200);
    const changeDate = (time: number) =>
      s.http
        .put(s.base + '/organizer/races/' + s.race.id)
        .set('Authorization', s.auth)
        .send({
          tenGiai: 'UC05',
          moTa: 'Test',
          diaDiem: 'HCM',
          donViToChuc: 'BTC',
          quyMoDuKien: 100,
          thongTinLienHe: 'BTC',
          dieuLeUrl: 'https://example.org/rules',
          phienBanDieuLe: '1',
          hanMoDangKy: s.race.registrationOpensAt!.toISOString(),
          hanDongDangKy: s.race.registrationDeadline!.toISOString(),
          thoiGianToChuc: new Date(time).toISOString(),
        });
    const localMidnight =
      Math.floor((+s.race.eventDate! + 7 * 3600000) / 86400000) * 86400000 -
      7 * 3600000;
    // Even a historical race missing its dossier must keep its approved schedule.
    expect(
      (await changeDate(localMidnight + 12 * 3600000).expect(409)).body.code,
    ).toBe('RACE_CONFIG_LOCKED');
    // Isolate the independent age guard on an editable legacy record.
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'DRAFT' },
    });
    await changeDate(localMidnight + 12 * 3600000).expect(200);
    expect(
      (await changeDate(+s.race.eventDate! + 370 * 86400000).expect(409)).body
        .code,
    ).toBe('RACE_AGE_SNAPSHOT_CONFLICT');
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .ageGroupLabelSnapshot,
    ).toBe('12+');
  }, 30000);
  it('P0-04: renewal is scoped to the submitter or runner and rolls the entire Excel batch back', async () => {
    const s = await setup(),
      rep = await active('another-rep@uc05.invalid');
    const admin = 'Bearer ' + rep.session.accessToken;
    await s.prisma.raceGroupRepresentative.createMany({
      data: [s.a.user.id, rep.user.id].map((userId) => ({
        userId,
        raceId: s.race.id,
      })),
    });
    const group = async (token: string, emails: string[], status: number) => {
      const wb = new Excel.Workbook();
      wb.addWorksheet('VDV').addRows([
        ['email', 'coAo'],
        ...emails.map((e) => [e + '@uc05.invalid', 'L']),
      ]);
      return s.http
        .post(s.base + '/registrations/group-excel')
        .set('Authorization', token)
        .field('maCuLy', s.dist.id)
        .field('dongYDieuLe', 'true')
        .field('phienBanDieuLe', '1')
        .attach(
          'fileExcel',
          Buffer.from(await wb.xlsx.writeBuffer()),
          'runners.xlsx',
        )
        .expect(status);
    };
    const id = (await group(s.auth, ['b'], 201)).body.items[0].maDangKy;
    const expire = () =>
      s.prisma.registrationOrder.update({
        where: { id },
        data: {
          createdAt: new Date(Date.now() - 3600000),
          paymentExpiresAt: new Date(Date.now() - 60000),
        },
      });
    await expire();
    await group(admin, ['b'], 403);
    await group(s.auth, ['b'], 201);
    await expire();
    await s.register(s.other).expect(201);
    await expire();
    await group(s.auth, ['a', 'b'], 403);
    expect(await s.prisma.registrationOrder.count()).toBe(1);
    expect(
      await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ shirtSize: 'M', submittedByUserId: s.b.user.id });
    expect(
      await s.prisma.auditLog.count({
        where: { entityId: id, action: 'RENEW_REGISTRATION_HOLD' },
      }),
    ).toBe(2);
  }, 30000);
  timingScenarios(setup);
  rfidBridgeScenario(setup, env);
  resultScenarios(setup, env, active);
  it('38/40/41/42/43: immutable price, private orders, idempotency, signed settlement, replay and overpayment', async () => {
    const s = await setup(),
      key = randomUUID(),
      o = (await s.register(s.auth, key).expect(201)).body,
      id = o.maDangKy;
    expect((await s.register(s.auth, key).expect(201)).body).toEqual(o);
    await s.register(s.auth, key, { ...s.fields, coAo: 'XL' }).expect(409);
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { entryFee: 123456 },
    });
    await s.http
      .get(s.base + '/runner/registrations/' + id)
      .set('Authorization', s.other)
      .expect(404);
    expect(
      (
        await s.http
          .get(s.base + '/runner/registrations')
          .set('Authorization', s.other)
          .expect(200)
      ).body.total,
    ).toBe(0);
    await s.online(id, randomUUID(), s.other).expect(404);
    const pk = randomUUID(),
      first = (await s.online(id, pk).expect(201)).body,
      second = (await s.online(id).expect(201)).body;
    expect((await s.online(id, pk).expect(201)).body).toEqual(first);
    const attempt = await s.prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: first.maGiaoDich },
    });
    const order = await s.prisma.registrationOrder.findUniqueOrThrow({
      where: { id },
    });
    expect(attempt.holdExpiresAtSnapshot?.toISOString()).toBe(
      order.paymentExpiresAt!.toISOString(),
    );
    const url = new URL(first.paymentUrl),
      p = Object.fromEntries(url.searchParams);
    delete p.vnp_SecureHash;
    expect(url.hostname).toBe('sandbox.vnpayment.vn');
    expect(p.vnp_Amount).toBe('10000000');
    expect(url.searchParams.get('vnp_SecureHash')).toBe(sign(p));
    const msg = s.callback(first.maGiaoDich, '100');
    expect(
      (
        await s.http
          .get(s.hook)
          .query({ ...msg, vnp_SecureHash: '0'.repeat(128) })
          .expect(200)
      ).body.RspCode,
    ).toBe('97');
    expect((await s.http.get(s.hook).query(msg).expect(200)).body.RspCode).toBe(
      '00',
    );
    expect((await s.http.post(s.hook).send(msg).expect(200)).body.RspCode).toBe(
      '02',
    );
    await s.http
      .get(s.hook)
      .query(s.callback(second.maGiaoDich, '0', '24'))
      .expect(200);
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .paymentStatus,
    ).toBe('PAID');
    expect(
      (
        await s.http
          .get(s.hook)
          .query(s.callback(second.maGiaoDich, '101'))
          .expect(200)
      ).body.RspCode,
    ).toBe('00');
    expect(
      await s.prisma.paymentRefund.count({ where: { reason: 'OVERPAYMENT' } }),
    ).toBe(1);
    const detail = (
      await s.http
        .get(s.base + '/runner/registrations/' + id)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(detail.soTienPhaiThu).toBe(100000);
    expect(detail.giaoDich).toHaveLength(2);
  }, 30000);
  it('P1-10/11: preserve final wave and declared gender, hide incomplete courses, warn on a shortage', async () => {
    const s = await setup(0);
    const url = s.base + '/organizer/';
    const where = { distanceId: s.dist.id };
    const wave = await s.prisma.startWave.findFirstOrThrow({ where });
    const age = await s.prisma.ageGroup.findFirstOrThrow({ where });
    const female = await s.prisma.ageGroup.create({
      data: {
        ...where,
        genderCategory: 'FEMALE',
        label: '12+',
        minAge: 12,
        maxAge: 125,
      },
    });
    for (const item of [
      'waves/' + wave.id,
      'age-groups/' + age.id,
      'age-groups/' + female.id,
    ]) {
      expect(
        (
          await s.http
            .delete(url + item)
            .set('Authorization', s.auth)
            .expect(409)
        ).body.code,
      ).toBe('COURSE_NOT_READY');
    }
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { bibEnd: 1 },
    });
    const managed = await s.http
      .get(url + 'races/' + s.race.id)
      .set('Authorization', s.auth)
      .expect(200);
    expect(managed.body.canhBaoCauHinh).toEqual([
      expect.objectContaining({ code: 'BIB_POOL_SHORTAGE' }),
    ]);
    await s.prisma.startWave.deleteMany({ where });
    expect((await s.register().expect(409)).body.code).toBe('COURSE_NOT_READY');
    expect(
      (await s.http.get(s.base + '/public/races/' + s.race.id).expect(200)).body
        .cuLy,
    ).toEqual([]);
  });
  it('P1-13: expose amount mismatches, settled and late cancellations, avoid duplicate refunds', async () => {
    const s = await setup();
    const a = (await s.register().expect(201)).body.maDangKy,
      b = (await s.register(s.other).expect(201)).body.maDangKy;
    const p = (await s.online(a).expect(201)).body.maGiaoDich;
    const late = (await s.online(b, randomUUID(), s.other).expect(201)).body
      .maGiaoDich;
    const wrong = (await s.online(b, randomUUID(), s.other).expect(201)).body
      .maGiaoDich;
    const queue = (type: string) =>
      s.http
        .get(
          s.base +
            '/organizer/races/' +
            s.race.id +
            '/payments/pending-reconciliation',
        )
        .set('Authorization', s.auth)
        .query({ type })
        .expect(200);
    await s.http
      .get(s.hook)
      .query(s.callback(wrong, '712', '00', '12000'))
      .expect(200);
    expect((await queue('AMOUNT_MISMATCH')).body.items[0]).toMatchObject({
      maGiaoDich: wrong,
      soTienCongBao: '120',
      tienTeCongBao: 'VND',
    });
    await s.http.get(s.hook).query(s.callback(p, '713')).expect(200);
    await s.prisma.paymentRefund.create({
      data: {
        transactionId: p,
        deduplicationKey: 'partial',
        amount: 10000,
        reason: 'OTHER',
        status: 'SUCCEEDED',
        completedAt: new Date(),
        processedByUserId: s.a.user.id,
        externalReference: 'txn-1',
      },
    });
    await s.http
      .patch(s.base + '/organizer/races/' + s.race.id + '/cancel')
      .set('Authorization', s.auth)
      .send({ lyDoHuy: 'Hủy vì thời tiết' })
      .expect(200);
    for (let i = 0; i < 2; i++)
      await s.http.get(s.hook).query(s.callback(late, '714')).expect(200);
    const pending = (await queue('REFUND_PENDING')).body;
    expect(pending.total).toBe(2);
    expect(pending.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          maGiaoDich: p,
          lyDoHoan: 'RACE_CANCELED',
          conLai: '90000',
        }),
        expect.objectContaining({
          maGiaoDich: late,
          ttGiaoDich: 'PAID_REFUND_REQUIRED',
          lyDoHoan: 'RACE_CANCELED',
        }),
      ]),
    );
    expect(
      await s.prisma.paymentRefund.count({ where: { transactionId: late } }),
    ).toBe(1);
    expect((await queue('LATE_PAID_HOLD')).body.total).toBe(0);
  }, 30000);
  it('07: canceling one distance blocks new seats and sends an existing late payment to reconciliation', async () => {
    const s = await setup();
    await s.prisma.raceDistance.create({
      data: { raceId: s.race.id, name: '10K', distanceKm: 10, entryFee: 0 },
    });
    const id = (await s.register().expect(201)).body.maDangKy;
    const attempt = (await s.online(id).expect(201)).body.maGiaoDich;
    const cancel = () =>
      s.http
        .post(s.base + '/operator/distances/' + s.dist.id + '/close')
        .set('Authorization', s.auth)
        .send({ action: 'CANCEL', lyDoHuy: 'Đường thi đấu chưa an toàn' });
    await cancel().expect(200);
    await cancel().expect(200);
    expect(
      (await s.prisma.race.findUniqueOrThrow({ where: { id: s.race.id } }))
        .status,
    ).toBe('APPROVED');
    await s.register(s.other).expect(409);
    await s.online(id).expect(409);
    const jobs = await s.prisma.outboxJob.findMany({
      where: { payload: { path: ['channel'], equals: 'RACE_ANNOUNCEMENT' } },
    });
    expect(jobs.map((j) => j.payload)).toEqual([
      expect.objectContaining({ userIds: [s.a.user.id] }),
    ]);
    await s.http.get(s.hook).query(s.callback(attempt, '777')).expect(200);
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .paymentStatus,
    ).toBe('PAID_WAITLIST_OR_REFUND');
    expect(
      await s.prisma.paymentRefund.count({
        where: { transactionId: attempt, reason: 'DISTANCE_CANCELED' },
      }),
    ).toBe(1);
  }, 30000);
  it('05: renew a hold individually and through Excel while preserving the price, classification and payment attempts', async () => {
    const s = await setup();
    const dob = new Date(s.race.eventDate!);
    dob.setUTCFullYear(dob.getUTCFullYear() - 16);
    dob.setUTCMonth(0, 1);
    await s.prisma.user.update({
      where: { id: s.a.user.id },
      data: { dateOfBirth: dob },
    });
    const initial = {
      ...s.fields,
      tenGiamHo: 'Nguyễn An',
      sdtGiamHo: '0901111111',
      quanHeGiamHo: 'Cha',
    };
    const key = randomUUID();
    const first = (await s.register(s.auth, key, initial).expect(201)).body;
    const id = first.maDangKy;
    const attempt = (await s.online(id).expect(201)).body.maGiaoDich;
    const oldTime = new Date(Date.now() - 3600000);
    const expire = () =>
      s.prisma.registrationOrder.update({
        where: { id },
        data: {
          createdAt: oldTime,
          paymentExpiresAt: new Date(+oldTime + 60000),
          guardianConsentVerifiedAt: oldTime,
        },
      });
    await expire();
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { entryFee: 900000 },
    });
    expect((await s.register(s.auth, key, initial).expect(201)).body).toEqual(
      first,
    );
    const updated = {
      ...initial,
      coAo: 'XL',
      tenGiamHo: 'Nguyễn Bình',
      quanHeGiamHo: 'Mẹ',
    };
    const newKey = randomUUID();
    const renewed = (await s.register(s.auth, newKey, updated).expect(201))
      .body;
    expect(renewed).toMatchObject({
      maDangKy: id,
      coAo: 'XL',
      soTienPhaiThu: 100000,
      maNhomTuoi: first.maNhomTuoi,
      tuoiNgayDua: first.tuoiNgayDua,
    });
    expect(
      (await s.register(s.auth, newKey, updated).expect(201)).body,
    ).toEqual(renewed);
    const saved = () =>
      s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } });
    expect(await saved()).toMatchObject({
      guardianName: 'Nguyễn Bình',
      guardianRelation: 'Mẹ',
      guardianConsentVerifiedAt: null,
    });
    await expire();
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { shirtChangeDeadline: oldTime },
    });
    expect(
      (await s.register(s.auth, randomUUID(), initial).expect(409)).body.code,
    ).toBe('SHIRT_SIZE_LOCKED');
    const changedAge = new Date(dob);
    changedAge.setUTCFullYear(changedAge.getUTCFullYear() - 1);
    await s.prisma.user.update({
      where: { id: s.a.user.id },
      data: { dateOfBirth: changedAge },
    });
    expect(
      (await s.register(s.auth, randomUUID(), updated).expect(409)).body.code,
    ).toBe('CLASSIFICATION_SNAPSHOT_CONFLICT');
    await s.prisma.user.update({
      where: { id: s.a.user.id },
      data: { dateOfBirth: dob },
    });
    await s.register(s.auth, randomUUID(), updated).expect(201);
    expect((await saved()).guardianConsentVerifiedAt).toEqual(oldTime);
    await expire();
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { shirtChangeDeadline: null },
    });
    const wb = new Excel.Workbook();
    wb.addWorksheet('VDV').addRows([
      ['email', 'coAo', 'tenGiamHo', 'sdtGiamHo', 'quanHeGiamHo'],
      ['a@uc05.invalid', 'L', 'Nguyễn Ánh', '0902222222', 'Mẹ'],
    ]);
    const group = await s.http
      .post(s.base + '/registrations/group-excel')
      .set('Authorization', s.auth)
      .field('maCuLy', s.dist.id)
      .field('dongYDieuLe', 'true')
      .field('phienBanDieuLe', '1')
      .attach(
        'fileExcel',
        Buffer.from(await wb.xlsx.writeBuffer()),
        'runners.xlsx',
      )
      .expect(201);
    expect(group.body.items[0]).toMatchObject({
      maDangKy: id,
      coAo: 'L',
      soTienPhaiThu: 100000,
      maNhomTuoi: first.maNhomTuoi,
    });
    expect(await saved()).toMatchObject({
      guardianName: 'Nguyễn Ánh',
      guardianPhone: '0902222222',
      guardianConsentVerifiedAt: null,
    });
    expect(await s.prisma.registrationOrder.count()).toBe(1);
    expect(
      await s.prisma.paymentTransaction.findMany({
        where: { registrationId: id },
        select: { id: true },
      }),
    ).toEqual([{ id: attempt }]);
  }, 30000);
  it.each([
    ['open without space pressure', 'APPROVED', null, 'SUCCESS'],
    ['registration deadline passed', 'APPROVED', 'after', 'PAID_AFTER_CUTOFF'],
    ['manually closed', 'CLOSED_REGISTRATION', 'after', 'PAID_AFTER_CUTOFF'],
    ['race running', 'IN_PROGRESS', null, 'PAID_AFTER_CUTOFF'],
    ['race completed', 'COMPLETED', null, 'PAID_AFTER_CUTOFF'],
    ['signed on time, IPN late', 'CLOSED_REGISTRATION', 'before', 'SUCCESS'],
    [
      'signed on time, last seat taken',
      'CLOSED_REGISTRATION',
      'full',
      'PAID_OVER_CAPACITY',
    ],
    [
      'invalid gateway calendar date',
      'CLOSED_REGISTRATION',
      'bad',
      'PAID_AFTER_CUTOFF',
    ],
    [
      'no original hold evidence',
      'CLOSED_REGISTRATION',
      'legacy',
      'PAID_AFTER_CUTOFF',
    ],
    [
      'subsequent hold on the same order',
      'CLOSED_REGISTRATION',
      'renewed',
      'PAID_AFTER_CUTOFF',
    ],
    [
      'ambiguous second of an original hold expiry',
      'CLOSED_REGISTRATION',
      'boundary',
      'PAID_AFTER_CUTOFF',
    ],
  ] as const)(
    '09: %s',
    async (label, status, when, expected) => {
      const s = await setup(100000, 1),
        id = (await s.register().expect(201)).body.maDangKy;
      const baseTime = Math.floor(Date.now() / 1000) * 1000 - 120000;
      const expiry = new Date(baseTime + (when === 'boundary' ? 10500 : 30000)),
        txnAt = new Date(baseTime + 5000);
      await s.prisma.registrationOrder.update({
        where: { id },
        data: { createdAt: new Date(baseTime), paymentExpiresAt: expiry },
      });
      const ref = randomUUID().replaceAll('-', '');
      await s.prisma.paymentTransaction.create({
        data: {
          id: ref,
          registrationId: id,
          amount: 100000,
          currency: 'VND',
          transactionTime: txnAt,
          holdExpiresAtSnapshot: when === 'legacy' ? null : expiry,
          onlinePayment: { create: { gatewayName: 'VNPAY_SANDBOX' } },
        },
      });
      if (when === 'renewed')
        await s.prisma.registrationOrder.update({
          where: { id },
          data: { paymentExpiresAt: new Date(+expiry + 60000) },
        });
      if (when === 'full') await s.register(s.other).expect(201);
      await s.prisma.race.update({
        where: { id: s.race.id },
        data: {
          status,
          registrationDeadline:
            label === 'registration deadline passed'
              ? expiry
              : s.race.registrationDeadline,
        },
      });
      const paid =
        when === 'bad'
          ? '20260230000000'
          : when
            ? new Date(
                baseTime + (when === 'after' ? 60000 : 10000) + 7 * 3600000,
              )
                .toISOString()
                .slice(0, 19)
                .replace(/[-T:]/g, '')
            : undefined;
      const callback = () =>
        s.http
          .get(s.hook)
          .query(s.callback(ref, '125', '00', '10000000', paid))
          .expect(200);
      expect((await callback()).body.RspCode).toBe('00');
      expect((await callback()).body.RspCode).toBe('02');
      const captured = await s.prisma.paymentTransaction.findUniqueOrThrow({
        where: { id: ref },
        include: { refunds: true },
      });
      expect(captured.status).toBe(expected);
      expect(captured.refunds.map((r) => r.reason)).toEqual(
        expected === 'SUCCESS'
          ? []
          : [
              expected === 'PAID_AFTER_CUTOFF'
                ? 'LATE_PAYMENT_REGISTRATION_LOCKED'
                : 'LATE_PAYMENT_NO_CAPACITY',
            ],
      );
      expect(
        await s.prisma.outboxJob.count({
          where: { deduplicationKey: 'paid-registration:' + id },
        }),
      ).toBe(expected === 'SUCCESS' ? 1 : 0);
      const event = await s.prisma.paymentWebhookEvent.findFirstOrThrow({
        where: { transactionId: ref },
      });
      expect(event.payload).toMatchObject({
        providerPaidAt:
          paid && when !== 'bad'
            ? new Date(
                baseTime + (when === 'after' ? 60000 : 10000),
              ).toISOString()
            : null,
      });
      if (expected === 'PAID_AFTER_CUTOFF') {
        const queue = await s.http
          .get(
            s.base +
              '/organizer/races/' +
              s.race.id +
              '/payments/pending-reconciliation',
          )
          .set('Authorization', s.auth)
          .expect(200);
        expect(queue.body.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              maGiaoDich: ref,
              ttGiaoDich: 'PAID_AFTER_CUTOFF',
            }),
          ]),
        );
      }
    },
    30000,
  );
  it('09: manual reconciliation after roster lock respects an existing seat and never restores a released one', async () => {
    const s = await setup();
    const transfer = async (token: string) => {
      const id = (await s.register(token).expect(201)).body.maDangKy;
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
        'base64',
      );
      const receipt = await s.http
        .post(s.base + '/payments/manual-transfer')
        .set('Authorization', token)
        .set('Idempotency-Key', randomUUID())
        .field('maDangKy', id)
        .attach('fileAnhBienLai', png, 'receipt.png')
        .expect(201);
      return { id, p: receipt.body.maGiaoDich as string };
    };
    const held = await transfer(s.auth),
      lost = await transfer(s.other);
    await s.prisma.registrationOrder.update({
      where: { id: lost.id },
      data: { reservationStatus: 'RELEASED' },
    });
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'CLOSED_REGISTRATION' },
    });
    const decide = (p: string) =>
      s.http
        .patch(s.base + '/organizer/payments/' + p + '/reconcile')
        .set('Authorization', s.auth)
        .send({ isValid: true });
    expect((await decide(held.p).expect(200)).body.ttGiaoDich).toBe('SUCCESS');
    expect((await decide(lost.p).expect(200)).body.ttGiaoDich).toBe(
      'PAID_AFTER_CUTOFF',
    );
    await decide(lost.p).expect(409);
    expect(
      await s.prisma.paymentRefund.count({
        where: {
          transactionId: lost.p,
          reason: 'LATE_PAYMENT_REGISTRATION_LOCKED',
        },
      }),
    ).toBe(1);
  }, 30000);
  it('expired hold given to another runner: late payment waits for refund, no extra seat', async () => {
    const s = await setup(100000, 1),
      id = (await s.register().expect(201)).body.maDangKy,
      p = (await s.online(id).expect(201)).body;
    await s.register(s.other).expect(409);
    await s.prisma.registrationOrder.update({
      where: { id },
      data: {
        createdAt: new Date(Date.now() - 3600000),
        paymentExpiresAt: new Date(Date.now() - 60000),
      },
    });
    await s.register(s.other).expect(201);
    expect(
      (
        await s.http
          .get(s.hook)
          .query(s.callback(p.maGiaoDich, '777'))
          .expect(200)
      ).body.RspCode,
    ).toBe('00');
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .paymentStatus,
    ).toBe('PAID_WAITLIST_OR_REFUND');
    expect(
      await s.prisma.paymentRefund.count({
        where: { reason: 'LATE_PAYMENT_NO_CAPACITY' },
      }),
    ).toBe(1);
  }, 30000);
  it('38: child eligibility and guardian, stale terms and PTCM scope', async () => {
    const s = await setup();
    const dob = new Date();
    dob.setUTCFullYear(dob.getUTCFullYear() - 15);
    await s.prisma.user.update({
      where: { id: s.a.user.id },
      data: { dateOfBirth: dob },
    });
    await s.register().expect(400);
    await s
      .register(s.auth, randomUUID(), { ...s.fields, phienBanDieuLe: 'old' })
      .expect(409);
    const order = await s
      .register(s.auth, randomUUID(), {
        ...s.fields,
        tenGiamHo: 'Nguyễn Minh',
        sdtGiamHo: '0901234567',
        quanHeGiamHo: 'Cha',
      })
      .expect(201);
    expect(order.body.tuoiNgayDua).toBe(15);
    await s.prisma.raceStaff.create({
      data: {
        id: s.b.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
      },
    });
    await s.prisma.staffAssignment.create({
      data: { staffId: s.b.user.id, raceId: s.race.id, grantedRights: [] },
    });
    expect((await s.register(s.other).expect(409)).body.code).toBe(
      'CONFLICT_OF_INTEREST_PTCM',
    );
  }, 30000);
  it('44: reject mismatched receipt, preserve manual hold and replay the receipt without a second attempt', async () => {
    const s = await setup(),
      id = (await s.register().expect(201)).body.maDangKy,
      key = randomUUID();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
      'base64',
    );
    const manual = (buffer: Buffer) =>
      s.http
        .post(s.base + '/payments/manual-transfer')
        .set('Authorization', s.auth)
        .set('Idempotency-Key', key)
        .field('maDangKy', id)
        .attach('fileAnhBienLai', buffer, 'receipt.png');
    await manual(Buffer.from('wrong')).expect(400);
    const r = (await manual(png).expect(201)).body;
    expect((await manual(png).expect(201)).body).toEqual(r);
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .paymentStatus,
    ).toBe('PAYMENT_PENDING');
    const m = await s.prisma.manualBankTransfer.findUniqueOrThrow({
      where: { transactionId: r.maGiaoDich },
    });
    expect(Buffer.from(m.receiptContent!)).toEqual(png);
  }, 30000);
  it('39: group permission, atomic capacity failure, per-runner free orders and confirmation jobs', async () => {
    const s = await setup(0, 1),
      wb = new Excel.Workbook(),
      sheet = wb.addWorksheet('VDV');
    sheet.addRows([
      ['email', 'coAo'],
      ['a@uc05.invalid', 'L'],
      ['b@uc05.invalid', 'M'],
    ]);
    const data = Buffer.from(await wb.xlsx.writeBuffer());
    const post = () =>
      s.http
        .post(s.base + '/registrations/group-excel')
        .set('Authorization', s.auth)
        .field('maCuLy', s.dist.id)
        .field('dongYDieuLe', 'true')
        .field('phienBanDieuLe', '1')
        .attach('fileExcel', data, 'runners.xlsx');
    await post().expect(403);
    await s.prisma.raceGroupRepresentative.create({
      data: { raceId: s.race.id, userId: s.a.user.id },
    });
    await post().expect(409);
    expect(await s.prisma.registrationOrder.count()).toBe(0);
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { capacity: 2 },
    });
    const res = await post().expect(201);
    expect(
      res.body.items.map((x: { ttThanhToan: string }) => x.ttThanhToan),
    ).toEqual(['PAID', 'PAID']);
    expect(await s.prisma.paymentTransaction.count()).toBe(0);
    expect(
      await s.prisma.outboxJob.count({
        where: { deduplicationKey: { startsWith: 'paid-registration:' } },
      }),
    ).toBe(2);
    const { app } = env();
    await s.prisma.outboxJob.updateMany({
      where: { deduplicationKey: { startsWith: 'auth-mail:' } },
      data: { status: 'CANCELED' },
    });
    const deliver = vi
      .spyOn(app.get(MailService), 'deliver')
      .mockResolvedValue(undefined);
    try {
      await app.get(MailWorker).runOnce();
      await app.get(MailWorker).runOnce();
      for (const address of ['a@uc05.invalid', 'b@uc05.invalid']) {
        expect(deliver).toHaveBeenCalledWith(
          expect.any(String),
          address,
          expect.stringContaining('miễn phí'),
          expect.stringContaining('không cần chuyển khoản'),
        );
      }
    } finally {
      deliver.mockRestore();
    }
  }, 30000);
}
