import { randomUUID } from 'node:crypto';
import type { registrationFixture } from './registration.scenarios.js';

export function operationsScenarios(
  setup: ReturnType<typeof registrationFixture>,
) {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
    'base64',
  );
  type Fixture = Awaited<ReturnType<typeof setup>>;
  const manual = async (s: Fixture, id: string, token = s.auth) =>
    (
      await s.http
        .post(s.base + '/payments/manual-transfer')
        .set('Authorization', token)
        .set('Idempotency-Key', randomUUID())
        .field('maDangKy', id)
        .attach('fileAnhBienLai', png, 'receipt.png')
        .expect(201)
    ).body.maGiaoDich as string;
  it('45-51: organizer boundaries, manual rejection, retry, captured money and refund on refusal', async () => {
    const s = await setup(),
      id = (await s.register().expect(201)).body.maDangKy,
      org = s.base + '/organizer',
      race = org + '/races/' + s.race.id,
      order = org + '/registrations/' + id;
    const receipt = await manual(s, id);
    const reconcile = (p: string, valid: boolean, token = s.auth) =>
      s.http
        .patch(org + '/payments/' + p + '/reconcile')
        .set('Authorization', token)
        .send({ isValid: valid, lyDo: 'Sổ phụ' });
    await s.http
      .get(race + '/registrations')
      .set('Authorization', s.other)
      .expect(404);
    expect(
      (
        await s.http
          .get(race + '/registrations')
          .query({
            maCuLy: s.dist.id,
            ttThanhToan: 'PAYMENT_PENDING',
            keyword: 'uc05',
          })
          .set('Authorization', s.auth)
          .expect(200)
      ).body.total,
    ).toBe(1);
    const queue = await s.http
      .get(race + '/payments/pending-reconciliation')
      .query({ type: 'MANUAL_PENDING' })
      .set('Authorization', s.auth)
      .expect(200);
    expect(queue.body.items[0].maGiaoDich).toBe(receipt);
    expect(
      (await s.http.get(order).set('Authorization', s.auth).expect(200)).body
        .giaoDich[0].manualBankTransfer.anhBienLai,
    ).toBe('data:image/png;base64,' + png.toString('base64'));
    await s.http.get(order).set('Authorization', s.other).expect(404);
    await reconcile(receipt, true, s.other).expect(404);
    await s.http
      .post(order + '/approve')
      .set('Authorization', s.auth)
      .send({})
      .expect(409);
    expect((await reconcile(receipt, false).expect(200)).body.ttThanhToan).toBe(
      'PAYMENT_REJECTED',
    );
    const next = await manual(s, id);
    expect((await reconcile(next, true).expect(200)).body.ttThanhToan).toBe(
      'PAID',
    );
    await reconcile(next, true).expect(409);
    const response = (
      await s.http
        .post(order + '/reject')
        .set('Authorization', s.auth)
        .send({ lyDoTuChoi: 'Không hợp lệ' })
        .expect(200)
    ).body;
    expect(response.maYeuCauHoanTien).toBeTruthy();
    expect(
      await s.prisma.paymentRefund.count({
        where: { transactionId: next, status: 'REQUESTED' },
      }),
    ).toBe(1);
    expect(
      await s.prisma.raceNotification.count({
        where: { userId: s.a.user.id, eventKey: 'REJECTED:' + id },
      }),
    ).toBe(1);
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .reservationStatus,
    ).toBe('RELEASED');
  }, 30000);
  it.each([true, false])(
    '48: online wins before manual verdict %s',
    async (valid) => {
      const s = await setup(),
        id = (await s.register().expect(201)).body.maDangKy,
        online = (await s.online(id).expect(201)).body.maGiaoDich,
        receipt = await manual(s, id);
      expect(
        (await s.http.get(s.hook).query(s.callback(online, '800')).expect(200))
          .body.RspCode,
      ).toBe('00');
      const response = (
        await s.http
          .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
          .set('Authorization', s.auth)
          .send({ isValid: valid })
          .expect(200)
      ).body;
      expect(response.ttThanhToan).toBe('PAID');
      expect(response.ttGiaoDich).toBe(
        valid ? 'OVERPAID_REFUND_REQUIRED' : 'REJECTED',
      );
      const queue = (
        await s.http
          .get(
            s.base +
              '/organizer/races/' +
              s.race.id +
              '/payments/pending-reconciliation',
          )
          .query({ type: 'OVERPAID' })
          .set('Authorization', s.auth)
          .expect(200)
      ).body;
      expect(queue.total).toBe(valid ? 1 : 0);
      expect(
        (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
          .settledPaymentTransactionId,
      ).toBe(online);
    },
    30000,
  );
  it('49,51-55: scoped staff, bounded allocation, QR, duplicate BIB/chip, replacement, single handover and wave start', async () => {
    const s = await setup(0),
      id = (await s.register().expect(201)).body.maDangKy,
      other = (await s.register(s.other).expect(201)).body.maDangKy;
    const wave = await s.prisma.startWave.create({
      data: { distanceId: s.dist.id, name: 'A' },
    });
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { bibStart: 10, bibEnd: 10, bibPrefix: 'A' },
    });
    const order = s.base + '/organizer/registrations/',
      kit = s.base + '/staff/race-kit/';
    const approve = (target: string) =>
      s.http
        .post(order + target + '/approve')
        .set('Authorization', s.auth)
        .send({ maWave: wave.id });
    const secondDistance = await s.prisma.raceDistance.create({
      data: { raceId: s.race.id, name: '21K', distanceKm: 21, entryFee: 0 },
    });
    const wrongWave = await s.prisma.startWave.create({
      data: { distanceId: secondDistance.id, name: '21K-A' },
    });
    const invalid = await s.http
      .post(order + id + '/approve')
      .set('Authorization', s.auth)
      .send({ maWave: wrongWave.id })
      .expect(409);
    expect(invalid.body.code).toBe('WAVE_DISTANCE_MISMATCH');
    const a = (await approve(id).expect(200)).body;
    expect(a.soBib).toBe('A10');
    expect(a.maQR).toBeTruthy();
    expect((await approve(other).expect(409)).body.code).toBe(
      'BIB_RANGE_EXHAUSTED',
    );
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { bibEnd: 20 },
    });
    expect((await approve(other).expect(200)).body.soBib).toBe('A11');
    const change = (bib: string) =>
      s.http
        .put(order + id + '/change-bib')
        .set('Authorization', s.auth)
        .send({ soBibMoi: bib, lyDoThayDoi: 'In lại' });
    expect((await change('A11').expect(409)).body.code).toBe(
      'BIB_ALREADY_ASSIGNED',
    );
    await change('A12').expect(200);
    const lookup = (q: object, token = s.other) =>
      s.http
        .get(kit + 'lookup')
        .set('Authorization', token)
        .query({ maGiai: s.race.id, ...q });
    await lookup({ maQR: a.maQR }).expect(404);
    await s.prisma.raceStaff.create({
      data: {
        id: s.b.user.id,
        title: 'FIELD_STAFF',
        fieldStaff: { create: {} },
      },
    });
    const where = {
      staffId_raceId: { raceId: s.race.id, staffId: s.b.user.id },
    };
    await s.prisma.staffAssignment.create({
      data: {
        ...where.staffId_raceId,
        grantedRights: [],
        dutyType: 'CHECKPOINT_STATION',
      },
    });
    await lookup({ maQR: a.maQR }).expect(404);
    await s.prisma.staffAssignment.update({
      where,
      data: { dutyType: 'KIT_COUNTER' },
    });
    await lookup({ maQR: a.maQR, soBIB: 'A12' }).expect(400);
    expect((await lookup({ maQR: a.maQR }).expect(200)).body.soBib).toBe('A12');
    const handover = () =>
      s.http
        .post(kit + 'confirm-handover')
        .set('Authorization', s.other)
        .send({ maDangKy: id });
    await handover().expect(409);
    const bind = (target: string) =>
      s.http
        .post(kit + 'bind-chip')
        .set('Authorization', s.auth)
        .send({ maDangKy: target, maChip: 'OPS-A' });
    await bind(id).expect(201);
    expect((await bind(other).expect(409)).body.code).toBe('CHIP_UNAVAILABLE');
    const deliveries = await Promise.all([handover(), handover()]);
    expect(deliveries.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(deliveries.find((r) => r.status === 200)?.body.nguoiBanGiao).toBe(
      s.b.user.id,
    );
    expect(
      await s.prisma.raceNotification.count({
        where: { eventKey: 'KIT_HANDED_OVER:' + id },
      }),
    ).toBe(1);
    const replace = (maChipMoi: string) =>
      s.http
        .put(kit + 'replace-chip')
        .set('Authorization', s.other)
        .send({ maDangKy: id, maChipMoi, lyDoThayChip: 'Chip lỗi' });
    await replace('OPS-B').expect(200);
    expect(
      (
        await s.prisma.rfidChip.findUniqueOrThrow({
          where: { chipId: 'OPS-A' },
        })
      ).status,
    ).toBe('REPLACED');
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .checkedInAt,
    ).toBeNull();
    const detail = (
      await s.http
        .get(order + id)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(detail.auditLog.map((r: { action: string }) => r.action)).toContain(
      'CHIP_REPLACED',
    );
    expect(detail.lichSuBib).toHaveLength(1);
    await s.prisma.startWave.update({
      where: { id: wave.id },
      data: { status: 'RUNNING', gunStartTime: new Date() },
    });
    expect((await replace('OPS-C').expect(409)).body.code).toBe(
      'WAVE_NOT_WAITING',
    );
    await s.prisma.staffAssignment.update({
      where,
      data: { permissionStatus: 'REVOKED', revokedAt: new Date() },
    });
    await lookup({ soBIB: 'A12' }).expect(404);
  }, 30000);
  it('53: verified guardian consent is recorded only on successful bind', async () => {
    const s = await setup(0),
      birth = new Date();
    birth.setUTCFullYear(birth.getUTCFullYear() - 15);
    await s.prisma.user.update({
      where: { id: s.a.user.id },
      data: { dateOfBirth: birth },
    });
    const id = (
      await s
        .register(s.auth, randomUUID(), {
          ...s.fields,
          tenGiamHo: 'An',
          sdtGiamHo: '0901234567',
          quanHeGiamHo: 'Cha',
        })
        .expect(201)
    ).body.maDangKy;
    await s.http
      .post(s.base + '/organizer/registrations/' + id + '/approve')
      .set('Authorization', s.auth)
      .send({})
      .expect(200);
    const bind = (verify: boolean) =>
      s.http
        .post(s.base + '/staff/race-kit/bind-chip')
        .set('Authorization', s.auth)
        .send({ maDangKy: id, maChip: 'OPS-JR', daKiemTraGiamHo: verify });
    expect((await bind(false).expect(409)).body.code).toBe(
      'GUARDIAN_VERIFICATION_REQUIRED',
    );
    await bind(true).expect(201);
    expect(
      (await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }))
        .guardianConsentVerifiedAt,
    ).toBeInstanceOf(Date);
  }, 30000);
}
