import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { RegistrationOrder } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Tx } from '../auth/auth.database.js';
import {
  absent,
  conflict,
  lockDistance,
  once,
  paidMail,
  taken,
  transact,
} from './transactions.js';
import type {
  RegisterInput,
  ExcelInput,
  ExcelRow,
  RunnerFields,
  OrderQuery,
} from './registration.dto.js';
import { seatsOpenAt } from './seat-window.js';
type Distance = Awaited<ReturnType<typeof lockDistance>>;
export function holdStatus(o: RegistrationOrder) {
  return o.reservationStatus === 'HELD' &&
    o.paymentExpiresAt &&
    o.paymentExpiresAt <= new Date()
    ? 'EXPIRED'
    : o.reservationStatus;
}
function view(o: RegistrationOrder) {
  return {
    maDangKy: o.id,
    maGiai: o.raceId,
    coAo: o.shirtSize,
    soTienPhaiThu: o.amountDue?.toNumber() ?? null,
    donViTienTe: o.currency,
    ttThanhToan: o.paymentStatus,
    ttDuyet: o.approvalStatus,
    ttNhanRaceKit: o.raceKitStatus,
    soBib: o.bibNumber,
    giuCho: holdStatus(o),
    paymentExpiresAt: o.paymentExpiresAt?.toISOString() ?? null,
    gioiTinhPhanHang: o.genderCategorySnapshot,
    tuoiNgayDua: o.ageOnRaceDaySnapshot,
    maNhomTuoi: o.ageGroupIdSnapshot,
    tenNhomTuoi: o.ageGroupLabelSnapshot,
    phienBanDieuLe: o.acceptedRulesVersion,
  };
}
export function years(birth: Date, event: Date) {
  const local = new Date(event.getTime() + 7 * 3600000);
  return (
    local.getUTCFullYear() -
    birth.getUTCFullYear() -
    Number(
      local.getUTCMonth() < birth.getUTCMonth() ||
        (local.getUTCMonth() === birth.getUTCMonth() &&
          local.getUTCDate() < birth.getUTCDate()),
    )
  );
}
function open(d: Distance, version: string, now: Date) {
  const r = d.race;
  if (!seatsOpenAt(d, now))
    conflict('REGISTRATION_CLOSED', 'Giải chưa mở hoặc đã hết hạn đăng ký.');
  if (!r.rulesVersion || r.rulesVersion !== version)
    conflict(
      'RULES_VERSION_CHANGED',
      'Vui lòng đọc phiên bản điều lệ hiện tại.',
    );
}
@Injectable()
export class RegistrationService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  private async register(
    tx: Tx,
    actor: string,
    runnerId: string,
    d: Distance,
    row: RunnerFields,
    now: Date,
    version: string,
  ) {
    // Serializes eligibility with staff invitation acceptance, including Excel imports.
    await tx.$queryRaw`SELECT id FROM users WHERE id=${runnerId} FOR UPDATE`;
    const p = await tx.user.findUnique({
      where: { id: runnerId },
      include: { runner: true },
    });
    if (!p?.runner || p.accountStatus !== 'ACTIVE' || !p.emailVerifiedAt)
      throw new ForbiddenException('Cần tài khoản VĐV đang hoạt động.');
    if (!p.dateOfBirth || !p.gender)
      throw new BadRequestException(
        'Bổ sung ngày sinh và giới tính trong hồ sơ.',
      );
    const gender = p.gender === 'OTHER' ? row.nhomThiDau : p.gender;
    if (!gender || (row.nhomThiDau && row.nhomThiDau !== gender))
      throw new BadRequestException('Nhóm thi đấu không phù hợp với hồ sơ.');
    const age = years(p.dateOfBirth, d.race.eventDate!);
    const existing = await tx.registrationEntry.findUnique({
      where: { runnerId_distanceId: { runnerId, distanceId: d.id } },
      include: { registrationOrder: true },
    });
    const old = existing?.registrationOrder;
    if (
      old &&
      !(
        holdStatus(old) === 'EXPIRED' &&
        old.approvalStatus === 'PENDING' &&
        ['UNPAID', 'PAYMENT_PENDING', 'PAYMENT_REJECTED'].includes(
          old.paymentStatus,
        ) &&
        old.snapshotState === 'CAPTURED'
      )
    )
      conflict('ALREADY_REGISTERED', 'VĐV đã có đơn cho cự ly.');
    const group = d.ageGroups.find(
      (a) =>
        (a.genderCategory === gender || a.genderCategory === null) &&
        age >= a.minAge &&
        age <= a.maxAge,
    );
    if (
      old &&
      (old.genderCategorySnapshot !== gender ||
        old.ageOnRaceDaySnapshot !== age ||
        old.ageGroupIdSnapshot !== group?.id)
    )
      conflict(
        'CLASSIFICATION_SNAPSHOT_CONFLICT',
        'Hồ sơ hiện tại khác phân hạng đã chốt của đơn. Cần BTC đối chiếu.',
      );
    if (age < (d.minAge ?? 0))
      throw new BadRequestException('Chưa đủ tuổi thi đấu.');
    if (age < 18 && !(row.tenGiamHo && row.sdtGiamHo && row.quanHeGiamHo))
      throw new BadRequestException(
        'VĐV dưới 18 tuổi cần họ tên, điện thoại và quan hệ người giám hộ.',
      );
    if (!group) throw new BadRequestException('Không có nhóm tuổi tương ứng.');
    if (
      await tx.staffAssignment.count({
        where: {
          staffId: runnerId,
          raceId: d.raceId,
          permissionStatus: { not: 'REVOKED' },
          raceStaff: { title: 'TECHNICAL_SPECIALIST' },
        },
      })
    )
      conflict(
        'CONFLICT_OF_INTEREST_PTCM',
        'PTCM không được thi đấu trong cùng giải.',
      );
    if (
      d.capacity !== null &&
      (await taken(tx, d.id, now, old?.id)) >= d.capacity
    )
      conflict('DISTANCE_FULL', 'Cự ly đã hết chỗ.');
    const expires = new Date(+now + 30 * 60000);
    if (old) {
      if (
        old.shirtSize !== row.coAo &&
        (old.raceKitStatus === 'RACE_KIT_COLLECTED' ||
          (d.shirtChangeDeadline && now >= d.shirtChangeDeadline))
      )
        conflict(
          'SHIRT_SIZE_LOCKED',
          'Cỡ áo đã khóa. Vui lòng giữ cỡ áo cũ hoặc liên hệ BTC.',
        );
      const guardianName = row.tenGiamHo ?? null;
      const guardianPhone = row.sdtGiamHo ?? null;
      const guardianRelation = row.quanHeGiamHo ?? null;
      const guardianChanged =
        old.guardianName !== guardianName ||
        old.guardianPhone !== guardianPhone ||
        old.guardianRelation !== guardianRelation;
      return view(
        await tx.registrationOrder.update({
          where: { id: old.id },
          data: {
            reservationStatus: 'HELD',
            paymentExpiresAt: expires,
            acceptedRulesVersion: version,
            shirtSize: row.coAo,
            guardianName,
            guardianPhone,
            guardianRelation,
            guardianConsentVerifiedAt: guardianChanged
              ? null
              : old.guardianConsentVerifiedAt,
          },
        }),
      );
    }
    const free = d.entryFee.isZero();
    const order = await tx.registrationOrder.create({
      data: {
        raceId: d.raceId,
        shirtSize: row.coAo,
        acceptedRulesVersion: version,
        submittedByUserId: actor,
        guardianName: row.tenGiamHo,
        guardianPhone: row.sdtGiamHo,
        guardianRelation: row.quanHeGiamHo,
        amountDue: d.entryFee,
        currency: 'VND',
        snapshotCapturedAt: now,
        genderCategorySnapshot: gender,
        ageOnRaceDaySnapshot: age,
        ageGroupIdSnapshot: group.id,
        ageGroupLabelSnapshot: group.label,
        ageGroupMinSnapshot: group.minAge,
        ageGroupMaxSnapshot: group.maxAge,
        paymentStatus: free ? 'PAID' : 'UNPAID',
        reservationStatus: free ? 'CONFIRMED' : 'HELD',
        paymentExpiresAt: free ? null : expires,
        registrationEntry: { create: { runnerId, distanceId: d.id } },
      },
    });
    if (free) await paidMail(tx, order.id);
    return view(order);
  }
  create(user: string, d: RegisterInput, key?: string) {
    return transact(this.db, (tx) =>
      once(tx, user, '/registrations', key, d, async () => {
        const distance = await lockDistance(tx, d.maCuLy),
          now = new Date();
        open(distance, d.phienBanDieuLe, now);
        return this.register(
          tx,
          user,
          user,
          distance,
          d,
          now,
          d.phienBanDieuLe,
        );
      }),
    );
  }
  group(user: string, d: ExcelInput, rows: ExcelRow[]) {
    return transact(this.db, async (tx) => {
      const distance = await lockDistance(tx, d.maCuLy),
        now = new Date();
      open(distance, d.phienBanDieuLe, now);
      const rep = await tx.user.findUniqueOrThrow({
        where: { id: user },
        select: { email: true, runner: true },
      });
      if (
        !rep.runner ||
        (rows.some((r) => r.email !== rep.email.toLowerCase()) &&
          !(await tx.raceGroupRepresentative.count({
            where: { raceId: distance.raceId, userId: user },
          })))
      )
        throw new ForbiddenException(
          'Cần phân công đại diện nhóm của đúng giải.',
        );
      const orders = [];
      for (const row of rows) {
        const u = await tx.user.findFirst({
          where: { email: { equals: row.email, mode: 'insensitive' } },
          select: { id: true },
        });
        if (!u)
          throw new BadRequestException('Chưa có tài khoản cho ' + row.email);
        orders.push(
          await this.register(
            tx,
            user,
            u.id,
            distance,
            row,
            now,
            d.phienBanDieuLe,
          ),
        );
      }
      return { count: orders.length, items: orders };
    });
  }
  async list(user: string, q: OrderQuery) {
    if (!(await this.db.runner.count({ where: { id: user } })))
      throw new ForbiddenException('Cần vai trò VĐV.');
    const where = {
      registrationEntry: { runnerId: user },
      paymentStatus: q.status,
    };
    const [records, total] = await this.db.$transaction(
      [
        this.db.registrationOrder.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (q.page - 1) * q.limit,
          take: q.limit,
        }),
        this.db.registrationOrder.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: records.map(view), total, page: q.page, limit: q.limit };
  }
  async detail(user: string, id: string) {
    const o = await this.db.registrationOrder.findFirst({
      where: { id, registrationEntry: { runnerId: user } },
      include: {
        registrationEntry: { select: { distanceId: true } },
        wave: { select: { id: true, name: true, scheduledStartTime: true } },
        paymentTransactions: {
          orderBy: { transactionTime: 'desc' },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            transactionTime: true,
            onlinePayment: { select: { gatewayName: true } },
          },
        },
        leaderboardEntries: {
          orderBy: { leaderboardVersion: { versionNumber: 'desc' } },
          select: {
            leaderboardVersion: {
              select: { versionNumber: true, status: true },
            },
            athleteResult: {
              select: {
                id: true,
                chipTimeSeconds: true,
                gunTimeSeconds: true,
                competitionStatus: true,
                genderRank: true,
                ageGroupRank: true,
                eCertificate: {
                  select: { id: true, validityStatus: true },
                },
              },
            },
          },
        },
      },
    });
    if (!o) return absent();
    return {
      ...view(o),
      maCuLy: o.registrationEntry?.distanceId,
      maQR: o.qrCode,
      wave: o.wave,
      giaoDich: o.paymentTransactions,
      ketQua: o.leaderboardEntries.map((e) => ({
        ...e,
        athleteResult: {
          ...e.athleteResult,
          eCertificate:
            e.leaderboardVersion.status === 'PUBLISHED' &&
            e.athleteResult.eCertificate
              ? {
                  ...e.athleteResult.eCertificate,
                  pdfFileUrl:
                    '/api/v1/runner/results/' +
                    encodeURIComponent(e.athleteResult.id) +
                    '/certificate?download=true',
                }
              : null,
        },
      })),
    };
  }
}
