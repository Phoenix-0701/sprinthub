import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import type { CompetitionStatus, Prisma } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { conflict, absent, transact } from '../registrations/transactions.js';
import { editableBoard, gateWindowMs, recalculate } from '../timing/results.js';
import { heartbeatView, storedBridgeSequences } from '../timing/heartbeat.js';
import { scope, boardScope, audit, viewRights, json } from './scope.js';
import {
  parseChange,
  type AnomalyQuery,
  type Finalize,
  type ResolveAnomaly,
} from './inputs.js';
import { applyChange } from './changes.js';
import { checkClassification } from '../registrations/classification.js';

export async function checkRoster(tx: Tx, boardId: string, distanceId: string) {
  // Compare IDs in both directions. Equal counts can hide a substitution.
  const [mismatch] = await tx.$queryRaw<{ id: string }[]>`
    SELECT coalesce(roster.id,board.id) AS id
    FROM (SELECT o.id FROM registration_orders o JOIN registration_entries e ON e.registration_id=o.id
          WHERE e.distance_id=${distanceId} AND o.approval_status='APPROVED') roster
    FULL JOIN (SELECT registration_id AS id FROM leaderboard_entries WHERE leaderboard_version_id=${boardId}) board USING(id)
    WHERE roster.id IS NULL OR board.id IS NULL LIMIT 1`;
  if (mismatch)
    conflict(
      'RESULT_ROSTER_MISMATCH',
      'Danh sách đơn đã duyệt và bảng kết quả không khớp. Kiểm tra đơn ' +
        mismatch.id +
        '.',
    );
}

export async function completeResults(tx: Tx, boardId: string) {
  const version = await tx.leaderboardVersion.findUniqueOrThrow({
    where: { id: boardId },
    select: { distanceId: true },
  });
  await checkClassification(tx, version.distanceId);
  await checkRoster(tx, boardId, version.distanceId);
  const [badWave] = await tx.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM leaderboard_entries e JOIN athlete_results a ON a.id=e.athlete_result_id
    JOIN registration_orders o ON o.id=e.registration_id LEFT JOIN start_waves w ON w.id=o.wave_id
    WHERE e.leaderboard_version_id=${boardId} AND a.competition_status='WAVE_CANCELED'
      AND (w.id IS NULL OR w.distance_id<>${version.distanceId} OR w.status<>'CANCELED'
        OR w.gun_start_time IS NOT NULL OR a.wave_id_snapshot IS DISTINCT FROM o.wave_id
        OR a.gun_start_time_snapshot IS NOT NULL OR a.gender_rank IS NOT NULL OR a.age_group_rank IS NOT NULL
          OR a.chip_time_ms IS NOT NULL OR a.gun_time_ms IS NOT NULL
          OR a.chip_time_seconds IS NOT NULL OR a.gun_time_seconds IS NOT NULL) LIMIT 1`;
  if (badWave)
    conflict(
      'CANCELED_WAVE_SNAPSHOT_MISMATCH',
      'Cần xác minh lại wave đã hủy của đơn ' + badWave.id + '.',
    );
  const where: Prisma.LeaderboardEntryWhereInput = {
    leaderboardVersionId: boardId,
    athleteResult: {
      competitionStatus: {
        notIn: ['FINISHED', 'DNS', 'DNF', 'DSQ', 'WAVE_CANCELED'],
      },
    },
  };
  const incomplete = await tx.leaderboardEntry.count({ where });
  if (incomplete) {
    const sample = await tx.leaderboardEntry.findMany({
      where,
      select: {
        registrationId: true,
        registrationOrder: { select: { bibNumber: true } },
      },
      orderBy: { registrationId: 'asc' },
      take: 10,
    });
    const bibs = sample.map(
      (e) => e.registrationOrder.bibNumber ?? e.registrationId,
    );
    conflict(
      'UNRESOLVED_ANOMALIES_REMAIN',
      'Còn ' +
        incomplete +
        ' kết quả cần xác minh. BIB/đơn: ' +
        bibs.join(', ') +
        (incomplete > sample.length ? ', …' : '.'),
    );
  }

  // Older boards can already contain a confirmed rank based on a temporary
  // start or the previous wave gun. Check the saved version before sealing it.
  const [invalid] = await tx.$queryRaw<{ bib: string }[]>`
    SELECT coalesce(o.bib_number, o.id) AS bib
    FROM leaderboard_entries e
    JOIN athlete_results a ON a.id = e.athlete_result_id
    JOIN registration_orders o ON o.id = e.registration_id
    LEFT JOIN start_waves w ON w.id = o.wave_id
    WHERE e.leaderboard_version_id = ${boardId} AND a.competition_status = 'FINISHED'
      AND (w.id IS NULL OR w.distance_id<>${version.distanceId} OR w.gun_start_time IS NULL OR w.status='CANCELED'
          OR a.wave_id_snapshot IS DISTINCT FROM o.wave_id
        OR a.gun_start_time_snapshot IS DISTINCT FROM w.gun_start_time
        OR (a.chip_time_ms <= ${gateWindowMs} AND EXISTS (
          SELECT 1 FROM checkpoints s JOIN checkpoints f
            ON f.distance_id=s.distance_id AND f.bridge_reader_id=s.bridge_reader_id
          WHERE s.distance_id=${version.distanceId} AND s.checkpoint_type='START' AND f.checkpoint_type='FINISH'
        ))
        OR a.timing_evidence->>'temporaryStart' IS NOT NULL
        OR a.timing_evidence->'flags' IS DISTINCT FROM '[]'::jsonb
        OR EXISTS (
          SELECT 1 FROM checkpoints cp
          WHERE cp.distance_id = ${version.distanceId}
            AND (cp.is_mandatory OR cp.checkpoint_type IN ('START', 'FINISH'))
            AND NOT coalesce((a.timing_evidence->'passages') @>
              jsonb_build_array(jsonb_build_object('checkpointId', cp.id)), false)
        ))
    LIMIT 1
  `;
  if (invalid)
    conflict(
      'FINISH_TIMING_REQUIRED',
      'Cần rà soát mốc cá nhân và giờ súng của VĐV ' +
        invalid.bib +
        ' trước khi duyệt bảng.',
    );
}
export async function queueNews(
  tx: Tx,
  version: string,
  race: string,
  users: string[],
  message: string,
  event: string,
) {
  if (users.length)
    await tx.outboxJob.create({
      data: {
        type: 'SEND_AFFECTED_NOTIFICATIONS',
        leaderboardVersionId: version,
        deduplicationKey: event + ':' + version,
        payload: { raceId: race, userIds: [...new Set(users)], message, event },
      },
    });
}
async function unsyncedStations(
  tx: Tx,
  distanceId: string,
  closed: Date | null,
) {
  const stations = await tx.checkpoint.findMany({
    where: { distanceId },
    orderBy: { sequenceOrder: 'asc' },
    select: {
      id: true,
      heartbeats: { where: { retiredAt: null } },
      bridgeReaderId: true,
    },
  });
  const stored = await storedBridgeSequences(tx, closed ? stations : []);
  const now = new Date();
  return stations
    .filter(
      (p) =>
        !p.heartbeats.length ||
        p.heartbeats.some(
          (h) =>
            !heartbeatView(h, now, closed, p.bridgeReaderId, stored.get(p.id))
              .allDataSynced,
        ),
    )
    .map((p) => p.id);
}

@Injectable()
export class BoardsService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  calculate(user: string, id: string) {
    return transact(this.db, async (tx) => {
      await scope(tx, user, id, ['VERIFY_ANOMALIES']);
      const summary = await recalculate(tx, id);
      const rows = await tx.leaderboardEntry.findMany({
        where: {
          leaderboardVersionId: summary.maPhienBan,
          athleteResult: { competitionStatus: 'FINISHED' },
        },
        select: {
          registrationId: true,
          registrationOrder: { select: { bibNumber: true } },
          athleteResult: {
            select: {
              genderCategorySnapshot: true,
              ageGroupIdSnapshot: true,
              genderRank: true,
              ageGroupRank: true,
              gunTimeSeconds: true,
              chipTimeSeconds: true,
            },
          },
        },
        orderBy: [
          { registrationOrder: { bibNumber: 'asc' } },
          { registrationId: 'asc' },
        ],
      });
      const items = rows.map((e) => ({
        maDangKy: e.registrationId,
        soBIB: e.registrationOrder.bibNumber,
        ...e.athleteResult,
      }));
      const gender = (a: (typeof items)[number], b: typeof a) =>
        String(a.genderCategorySnapshot).localeCompare(
          String(b.genderCategorySnapshot),
        );
      return {
        ...summary,
        bangGioiTinh: [...items].sort(
          (a, b) => gender(a, b) || a.genderRank! - b.genderRank!,
        ),
        bangNhomTuoi: items.sort(
          (a, b) =>
            gender(a, b) ||
            String(a.ageGroupIdSnapshot).localeCompare(
              String(b.ageGroupIdSnapshot),
            ) ||
            a.ageGroupRank! - b.ageGroupRank!,
        ),
      };
    });
  }
  anomalies(user: string, id: string, q: AnomalyQuery) {
    return transact(this.db, async (tx) => {
      const d = await scope(tx, user, id, viewRights);
      const tramChuaDongBo = await unsyncedStations(tx, id, d.timingClosedAt);
      if (!d.currentLeaderboardVersionId)
        return {
          items: [],
          total: 0,
          page: q.page,
          limit: q.limit,
          tramChuaDongBo,
        };
      const state: CompetitionStatus | undefined =
        q.ttThiDau === 'PROPOSED_DNS'
          ? 'DNS_PROPOSED'
          : q.ttThiDau === 'PROPOSED_DNF'
            ? 'DNF_PROPOSED'
            : q.ttThiDau;
      const where: Prisma.LeaderboardEntryWhereInput = {
        leaderboardVersionId: d.currentLeaderboardVersionId,
        athleteResult: {
          OR: [
            {
              competitionStatus: {
                in: ['NEEDS_VERIFICATION', 'DNS_PROPOSED', 'DNF_PROPOSED'],
              },
            },
            {
              competitionStatus: 'STARTED',
              timingEvidence: {
                path: ['flags'],
                array_contains: ['COT_EXCEEDED'],
              },
            },
          ],
          competitionStatus: state,
          ...(q.flagType
            ? {
                timingEvidence: {
                  path: ['flags'],
                  array_contains: [q.flagType],
                },
              }
            : {}),
        },
      };
      const rows = await tx.leaderboardEntry.findMany({
        where,
        orderBy: [
          { registrationOrder: { bibNumber: 'asc' } },
          { registrationId: 'asc' },
        ],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          athleteResult: true,
          registrationOrder: {
            select: {
              bibNumber: true,
              registrationEntry: {
                select: {
                  runner: { select: { user: { select: { fullName: true } } } },
                },
              },
            },
          },
        },
      });
      return {
        tramChuaDongBo,
        items: rows.map((e) => ({
          maKQ_VDV: e.athleteResultId,
          maDangKy: e.registrationId,
          soBIB: e.registrationOrder.bibNumber,
          hoTen:
            e.registrationOrder.registrationEntry?.runner.user.fullName ?? null,
          ttThiDau: e.athleteResult.competitionStatus
            .replace('DNS_PROPOSED', 'PROPOSED_DNS')
            .replace('DNF_PROPOSED', 'PROPOSED_DNF'),
          timingEvidence: e.athleteResult.timingEvidence,
        })),
        page: q.page,
        limit: q.limit,
        total: await tx.leaderboardEntry.count({ where }),
      };
    });
  }
  // K4: bảng kết quả đầy đủ (mọi trạng thái bảng) cho BTC và PTCM.
  results(user: string, id: string, version?: number) {
    return transact(this.db, async (tx) => {
      const d = await scope(tx, user, id, viewRights);
      const board = await tx.leaderboardVersion.findFirst({
        where:
          version !== undefined
            ? { distanceId: id, versionNumber: version }
            : { currentForDistance: { id } },
      });
      if (!board) {
        if (version !== undefined) return absent();
        return { maCuLy: id, tenCuLy: d.name, phienBan: null, items: [] };
      }
      const versions = await tx.leaderboardVersion.findMany({
        where: { distanceId: id },
        orderBy: { versionNumber: 'asc' },
        select: { versionNumber: true, status: true, createdAt: true },
      });
      const rows = await tx.leaderboardEntry.findMany({
        where: { leaderboardVersionId: board.id },
        select: {
          registrationId: true,
          athleteResultId: true,
          registrationOrder: {
            select: {
              bibNumber: true,
              wave: { select: { id: true, name: true } },
              registrationEntry: {
                select: {
                  runner: {
                    select: {
                      club: true,
                      user: { select: { fullName: true } },
                    },
                  },
                },
              },
            },
          },
          athleteResult: {
            select: {
              competitionStatus: true,
              chipTimeSeconds: true,
              gunTimeSeconds: true,
              chipTimeMs: true,
              gunTimeMs: true,
              genderRank: true,
              ageGroupRank: true,
              genderCategorySnapshot: true,
              ageGroupLabelSnapshot: true,
              statusReason: true,
            },
          },
        },
      });
      const order = (s: string) =>
        s === 'FINISHED'
          ? 0
          : s === 'DNF'
            ? 2
            : s === 'DSQ'
              ? 3
              : s === 'DNS'
                ? 4
                : 1;
      const items = rows
        .map((e) => ({
          maKQ_VDV: e.athleteResultId,
          maDangKy: e.registrationId,
          soBIB: e.registrationOrder.bibNumber,
          hoTen:
            e.registrationOrder.registrationEntry?.runner.user.fullName ?? null,
          clb: e.registrationOrder.registrationEntry?.runner.club ?? null,
          wave: e.registrationOrder.wave?.name ?? null,
          ttThiDau: e.athleteResult.competitionStatus,
          gioiTinh: e.athleteResult.genderCategorySnapshot,
          nhomTuoi: e.athleteResult.ageGroupLabelSnapshot,
          chipTimeSeconds: e.athleteResult.chipTimeSeconds,
          gunTimeSeconds: e.athleteResult.gunTimeSeconds,
          chipTimeMs: e.athleteResult.chipTimeMs?.toString() ?? null,
          gunTimeMs: e.athleteResult.gunTimeMs?.toString() ?? null,
          hangGioiTinh: e.athleteResult.genderRank,
          hangNhomTuoi: e.athleteResult.ageGroupRank,
          lyDo: e.athleteResult.statusReason,
        }))
        .sort(
          (a, b) =>
            order(a.ttThiDau) - order(b.ttThiDau) ||
            (a.chipTimeSeconds ?? Infinity) - (b.chipTimeSeconds ?? Infinity) ||
            String(a.soBIB).localeCompare(String(b.soBIB)),
        );
      return {
        maCuLy: id,
        tenCuLy: d.name,
        phienBan: {
          maPhienBan: board.id,
          soPhienBan: board.versionNumber,
          ttBang: board.status,
          createdAt: board.createdAt,
        },
        cacPhienBan: versions.map((v) => ({
          soPhienBan: v.versionNumber,
          ttBang: v.status,
          createdAt: v.createdAt,
        })),
        items,
      };
    });
  }
  logs(user: string, id: string) {
    return transact(this.db, async (tx) => {
      const entry = await tx.registrationEntry.findUnique({
        where: { registrationId: id },
      });
      if (!entry) return absent();
      await scope(tx, user, entry.distanceId, viewRights);
      const o = await tx.registrationOrder.findUniqueOrThrow({
        where: { id },
        include: {
          chipAssignment: true,
          bibChangeHistories: { orderBy: { changedAt: 'desc' } },
          leaderboardEntries: {
            select: {
              athleteResultId: true,
              athleteResult: { select: { timingEvidence: true } },
            },
          },
        },
      });
      // New logs pin the order. For old replacements require the exact saved
      // scan and an assignment already in effect at that time, never just a chip.
      const replacements = await tx.$queryRaw<{ id: string }[]>`
        SELECT l.id FROM audit_logs l
        JOIN checkpoints p ON p.id=l.after_data->>'checkpointId'
        WHERE l.entity_type='CHECKPOINT_SCAN' AND l.action='REPLACE_INVALID_PASSAGE'
          AND p.distance_id=${entry.distanceId}
          AND (l.after_data->>'registrationId'=${id} OR
            (l.after_data->>'registrationId' IS NULL AND EXISTS (
              SELECT 1 FROM checkpoint_scans s JOIN chip_assignments c ON c.chip_id=s.chip_id
              WHERE c.registration_id=${id} AND c.assigned_at<=l.created_at
                AND (c.unassigned_at IS NULL OR c.unassigned_at>=l.created_at)
                AND s.checkpoint_id=p.id AND s.scan_code=l.after_data->>'scanCode'
                AND s.chip_id=l.after_data->>'chipId'
            )))`;
      const history = await tx.auditLog.findMany({
        where: {
          OR: [
            { entityType: 'REGISTRATION_ORDER', entityId: id },
            { id: { in: replacements.map((r) => r.id) } },
            {
              entityType: 'ATHLETE_RESULT',
              entityId: {
                in: o.leaderboardEntries.map((e) => e.athleteResultId),
              },
            },
          ],
        },
        orderBy: { createdAt: 'asc' },
      });
      const chips = new Set<string>();
      if (o.chipAssignment) chips.add(o.chipAssignment.chipId);
      for (const data of [
        ...history.flatMap((h) => [h.beforeData, h.afterData]),
        ...o.leaderboardEntries.map((e) => e.athleteResult.timingEvidence),
      ]) {
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          for (const key of ['chipId', 'maChip'])
            if (typeof data[key] === 'string') chips.add(data[key]);
        }
      }
      const filter = {
        chipId: { in: [...chips] },
        checkpoint: { distanceId: entry.distanceId },
      };
      const points = await tx.checkpoint.findMany({
        where: { distanceId: entry.distanceId },
        select: { id: true },
      });
      const bibs = [
        o.bibNumber,
        ...o.bibChangeHistories.map((h) => h.oldBibNumber),
      ].filter((v): v is string => !!v);
      const notes = await tx.auditLog.findMany({
        where: {
          action: 'STATION_BACKUP_NOTE',
          entityType: 'CHECKPOINT',
          entityId: { in: points.map((p) => p.id) },
          OR: bibs.map((b) => ({
            afterData: { path: ['soBibQuanSat'], equals: b },
          })),
        },
        orderBy: { createdAt: 'asc' },
      });
      return {
        maDangKy: id,
        luotDocGoc: await tx.rawChipRead.findMany({
          where: filter,
          orderBy: { deviceTimestamp: 'asc' },
        }),
        mocQuaTram: await tx.checkpointScan.findMany({
          where: filter,
          orderBy: { rawTimestamp: 'asc' },
        }),
        phieuDuPhong: notes.filter((n) => {
          const data = json(n.afterData);
          if (typeof data.thoiDiemQuanSat !== 'string') return false;
          const at = Date.parse(data.thoiDiemQuanSat);
          if (!Number.isFinite(at)) return false;
          let bib = o.bibNumber;
          for (const h of o.bibChangeHistories)
            if (+h.changedAt > at) bib = h.oldBibNumber;
          return bib === data.soBibQuanSat;
        }),
        auditLog: history,
      };
    });
  }
  resolve(user: string, id: string, d: ResolveAnomaly) {
    return transact(this.db, async (tx) => {
      const e = await tx.leaderboardEntry.findUnique({
        where: { athleteResultId: id },
        include: { leaderboardVersion: true, athleteResult: true },
      });
      if (!e) return absent();
      const distance = e.leaderboardVersion.distanceId;
      await scope(tx, user, distance, [
        [
          'CONFIRM_DNS',
          'CONFIRM_DNF',
          'SET_DSQ',
          'CONFIRM_WAVE_CANCELED',
        ].includes(d.action)
          ? 'CONFIRM_DNS_DNF_DSQ'
          : 'VERIFY_ANOMALIES',
      ]);
      const board = await editableBoard(tx, distance);
      if (board?.id !== e.leaderboardVersionId)
        conflict(
          'RESULT_BOARD_VERSION_CONFLICT',
          'Kết quả thuộc phiên bản cũ.',
        );
      const station = d.action.endsWith('STATION_TIME');
      if (
        !station &&
        (d.maTram !== undefined || d.timestampBoSung !== undefined)
      )
        throw new BadRequestException(
          'Quyết định trạng thái không nhận mốc trạm.',
        );
      const c = parseChange(
        station
          ? {
              action: d.action,
              maDangKy: e.registrationId,
              maTram: d.maTram,
              timestampMoi: d.timestampBoSung,
            }
          : {
              action: 'UPDATE_COMPETITION_STATUS',
              maDangKy: e.registrationId,
              ttThiDauMoi: d.action.replace(/^(CONFIRM_|SET_)/, ''),
            },
      );
      await applyChange(tx, distance, board.id, user, c, d.lyDo);
      const after = await tx.athleteResult.findUniqueOrThrow({ where: { id } });
      await audit(
        tx,
        user,
        'ATHLETE_RESULT',
        id,
        d.action,
        e.athleteResult,
        after,
        d.lyDo,
      );
      return {
        maKQ_VDV: id,
        ttThiDau: after.competitionStatus,
        ttBang: 'PROVISIONAL',
      };
    });
  }
  verify(user: string, id: string) {
    return transact(this.db, async (tx) => {
      const { board } = await boardScope(tx, user, id, ['VERIFY_ANOMALIES']);
      if (!['PROVISIONAL', 'VERIFIED'].includes(board.status))
        conflict('RESULT_BOARD_LOCKED_USE_CORRECTION', 'Bảng đã chốt.');
      await completeResults(tx, id);
      if (board.status !== 'VERIFIED') {
        await tx.leaderboardVersion.update({
          where: { id },
          data: { status: 'VERIFIED' },
        });
        await audit(
          tx,
          user,
          'LEADERBOARD_VERSION',
          id,
          'VERIFY',
          { status: board.status },
          { status: 'VERIFIED' },
        );
      }
      return { maPhienBan: id, ttBang: 'VERIFIED' };
    });
  }
  finalize(user: string, id: string, d: Finalize) {
    return transact(this.db, async (tx) => {
      const { board, distance } = await boardScope(tx, user, id);
      if (board.status !== 'VERIFIED')
        conflict(
          'RESULT_BOARD_NOT_VERIFIED',
          'Cần xác minh bảng trước khi chốt.',
        );
      if (d.chotBatChap && !d.lyDoChotBatChap?.trim())
        throw new BadRequestException('Cần lý do chốt bất chấp.');
      if (!distance.timingClosedAt)
        conflict('DISTANCE_NOT_CLOSED', 'Cần đóng cự ly trước khi chốt.');
      await completeResults(tx, id);
      const missing = await unsyncedStations(
        tx,
        distance.id,
        distance.timingClosedAt,
      );
      if (missing.length && !d.chotBatChap)
        conflict(
          'INCOMPLETE_STATION_SYNC',
          'Trạm chưa xác nhận đồng bộ: ' + missing.join(', '),
        );
      await tx.leaderboardVersion.update({
        where: { id },
        data: {
          status: 'FINAL',
          isForceFinalized: d.chotBatChap ?? false,
          finalizeReason: d.lyDoChotBatChap,
        },
      });
      await audit(
        tx,
        user,
        'LEADERBOARD_VERSION',
        id,
        'FINALIZE',
        { status: 'VERIFIED' },
        { status: 'FINAL', missing },
        d.lyDoChotBatChap,
      );
      return { maPhienBan: id, ttBang: 'FINAL' };
    });
  }
  publish(user: string, id: string) {
    return transact(this.db, async (tx) => {
      const { board, distance } = await boardScope(tx, user, id);
      if (board.status !== 'FINAL')
        conflict('RESULT_BOARD_NOT_FINAL', 'Cần chốt bảng trước khi công bố.');
      await completeResults(tx, id);
      const published = await tx.leaderboardVersion.update({
        where: { id },
        data: { status: 'PUBLISHED' },
      });
      const runners = await tx.registrationEntry.findMany({
        where: {
          registrationOrder: {
            leaderboardEntries: { some: { leaderboardVersionId: id } },
          },
        },
        select: { runnerId: true },
      });
      await queueNews(
        tx,
        id,
        distance.raceId,
        runners.map((r) => r.runnerId),
        'Đã công bố kết quả ' +
          distance.name +
          ' tại ' +
          distance.race.name +
          '.',
        'RESULT_PUBLISHED',
      );
      await audit(
        tx,
        user,
        'LEADERBOARD_VERSION',
        id,
        'PUBLISH',
        { status: 'FINAL' },
        { status: 'PUBLISHED', publishedAt: published.publishedAt },
      );
      return {
        maPhienBan: id,
        ttBang: 'PUBLISHED',
        thoiDiemCongBo: published.publishedAt,
        firstPublishedAt: distance.firstPublishedAt ?? published.publishedAt,
      };
    });
  }
}
