import {
  BadRequestException,
  Inject,
  Injectable,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CorrectionAction, Prisma, type ComplaintStatus } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  absent,
  conflict,
  lockDistance,
  transact,
} from '../registrations/transactions.js';
import { scope, audit, currentEntry, json } from './scope.js';
import {
  parseChange,
  type Change,
  type ComplaintInput,
  type ComplaintQuery,
  type Supplement,
  type Decision,
} from './inputs.js';
import { EvidenceService } from './evidence.service.js';
import { queueNews } from './boards.service.js';
import { extname } from 'node:path';
import { applyChange, checkGunChange, checkStationChange } from './changes.js';
import type { Upload } from '../registrations/files.js';
import { shortId } from '../operations/notifications.js';
const openStates: ComplaintStatus[] = [
  'OPEN',
  'IN_REVIEW',
  'NEED_INFO',
  'PENDING_CORRECTION',
];
const relation = {
  athleteResult: {
    select: {
      leaderboardEntry: {
        select: {
          registrationId: true,
          registrationOrder: {
            select: {
              waveId: true,
              bibNumber: true,
              registrationEntry: {
                select: {
                  runnerId: true,
                  runner: { select: { user: { select: { fullName: true } } } },
                },
              },
            },
          },
          leaderboardVersion: {
            select: { distanceId: true, versionNumber: true },
          },
        },
      },
    },
  },
} as const;
const label = (s: ComplaintStatus) => (s === 'OPEN' ? 'DISPUTE_OPEN' : s);
/** Nhãn tiếng Việt cho thông báo gửi VĐV. */
export const STATUS_TEXT: Record<ComplaintStatus, string> = {
  OPEN: 'đang mở',
  IN_REVIEW: 'đang xem xét',
  NEED_INFO: 'cần bổ sung minh chứng',
  PENDING_CORRECTION: 'chờ hiệu chỉnh kết quả',
  ACCEPTED: 'được chấp nhận',
  REJECTED: 'bị từ chối',
  EXPIRED_CLOSED: 'đã đóng do quá hạn',
};
function attachments(files: Upload[]) {
  if (
    files.length > 5 ||
    files.reduce((s, f) => s + f.buffer.length, 0) > 25 * 1024 * 1024
  )
    throw new PayloadTooLargeException(
      'Tối đa 5 tệp, tổng dung lượng 25 MiB mỗi lần gửi.',
    );
  for (const f of files) {
    const ext = extname(f.originalname).toLowerCase(),
      b = f.buffer;
    const valid =
      ext === '.png'
        ? b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : ext === '.jpg' || ext === '.jpeg'
          ? b.subarray(0, 3).toString('hex') === 'ffd8ff'
          : ext === '.pdf'
            ? b.subarray(0, 5).toString() === '%PDF-'
            : ext === '.webp'
              ? b.subarray(0, 4).toString() === 'RIFF' &&
                b.subarray(8, 12).toString() === 'WEBP'
              : ['.mp4', '.mov', '.heic'].includes(ext)
                ? b.subarray(4, 8).toString() === 'ftyp'
                : ext === '.webm'
                  ? b.subarray(0, 4).toString('hex') === '1a45dfa3'
                  : ['.txt', '.csv', '.log'].includes(ext) &&
                    !b.includes(0) &&
                    Buffer.from(b.toString('utf8')).equals(b);
    if (!valid || !b.length)
      throw new BadRequestException(
        'Tệp minh chứng trống hoặc định dạng không phù hợp.',
      );
  }
  return files.map((f) => ({
    evidenceFileUrl: randomUUID(),
    originalName: f.originalname.slice(0, 240),
    fileContent: new Uint8Array(f.buffer),
  }));
}
async function notifyReviewers(
  tx: Tx,
  distanceId: string,
  event: string,
  message: string,
) {
  const distance = await tx.raceDistance.findUniqueOrThrow({
    where: { id: distanceId },
    include: {
      race: {
        select: {
          organizerId: true,
          staffAssignments: {
            where: {
              permissionStatus: 'ACTIVE',
              grantedRights: { has: 'HANDLE_COMPLAINTS' },
              raceStaff: { title: 'TECHNICAL_SPECIALIST' },
            },
            select: { staffId: true },
          },
        },
      },
    },
  });
  await queueNews(
    tx,
    distance.currentLeaderboardVersionId!,
    distance.raceId,
    [
      distance.race.organizerId,
      ...distance.race.staffAssignments.map((a) => a.staffId),
    ],
    message,
    event,
  );
}
function authorized(user: string): Prisma.ComplaintOrderWhereInput {
  return {
    complaintResolution: {
      athleteResult: {
        leaderboardEntry: {
          registrationOrder: {
            OR: [
              { registrationEntry: { runnerId: user } },
              { race: { organizerId: user } },
              {
                race: {
                  staffAssignments: {
                    some: {
                      staffId: user,
                      permissionStatus: 'ACTIVE',
                      grantedRights: { has: 'HANDLE_COMPLAINTS' },
                      raceStaff: { title: 'TECHNICAL_SPECIALIST' },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  };
}
export async function expireDisputes(db: Pick<Tx, '$executeRaw'>, id?: string) {
  return db.$executeRaw`WITH expired AS (
 UPDATE complaint_orders SET resolution_status='EXPIRED_CLOSED',decision_reason='Không bổ sung minh chứng trong thời hạn',resolved_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
 WHERE resolution_status='NEED_INFO' AND need_info_deadline<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') ${id ? Prisma.sql`AND id=${id}` : Prisma.empty} RETURNING id), notices AS (
 INSERT INTO outbox_jobs(id,type,status,deduplication_key,payload,leaderboard_version_id,updated_at)
 SELECT gen_random_uuid()::text,'SEND_AFFECTED_NOTIFICATIONS','PENDING','dispute-expired:'||x.id,
 jsonb_build_object('raceId',o.race_id,'userIds',jsonb_build_array(re.runner_id),'message','Hết hạn bổ sung cho khiếu nại '||x.id,'event','DISPUTE_EXPIRED:'||x.id),e.leaderboard_version_id,(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
 FROM expired x JOIN complaint_resolutions c ON c.complaint_id=x.id JOIN leaderboard_entries e ON e.athlete_result_id=c.athlete_result_id JOIN registration_orders o ON o.id=e.registration_id JOIN registration_entries re ON re.registration_id=o.id RETURNING id)
 INSERT INTO audit_logs(id,entity_type,entity_id,action,created_at,after_data) SELECT gen_random_uuid()::text,'COMPLAINT',id,'EXPIRE_NEED_INFO',(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),'{"status":"EXPIRED_CLOSED"}'::jsonb FROM expired`;
}
async function ref(tx: Tx, id: string) {
  const link = await tx.complaintResolution.findUnique({
    where: { complaintId: id },
    select: relation,
  });
  const entry = link?.athleteResult.leaderboardEntry;
  if (!entry) return absent();
  return entry;
}
function target(c: Change, id: string, wave: string | null) {
  const matches =
    c.action === 'UPDATE_GUN_START'
      ? c.maWave === wave
      : c.action === 'SWAP_OR_REBIND_CHIP_BIB'
        ? [c.maDangKyA, c.maDangKyB].includes(id)
        : c.maDangKy === id;
  if (!matches)
    throw new BadRequestException(
      'Đề xuất phải xử lý đơn hoặc wave của VĐV khiếu nại.',
    );
}
@Injectable()
export class DisputesService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(EvidenceService) private evidence: EvidenceService,
  ) {}
  create(user: string, d: ComplaintInput, files: Upload[]) {
    const uploads = attachments(files);
    return transact(this.db, async (tx) => {
      const link = await tx.leaderboardEntry.findFirst({
        where: {
          athleteResultId: d.maKQ_VDV,
          registrationOrder: { registrationEntry: { runnerId: user } },
        },
        select: {
          registrationId: true,
          leaderboardVersion: { select: { distanceId: true } },
        },
      });
      if (!link) return absent();
      const distance = await lockDistance(
        tx,
        link.leaderboardVersion.distanceId,
      );
      if (
        distance.firstPublishedAt &&
        Date.now() >
          +distance.firstPublishedAt +
            distance.race.complaintWindowHours * 3600000
      )
        throw new UnprocessableEntityException({
          code: 'DISPUTE_WINDOW_EXPIRED',
          message: 'Đã hết hạn khiếu nại tính từ lần công bố đầu tiên.',
        });
      const same = {
        complaintResolution: {
          athleteResult: {
            leaderboardEntry: { registrationId: link.registrationId },
          },
        },
      };
      const active = await tx.complaintOrder.findFirst({
        where: { ...same, resolutionStatus: { in: openStates } },
      });
      if (active) {
        await expireDisputes(tx, active.id);
        if (
          await tx.complaintOrder.count({
            where: { id: active.id, resolutionStatus: { in: openStates } },
          })
        )
          conflict(
            'DISPUTE_ALREADY_OPEN',
            'Đã có đơn đang xử lý cho lượt đăng ký này.',
          );
      }
      const row = await tx.complaintOrder.create({
        data: {
          complaintType: d.loaiKhieuNai,
          description: d.moTa,
          complaintResolution: { create: { athleteResultId: d.maKQ_VDV } },
          evidences: { create: uploads },
        },
      });
      await audit(
        tx,
        user,
        'COMPLAINT',
        row.id,
        'OPEN',
        {},
        { maKQ_VDV: d.maKQ_VDV, soTep: uploads.length },
      );
      await notifyReviewers(
        tx,
        distance.id,
        'DISPUTE_OPEN:' + row.id,
        'Có khiếu nại mới ' + row.id + ' cần xem xét.',
      );
      return { maKhieuNai: row.id, ttXuLy: 'DISPUTE_OPEN' };
    });
  }
  async supplement(user: string, id: string, d: Supplement, files: Upload[]) {
    const uploads = attachments(files);
    if (!d.moTaBoSung?.trim() && !uploads.length)
      throw new BadRequestException({
        code: 'DISPUTE_SUPPLEMENT_EMPTY',
        message:
          'Vui lòng gửi nội dung bổ sung hoặc ít nhất một tệp minh chứng.',
      });
    await expireDisputes(this.db, id);
    return transact(this.db, async (tx) => {
      const entry = await ref(tx, id);
      if (entry.registrationOrder.registrationEntry?.runnerId !== user)
        return absent();
      await lockDistance(tx, entry.leaderboardVersion.distanceId);
      const old = await tx.complaintOrder.findUniqueOrThrow({ where: { id } });
      if (
        old.resolutionStatus !== 'NEED_INFO' ||
        !old.needInfoDeadline ||
        +old.needInfoDeadline < Date.now()
      )
        conflict(
          'DISPUTE_SUPPLEMENT_CLOSED',
          'Đơn không còn trong thời hạn bổ sung.',
        );
      await tx.complaintOrder.update({
        where: { id },
        data: {
          resolutionStatus: 'OPEN',
          needInfoDeadline: null,
          evidences: { create: uploads },
        },
      });
      const reply = await audit(
        tx,
        user,
        'COMPLAINT',
        id,
        'SUPPLEMENT',
        { status: 'NEED_INFO' },
        { status: 'OPEN', soTep: uploads.length },
        d.moTaBoSung,
      );
      await notifyReviewers(
        tx,
        entry.leaderboardVersion.distanceId,
        'DISPUTE_SUPPLEMENT:' + reply.id,
        'VĐV vừa bổ sung minh chứng cho khiếu nại ' + shortId(id) + '.',
      );
      return { maKhieuNai: id, ttXuLy: 'DISPUTE_OPEN' };
    });
  }
  async list(user: string, q: ComplaintQuery) {
    await expireDisputes(this.db);
    const where: Prisma.ComplaintOrderWhereInput = {
      AND: [
        authorized(user),
        {
          resolutionStatus: q.ttXuLy === 'DISPUTE_OPEN' ? 'OPEN' : q.ttXuLy,
          complaintResolution: {
            athleteResult: {
              leaderboardEntry: {
                leaderboardVersion: {
                  distanceId: q.maCuLy,
                  distance: { raceId: q.maGiai },
                },
              },
            },
          },
        },
      ],
    };
    const [total, rows] = await this.db.$transaction(
      [
        this.db.complaintOrder.count({ where }),
        this.db.complaintOrder.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.limit,
          take: q.limit,
          include: { complaintResolution: { select: relation } },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      page: q.page,
      limit: q.limit,
      total,
      items: rows.map((r) => {
        const entry = r.complaintResolution?.athleteResult.leaderboardEntry;
        return {
          maKhieuNai: r.id,
          ttXuLy: label(r.resolutionStatus),
          loaiKhieuNai: r.complaintType,
          createdAt: r.createdAt,
          maDangKy: entry?.registrationId ?? null,
          maCuLy: entry?.leaderboardVersion.distanceId ?? null,
          soBIB: entry?.registrationOrder.bibNumber ?? null,
          hoTen:
            entry?.registrationOrder.registrationEntry?.runner.user.fullName ??
            null,
          hanBoSung: r.needInfoDeadline,
        };
      }),
    };
  }
  async detail(user: string, id: string) {
    await expireDisputes(this.db, id);
    return this.db.$transaction(
      async (tx) => {
        const row = await tx.complaintOrder.findFirst({
          where: { id, ...authorized(user) },
          include: {
            complaintResolution: { include: relation },
            evidences: {
              select: {
                evidenceFileUrl: true,
                originalName: true,
                uploadedAt: true,
              },
            },
          },
        });
        const entry = row?.complaintResolution?.athleteResult.leaderboardEntry;
        if (!row || !entry) return absent();
        const distance = await tx.raceDistance.findUniqueOrThrow({
          where: { id: entry.leaderboardVersion.distanceId },
          select: {
            currentLeaderboardVersion: { select: { versionNumber: true } },
            race: {
              select: {
                organizerId: true,
                staffAssignments: {
                  where: {
                    staffId: user,
                    permissionStatus: 'ACTIVE',
                    raceStaff: { title: 'TECHNICAL_SPECIALIST' },
                    grantedRights: { has: 'HANDLE_COMPLAINTS' },
                  },
                  select: { staffId: true },
                },
              },
            },
          },
        });
        const internal =
          distance.race.organizerId === user ||
          distance.race.staffAssignments.length > 0;
        const proposal = row.proposedChange;
        const summary =
          proposal &&
          typeof proposal === 'object' &&
          !Array.isArray(proposal) &&
          Object.values(CorrectionAction).some((a) => a === proposal.action)
            ? { action: proposal.action }
            : null;
        const history = await tx.auditLog.findMany({
          where: { entityType: 'COMPLAINT', entityId: id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: internal
            ? undefined
            : { action: true, createdAt: true, reason: true },
        });
        const now = await tx.leaderboardEntry.findFirst({
          where: {
            registrationId: entry.registrationId,
            leaderboardVersion: {
              currentForDistance: { id: entry.leaderboardVersion.distanceId },
            },
          },
          select: {
            athleteResult: {
              select: {
                competitionStatus: true,
                chipTimeSeconds: true,
                gunTimeSeconds: true,
                timingEvidence: true,
              },
            },
          },
        });
        const stations = await tx.checkpoint.findMany({
          where: { distanceId: entry.leaderboardVersion.distanceId },
          orderBy: { sequenceOrder: 'asc' },
          select: {
            id: true,
            name: true,
            checkpointType: true,
            sequenceOrder: true,
          },
        });
        const evidence = now?.athleteResult.timingEvidence;
        const passages =
          evidence &&
          typeof evidence === 'object' &&
          !Array.isArray(evidence) &&
          Array.isArray(evidence.passages)
            ? (evidence.passages as {
                checkpointId?: string;
                timestamp?: string;
              }[])
            : [];
        const mocQuaTram = stations.map((p) => ({
          maTram: p.id,
          tenTram: p.name,
          loaiTram: p.checkpointType,
          thuTu: p.sequenceOrder,
          thoiDiem:
            passages.find((x) => x?.checkpointId === p.id)?.timestamp ?? null,
        }));
        // Nội dung VĐV bổ sung nằm ở lý do của dòng SUPPLEMENT.
        const boSung = history
          .filter((h) => h.action === 'SUPPLEMENT')
          .map((h) => ({ noiDung: h.reason, createdAt: h.createdAt }));
        return {
          maKhieuNai: id,
          maDangKy: entry.registrationId,
          maCuLy: entry.leaderboardVersion.distanceId,
          soBIB: entry.registrationOrder.bibNumber,
          hoTen:
            entry.registrationOrder.registrationEntry?.runner.user.fullName,
          createdAt: row.createdAt,
          ketQuaHienHanh: now
            ? {
                ttThiDau: now.athleteResult.competitionStatus,
                chipTimeSeconds: now.athleteResult.chipTimeSeconds,
                gunTimeSeconds: now.athleteResult.gunTimeSeconds,
              }
            : null,
          mocQuaTram,
          lanBoSung: boSung,
          phienBanKhieuNai: entry.leaderboardVersion.versionNumber,
          phienBanHienHanh:
            distance.currentLeaderboardVersion?.versionNumber ?? null,
          phienBanDaDoiChieu: row.reviewedVersion,
          maKQ_VDV: row.complaintResolution?.athleteResultId,
          maPTCM: internal ? row.complaintResolution?.specialistId : undefined,
          ttXuLy: label(row.resolutionStatus),
          moTa: row.description,
          loaiKhieuNai: row.complaintType,
          lyDoQuyetDinh: row.decisionReason,
          hanBoSung: row.needInfoDeadline,
          duLieuDeXuatSua: internal ? proposal : summary,
          lichSu: internal
            ? history
            : history.map((h) => ({
                action: h.action,
                createdAt: h.createdAt,
              })),
          tepMinhChungs: row.evidences.map((e) => ({
            tenTep: e.originalName,
            uploadedAt: e.uploadedAt,
            signedUrl:
              e.originalName !== null
                ? this.evidence.link(id, e.evidenceFileUrl)
                : null,
            legacyReference:
              internal && e.originalName === null
                ? e.evidenceFileUrl
                : undefined,
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async resolve(user: string, id: string, d: Decision) {
    const change =
      d.quyetDinh === 'ACCEPTED' ? parseChange(d.duLieuDeXuatSua) : undefined;
    if (!change && d.duLieuDeXuatSua !== undefined)
      throw new BadRequestException(
        'Chỉ quyết định chấp nhận mới kèm đề xuất sửa.',
      );
    await expireDisputes(this.db, id);
    return transact(this.db, async (tx) => {
      const entry = await ref(tx, id),
        distance = await scope(tx, user, entry.leaderboardVersion.distanceId, [
          'HANDLE_COMPLAINTS',
        ]);
      const row = await tx.complaintOrder.findUniqueOrThrow({ where: { id } });
      const board = await tx.leaderboardVersion.findUniqueOrThrow({
        where: { id: distance.currentLeaderboardVersionId! },
      });
      const staleProposal =
        row.resolutionStatus === 'PENDING_CORRECTION' &&
        row.reviewedVersion !== board.versionNumber;
      // Cho xét lại đơn đang chờ hiệu chỉnh để đổi hoặc bỏ đề xuất (K1).
      if (
        !['OPEN', 'IN_REVIEW', 'PENDING_CORRECTION'].includes(
          row.resolutionStatus,
        ) &&
        !staleProposal
      )
        conflict('DISPUTE_STATE_CONFLICT', 'Đơn không ở trạng thái đang xét.');
      if (
        (staleProposal ||
          entry.leaderboardVersion.versionNumber !== board.versionNumber ||
          d.phienBanDaDoiChieu !== undefined) &&
        d.phienBanDaDoiChieu !== board.versionNumber
      )
        conflict(
          'DISPUTE_VERSION_CONFLICT',
          'Cần xem lại kết quả và xác nhận số phiên bản hiện hành.',
        );
      let status: ComplaintStatus = d.quyetDinh;
      if (change) {
        target(change, entry.registrationId, entry.registrationOrder.waveId);
        if (board.status === 'FINAL' || board.status === 'PUBLISHED') {
          if (change.action === 'UPDATE_GUN_START')
            await checkGunChange(
              tx,
              distance.id,
              user,
              change,
              d.lyDoQuyetDinh,
              'preview',
            );
          else await checkStationChange(tx, distance.id, change);
          status = 'PENDING_CORRECTION';
        } else {
          const before = await currentEntry(
            tx,
            distance.id,
            entry.registrationId,
          );
          await applyChange(
            tx,
            distance.id,
            board.id,
            user,
            change,
            d.lyDoQuyetDinh,
          );
          const after = await tx.athleteResult.findUniqueOrThrow({
            where: { id: before.athleteResultId },
          });
          await audit(
            tx,
            user,
            'ATHLETE_RESULT',
            after.id,
            'APPLY_DISPUTE_DECISION',
            before.athleteResult,
            after,
            d.lyDoQuyetDinh,
          );
        }
      }
      const deadline =
        status === 'NEED_INFO' ? new Date(Date.now() + 48 * 3600000) : null;
      await tx.complaintOrder.update({
        where: { id },
        data: {
          resolutionStatus: status,
          decisionReason: d.lyDoQuyetDinh,
          proposedChange: change ? json(change) : Prisma.DbNull,
          reviewedVersion: board.versionNumber,
          needInfoDeadline: deadline,
          resolvedAt: ['ACCEPTED', 'REJECTED'].includes(status)
            ? new Date()
            : null,
        },
      });
      if (distance.race.organizerId !== user)
        await tx.complaintResolution.update({
          where: { complaintId: id },
          data: { specialistId: user },
        });
      const decision = await audit(
        tx,
        user,
        'COMPLAINT',
        id,
        'RESOLVE',
        { status: row.resolutionStatus },
        { status, change, deadline, reviewedVersion: board.versionNumber },
        d.lyDoQuyetDinh,
      );
      await queueNews(
        tx,
        board.id,
        distance.raceId,
        status === 'PENDING_CORRECTION'
          ? [
              distance.race.organizerId,
              entry.registrationOrder.registrationEntry!.runnerId,
            ]
          : [entry.registrationOrder.registrationEntry!.runnerId],
        'Khiếu nại kết quả BIB ' +
          (entry.registrationOrder.bibNumber ?? shortId(id)) +
          ' ' +
          STATUS_TEXT[status] +
          '. Lý do: ' +
          d.lyDoQuyetDinh,
        'DISPUTE_RESOLVED:' + decision.id,
      );
      return { maKhieuNai: id, ttXuLy: label(status), hanBoSung: deadline };
    });
  }
}
