import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent } from '../registrations/transactions.js';
import type {
  OrganizerQuery,
  PageQuery,
  QueueQuery,
} from './operations.dto.js';

function pagination(q: PageQuery) {
  const page = q.page ?? 1,
    limit = q.limit ?? 20;
  return { page, limit, skip: (page - 1) * limit, take: limit };
}
const profile = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  dateOfBirth: true,
  gender: true,
} as const;
@Injectable()
export class OrderQueries {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  private async own(user: string, id: string) {
    if (!(await this.db.race.count({ where: { id, organizerId: user } })))
      absent();
  }
  async registrations(user: string, id: string, q: OrganizerQuery) {
    await this.own(user, id);
    const { page, limit, skip, take } = pagination(q);
    const search = { contains: q.keyword, mode: 'insensitive' as const };
    const where: Prisma.RegistrationOrderWhereInput = {
      raceId: id,
      race: { organizerId: user },
      registrationEntry: { distanceId: q.maCuLy },
      approvalStatus: q.ttDuyet,
      raceKitStatus: q.ttNhanRaceKit,
      ...(q.ttThanhToan === 'OVERPAID'
        ? {
            paymentTransactions: {
              some: { status: 'OVERPAID_REFUND_REQUIRED' },
            },
          }
        : { paymentStatus: q.ttThanhToan }),
      ...(q.keyword
        ? {
            OR: [
              { id: search },
              { bibNumber: search },
              {
                registrationEntry: {
                  runner: {
                    user: { OR: [{ fullName: search }, { email: search }] },
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.db.$transaction(
      [
        this.db.registrationOrder.count({ where }),
        this.db.registrationOrder.findMany({
          where,
          skip,
          take,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          select: {
            id: true,
            createdAt: true,
            paymentStatus: true,
            approvalStatus: true,
            raceKitStatus: true,
            bibNumber: true,
            registrationEntry: {
              select: {
                distanceId: true,
                runner: { select: { user: { select: { fullName: true } } } },
              },
            },
          },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      page,
      limit,
      total,
      items: rows.map((o) => ({
        maDangKy: o.id,
        maCuLy: o.registrationEntry?.distanceId,
        hoTen: o.registrationEntry?.runner.user.fullName,
        soBib: o.bibNumber,
        ttThanhToan: o.paymentStatus,
        ttDuyet: o.approvalStatus,
        ttNhanRaceKit: o.raceKitStatus,
        createdAt: o.createdAt,
      })),
    };
  }
  async detail(user: string, id: string) {
    const o = await this.db.registrationOrder.findFirst({
      where: { id, race: { organizerId: user } },
      include: {
        registrationEntry: {
          include: {
            runner: {
              select: {
                user: { select: profile },
                nationality: true,
                club: true,
              },
            },
            distance: { select: { name: true } },
          },
        },
        chipAssignment: { include: { chip: true } },
        bibChangeHistories: { orderBy: { changedAt: 'desc' } },
        paymentTransactions: {
          orderBy: [{ transactionTime: 'desc' }, { id: 'asc' }],
          include: {
            onlinePayment: {
              include: { webhookEvents: { orderBy: { receivedAt: 'asc' } } },
            },
            manualBankTransfer: true,
            refunds: true,
          },
        },
      },
    });
    if (!o) return absent();
    const auditLog = await this.db.auditLog.findMany({
      where: { entityId: id, entityType: 'REGISTRATION_ORDER' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      maDangKy: id,
      maGiai: o.raceId,
      maCuLy: o.registrationEntry?.distanceId,
      tenCuLy: o.registrationEntry?.distance.name,
      vanDongVien: o.registrationEntry?.runner,
      snapshot: {
        trangThai: o.snapshotState,
        soTien: o.amountDue,
        tienTe: o.currency,
        gioiTinh: o.genderCategorySnapshot,
        tuoiNgayDua: o.ageOnRaceDaySnapshot,
        maNhomTuoi: o.ageGroupIdSnapshot,
        tenNhom: o.ageGroupLabelSnapshot,
        tuoiMin: o.ageGroupMinSnapshot,
        tuoiMax: o.ageGroupMaxSnapshot,
      },
      giamHo: {
        hoTen: o.guardianName,
        sdt: o.guardianPhone,
        quanHe: o.guardianRelation,
        kiemTraLuc: o.guardianConsentVerifiedAt,
      },
      coAo: o.shirtSize,
      soBib: o.bibNumber,
      maQR: o.qrCode,
      maWave: o.waveId,
      chip: o.chipAssignment,
      lichSuBib: o.bibChangeHistories,
      ttThanhToan: o.paymentStatus,
      ttDuyet: o.approvalStatus,
      ttNhanRaceKit: o.raceKitStatus,
      banGiaoLuc: o.kitCollectedAt,
      nguoiBanGiao: o.kitIssuedByStaffId,
      maGiaoDichTatToan: o.settledPaymentTransactionId,
      giaoDich: o.paymentTransactions.map(
        ({ manualBankTransfer: m, ...p }) => ({
          ...p,
          manualBankTransfer: m
            ? {
                ghiChu: m.transferNote,
                nguoiDoiSoat: m.reconciledBy,
                doiSoatLuc: m.reconciledAt,
                anhBienLai: m.receiptContent
                  ? 'data:' +
                    m.receiptMime +
                    ';base64,' +
                    Buffer.from(m.receiptContent).toString('base64')
                  : m.receiptImageUrl,
              }
            : null,
        }),
      ),
      auditLog,
    };
  }
  async queue(user: string, id: string, q: QueueQuery) {
    await this.own(user, id);
    const { page, limit, skip } = pagination(q);
    const conditions = Prisma.sql`FROM payment_transactions p JOIN registration_orders o ON o.id=p.registration_id JOIN races r ON r.id=o.race_id JOIN registration_entries e ON e.registration_id=o.id LEFT JOIN manual_bank_transfers m ON m.transaction_id=p.id WHERE r.id=${id} AND r.organizer_id=${user} ${q.maCuLy ? Prisma.sql`AND e.distance_id=${q.maCuLy}` : Prisma.empty}`;
    const refunded = Prisma.sql`COALESCE((SELECT sum(f.amount) FROM payment_refunds f WHERE f.transaction_id=p.id AND f.status='SUCCEEDED'),0)`;
    // Include legacy settled orders that were never decided before gun start.
    const stranded = Prisma.sql`(p.status='SUCCESS' AND o.settled_payment_transaction_id=p.id AND o.approval_status='PENDING' AND o.payment_status IN ('PAID','PARTIALLY_REFUNDED') AND r.status IN ('IN_PROGRESS','COMPLETED'))`;
    const outstanding = Prisma.sql`(${stranded} OR p.status IN ('PAID_REFUND_REQUIRED','OVERPAID_REFUND_REQUIRED','PAID_AFTER_CUTOFF','PAID_OVER_CAPACITY') OR EXISTS(SELECT 1 FROM payment_refunds f WHERE f.transaction_id=p.id AND f.status IN ('REQUESTED','PROCESSING','FAILED','SUCCEEDED') AND (f.status<>'SUCCEEDED' OR f.reason IN ('REGISTRATION_REJECTED','DISTANCE_CANCELED','RACE_CANCELED','ORDER_CANCELED','LATE_PAYMENT_REGISTRATION_LOCKED'))))`;
    const kind = Prisma.sql`CASE WHEN p.status='PAYMENT_PENDING' AND m.transaction_id IS NOT NULL THEN 'MANUAL_PENDING'
      WHEN p.status='AMOUNT_MISMATCH_HOLD' THEN 'AMOUNT_MISMATCH'
      WHEN p.status='OVERPAID_REFUND_REQUIRED' THEN 'OVERPAID'
      WHEN p.status IN ('PAID_OVER_CAPACITY','PAID_AFTER_CUTOFF') THEN 'LATE_PAID_HOLD'
      WHEN ${outstanding} THEN 'REFUND_PENDING' END`;
    const scope = Prisma.sql`${conditions} AND ${q.type === 'REFUND_PENDING' ? outstanding : Prisma.sql`${kind} ${q.type ? Prisma.sql`= ${q.type}` : Prisma.sql`IS NOT NULL`}`} AND (p.status IN ('PAYMENT_PENDING','AMOUNT_MISMATCH_HOLD') OR ${refunded}<p.amount)`;
    type Item = {
      maGiaoDich: string;
      maDangKy: string;
      maCuLy: string;
      type: string;
      soTien: Prisma.Decimal;
      lyDoHoan: string | null;
      daHoan: Prisma.Decimal;
      conLai: Prisma.Decimal;
      soTienCongBao: Prisma.Decimal | null;
      tienTeCongBao: string | null;
      ttGiaoDich: string;
      ttThanhToan: string;
    };
    const [[{ total }], items] = await this.db.$transaction(
      [
        this.db.$queryRaw<
          { total: number }[]
        >`SELECT count(*)::int AS total ${scope}`,
        this.db.$queryRaw<
          Item[]
        >`SELECT p.id AS "maGiaoDich",o.id AS "maDangKy",e.distance_id AS "maCuLy",${kind} AS type,p.amount AS "soTien",${refunded}::decimal AS "daHoan",(p.amount-${refunded})::decimal AS "conLai",
          (SELECT (payload->>'amount100')::decimal/100 FROM payment_webhook_events WHERE transaction_id=p.id AND signature_verified AND error_code='04' AND (payload->>'amount100') ~ '^[0-9]{1,20}$' ORDER BY received_at DESC,id LIMIT 1) AS "soTienCongBao",
(SELECT payload->>'currency' FROM payment_webhook_events WHERE transaction_id=p.id AND signature_verified AND error_code='04' ORDER BY received_at DESC,id LIMIT 1) AS "tienTeCongBao",
COALESCE(
            (SELECT reason FROM payment_refunds WHERE transaction_id=p.id AND status IN ('REQUESTED','PROCESSING','FAILED')
             ORDER BY (status='FAILED'),created_at DESC,id LIMIT 1),
            CASE WHEN ${stranded} THEN 'LATE_PAYMENT_REGISTRATION_LOCKED'::"RefundReason" END,
            (SELECT reason FROM payment_refunds WHERE transaction_id=p.id AND status='SUCCEEDED' ORDER BY created_at DESC,id LIMIT 1)
          ) AS "lyDoHoan",p.status AS "ttGiaoDich",o.payment_status AS "ttThanhToan" ${scope} ORDER BY p.transaction_time,p.id LIMIT ${limit} OFFSET ${skip}`,
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { page, limit, total, items };
  }
}
