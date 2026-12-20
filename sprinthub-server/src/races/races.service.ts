import { filterDate } from '../common/http/iso-date.js';
import {
  approved,
  courseIssue,
  courseFields,
  cotWarning,
} from '../configuration/readiness.js';
import { bibPlan, bibSource } from '../configuration/bibs.js';
import { requestCancellationRefunds } from '../registrations/settlement.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Race, RaceStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { authTransaction, type Tx } from '../auth/auth.database.js';
import {
  type RaceInput,
  type TrackingInput,
  type CloneInput,
  type PaymentAccountInput,
  type ManageQuery,
  type PublicQuery,
} from './race.dto.js';
import { years } from '../registrations/classification.js';
import { transact } from '../registrations/transactions.js';
import { owner } from '../configuration/scope.js';
import { cutoffMinutes } from '../configuration/checkpoint.js';
import {
  bankDetails,
  lockPaymentSettings,
  paymentAudit,
  qrVersion,
  requirePaymentAccount,
} from './payment-account.js';
import { makeWord, proofType, qrImage, type Upload } from './dossier.js';
import { organizerTermsVersion } from './organizer-terms.js';
import { dossierDocument } from './dossier-template.js';

const states = {
  DRAFT: 'DRAFT',
  PENDING: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  RUNNING: 'IN_PROGRESS',
  FINISHED: 'COMPLETED',
  CANCELLED: 'CANCELED',
  OPEN_REGISTRATION: 'OPEN_REGISTRATION',
  CLOSED_REGISTRATION: 'CLOSED_REGISTRATION',
} as const;
const publicApproved: RaceStatus[] = [
  'APPROVED',
  'OPEN_REGISTRATION',
  'CLOSED_REGISTRATION',
];
export const visible: RaceStatus[] = [
  ...publicApproved,
  'IN_PROGRESS',
  'COMPLETED',
];
const canceledDistances: Prisma.RaceWhereInput = {
  status: 'CANCELED',
  distances: { some: {}, every: { timingCanceledAt: { not: null } } },
};
const publicRaces: Prisma.RaceWhereInput = {
  OR: [{ status: { in: visible } }, canceledDistances],
};
function label(status: RaceStatus) {
  return Object.entries(states).find(([, db]) => db === status)?.[0];
}
function dates(open: string, close: string, event: string) {
  const registrationOpensAt = new Date(open),
    registrationDeadline = new Date(close),
    eventDate = new Date(event);
  if (!(
    registrationOpensAt < registrationDeadline &&
    registrationDeadline < eventDate
  ))
    throw new BadRequestException(
      'Cần ngày mở < ngày đóng đăng ký < ngày thi đấu.',
    );
  return { registrationOpensAt, registrationDeadline, eventDate };
}
function fields(d: RaceInput) {
  return {
    liveTrackingEnabled: d.choPhepTheoDoiTrucTiep,
    name: d.tenGiai.trim(),
    description: d.moTa,
    rulesUrl: d.dieuLeUrl,
    rulesVersion: d.phienBanDieuLe,
    location: d.diaDiem,
    organizationUnit: d.donViToChuc,
    expectedParticipants: d.quyMoDuKien,
    contactInfo: d.thongTinLienHe,
    complaintWindowHours: d.hanKhieuNai ?? 48,
    ...dates(d.hanMoDangKy, d.hanDongDangKy, d.thoiGianToChuc),
  };
}
function view(r: Race) {
  return {
    maGiai: r.id,
    choPhepTheoDoiTrucTiep: r.liveTrackingEnabled,
    tenGiai: r.name,
    moTa: r.description,
    dieuLeUrl: r.rulesUrl,
    phienBanDieuLe: r.rulesVersion,
    diaDiem: r.location,
    thoiGianToChuc: r.eventDate,
    hanMoDangKy: r.registrationOpensAt,
    hanDongDangKy: r.registrationDeadline,
    donViToChuc: r.organizationUnit,
    quyMoDuKien: r.expectedParticipants,
    thongTinLienHe: r.contactInfo,
    hanKhieuNai: r.complaintWindowHours,
    status: label(r.status),
  };
}
const config = {
  distances: {
    orderBy: { id: 'asc' },
    include: {
      ageGroups: { orderBy: { minAge: 'asc' } },
      checkpoints: { orderBy: { sequenceOrder: 'asc' } },
      startWaves: { orderBy: { scheduledStartTime: 'asc' } },
    },
  },
} satisfies Prisma.RaceInclude;
type Configured = Prisma.RaceGetPayload<{ include: typeof config }>;
function distanceView(d: Configured['distances'][number]) {
  return {
    maCuLy: d.id,
    tenCuLy: d.name,
    chieuDaiKm: d.distanceKm,
    lePhi: d.entryFee,
    sucChua: d.capacity,
    tuoiToiThieu: d.minAge,
    tepGPX: d.gpxFileUrl,
    tienToBib: d.bibPrefix,
    bibTu: d.bibStart,
    bibDen: d.bibEnd,
    nhomTuoi: d.ageGroups,
    huyLuc: d.timingCanceledAt,
    hanDoiCoAo: d.shirtChangeDeadline,
    tram: d.checkpoints.map(({ cutoffDurationSeconds, ...p }) => ({
      ...p,
      gioiHanCotPhut: cutoffMinutes(cutoffDurationSeconds),
    })),
    wave: d.startWaves,
  };
}
function assigned(userId: string, detail = false): Prisma.RaceWhereInput {
  return {
    staffAssignments: {
      some: {
        staffId: userId,
        permissionStatus: 'ACTIVE',
        raceStaff: { title: 'TECHNICAL_SPECIALIST' },
        ...(detail
          ? { grantedRights: { has: 'VIEW_PROVISIONAL_RESULTS' } }
          : {}),
      },
    },
  };
}
function recordTerms(tx: Tx, entityId: string, actorUserId: string) {
  return tx.auditLog.create({
    data: {
      entityType: 'RACE',
      entityId,
      action: 'ACCEPT_ORGANIZER_TERMS',
      actorUserId,
      afterData: { phienBanDieuKhoan: organizerTermsVersion },
    },
  });
}
async function owned(tx: Tx, id: string, userId: string) {
  const r = await tx.race.findFirst({
    where: { id, organizerId: userId },
    include: config,
  });
  if (!r)
    throw new NotFoundException('Không tìm thấy giải thuộc quyền quản lý.');
  return r;
}
function ready(r: Configured) {
  if (!['DRAFT', 'PENDING_APPROVAL'].includes(r.status))
    throw new ConflictException('Trạng thái giải không cho phép nộp hồ sơ.');
  const missing = Object.entries(view(r))
    .filter(([, v]) => v === null || v === '')
    .map(([k]) => k);
  if (!r.distances.length) missing.push('cự ly');
  for (const d of r.distances) {
    const issue = courseIssue(d);
    if (issue) missing.push(d.name + ' – ' + issue);
  }
  if (missing.length)
    throw new BadRequestException('Thiếu cấu hình: ' + missing.join(', '));
}
@Injectable()
export class RacesService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  async list(q: ManageQuery | PublicQuery, userId?: string) {
    const pub = q as PublicQuery;
    const start = filterDate(pub.fromDate);
    const end = filterDate(pub.toDate, true);
    if (start && end && start > end)
      throw new BadRequestException('Khoảng ngày không hợp lệ.');
    const where: Prisma.RaceWhereInput = {
      ...(userId
        ? {
            OR: [{ organizerId: userId }, assigned(userId)],
            status: q.status ? states[q.status] : undefined,
          }
        : q.status === 'CANCELLED'
          ? canceledDistances
          : q.status
            ? {
                status: {
                  in:
                    q.status === 'APPROVED'
                      ? publicApproved
                      : [states[q.status]],
                },
              }
            : publicRaces),
      name: q.keyword
        ? { contains: q.keyword.trim(), mode: 'insensitive' }
        : undefined,
      eventDate: {
        gte: start,
        lte: end,
      },
    };
    if (
      userId &&
      !(await this.db.organizer.count({ where: { id: userId } })) &&
      !(await this.db.technicalSpecialist.count({ where: { id: userId } }))
    )
      throw new ForbiddenException(
        'Cần vai trò BTC hoặc phụ trách chuyên môn.',
      );
    const [rows, total] = await this.db.$transaction(
      [
        this.db.race.findMany({
          where,
          skip: (q.page - 1) * q.limit,
          take: q.limit,
          orderBy: [{ eventDate: 'asc' }, { id: 'asc' }],
          include: {
            distances: {
              select: {
                id: true,
                name: true,
                entryFee: true,
                timingCanceledAt: true,
                ...courseFields,
              },
            },
          },
        }),
        this.db.race.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      items: rows.map((r) => ({
        ...view(r),
        cuLy: r.distances
          .filter(
            (d) =>
              userId ||
              d.timingCanceledAt ||
              !courseIssue(d, approved(r.status)),
          )
          .map((d) => ({
            maCuLy: d.id,
            tenCuLy: d.name,
            lePhi: d.entryFee,
            huyLuc: d.timingCanceledAt,
          })),
      })),
      page: q.page,
      limit: q.limit,
      total,
    };
  }
  async detail(id: string, userId?: string) {
    const r = await this.db.race.findFirst({
      where: {
        id,
        ...(userId
          ? { OR: [{ organizerId: userId }, assigned(userId, true)] }
          : publicRaces),
      },
      include: {
        ...config,
        approvalDossier: userId
          ? {
              select: {
                status: true,
                dossierCode: true,
                isCommitted100: true,
                confirmedAt: true,
              },
            }
          : false,
      },
    });
    if (!r) throw new NotFoundException('Không tìm thấy giải.');
    const canhBaoCauHinh: {
      code: string;
      message: string;
      maCuLy: string | null;
    }[] = [];
    if (userId) {
      const { missing } = bibPlan(r.distances, await bibSource(this.db, id));
      if (missing)
        canhBaoCauHinh.push({
          code: 'BIB_POOL_SHORTAGE',
          message: 'Thiếu ' + missing + ' số BIB nếu đủ sức chứa.',
          maCuLy: null,
        });
      for (const d of r.distances) {
        if (d.timingCanceledAt) continue;
        const issue = courseIssue(d, approved(r.status));
        if (issue)
          canhBaoCauHinh.push({
            code: 'COURSE_NOT_READY',
            message: 'Kiểm tra ' + issue,
            maCuLy: d.id,
          });
        if (cotWarning(d.checkpoints))
          canhBaoCauHinh.push({
            code: 'COT_BEFORE_REQUIRED_CP',
            message: 'COT đích sớm hơn COT trạm bắt buộc.',
            maCuLy: d.id,
          });
      }
    }
    // C7: số đơn theo cự ly, chỉ cho BTC và nhân sự của giải.
    const counts = userId
      ? await this.db.$queryRaw<
          { distance_id: string; approved: bigint; pending: bigint }[]
        >`SELECT e.distance_id,
            count(*) FILTER (WHERE o.approval_status='APPROVED') AS approved,
            count(*) FILTER (WHERE o.approval_status='PENDING') AS pending
          FROM registration_entries e JOIN registration_orders o ON o.id=e.registration_id
          WHERE o.race_id=${id} GROUP BY e.distance_id`
      : [];
    return {
      ...view(r),
      coTaiKhoanNhanTien: !!bankDetails(r),
      maQRThanhToan: r.paymentQrImage,
      ...(userId && {
        taiKhoanNhanTien: userId === r.organizerId ? bankDetails(r) : null,
      }),
      cuLy: r.distances
        .filter(
          (d) =>
            userId || d.timingCanceledAt || !courseIssue(d, approved(r.status)),
        )
        .map((d) => {
          const c = counts.find((x) => x.distance_id === d.id);
          return userId
            ? {
                ...distanceView(d),
                soDaDuyet: Number(c?.approved ?? 0),
                soChoDuyet: Number(c?.pending ?? 0),
              }
            : distanceView(d);
        }),
      ...(userId
        ? { canhBaoCauHinh, hoSo: r.approvalDossier, maGiaiGoc: r.sourceRaceId }
        : {}),
    };
  }
  async create(user: string, d: RaceInput) {
    if (!(await this.db.organizer.count({ where: { id: user } })))
      throw new ForbiddenException('Chỉ BTC được tạo giải.');
    return authTransaction(this.db, async (tx) => {
      const race = await tx.race.create({
        data: { organizerId: user, ...fields(d) },
      });
      await recordTerms(tx, race.id, user);
      return view(race);
    });
  }
  clone(user: string, id: string, d: CloneInput) {
    return authTransaction(this.db, async (tx) => {
      const r = await owned(tx, id, user);
      const copy = await tx.race.create({
        data: {
          sourceRaceId: id,
          organizerId: user,
          name: d.tenGiaiMoi.trim(),
          description: r.description,
          rulesUrl: r.rulesUrl,
          rulesVersion: r.rulesVersion,
          location: r.location,
          organizationUnit: r.organizationUnit,
          expectedParticipants: r.expectedParticipants,
          contactInfo: r.contactInfo,
          complaintWindowHours: r.complaintWindowHours,
          ...dates(d.hanMoDangKyMoi, d.hanDongDangKyMoi, d.thoiGianToChucMoi),
        },
      });
      for (const c of r.distances) {
        await tx.raceDistance.create({
          data: {
            raceId: copy.id,
            name: c.name,
            distanceKm: c.distanceKm,
            entryFee: c.entryFee,
            bibPrefix: c.bibPrefix,
            bibStart: c.bibStart,
            bibEnd: c.bibEnd,
            capacity: c.capacity,
            minAge: c.minAge,
            gpxFileUrl: c.gpxFileUrl,
            ageGroups: {
              create: c.ageGroups.map((a) => ({
                label: a.label,
                minAge: a.minAge,
                maxAge: a.maxAge,
                genderCategory: a.genderCategory,
              })),
            },
            checkpoints: {
              create: c.checkpoints.map((p) => ({
                name: p.name,
                sequenceOrder: p.sequenceOrder,
                cumulativeDistanceKm: p.cumulativeDistanceKm,
                checkpointType: p.checkpointType,
                cutoffDurationSeconds: p.cutoffDurationSeconds,
                latitude: p.latitude,
                longitude: p.longitude,
                debounceWindowSeconds: p.debounceWindowSeconds,
                isMandatory: p.isMandatory,
              })),
            },
          },
        });
      }
      await recordTerms(tx, copy.id, user);
      return { ...view(copy), maGiaiGoc: id };
    });
  }
  update(user: string, id: string, d: RaceInput | TrackingInput) {
    return transact(this.db, async (tx) => {
      // Registration takes a shared lock on the race before reading its date.
      await owner(tx, user, id);
      const r = await owned(tx, id, user);
      const data = 'tenGiai' in d ? fields(d) : undefined;
      if (
        r.status === 'CANCELED' ||
        (data &&
          (approved(r.status) ||
            ['IN_PROGRESS', 'COMPLETED'].includes(r.status) ||
            (await tx.approvalDossier.count({
              where: { raceId: id, status: 'APPROVED' },
            }))) &&
          (
            [
              'eventDate',
              'registrationDeadline',
              'registrationOpensAt',
              'rulesUrl',
              'rulesVersion',
              'expectedParticipants',
              'location',
              'complaintWindowHours',
              'name',
              'description',
              'organizationUnit',
              'contactInfo',
            ] as const
          ).some((k) => r[k]?.valueOf() !== data[k]?.valueOf()))
      )
        throw new ConflictException({
          code: 'RACE_CONFIG_LOCKED',
          message: 'Cấu hình giải đã khóa.',
        });
      if (data && r.eventDate?.getTime() !== data.eventDate.getTime()) {
        const orders = await tx.registrationOrder.findMany({
          where: { raceId: id, snapshotState: 'CAPTURED' },
          select: {
            ageOnRaceDaySnapshot: true,
            registrationEntry: {
              select: {
                runner: { select: { user: { select: { dateOfBirth: true } } } },
              },
            },
          },
        });
        if (
          orders.some((o) => {
            const dob = o.registrationEntry?.runner.user.dateOfBirth;
            return (
              !dob || years(dob, data.eventDate) !== o.ageOnRaceDaySnapshot
            );
          })
        )
          throw new ConflictException({
            code: 'RACE_AGE_SNAPSHOT_CONFLICT',
            message:
              'Ngày thi đấu mới không khớp tuổi đã lưu trên đơn đăng ký.',
          });
      }
      const enabled = d.choPhepTheoDoiTrucTiep;
      if (enabled !== undefined && enabled !== r.liveTrackingEnabled) {
        await tx.auditLog.create({
          data: {
            entityType: 'RACE',
            entityId: id,
            actorUserId: user,
            action: 'CHANGE_LIVE_TRACKING',
            beforeData: { enabled: r.liveTrackingEnabled },
            afterData: { enabled },
          },
        });
      } else if (!data) return view(r);
      return view(
        await tx.race.update({
          where: { id },
          data: data ?? { liveTrackingEnabled: enabled },
        }),
      );
    });
  }
  cancel(user: string, id: string, reason: string) {
    return transact(this.db, async (tx) => {
      await owner(tx, user, id);
      const r = await owned(tx, id, user);
      if (
        ['IN_PROGRESS', 'COMPLETED', 'CANCELED'].includes(r.status) ||
        (r.eventDate && r.eventDate <= new Date())
      )
        throw new ConflictException('Chỉ được hủy giải chưa diễn ra.');
      await tx.race.update({ where: { id }, data: { status: 'CANCELED' } });
      await requestCancellationRefunds(tx, id, user, reason);
      await tx.auditLog.create({
        data: {
          entityType: 'RACE',
          entityId: id,
          actorUserId: user,
          action: 'CANCEL',
          reason,
          beforeData: { status: r.status },
          afterData: { status: 'CANCELED' },
        },
      });
      const runners = await tx.registrationEntry.findMany({
        where: { registrationOrder: { raceId: id } },
        distinct: ['runnerId'],
        select: { runnerId: true },
      });
      const notes = runners.map(({ runnerId }) => ({
        id: randomUUID(),
        raceId: id,
        userId: runnerId,
        message: `Giải ${r.name} đã hủy. Lý do: ${reason}`,
      }));
      if (notes.length) {
        await tx.raceNotification.createMany({ data: notes });
        await tx.outboxJob.createMany({
          data: notes.map((n) => ({
            type: 'SEND_NOTIFICATION',
            deduplicationKey: 'race-cancel:' + n.id,
            payload: { channel: 'RACE_CANCEL_EMAIL', notificationId: n.id },
          })),
        });
      }
      return { maGiai: id, status: 'CANCELLED', soNguoiNhan: notes.length };
    });
  }
  word(user: string, id: string) {
    return authTransaction(this.db, async (tx) => {
      const r = await owned(tx, id, user);
      ready(r);
      const owner = await tx.user.findUnique({
        where: { id: user },
        select: { fullName: true },
      });
      const content = makeWord(dossierDocument(r, owner?.fullName ?? ''));
      const data = {
        wordContent: new Uint8Array(content),
        wordFileUrl: 'db:dossier/' + id + '/word',
      };
      await tx.approvalDossier.upsert({
        where: { raceId: id },
        create: { raceId: id, dossierCode: randomUUID(), ...data },
        update: data,
        select: { raceId: true },
      });
      await tx.race.update({
        where: { id },
        data: { status: 'PENDING_APPROVAL' },
      });
      return content;
    });
  }
  paymentAccount(user: string, id: string, d: PaymentAccountInput) {
    return transact(this.db, async (tx) => {
      const before = await lockPaymentSettings(tx, user, id);
      const paymentBankName = d.tenNganHang.trim();
      if (
        before.paymentBankName !== paymentBankName ||
        before.paymentAccountNumber !== d.soTaiKhoan
      ) {
        // QR cũ có thể dẫn tới tài khoản khác. Đổi tài khoản và gỡ QR cùng lúc.
        const data = {
          paymentBankName,
          paymentAccountNumber: d.soTaiKhoan,
          paymentQrImage: null,
        };
        await tx.race.update({ where: { id }, data, select: { id: true } });
        await tx.auditLog.create({
          data: {
            entityType: 'RACE',
            entityId: id,
            actorUserId: user,
            action: 'SET_PAYMENT_ACCOUNT',
            beforeData: paymentAudit(before),
            afterData: paymentAudit(data),
          },
        });
      }
      return {
        maGiai: id,
        tenNganHang: paymentBankName,
        soTaiKhoan: d.soTaiKhoan,
      };
    });
  }

  /** BTC tải ảnh QR nhận tiền của chính họ; null để gỡ. Sprinthub không thu hộ. */
  paymentQr(user: string, id: string, file?: Upload | null) {
    return transact(this.db, async (tx) => {
      const current = await lockPaymentSettings(tx, user, id);
      const image = file === null ? null : await qrImage(file);
      if (image) requirePaymentAccount(current);
      const previous = current.paymentQrImage;
      if (image !== previous) {
        await tx.race.update({
          where: { id },
          data: { paymentQrImage: image },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: {
            entityType: 'RACE',
            entityId: id,
            action: image ? 'SET_PAYMENT_QR' : 'REMOVE_PAYMENT_QR',
            actorUserId: user,
            beforeData: qrVersion(previous),
            afterData: qrVersion(image),
          },
        });
      }
      return { maGiai: id, maQRThanhToan: image };
    });
  }
  submit(user: string, id: string, file?: Upload) {
    return authTransaction(this.db, async (tx) => {
      const r = await owned(tx, id, user);
      ready(r);
      const mime = proofType(file);
      const data = {
        proofContent: new Uint8Array(file!.buffer),
        proofType: mime,
        stampedFileUrl: 'db:dossier/' + id + '/proof',
        isCommitted100: true,
        status: 'APPROVED' as const,
        confirmedAt: new Date(),
        confirmedByUserId: user,
      };
      await tx.approvalDossier.upsert({
        where: { raceId: id },
        create: { raceId: id, dossierCode: randomUUID(), ...data },
        update: data,
        select: { raceId: true },
      });
      await tx.race.update({ where: { id }, data: { status: 'APPROVED' } });
      await tx.auditLog.create({
        data: {
          entityType: 'RACE',
          entityId: id,
          action: 'APPROVE_DOSSIER',
          actorUserId: user,
          beforeData: { status: r.status },
          afterData: {
            status: 'APPROVED',
            camKet100: true,
            phienBanDieuKhoan: organizerTermsVersion,
            proofType: mime,
            snapshot: JSON.parse(
              JSON.stringify({
                ...view(r),
                cuLy: r.distances.map((d) => ({
                  ...distanceView(d),
                  tepGPX: undefined,
                  tram: d.checkpoints.map((c) => ({
                    id: c.id,
                    type: c.checkpointType,
                    km: c.cumulativeDistanceKm,
                    cot: c.cutoffDurationSeconds,
                  })),
                })),
              }),
            ) as Prisma.InputJsonObject,
          },
        },
      });
      return { maGiai: id, status: 'APPROVED', camKet100: true };
    });
  }
}
