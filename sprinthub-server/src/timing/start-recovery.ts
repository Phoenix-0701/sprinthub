import { ConflictException } from '@nestjs/common';
import type { Tx } from '../auth/auth.database.js';
import { conflict } from '../registrations/transactions.js';
import { gateConflict } from './results.js';
import {
  clockRisk,
  drift,
  logReview,
  markSharedGatePeer,
} from './timing-reviews.js';

// An originally evidence-only START keeps that flag for idempotent replays.
// Its recovery is durable even if a later read makes the scan ambiguous.
export async function restoredStartCode(
  tx: Tx,
  registrationId: string,
  checkpointId: string,
  waveId: string,
) {
  const decision = await tx.auditLog.findFirst({
    where: {
      entityType: 'REGISTRATION_ORDER',
      entityId: registrationId,
      afterData: { path: ['maTram'], equals: checkpointId },
      OR: [
        {
          action: 'START_REEVALUATED',
          afterData: { path: ['maWave'], equals: waveId },
        },
        // Keeping a different valid scan supersedes the previous recovery.
        // A protected/ambiguous scan is not a new operator decision.
        {
          action: 'START_RETAINED',
          afterData: { path: ['decision'], equals: 'KEEP_SELECTED' },
        },
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { afterData: true },
  });
  const data = decision?.afterData;
  return data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    typeof data.maLuotDoc === 'string'
    ? data.maLuotDoc
    : null;
}

// Caller holds the distance lock. Only re-examine the portion of this wave's
// timeline newly opened by the correction. Never manufacture a START at gun time.
export async function recoverStarts(
  tx: Tx,
  distanceId: string,
  waveId: string,
  previous: Date,
  next: Date,
  actor: string,
  reason: string,
  choices: string[] = [],
  mode: 'apply' | 'preview' = 'apply',
) {
  const selected = new Set(choices);
  const restored: string[] = [];
  const review: string[] = [];
  if (next >= previous) {
    if (selected.size)
      conflict('START_SELECTION_INVALID', 'Chỉ chọn lượt khi lùi giờ súng.');
    return { khoiPhuc: restored, canXacMinh: review };
  }
  const raw = await tx.rawChipRead.findMany({
    where: {
      evidenceOnly: true,
      isDuplicate: false,
      deviceTimestamp: { gte: next, lt: previous },
      checkpoint: {
        distanceId,
        checkpointType: 'START',
        bridgeReaderId: { not: null },
      },
      syncSource: { in: ['RFID_READER_LIVE', 'RFID_READER_OFFLINE_SYNC'] },
      chip: {
        status: 'ASSIGNED',
        chipAssignment: {
          unassignedAt: null,
          registrationOrder: {
            waveId,
            approvalStatus: 'APPROVED',
            paymentStatus: 'PAID',
            registrationEntry: { distanceId },
          },
        },
      },
    },
    include: {
      checkpoint: { select: { bridgeReaderId: true } },
      chip: {
        select: { chipAssignment: { select: { registrationId: true } } },
      },
    },
    orderBy: [{ deviceTimestamp: 'asc' }, { scanCode: 'asc' }],
  });
  // Evidence-only ACKs may also mean a manual override, an unstarted wave or
  // a late read on a sealed board. Only an audited pre-start event is eligible.
  const orders = [
    ...new Set(raw.map((r) => r.chip.chipAssignment!.registrationId)),
  ];
  const logs = orders.length
    ? await tx.auditLog.findMany({
        where: {
          entityType: 'REGISTRATION_ORDER',
          entityId: { in: orders },
          action: { in: ['PRESTART_EVIDENCE', 'START_CLOCK_REVIEW'] },
        },
        select: { entityId: true, afterData: true },
      })
    : [];
  const early = new Map<
    string,
    { order: string; gateConflict: boolean; clockWarning: boolean }
  >();
  for (const l of logs) {
    const data = l.afterData;
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof data.maLuotDoc === 'string'
    )
      early.set(data.maLuotDoc, {
        order: l.entityId,
        gateConflict: data.gateConflict === true,
        clockWarning:
          typeof data.offsetMs === 'number' &&
          Math.abs(data.offsetMs) +
            (typeof data.uncertaintyMs === 'number' ? data.uncertaintyMs : 0) >
            500,
      });
  }
  const byRunner = new Map<string, typeof raw>();
  for (const read of raw) {
    const id = read.chip.chipAssignment!.registrationId;
    if (
      !read.readerId ||
      read.readerId !== read.checkpoint.bridgeReaderId ||
      early.get(read.scanCode)?.order !== id
    )
      continue;
    const rows = byRunner.get(id) ?? [];
    rows.push(read);
    byRunner.set(id, rows);
  }
  const unresolved = [];
  for (const [order, rows] of byRunner) {
    const pair = { chipId: rows[0].chipId, checkpointId: rows[0].checkpointId };
    const where = { chipId_checkpointId: pair };
    const scan = await tx.checkpointScan.findUnique({
      where,
      include: { selectedRawRead: true },
    });
    // A later automatic START can compete with the newly eligible reads.
    // An operator's decision or an existing alarm must never be displaced.
    const current =
      scan?.passageStatus === 'VALID' &&
      !scan.isAbnormal &&
      !scan.verifiedByUserId &&
      !scan.rfidReview &&
      scan.selectedRawRead &&
      scan.selectedRawRead.readerId === rows[0].readerId &&
      scan.selectedRawRead.syncSource !== 'FILE_IMPORT' &&
      scan.rawTimestamp >= next
        ? scan.selectedRawRead
        : null;
    const options = rows.map((r) => ({
      maLuotDoc: r.scanCode,
      timestampGoc: r.deviceTimestamp.toISOString(),
    }));
    if (current && !rows.some((r) => r.id === current.id))
      options.push({
        maLuotDoc: current.scanCode,
        timestampGoc: current.deviceTimestamp.toISOString(),
      });
    const candidates = options.map((r) => r.maLuotDoc);
    const requested = candidates.filter((code) => selected.has(code));
    const protectedScan =
      scan &&
      !current &&
      (scan.verifiedByUserId ||
        scan.rfidReview ||
        scan.passageStatus !== 'NEEDS_VERIFICATION' ||
        !scan.selectedRawRead?.evidenceOnly ||
        (await restoredStartCode(tx, order, pair.checkpointId, waveId)) ===
          scan.scanCode);
    if (requested.length > 1)
      conflict(
        'START_SELECTION_INVALID',
        'Mỗi VĐV chỉ được chọn một lượt START.',
      );
    if (
      scan &&
      (protectedScan || (current && requested[0] === current.scanCode))
    ) {
      if (current) selected.delete(current.scanCode);
      if (mode === 'preview') continue;
      await tx.auditLog.create({
        data: {
          entityType: 'REGISTRATION_ORDER',
          entityId: order,
          actorUserId: actor,
          reason,
          action: 'START_RETAINED',
          afterData: {
            maTram: pair.checkpointId,
            maWave: waveId,
            maLuotDoc: scan.scanCode,
            candidates,
            status: scan.passageStatus,
            review: scan.rfidReview,
            explicit: !!current,
            decision: current ? 'KEEP_SELECTED' : 'PROTECTED_SCAN',
          },
        },
      });
      continue;
    }
    if (options.length > 1 && !requested.length) {
      unresolved.push({ maDangKy: order, luotDoc: options });
      continue;
    }
    const read = rows.find((r) => r.scanCode === requested[0]) ?? rows[0];
    selected.delete(read.scanCode);
    if (mode === 'preview') continue;
    const clock = await clockRisk(
      tx,
      read.checkpointId,
      read.readerId!,
      read.deviceTimestamp,
      next,
    );
    const peer = await markSharedGatePeer(
      tx,
      read.chipId,
      { id: read.checkpointId, distanceId },
      read.readerId!,
      read.deviceTimestamp,
      order,
    );
    const flag =
      peer || early.get(read.scanCode)?.gateConflict
        ? gateConflict
        : clock || early.get(read.scanCode)?.clockWarning
          ? drift
          : null;
    const data = {
      rawTimestamp: read.deviceTimestamp,
      scanCode: read.scanCode,
      selectedRawReadId: read.id,
      syncSource: read.syncSource,
      rfidReview: flag,
      isAbnormal: !!flag,
      passageStatus: flag
        ? ('NEEDS_VERIFICATION' as const)
        : ('VALID' as const),
    };
    // Keep the raw event's original evidenceOnly flag for idempotent Bridge replay.
    await tx.checkpointScan.upsert({
      where,
      create: { ...pair, ...data },
      update: data,
    });
    if (flag)
      await logReview(tx, order, read.checkpointId, read.scanCode, flag, clock);
    await tx.auditLog.create({
      data: {
        entityType: 'REGISTRATION_ORDER',
        entityId: order,
        action: 'START_REEVALUATED',
        actorUserId: actor,
        reason,
        beforeData: {
          gun: previous.toISOString(),
          maLuotDoc: scan?.scanCode ?? null,
        },
        afterData: {
          gun: next.toISOString(),
          maWave: waveId,
          maTram: pair.checkpointId,
          maLuotDoc: read.scanCode,
          candidates,
          explicit: requested.length > 0,
          review: flag,
        },
      },
    });
    (flag ? review : restored).push(read.scanCode);
  }
  if (selected.size)
    conflict(
      'START_SELECTION_INVALID',
      'Lượt đã chọn không thuộc danh sách START có thể khôi phục.',
    );
  if (unresolved.length)
    throw new ConflictException({
      code: 'START_SELECTION_REQUIRED',
      message:
        'Đối chiếu bằng chứng và gửi maLuotDocStartDaChon cho từng VĐV có nhiều lượt.',
      candidates: unresolved,
    });
  return { khoiPhuc: restored, canXacMinh: review };
}
