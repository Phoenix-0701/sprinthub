import { randomUUID } from 'node:crypto';
import type {
  Checkpoint,
  CheckpointScan,
  CompetitionStatus,
  Prisma,
} from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { conflict } from '../registrations/transactions.js';
import { checkClassification } from '../registrations/classification.js';
export const gateWindowMs = 2_000;
export const gateConflict = 'SHARED_GATE_CONFLICT';
export const lockedBoard = 'RESULT_BOARD_LOCKED_USE_CORRECTION';
export async function editableBoard(tx: Tx, distanceId: string) {
  const board = await tx.leaderboardVersion.findFirst({
    where: { distanceId },
    orderBy: { versionNumber: 'desc' },
  });
  if (board?.status === 'FINAL' || board?.status === 'PUBLISHED')
    conflict(lockedBoard, 'Bảng đã chốt. Dùng luồng hiệu chỉnh phiên bản.');
  return board;
}
export function validPublicPassage(
  scan: Pick<CheckpointScan, 'passageStatus' | 'isAbnormal'>,
) {
  return (
    !scan.isAbnormal &&
    ['VALID', 'MANUALLY_ADDED', 'OVERRIDDEN'].includes(scan.passageStatus)
  );
}
export function classify(
  points: (Pick<
    Checkpoint,
    'id' | 'checkpointType' | 'isMandatory' | 'cutoffDurationSeconds'
  > & { bridgeReaderId?: string | null })[],
  scans: (Pick<
    CheckpointScan,
    | 'checkpointId'
    | 'passageStatus'
    | 'rawTimestamp'
    | 'isAbnormal'
    | 'selectedRawReadId'
  > & { rfidReview?: string | null })[],
  gun: Date | null,
  closed: boolean,
  hasRawRead = false,
  waveCanceled = false,
) {
  const byId = new Map(
    scans
      .filter((s) => s.passageStatus !== 'INVALID')
      .map((s) => [s.checkpointId, s]),
  );
  const passed = points.flatMap((p, i) => {
    const scan = byId.get(p.id);
    return scan ? [{ p, i, scan }] : [];
  });
  const start = passed.find((r) => r.p.checkpointType === 'START')?.scan
    .rawTimestamp;
  const finish = passed.find((r) => r.p.checkpointType === 'FINISH')?.scan
    .rawTimestamp;
  const flags = new Set<string>();
  // Recheck the physical gate even for legacy data and manual corrections.
  const lastByReader = new Map<string, Date>();
  for (const { p, scan } of passed) {
    if (scan.rfidReview) flags.add(scan.rfidReview);
    if (!p.bridgeReaderId) continue;
    const previous = lastByReader.get(p.bridgeReaderId);
    if (previous && Math.abs(+scan.rawTimestamp - +previous) <= gateWindowMs)
      flags.add(gateConflict);
    lastByReader.set(p.bridgeReaderId, scan.rawTimestamp);
  }
  if (!start && passed.length) flags.add('MISSING_START');
  const last = passed.at(-1);
  if (
    last &&
    points
      .slice(0, last.i)
      .some(
        (p) => p.checkpointType === 'CP' && p.isMandatory && !byId.has(p.id),
      )
  )
    flags.add('MISSING_MANDATORY_CP');
  if (
    passed.some(
      ({ scan }, i) =>
        i > 0 && scan.rawTimestamp <= passed[i - 1].scan.rawTimestamp,
    )
  )
    flags.add('OUT_OF_ORDER_TIMESTAMP');
  if (
    passed.some(
      ({ scan }) =>
        scan.isAbnormal || scan.passageStatus === 'NEEDS_VERIFICATION',
    )
  )
    flags.add('AMBIGUOUS_PASSAGE');
  if (gun && passed.some(({ scan }) => scan.rawTimestamp < gun))
    flags.add('BEFORE_GUN');
  if (waveCanceled && !gun && (hasRawRead || scans.length))
    flags.add('CANCELED_WAVE_HAS_EVIDENCE');
  if (!gun && !waveCanceled && (hasRawRead || scans.length))
    flags.add('WAVE_PARTICIPATION_UNCONFIRMED');
  if (closed && !gun && !waveCanceled) flags.add('MISSING_WAVE_START');
  if (closed && !passed.length && (hasRawRead || scans.length))
    flags.add('UNRESOLVED_READS');
  const review = flags.size > 0;
  if (
    gun &&
    passed.some(
      ({ p, scan }) =>
        p.cutoffDurationSeconds !== null &&
        +scan.rawTimestamp > +gun + p.cutoffDurationSeconds * 1000,
    )
  )
    flags.add('COT_EXCEEDED');
  if (closed && start && !finish) flags.add('MISSING_FINISH_AT_CLOSE');
  let status: CompetitionStatus = 'REGISTERED';
  if (review) status = 'NEEDS_VERIFICATION';
  else if (waveCanceled && !gun) status = 'WAVE_CANCELED';
  else if (closed && flags.size) status = 'DNF_PROPOSED';
  else if (finish && flags.has('COT_EXCEEDED')) status = 'NEEDS_VERIFICATION';
  else if (start && finish && gun) status = 'FINISHED';
  else if (start) status = 'STARTED';
  else if (closed && !passed.length) {
    status = 'DNS_PROPOSED';
    flags.add('NO_READS_ON_COURSE');
  }
  const elapsed = (a: Date | undefined | null) =>
    finish && a && finish >= a ? +finish - +a : null;
  const chip = waveCanceled && !gun ? null : elapsed(start ?? gun),
    gunMs = elapsed(gun);
  return {
    competitionStatus: status,
    chipTimeMs: chip,
    gunTimeMs: gunMs,
    chipTimeSeconds: chip === null ? null : Math.ceil(chip / 1000),
    gunTimeSeconds: gunMs === null ? null : Math.ceil(gunMs / 1000),
    flags: [...flags],
    passages: passed.map(({ p, scan }) => ({
      checkpointId: p.id,
      selectedRawReadId: scan.selectedRawReadId,
      validForProgress: validPublicPassage(scan),
      timestamp: scan.rawTimestamp.toISOString(),
      cutoffSeconds: p.cutoffDurationSeconds,
    })),
    temporaryStart:
      !start && !!passed.length ? (gun?.toISOString() ?? null) : null,
  };
}
// The caller serializes writes on race_distances. Only affected runners need new evidence.
// Rankings still span every finisher in this version, across all waves.
export async function recalculate(tx: Tx, distanceId: string, ids?: string[]) {
  const previous = await editableBoard(tx, distanceId);
  if (!ids || !previous) await checkClassification(tx, distanceId);
  const board =
    previous ??
    (await tx.leaderboardVersion.create({
      data: { distanceId, versionNumber: 1 },
    }));
  if (board.status === 'VERIFIED')
    await tx.leaderboardVersion.update({
      where: { id: board.id },
      data: { status: 'PROVISIONAL' },
    });
  const distance = await tx.raceDistance.findUniqueOrThrow({
    where: { id: distanceId },
    include: { checkpoints: { orderBy: { sequenceOrder: 'asc' } } },
  });
  if (distance.timingCanceledAt) conflict('DISTANCE_CANCELED', 'Cự ly đã hủy.');
  const orders = await tx.registrationOrder.findMany({
    where: {
      id: ids ? { in: ids } : undefined,
      approvalStatus: 'APPROVED',
      registrationEntry: { distanceId },
    },
    include: {
      wave: true,
      chipAssignment: true,
      leaderboardEntries: {
        where: { leaderboardVersionId: board.id },
        include: { athleteResult: true },
      },
    },
  });
  const scans = await tx.checkpointScan.findMany({
    where: {
      chipId: {
        in: orders.flatMap((o) =>
          o.chipAssignment ? [o.chipAssignment.chipId] : [],
        ),
      },
      checkpoint: { distanceId },
    },
  });
  const byChip = new Map<string, CheckpointScan[]>();
  for (const scan of scans) {
    const rows = byChip.get(scan.chipId) ?? [];
    rows.push(scan);
    byChip.set(scan.chipId, rows);
  }
  // Only chips without an official passage need the separate raw-evidence lookup.
  const missing = orders.flatMap((o) => {
    const chip = o.chipAssignment?.chipId;
    return chip &&
      !byChip.has(chip) &&
      (distance.timingClosedAt || !o.wave?.gunStartTime)
      ? [chip]
      : [];
  });
  const rawOnly = new Set(
    missing.length
      ? (
          await tx.rawChipRead.groupBy({
            by: ['chipId'],
            where: { chipId: { in: missing }, checkpoint: { distanceId } },
          })
        ).map((r) => r.chipId)
      : [],
  );
  const counts: Record<string, number> = {};
  const fresh: Prisma.AthleteResultCreateManyInput[] = [];
  const links: Prisma.LeaderboardEntryCreateManyInput[] = [];
  for (const o of orders) {
    const old = o.leaderboardEntries[0]?.athleteResult,
      evidence = old?.timingEvidence;
    const manual =
      old &&
      (old.statusConfirmedById ||
        (evidence &&
          typeof evidence === 'object' &&
          !Array.isArray(evidence) &&
          evidence.isManualDecisionLocked === true));
    const gun = o.wave?.gunStartTime ?? null,
      chip = o.chipAssignment?.chipId;
    const { flags, passages, temporaryStart, ...calc } = classify(
      distance.checkpoints,
      byChip.get(chip ?? '') ?? [],
      gun,
      !!distance.timingClosedAt,
      rawOnly.has(chip ?? ''),
      o.wave?.status === 'CANCELED',
    );
    // A manual placing is valid only while its supporting passages still qualify.
    const reopenFinish =
      manual &&
      old.competitionStatus === 'FINISHED' &&
      calc.competitionStatus !== 'FINISHED';
    // A manual cancellation cannot carry a timing result from a stale wave.
    const reopenCanceled =
      manual &&
      old.competitionStatus === 'WAVE_CANCELED' &&
      (o.wave?.status !== 'CANCELED' ||
        gun !== null ||
        old.waveIdSnapshot !== o.waveId ||
        old.gunStartTimeSnapshot !== null ||
        [
          old.chipTimeMs,
          old.gunTimeMs,
          old.chipTimeSeconds,
          old.gunTimeSeconds,
          old.genderRank,
          old.ageGroupRank,
        ].some((v) => v !== null));
    const reopen = reopenFinish || reopenCanceled;
    if (reopenCanceled) flags.push('CANCELED_WAVE_SNAPSHOT_MISMATCH');
    let state: CompetitionStatus = calc.competitionStatus;
    if (manual) state = reopen ? 'NEEDS_VERIFICATION' : old.competitionStatus;
    const label =
      state === 'DNS_PROPOSED'
        ? 'PROPOSED_DNS'
        : state === 'DNF_PROPOSED'
          ? 'PROPOSED_DNF'
          : state;
    counts[label] = (counts[label] ?? 0) + 1;
    if (
      manual &&
      !reopen &&
      old.gunStartTimeSnapshot?.getTime() === gun?.getTime() &&
      old.competitionStatus !== 'FINISHED'
    )
      continue;
    if (reopen && old) {
      await tx.auditLog.create({
        data: {
          entityType: 'ATHLETE_RESULT',
          entityId: old.id,
          action: reopenCanceled
            ? 'REOPEN_CANCELED_WAVE_REVIEW'
            : 'REOPEN_FINISH_REVIEW',
          beforeData: {
            status: old.competitionStatus,
            confirmedBy: old.statusConfirmedById,
            reason: old.statusReason,
            gun: old.gunStartTimeSnapshot?.toISOString() ?? null,
          },
          afterData: { status: state, gun: gun?.toISOString() ?? null, flags },
        },
      });
    }
    if (o.snapshotState !== 'CAPTURED')
      conflict(
        'CLASSIFICATION_SNAPSHOT_REQUIRED',
        'Cần xác minh snapshot phân hạng của đơn ' + o.id + '.',
      );
    const data = {
      ...calc,
      competitionStatus: state,
      statusConfirmedById: reopen ? null : undefined,
      statusReason: reopen ? null : undefined,
      genderRank: null,
      ageGroupRank: null,
      waveIdSnapshot: o.waveId,
      gunStartTimeSnapshot: gun,
      genderCategorySnapshot:
        old?.genderCategorySnapshot ?? o.genderCategorySnapshot,
      ageOnRaceDaySnapshot: old?.ageOnRaceDaySnapshot ?? o.ageOnRaceDaySnapshot,
      ageGroupIdSnapshot: old?.ageGroupIdSnapshot ?? o.ageGroupIdSnapshot,
      ageGroupLabelSnapshot:
        old?.ageGroupLabelSnapshot ?? o.ageGroupLabelSnapshot,
      ageGroupMinSnapshot: old?.ageGroupMinSnapshot ?? o.ageGroupMinSnapshot,
      ageGroupMaxSnapshot: old?.ageGroupMaxSnapshot ?? o.ageGroupMaxSnapshot,
      distanceKmSnapshot: distance.distanceKm,
      timingEvidence: {
        ...(manual ? (evidence as Prisma.InputJsonObject) : {}),
        ...(reopen ? { isManualDecisionLocked: false } : {}),
        chipId: chip ?? null,
        flags,
        passages,
        temporaryStart,
      } satisfies Prisma.InputJsonObject,
    };
    if (old) await tx.athleteResult.update({ where: { id: old.id }, data });
    else {
      const athleteResultId = randomUUID();
      fresh.push({ id: athleteResultId, ...data });
      links.push({
        athleteResultId,
        registrationId: o.id,
        leaderboardVersionId: board.id,
      });
    }
  }
  if (fresh.length) {
    await tx.athleteResult.createMany({ data: fresh });
    await tx.leaderboardEntry.createMany({ data: links });
  }
  await rankBoard(tx, board.id);
  return { maPhienBan: board.id, phanLoai: counts };
}
export async function rankBoard(tx: Tx, boardId: string) {
  await tx.$executeRaw`
    WITH ranks AS (
      SELECT a.id,
        rank() OVER (PARTITION BY gender_category_snapshot ORDER BY gun_time_seconds)::int AS gender_place,
        rank() OVER (PARTITION BY gender_category_snapshot, age_group_id_snapshot ORDER BY chip_time_seconds)::int AS age_place
      FROM athlete_results a
      JOIN leaderboard_entries e ON e.athlete_result_id = a.id
      WHERE e.leaderboard_version_id = ${boardId} AND a.competition_status = 'FINISHED'
    )
    UPDATE athlete_results a
    SET gender_rank = r.gender_place, age_group_rank = r.age_place, updated_at = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    FROM ranks r
    WHERE a.id = r.id AND (a.gender_rank, a.age_group_rank) IS DISTINCT FROM (r.gender_place, r.age_place)
  `;
}
