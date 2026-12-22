import { timingFixture } from './timing.scenarios.js';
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
  const manual = async (
    s: Pick<Fixture, 'auth' | 'base' | 'http'>,
    id: string,
    token = s.auth,
  ) =>
    (
      await s.http
        .post(s.base + '/payments/manual-transfer')
        .set('Authorization', token)
        .set('Idempotency-Key', randomUUID())
        .field('maDangKy', id)
        .attach('fileAnhBienLai', png, 'receipt.png')
        .expect(201)
    ).body.maGiaoDich as string;
  it.each(['ipn-first', 'manual-first'])(
    'P1-05: late signed payment and invalid receipt after gun converge %s',
    async (mode) => {
      const s = await timingFixture(setup)(100000);
      const id = (await s.newOrder(s.auth).expect(201)).body.maDangKy;
      const ref = (await s.online(id).expect(201)).body.maGiaoDich;
      const receipt = await manual(s, id);
      const payDate = new Date(Date.now() + 7 * 3600000)
        .toISOString()
        .slice(0, 19)
        .replace(/\D/g, '');
      await s.ready(s.start);
      await s.ready(s.finish);
      await s.gun().expect(200);
      const ipn = async () =>
        s.http
          .get(s.hook)
          .query(s.callback(ref, '876', '00', '10000000', payDate))
          .expect(200);
      const bad = async () =>
        s.http
          .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
          .set('Authorization', s.auth)
          .send({ isValid: false, lyDo: 'Không khớp chứng từ' })
          .expect(200);
      if (mode === 'ipn-first') {
        await ipn();
        await bad();
      } else {
        await bad();
        await ipn();
      }
      const order = await s.prisma.registrationOrder.findUniqueOrThrow({
        where: { id },
      });
      const queue = await s.http
        .get(
          s.base +
            '/organizer/races/' +
            s.race.id +
            '/payments/pending-reconciliation',
        )
        .set('Authorization', s.auth)
        .query({ type: 'REFUND_PENDING' })
        .expect(200);
      const tx = await s.prisma.paymentTransaction.findUniqueOrThrow({
        where: { id: ref },
      });
      expect(tx.status).toBe('PAID_AFTER_CUTOFF');
      expect(order).toMatchObject({
        paymentStatus: 'PAID_WAITLIST_OR_REFUND',
        approvalStatus: 'REJECTED',
        reservationStatus: 'RELEASED',
        manualHoldTransactionId: null,
        paymentExpiresAt: null,
      });
      expect(queue.body.total).toBe(1);
      expect(Number(queue.body.items[0].conLai)).toBe(100000);
      expect(await s.prisma.paymentRefund.count()).toBe(1);
    },
    35000,
  );
  it('P1-05: no new 30 minute hold if a captured payment is awaiting refund', async () => {
    const s = await setup(100000, 2);
    const id = (await s.register().expect(201)).body.maDangKy;
    const ref = (await s.online(id).expect(201)).body.maGiaoDich;
    const bill = await manual(s, id);
    await s.register(s.other).expect(201);
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { capacity: 1 },
    });
    const ipn = await s.http
      .get(s.hook)
      .query(s.callback(ref, '895'))
      .expect(200);
    const tx = await s.prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: ref },
    });
    const reply = await s.http
      .patch(s.base + '/organizer/payments/' + bill + '/reconcile')
      .set('Authorization', s.auth)
      .send({ isValid: false, lyDo: 'Không khớp chứng từ' });
    const order = await s.prisma.registrationOrder.findUniqueOrThrow({
      where: { id },
    });
    expect(ipn.body.RspCode).toBe('00');
    expect(reply.status).toBe(200);
    expect(tx.status).toBe('PAID_OVER_CAPACITY');
    expect(order).toMatchObject({
      paymentStatus: 'PAID_WAITLIST_OR_REFUND',
      approvalStatus: 'PENDING',
      reservationStatus: 'WAITLIST',
      paymentExpiresAt: null,
    });
    expect(await s.prisma.paymentRefund.count()).toBe(1);
  }, 30000);

  it('P2-11: API-47 describes the outstanding balance separately from a successful partial refund', async () => {
    const s = await setup(),
      id = (await s.register().expect(201)).body.maDangKy;
    const ref = (await s.online(id).expect(201)).body.maGiaoDich;
    await s.http.get(s.hook).query(s.callback(ref, '892')).expect(200);
    const paid = await s.prisma.paymentRefund.create({
      data: {
        transactionId: ref,
        deduplicationKey: 'partial',
        amount: 10000,
        reason: 'OTHER',
        status: 'SUCCEEDED',
        completedAt: new Date(),
        processedByUserId: s.a.user.id,
        externalReference: 'txn-1',
      },
    });
    await s.prisma.registrationOrder.update({
      where: { id },
      data: { paymentStatus: 'PARTIALLY_REFUNDED' },
    });
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'COMPLETED' },
    });
    const queue = async () =>
      (
        await s.http
          .get(
            s.base +
              '/organizer/races/' +
              s.race.id +
              '/payments/pending-reconciliation',
          )
          .set('Authorization', s.auth)
          .query({ type: 'REFUND_PENDING' })
          .expect(200)
      ).body.items;
    const rows = await queue();
    expect(rows).toMatchObject([
      { maGiaoDich: ref, lyDoHoan: 'LATE_PAYMENT_REGISTRATION_LOCKED' },
    ]);
    expect(Number(rows[0].daHoan)).toBe(10000);
    expect(Number(rows[0].conLai)).toBe(90000);
    await s.prisma.paymentRefund.create({
      data: {
        transactionId: ref,
        amount: 90000,
        deduplicationKey: 'pending',
        reason: 'DISTANCE_CANCELED',
        requestedByUserId: s.a.user.id,
      },
    });
    expect(await queue()).toMatchObject([{ lyDoHoan: 'DISTANCE_CANCELED' }]);
    expect(
      (
        await s.prisma.paymentRefund.findUniqueOrThrow({
          where: { id: paid.id },
        })
      ).reason,
    ).toBe('OTHER');
  }, 30000);
  it('P0+02: API-47 also exposes a legacy paid order still pending after the race', async () => {
    const s = await setup(),
      id = (await s.register().expect(201)).body.maDangKy;
    const ref = (await s.online(id).expect(201)).body.maGiaoDich;
    await s.http.get(s.hook).query(s.callback(ref, '815')).expect(200);
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'COMPLETED' },
    });
    const queue = await s.http
      .get(
        s.base +
          '/organizer/races/' +
          s.race.id +
          '/payments/pending-reconciliation',
      )
      .set('Authorization', s.auth)
      .query({ type: 'REFUND_PENDING' })
      .expect(200);
    expect(queue.body).toMatchObject({
      total: 1,
      items: [
        { maGiaoDich: ref, lyDoHoan: 'LATE_PAYMENT_REGISTRATION_LOCKED' },
      ],
    });
    expect(await s.prisma.paymentRefund.count()).toBe(0);
  }, 30000);
  it.each(['IN_PROGRESS', 'COMPLETED'] as const)(
    'P0+02: delayed IPN and manual verdict in %s cannot admit a runner',
    async (status) => {
      const s = await setup(100000, 5);
      const id = (await s.register().expect(201)).body.maDangKy;
      const receipt = await manual(s, id);
      const other = (await s.register(s.other).expect(201)).body.maDangKy;
      const ref = (await s.online(other, randomUUID(), s.other).expect(201))
        .body.maGiaoDich;
      const paid = new Date(Date.now() + 7 * 3600000)
        .toISOString()
        .slice(0, 19)
        .replace(/[-T:]/g, '');
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await s.prisma.race.update({
        where: { id: s.race.id },
        data: { status },
      });
      const verdict = await s.http
        .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
        .set('Authorization', s.auth)
        .send({ isValid: true })
        .expect(200);
      expect(verdict.body.ttGiaoDich).toBe('PAID_AFTER_CUTOFF');
      const ipn = () =>
        s.http
          .get(s.hook)
          .query(s.callback(ref, '811', '00', '10000000', paid))
          .expect(200);
      expect((await ipn()).body.RspCode).toBe('00');
      expect((await ipn()).body.RspCode).toBe('02');
      const queue = await s.http
        .get(
          s.base +
            '/organizer/races/' +
            s.race.id +
            '/payments/pending-reconciliation',
        )
        .set('Authorization', s.auth)
        .query({ type: 'REFUND_PENDING' })
        .expect(200);
      expect(queue.body.total).toBe(2);
      expect(
        await s.prisma.paymentRefund.count({
          where: {
            status: 'REQUESTED',
            reason: 'LATE_PAYMENT_REGISTRATION_LOCKED',
          },
        }),
      ).toBe(2);
      expect(
        await s.prisma.registrationOrder.count({
          where: { reservationStatus: 'RELEASED', approvalStatus: 'REJECTED' },
        }),
      ).toBe(2);
    },
    30000,
  );
  it.each([true, false])(
    'P0-02: signed online payment within original manual hold = %s',
    async (timely) => {
      const s = await setup(100000, 1),
        id = (await s.register().expect(201)).body.maDangKy;
      const order = () =>
        s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } });
      const expiry = (await order()).paymentExpiresAt!;
      const start = Math.floor(Date.now() / 1000) * 1000 - 20000,
        ref = randomUUID().replaceAll('-', '');
      await s.prisma.paymentTransaction.create({
        data: {
          id: ref,
          registrationId: id,
          amount: 100000,
          transactionTime: new Date(start),
          holdExpiresAtSnapshot: expiry,
          onlinePayment: { create: { gatewayName: 'VNPAY_SANDBOX' } },
        },
      });
      const receipt = await manual(s, id);
      expect((await order()).manualHoldTransactionId).toBe(receipt);
      await s.prisma.race.update({
        where: { id: s.race.id },
        data: {
          status: 'CLOSED_REGISTRATION',
          registrationDeadline: new Date(start + 10000),
        },
      });
      const time = new Date(start + (timely ? 3000 : 15000) + 7 * 3600000)
        .toISOString()
        .slice(0, 19)
        .replace(/[-T:]/g, '');
      const ipn = () =>
        s.http
          .get(s.hook)
          .query(s.callback(ref, '811', '00', '10000000', time))
          .expect(200);
      expect((await ipn()).body.RspCode).toBe('00');
      expect((await ipn()).body.RspCode).toBe('02');
      expect(await order()).toMatchObject({
        manualHoldTransactionId: timely ? null : receipt,
        paymentStatus: timely ? 'PAID' : 'PAYMENT_PENDING',
        reservationStatus: 'CONFIRMED',
      });
      const verdict = await s.http
        .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
        .set('Authorization', s.auth)
        .send({ isValid: true })
        .expect(200);
      expect(verdict.body.ttGiaoDich).toBe(
        timely ? 'OVERPAID_REFUND_REQUIRED' : 'SUCCESS',
      );
      expect(await order()).toMatchObject({
        manualHoldTransactionId: null,
        settledPaymentTransactionId: timely ? ref : receipt,
      });
      expect(await s.prisma.paymentRefund.findMany()).toMatchObject([
        {
          transactionId: timely ? receipt : ref,
          reason: timely ? 'OVERPAYMENT' : 'LATE_PAYMENT_REGISTRATION_LOCKED',
        },
      ]);
      expect(
        await s.prisma.outboxJob.count({
          where: { deduplicationKey: 'paid-registration:' + id },
        }),
      ).toBe(1);
    },
    30000,
  );
  it.each(['manual-first', 'parallel'])(
    'P0-02: only one capture and one refund when verdict and IPN overlap (%s)',
    async (mode) => {
      const s = await setup(100000, 1);
      const id = (await s.register().expect(201)).body.maDangKy;
      const online = (await s.online(id).expect(201)).body.maGiaoDich;
      const receipt = await manual(s, id);
      const ipn = () =>
        s.http.get(s.hook).query(s.callback(online, '812')).expect(200);
      const verdict = () =>
        s.http
          .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
          .set('Authorization', s.auth)
          .send({ isValid: true })
          .expect(200);
      const [, paid] =
        mode === 'parallel'
          ? await Promise.all([verdict(), ipn()])
          : [await verdict(), await ipn()];
      expect(paid.body.RspCode).toBe('00');
      expect((await ipn()).body.RspCode).toBe('02');
      const order = await s.prisma.registrationOrder.findUniqueOrThrow({
        where: { id },
      });
      expect(order).toMatchObject({
        manualHoldTransactionId: null,
        paymentStatus: 'PAID',
        reservationStatus: 'CONFIRMED',
      });
      if (mode === 'manual-first')
        expect(order.settledPaymentTransactionId).toBe(receipt);
      expect([receipt, online]).toContain(order.settledPaymentTransactionId);
      const other =
        order.settledPaymentTransactionId === receipt ? online : receipt;
      expect(await s.prisma.paymentRefund.findMany()).toMatchObject([
        { transactionId: other, reason: 'OVERPAYMENT' },
      ]);
      expect(
        await s.prisma.outboxJob.count({
          where: { deduplicationKey: 'paid-registration:' + id },
        }),
      ).toBe(1);
    },
    30000,
  );
  it('P0-02: an ambiguous legacy hold survives a late IPN and needs a receipt review', async () => {
    const s = await setup(100000, 1);
    const id = (await s.register().expect(201)).body.maDangKy;
    const online = (await s.online(id).expect(201)).body.maGiaoDich;
    const receipt = await manual(s, id);
    await s.prisma.registrationOrder.update({
      where: { id },
      data: { manualHoldTransactionId: null },
    });
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'CLOSED_REGISTRATION' },
    });
    await s.http.get(s.hook).query(s.callback(online, '813')).expect(200);
    const res = await s.http
      .patch(s.base + '/organizer/payments/' + receipt + '/reconcile')
      .set('Authorization', s.auth)
      .send({ isValid: false, lyDo: 'Đối chiếu đơn cũ' })
      .expect(409);
    expect(res.body.code).toBe('MANUAL_HOLD_REVIEW_REQUIRED');
    expect(
      await s.prisma.registrationOrder.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({
      paymentStatus: 'PAYMENT_PENDING',
      reservationStatus: 'CONFIRMED',
    });
    expect(await s.prisma.paymentRefund.count()).toBe(1);
  }, 30000);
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
    // API-101: đã phát (hôm nay) và chưa nhận kit (pending) tách đúng hai đơn.
    const list = (phamVi: string) =>
      s.http
        .get(s.base + '/staff/races/' + s.race.id + '/race-kit/handovers')
        .set('Authorization', s.other)
        .query({ phamVi })
        .expect(200)
        .then((r) => r.body);
    const done = await list('today');
    expect(done.items.map((r: { soBib: string }) => r.soBib)).toEqual(['A12']);
    expect(done.items[0].cuaToi).toBe(true);
    expect(done.tongHop).toMatchObject({ tong: 2, daPhat: 1, conLai: 1 });
    const waiting = await list('pending');
    expect(waiting.total).toBe(1);
    expect(waiting.items[0]).toMatchObject({ soBib: 'A11', banGiaoLuc: null });
    await s.http
      .get(s.base + '/staff/races/' + s.race.id + '/race-kit/handovers')
      .set('Authorization', s.other)
      .query({ phamVi: 'later' })
      .expect(400);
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
  it('P1-12: revalidate wave and distance even at handover while other waves can still operate', async () => {
    const s = await setup(0),
      id = (await s.register().expect(201)).body.maDangKy;
    await s.http
      .post(s.base + '/organizer/registrations/' + id + '/approve')
      .set('Authorization', s.auth)
      .send({})
      .expect(200);
    const kit = (action: string, extra = {}) =>
      s.http
        .post(s.base + '/staff/race-kit/' + action)
        .set('Authorization', s.auth)
        .send({ maDangKy: id, ...extra });
    const bind = () => kit('bind-chip', { maChip: 'WAITING-1' });
    expect((await bind().expect(409)).body.code).toBe('WAVE_REQUIRED');
    const wave = await s.prisma.startWave.findFirstOrThrow({
      where: { distanceId: s.dist.id },
    });
    await s.prisma.registrationOrder.update({
      where: { id },
      data: { waveId: wave.id },
    });
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { status: 'IN_PROGRESS' },
    });
    const update = (status: 'CANCELED' | 'RUNNING' | 'READY') =>
      s.prisma.startWave.update({ where: { id: wave.id }, data: { status } });
    await update('CANCELED');
    expect((await bind().expect(409)).body.code).toBe('WAVE_NOT_WAITING');
    await update('READY');
    await bind().expect(201);
    await update('RUNNING');
    expect((await kit('confirm-handover').expect(409)).body.code).toBe(
      'WAVE_NOT_WAITING',
    );
    await s.prisma.raceDistance.update({
      where: { id: s.dist.id },
      data: { timingClosedAt: new Date() },
    });
    expect((await kit('confirm-handover').expect(409)).body.code).toBe(
      'DISTANCE_CLOSED',
    );
  });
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
    const wave = await s.prisma.startWave.findFirstOrThrow({
      where: { distanceId: s.dist.id },
    });
    const approval = await s.http
      .post(s.base + '/organizer/registrations/' + id + '/approve')
      .set('Authorization', s.auth)
      .send({ maWave: wave.id })
      .expect(200);
    const info = await s.http
      .get(s.base + '/staff/race-kit/lookup')
      .set('Authorization', s.auth)
      .query({ maGiai: s.race.id, soBIB: approval.body.soBib })
      .expect(200);
    expect(info.body).toMatchObject({
      duDieuKienGanChip: false,
      coTheGanSauKhiXacMinhGiamHo: true,
      lyDoChuaTheGanChip: ['GUARDIAN_VERIFICATION_REQUIRED'],
    });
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
