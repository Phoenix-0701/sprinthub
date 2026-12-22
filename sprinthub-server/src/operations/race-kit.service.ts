import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { RegistrationOrder } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent, conflict, transact } from '../registrations/transactions.js';
import { notify } from './notifications.js';
import { years } from '../registrations/registration.service.js';
import { kitAccess, audit, scopedOrder } from './scope.js';
import type {
  LookupQuery,
  BindInput,
  ReplaceInput,
  HandoverInput,
  HandoverQuery,
} from './operations.dto.js';
import type { Prisma } from '@prisma/client';

async function runnerAge(tx: Tx, o: RegistrationOrder, event: Date | null) {
  if (o.ageOnRaceDaySnapshot !== null) return o.ageOnRaceDaySnapshot;
  const entry = await tx.registrationEntry.findUnique({
    where: { registrationId: o.id },
    select: { runner: { select: { user: { select: { dateOfBirth: true } } } } },
  });
  const birth = entry?.runner.user.dateOfBirth;
  return birth && event ? years(birth, event) : null;
}
function blockers(
  o: RegistrationOrder,
  status: string,
  distance:
    { timingClosedAt: Date | null; timingCanceledAt: Date | null } | undefined,
  wave: { status: string; gunStartTime: Date | null } | null,
  age: number | null,
  checkCollected = true,
) {
  const reasons: string[] = [];
  if (['CANCELED', 'COMPLETED'].includes(status))
    reasons.push('RACE_OPERATIONS_CLOSED');
  if (!distance || distance.timingCanceledAt) reasons.push('DISTANCE_CANCELED');
  else if (distance.timingClosedAt) reasons.push('DISTANCE_CLOSED');
  if (!wave) reasons.push('WAVE_REQUIRED');
  else if (wave.gunStartTime || !['SCHEDULED', 'READY'].includes(wave.status))
    reasons.push('WAVE_NOT_WAITING');
  if (o.paymentStatus !== 'PAID') reasons.push('PAYMENT_REQUIRED');
  if (o.approvalStatus !== 'APPROVED') reasons.push('APPROVAL_REQUIRED');
  if (checkCollected && o.raceKitStatus === 'RACE_KIT_COLLECTED')
    reasons.push('KIT_ALREADY_COLLECTED');
  if (age === null) reasons.push('AGE_UNVERIFIED');
  else if (age < 18) {
    if (!(o.guardianName && o.guardianPhone && o.guardianRelation))
      reasons.push('GUARDIAN_INCOMPLETE');
    if (!o.guardianConsentVerifiedAt)
      reasons.push('GUARDIAN_VERIFICATION_REQUIRED');
  }
  return reasons;
}
// scopedOrder already locks the distance, serializing these reads with gun-start and close.
async function kitWave(tx: Tx, o: RegistrationOrder, distanceId: string) {
  return o.waveId
    ? tx.startWave.findFirst({
        where: { id: o.waveId, distanceId },
        select: { status: true, gunStartTime: true },
      })
    : null;
}
function assertEligible(reasons: string[]) {
  if (reasons.length)
    conflict(
      reasons[0],
      'Chưa đủ điều kiện thao tác tại quầy: ' + reasons.join(', '),
    );
}
async function claim(tx: Tx, chipId: string, now: Date) {
  await tx.rfidChip.createMany({ data: [{ chipId }], skipDuplicates: true });
  const result = await tx.rfidChip.updateMany({
    where: { chipId, status: 'AVAILABLE', chipAssignment: null },
    data: { status: 'ASSIGNED', assignedAt: now },
  });
  if (result.count !== 1)
    conflict('CHIP_UNAVAILABLE', 'Thẻ đã được gán hoặc không còn dùng được.');
}
@Injectable()
export class RaceKitService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  lookup(user: string, q: LookupQuery) {
    if (Boolean(q.maQR) === Boolean(q.soBIB))
      throw new BadRequestException(
        'Nhập đúng một trong hai trường maQR và soBIB.',
      );
    return transact(this.db, async (tx) => {
      const race = await kitAccess(tx, user, q.maGiai);
      const o = await tx.registrationOrder.findFirst({
        where: { raceId: q.maGiai, qrCode: q.maQR, bibNumber: q.soBIB },
        include: {
          race: { select: { eventDate: true } },
          chipAssignment: { include: { chip: true } },
          registrationEntry: {
            select: {
              distanceId: true,
              distance: {
                select: { timingCanceledAt: true, timingClosedAt: true },
              },
              runner: { select: { user: { select: { fullName: true } } } },
            },
          },
        },
      });
      if (!o) return absent();
      const age = await runnerAge(tx, o, o.race.eventDate),
        reasons = blockers(
          o,
          race.status,
          o.registrationEntry?.distance,
          await kitWave(tx, o, o.registrationEntry?.distanceId ?? ''),
          age,
        );
      const bindReasons = o.chipAssignment
        ? [...reasons, 'ORDER_ALREADY_HAS_CHIP']
        : reasons;
      const active =
        o.chipAssignment?.chip.status === 'ASSIGNED' &&
        !o.chipAssignment.unassignedAt;
      return {
        maDangKy: o.id,
        maCuLy: o.registrationEntry?.distanceId,
        hoTen: o.registrationEntry?.runner.user.fullName,
        soBib: o.bibNumber,
        coAo: o.shirtSize,
        maWave: o.waveId,
        giamHo: {
          batBuoc: age === null ? null : age < 18,
          hoTen: o.guardianName,
          sdt: o.guardianPhone,
          quanHe: o.guardianRelation,
          kiemTraLuc: o.guardianConsentVerifiedAt,
        },
        chip: o.chipAssignment
          ? {
              maChip: o.chipAssignment.chipId,
              trangThai: o.chipAssignment.chip.status,
            }
          : null,
        duDieuKienGanChip: !bindReasons.length,
        coTheGanSauKhiXacMinhGiamHo:
          bindReasons.length === 1 &&
          bindReasons[0] === 'GUARDIAN_VERIFICATION_REQUIRED',
        lyDoChuaTheGanChip: bindReasons,
        duDieuKienBanGiao: !reasons.length && active,
        lyDoChuaTheBanGiao: active
          ? reasons
          : [...reasons, 'ACTIVE_CHIP_REQUIRED'],
        ttNhanRaceKit: o.raceKitStatus,
        banGiaoLuc: o.kitCollectedAt,
      };
    });
  }
  bind(user: string, d: BindInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(
          tx,
          user,
          d.maDangKy,
          true,
        ),
        now = new Date();
      const age = await runnerAge(tx, o, distance.race.eventDate);
      const verify =
        age !== null &&
        age < 18 &&
        !o.guardianConsentVerifiedAt &&
        d.daKiemTraGiamHo === true;
      assertEligible(
        blockers(
          {
            ...o,
            guardianConsentVerifiedAt: verify
              ? now
              : o.guardianConsentVerifiedAt,
          },
          distance.race.status,
          distance,
          await kitWave(tx, o, distance.id),
          age,
        ),
      );
      if (await tx.chipAssignment.count({ where: { registrationId: o.id } }))
        conflict(
          'ORDER_ALREADY_HAS_CHIP',
          'Đơn đã có chip. Dùng chức năng thay chip.',
        );
      await claim(tx, d.maChip, now);
      await tx.chipAssignment.create({
        data: {
          registrationId: o.id,
          chipId: d.maChip,
          assignedByStaffId: user,
          assignedAt: now,
        },
      });
      if (verify)
        await tx.registrationOrder.update({
          where: { id: o.id },
          data: { guardianConsentVerifiedAt: now },
        });
      await audit(
        tx,
        user,
        o.id,
        'CHIP_BOUND',
        { maChip: null },
        { maChip: d.maChip, kiemTraGiamHo: verify },
      );
      return { maDangKy: o.id, maChip: d.maChip, trangThai: 'ASSIGNED' };
    });
  }
  replace(user: string, d: ReplaceInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(
          tx,
          user,
          d.maDangKy,
          true,
        ),
        now = new Date();
      assertEligible(
        blockers(
          o,
          distance.race.status,
          distance,
          await kitWave(tx, o, distance.id),
          await runnerAge(tx, o, distance.race.eventDate),
          false,
        ),
      );
      const old = await tx.chipAssignment.findUnique({
        where: { registrationId: o.id },
        include: { chip: true },
      });
      if (!old || old.unassignedAt)
        conflict(
          'ACTIVE_ASSIGNMENT_REQUIRED',
          'Đơn chưa có liên kết chip hiện hành.',
        );
      if (old.chipId === d.maChipMoi)
        conflict('CHIP_UNCHANGED', 'Cần quét chip mới.');
      await claim(tx, d.maChipMoi, now);
      await tx.rfidChip.update({
        where: { chipId: old.chipId },
        data: { status: 'REPLACED' },
      });
      await tx.chipAssignment.update({
        where: { registrationId: o.id },
        data: { chipId: d.maChipMoi, assignedByStaffId: user, assignedAt: now },
      });
      await audit(
        tx,
        user,
        o.id,
        'CHIP_REPLACED',
        { maChip: old.chipId, trangThai: old.chip.status },
        { maChip: d.maChipMoi, trangThai: 'ASSIGNED' },
        d.lyDoThayChip,
      );
      return { maDangKy: o.id, maChipCu: old.chipId, maChip: d.maChipMoi };
    });
  }
  handovers(user: string, raceId: string, q: HandoverQuery) {
    const page = q.page ?? 1,
      limit = q.limit ?? 20;
    // Vietnam has no DST, so the counter day is a fixed UTC+7 offset.
    const local = new Date(Date.now() + 7 * 3600000);
    local.setUTCHours(0, 0, 0, 0);
    const today = new Date(local.getTime() - 7 * 3600000);
    return transact(this.db, async (tx) => {
      await kitAccess(tx, user, raceId);
      const base: Prisma.RegistrationOrderWhereInput = {
          raceId,
          paymentStatus: 'PAID',
          approvalStatus: 'APPROVED',
        },
        collected = { ...base, kitCollectedAt: { not: null } };
      const search = { contains: q.q, mode: 'insensitive' as const };
      const pending = q.phamVi === 'pending';
      const where: Prisma.RegistrationOrderWhereInput = {
        ...(pending ? base : { raceId }),
        kitCollectedAt: pending
          ? null
          : q.phamVi === 'all'
            ? { not: null }
            : { gte: today },
        registrationEntry: { distanceId: q.maCuLy },
        ...(q.q
          ? {
              OR: [
                { bibNumber: search },
                {
                  registrationEntry: {
                    runner: { user: { fullName: search } },
                  },
                },
              ],
            }
          : {}),
      };
      const [
        tong,
        daPhat,
        homNay,
        cuaToi,
        distances,
        perTotal,
        perDone,
        total,
        rows,
      ] = await Promise.all([
        tx.registrationOrder.count({ where: base }),
        tx.registrationOrder.count({ where: collected }),
        tx.registrationOrder.count({
          where: { ...base, kitCollectedAt: { gte: today } },
        }),
        tx.registrationOrder.count({
          where: { ...collected, kitIssuedByStaffId: user },
        }),
        tx.raceDistance.findMany({
          where: { raceId },
          select: { id: true, name: true },
          orderBy: { distanceKm: 'asc' },
        }),
        tx.registrationEntry.groupBy({
          by: ['distanceId'],
          where: { registrationOrder: base },
          _count: { _all: true },
        }),
        tx.registrationEntry.groupBy({
          by: ['distanceId'],
          where: { registrationOrder: collected },
          _count: { _all: true },
        }),
        tx.registrationOrder.count({ where }),
        tx.registrationOrder.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: pending
            ? [{ bibNumber: 'asc' }, { id: 'asc' }]
            : [{ kitCollectedAt: 'desc' }, { id: 'asc' }],
          select: {
            id: true,
            bibNumber: true,
            shirtSize: true,
            kitCollectedAt: true,
            kitIssuedByStaffId: true,
            kitIssuedByStaff: { select: { fullName: true } },
            chipAssignment: { select: { chipId: true } },
            registrationEntry: {
              select: {
                distanceId: true,
                distance: { select: { name: true } },
                runner: { select: { user: { select: { fullName: true } } } },
              },
            },
          },
        }),
      ]);
      const count = (
        rows: { distanceId: string; _count: { _all: number } }[],
        id: string,
      ) => rows.find((r) => r.distanceId === id)?._count._all ?? 0;
      return {
        tongHop: {
          tong,
          daPhat,
          conLai: tong - daPhat,
          homNay,
          cuaToi,
          theoCuLy: distances.map((d) => ({
            maCuLy: d.id,
            tenCuLy: d.name,
            tong: count(perTotal, d.id),
            daPhat: count(perDone, d.id),
          })),
        },
        page,
        limit,
        total,
        items: rows.map((o) => ({
          maDangKy: o.id,
          soBib: o.bibNumber,
          hoTen: o.registrationEntry?.runner.user.fullName ?? null,
          maCuLy: o.registrationEntry?.distanceId ?? null,
          tenCuLy: o.registrationEntry?.distance.name ?? null,
          coAo: o.shirtSize,
          maChip: o.chipAssignment?.chipId ?? null,
          banGiaoLuc: o.kitCollectedAt,
          cuaToi: o.kitIssuedByStaffId === user,
          nguoiBanGiao: o.kitIssuedByStaff?.fullName ?? null,
        })),
      };
    });
  }
  handover(user: string, d: HandoverInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(
        tx,
        user,
        d.maDangKy,
        true,
      );
      assertEligible(
        blockers(
          o,
          distance.race.status,
          distance,
          await kitWave(tx, o, distance.id),
          await runnerAge(tx, o, distance.race.eventDate),
        ),
      );
      const chip = await tx.chipAssignment.findUnique({
        where: { registrationId: o.id },
        include: { chip: true },
      });
      if (!chip || chip.unassignedAt || chip.chip.status !== 'ASSIGNED')
        conflict(
          'ACTIVE_CHIP_REQUIRED',
          'Gán chip đang hoạt động trước khi bàn giao.',
        );
      const now = new Date();
      await tx.registrationOrder.update({
        where: { id: o.id },
        data: {
          raceKitStatus: 'RACE_KIT_COLLECTED',
          kitIssuedByStaffId: user,
          kitCollectedAt: now,
        },
      });
      await audit(
        tx,
        user,
        o.id,
        'KIT_HANDED_OVER',
        { ttNhanRaceKit: o.raceKitStatus },
        {
          ttNhanRaceKit: 'RACE_KIT_COLLECTED',
          maChip: chip.chipId,
          banGiaoLuc: now.toISOString(),
        },
        d.ghiChuBanGiao,
      );
      await notify(
        tx,
        o.id,
        o.raceId,
        'KIT_HANDED_OVER',
        'Đã xác nhận bàn giao race-kit cho BIB ' +
          o.bibNumber +
          ' tại ' +
          distance.race.name +
          '.',
      );
      return {
        maDangKy: o.id,
        ttNhanRaceKit: 'RACE_KIT_COLLECTED',
        nguoiBanGiao: user,
        banGiaoLuc: now,
      };
    });
  }
}
