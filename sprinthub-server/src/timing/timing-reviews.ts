import type { StationHeartbeat } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import type { heartbeatView } from './decoder-health.js';
import { recalculate, gateConflict, gateWindowMs } from './results.js';
export const drift = 'DECODER_CLOCK_DRIFT';

// A first heartbeat has no four-point HTTP sample. It must neither erase
// an earlier incident nor classify an entire batch as having a bad clock.
export async function recordClockSample(
  tx: Tx,
  distanceId: string,
  h: StationHeartbeat,
  view: ReturnType<typeof heartbeatView>,
) {
  const d = view.decoder;
  const { decoderOffsetMs: offsetMs, decoderUncertaintyMs: uncertaintyMs } =
    view;
  if (
    !d?.tcpConnected ||
    !d.clockRunning ||
    d.clockBasis === 'UNKNOWN' ||
    h.clockOffsetMs === null ||
    offsetMs === null ||
    uncertaintyMs === null ||
    view.decoderSyncStatus === null
  )
    return;

  const stream = { checkpointId: h.checkpointId, readerId: h.readerId };
  const observedAt = new Date(Date.parse(d.observedAt) + h.clockOffsetMs);
  if (!Number.isFinite(+observedAt)) return;
  const bad = view.decoderSyncStatus !== 'SYNC_OK';
  const prior = await tx.stationClockSample.findFirst({
    where: stream,
    orderBy: [{ observedAt: 'desc' }, { receivedAt: 'desc' }],
    select: { observedAt: true, reviewFrom: true },
  });
  // A cached or reordered good measurement cannot close a newer incident.
  if (
    prior &&
    (observedAt < prior.observedAt ||
      (!bad && observedAt.getTime() === prior.observedAt.getTime()))
  )
    return;

  // Drift may have begun immediately after the last good sample. Bound the
  // interval in *device* time too, since a slow decoder can timestamp a
  // passing before the server first sees the alarm. A gate's error bound
  // covers all of its antennas, even when sourceBox changes.
  const reviewFrom = bad
    ? new Date(
        Math.max(
          0,
          Math.min(
            prior?.reviewFrom
              ? +prior.reviewFrom
              : +(prior?.observedAt ?? new Date(0)) +
                  Math.min(0, offsetMs) -
                  uncertaintyMs,
            +observedAt + Math.min(0, offsetMs) - uncertaintyMs,
            +h.receivedAt,
          ),
        ),
      )
    : null;
  const sample = await tx.stationClockSample.create({
    data: {
      ...stream,
      sourceBox: d.sourceBox ?? h.readerId,
      observedAt,
      receivedAt: h.receivedAt,
      offsetMs,
      uncertaintyMs,
      reviewFrom,
    },
  });
  if (!reviewFrom) {
    if (!prior?.reviewFrom) return;
    // Keep recovery in server time. A pre-race clock check that has already
    // recovered before a wave starts cannot taint that wave.
    await tx.stationClockSample.updateMany({
      where: {
        ...stream,
        reviewFrom: { not: null },
        reviewUntil: null,
        observedAt: { lt: observedAt },
      },
      data: { reviewUntil: observedAt },
    });
    return;
  }
  // A bridge posts reads before its heartbeat. Revisit already selected
  // passages in the same transaction, including those in a VERIFIED board.
  const board = await tx.leaderboardVersion.findFirst({
    where: { distanceId },
    orderBy: { versionNumber: 'desc' },
    select: { status: true },
  });
  if (!board || board.status === 'FINAL' || board.status === 'PUBLISHED')
    return;
  const scans = await tx.checkpointScan.findMany({
    where: {
      checkpointId: h.checkpointId,
      rawTimestamp: { gte: reviewFrom },
      verifiedByUserId: null,
      rfidReview: null,
      passageStatus: { in: ['VALID', 'NEEDS_VERIFICATION'] },
      selectedRawRead: {
        readerId: h.readerId,
        syncSource: { in: ['RFID_READER_LIVE', 'RFID_READER_OFFLINE_SYNC'] },
      },
    },
    select: {
      chipId: true,
      scanCode: true,
      chip: {
        select: { chipAssignment: { select: { registrationId: true } } },
      },
    },
  });
  if (!scans.length) return;
  await tx.checkpointScan.updateMany({
    where: {
      checkpointId: h.checkpointId,
      chipId: { in: scans.map((s) => s.chipId) },
    },
    data: {
      rfidReview: drift,
      isAbnormal: true,
      passageStatus: 'NEEDS_VERIFICATION',
    },
  });
  const ids: string[] = [];
  for (const scan of scans) {
    const id = scan.chip.chipAssignment?.registrationId;
    if (!id) continue;
    ids.push(id);
    await logReview(tx, id, h.checkpointId, scan.scanCode, drift, sample);
  }
  if (ids.length) await recalculate(tx, distanceId, ids);
}

export async function clockRisk(
  tx: Tx,
  checkpointId: string,
  readerId: string,
  at: Date,
  gun: Date,
) {
  const candidates = await tx.stationClockSample.findMany({
    where: {
      checkpointId,
      readerId,
      reviewFrom: { lte: at },
      OR: [{ reviewUntil: null }, { reviewUntil: { gt: gun } }],
    },
    orderBy: { receivedAt: 'desc' },
  });
  // For a fast decoder, an offline passing can have a timestamp just after
  // recovery. Apply this allowance only to incidents overlapping this wave.
  return (
    candidates.find(
      (sample) =>
        !sample.reviewUntil ||
        +at <
          +sample.reviewUntil +
            Math.max(0, sample.offsetMs) +
            sample.uncertaintyMs,
    ) ?? null
  );
}

export async function logReview(
  tx: Tx,
  order: string,
  checkpoint: string,
  code: string,
  reason: string,
  sample?: {
    id: string;
    offsetMs: number;
    uncertaintyMs: number;
    observedAt: Date;
    sourceBox: string | null;
  } | null,
) {
  await tx.auditLog.create({
    data: {
      entityType: 'REGISTRATION_ORDER',
      entityId: order,
      action: reason,
      afterData: {
        maTram: checkpoint,
        maLuotDoc: code,
        ...(sample
          ? {
              sampleId: sample.id,
              observedAt: sample.observedAt.toISOString(),
              offsetMs: sample.offsetMs,
              uncertaintyMs: sample.uncertaintyMs,
              sourceBox: sample.sourceBox,
            }
          : {}),
      },
    },
  });
}

export async function markSharedGatePeer(
  tx: Tx,
  chipId: string,
  point: { id: string; distanceId: string },
  reader: string,
  at: Date,
  order: string,
) {
  const peer = await tx.rawChipRead.findFirst({
    where: {
      chipId,
      readerId: reader,
      checkpointId: { not: point.id },
      checkpoint: { distanceId: point.distanceId, bridgeReaderId: reader },
      OR: [
        { evidenceOnly: false },
        { selectedByPassage: { some: { passageStatus: 'VALID' } } },
      ],
      syncSource: { in: ['RFID_READER_LIVE', 'RFID_READER_OFFLINE_SYNC'] },
      deviceTimestamp: {
        gte: new Date(+at - gateWindowMs),
        lte: new Date(+at + gateWindowMs),
      },
    },
    select: { checkpointId: true, scanCode: true },
  });
  if (!peer) return false;
  const changed = await tx.checkpointScan.updateMany({
    where: {
      chipId,
      checkpointId: peer.checkpointId,
      verifiedByUserId: null,
      rfidReview: null,
      passageStatus: { in: ['VALID', 'NEEDS_VERIFICATION'] },
    },
    data: {
      rfidReview: gateConflict,
      isAbnormal: true,
      passageStatus: 'NEEDS_VERIFICATION',
    },
  });
  if (changed.count)
    await logReview(tx, order, peer.checkpointId, peer.scanCode, gateConflict);
  return true;
}
