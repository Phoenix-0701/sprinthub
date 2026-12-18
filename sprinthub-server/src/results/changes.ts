import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Tx } from '../auth/auth.database.js';
import { conflict, absent } from '../registrations/transactions.js';
import { recoverStarts } from '../timing/start-recovery.js';
import { rankBoard, recalculate } from '../timing/results.js';
import { audit, currentEntry, json } from './scope.js';
import { finalStates, type Change } from './inputs.js';

async function markDecision(
  tx: Tx,
  id: string,
  user: string,
  reason: string,
  status?: (typeof finalStates)[number],
  canceledWaveId?: string,
) {
  const r = await tx.athleteResult.findUniqueOrThrow({ where: { id } });
  const next = status ?? r.competitionStatus;
  const terminal = finalStates.some((s) => s === next);
  await tx.athleteResult.update({
    where: { id },
    data: {
      competitionStatus: next,
      ...(next === 'WAVE_CANCELED'
        ? {
            waveIdSnapshot: canceledWaveId,
            gunStartTimeSnapshot: null,
            chipTimeMs: null,
            gunTimeMs: null,
            chipTimeSeconds: null,
            gunTimeSeconds: null,
          }
        : {}),
      genderRank: null,
      ageGroupRank: null,
      statusConfirmedById: terminal ? user : null,
      statusReason: reason,
      timingEvidence: {
        ...json(r.timingEvidence ?? {}),
        isManualDecisionLocked: terminal,
        manualActionBy: user,
        manualReason: reason,
      },
    },
  });
}
async function unlock(tx: Tx, id: string) {
  const r = await tx.athleteResult.findUniqueOrThrow({ where: { id } });
  await tx.athleteResult.update({
    where: { id },
    data: {
      statusConfirmedById: null,
      statusReason: null,
      timingEvidence: {
        ...json(r.timingEvidence ?? {}),
        isManualDecisionLocked: false,
      },
    },
  });
}
async function rebind(
  tx: Tx,
  distance: string,
  user: string,
  c: Change,
  reason: string,
) {
  const pairs = [{ reg: c.maDangKyA!, chip: c.maChipMoiA! }];
  if (c.maDangKyB) pairs.push({ reg: c.maDangKyB, chip: c.maChipMoiB! });
  const regs = pairs.map((p) => p.reg);
  const prior = await tx.chipAssignment.findMany({
    where: { registrationId: { in: regs } },
  });
  for (const p of pairs) {
    const e = await currentEntry(tx, distance, p.reg);
    const chip = await tx.rfidChip.findUnique({
      where: { chipId: p.chip },
      include: { chipAssignment: true },
    });
    if (
      !chip ||
      (chip.chipAssignment &&
        !regs.includes(chip.chipAssignment.registrationId)) ||
      (await tx.checkpointScan.count({
        where: {
          chipId: p.chip,
          checkpoint: { distanceId: { not: distance } },
        },
      }))
    )
      conflict(
        'CHIP_SCOPE_MISMATCH',
        'Chip không thuộc dữ liệu có thể hiệu chỉnh trong cự ly này.',
      );
    await unlock(tx, e.athleteResultId);
  }
  await tx.chipAssignment.deleteMany({
    where: { registrationId: { in: regs } },
  });
  const now = new Date();
  for (const p of pairs) {
    await tx.rfidChip.update({
      where: { chipId: p.chip },
      data: { status: 'ASSIGNED', assignedAt: now },
    });
    await tx.chipAssignment.create({
      data: {
        registrationId: p.reg,
        chipId: p.chip,
        assignedByStaffId: user,
        assignedAt: now,
      },
    });
    await audit(
      tx,
      user,
      'REGISTRATION_ORDER',
      p.reg,
      'RESULT_CHIP_REBOUND',
      {
        maChip:
          prior.find((old) => old.registrationId === p.reg)?.chipId ?? null,
      },
      { maChip: p.chip },
      reason,
    );
  }
  const removed = prior.filter((x) => !pairs.some((p) => p.chip === x.chipId));
  await tx.rfidChip.updateMany({
    where: { chipId: { in: removed.map((x) => x.chipId) } },
    data: { status: 'REPLACED' },
  });
  await recalculate(tx, distance, regs);
}
// Chặn sớm đề xuất sửa mốc không thể áp dụng, để khiếu nại không bị kẹt ở
// PENDING_CORRECTION với một đề xuất API-77 chắc chắn từ chối.
export async function checkStationChange(tx: Tx, distance: string, c: Change) {
  if (
    c.action !== 'SUPPLEMENT_STATION_TIME' &&
    c.action !== 'UPDATE_STATION_TIME'
  )
    return;
  const entry = await currentEntry(tx, distance, c.maDangKy!);
  const p = await tx.checkpoint.findFirst({
    where: { id: c.maTram, distanceId: distance },
  });
  if (!p) return absent();
  const chip = entry.registrationOrder.chipAssignment?.chipId;
  if (!chip) conflict('CHIP_REQUIRED', 'Đơn chưa có ánh xạ chip.');
  const old = await tx.checkpointScan.findUnique({
    where: { chipId_checkpointId: { chipId: chip, checkpointId: p.id } },
  });
  if (
    c.action === 'SUPPLEMENT_STATION_TIME'
      ? old && old.passageStatus !== 'INVALID'
      : !old
  )
    conflict(
      'PASSAGE_STATE_CONFLICT',
      c.action === 'SUPPLEMENT_STATION_TIME'
        ? 'Trạm này đã có mốc hợp lệ. Hãy đề xuất "Sửa mốc qua trạm" thay vì bổ sung.'
        : 'Trạm này chưa có mốc. Hãy đề xuất "Bổ sung mốc qua trạm".',
    );
  if (new Date(c.timestampMoi!) > new Date())
    throw new BadRequestException(
      'Mốc qua trạm không được nằm trong tương lai.',
    );
}
// A sealed proposal must carry the selected STARTs before API-77 can
// compare it byte for byte with the approved change.
export async function checkGunChange(
  tx: Tx,
  distance: string,
  user: string,
  c: Change,
  reason: string,
  mode: 'apply' | 'preview',
) {
  const w = await tx.startWave.findFirst({
    where: { id: c.maWave, distanceId: distance },
  });
  if (!w) return absent();
  const next = new Date(c.gunStartTimeMoi!);
  const d = await tx.raceDistance.findUniqueOrThrow({
    where: { id: distance },
  });
  if (
    !w.gunStartTime ||
    next > new Date() ||
    (d.timingClosedAt && next > d.timingClosedAt)
  )
    conflict('INVALID_GUN_START', 'Mốc xuất phát không hợp lệ.');
  const doiChieuStart = await recoverStarts(
    tx,
    distance,
    w.id,
    w.gunStartTime,
    next,
    user,
    reason,
    c.maLuotDocStartDaChon,
    mode,
  );
  return { w, next, doiChieuStart };
}
export async function applyChange(
  tx: Tx,
  distance: string,
  boardId: string,
  user: string,
  c: Change,
  reason: string,
) {
  if (c.action === 'UPDATE_GUN_START') {
    const { w, next, doiChieuStart } = await checkGunChange(
      tx,
      distance,
      user,
      c,
      reason,
      'apply',
    );
    await tx.startWave.update({
      where: { id: w.id },
      data: { gunStartTime: next },
    });
    await recalculate(tx, distance);
    return doiChieuStart;
  }
  if (c.action === 'SWAP_OR_REBIND_CHIP_BIB') {
    await rebind(tx, distance, user, c, reason);
    return;
  }
  const entry = await currentEntry(tx, distance, c.maDangKy!),
    r = entry.athleteResult;
  if (c.action === 'UPDATE_CLASSIFICATION') {
    const group = await tx.ageGroup.findFirst({
      where: {
        id: c.maNhomTuoiMoi,
        distanceId: distance,
        OR: [
          { genderCategory: null },
          { genderCategory: c.gioiTinhPhanHangMoi },
        ],
      },
    });
    if (
      !group ||
      r.ageOnRaceDaySnapshot === null ||
      r.ageOnRaceDaySnapshot < group.minAge ||
      r.ageOnRaceDaySnapshot > group.maxAge
    )
      throw new BadRequestException(
        'Nhóm tuổi phải phù hợp với tuổi snapshot, giới tính và cự ly.',
      );
    await tx.athleteResult.update({
      where: { id: r.id },
      data: {
        genderCategorySnapshot: c.gioiTinhPhanHangMoi,
        ageGroupIdSnapshot: group.id,
        ageGroupLabelSnapshot: group.label,
        ageGroupMinSnapshot: group.minAge,
        ageGroupMaxSnapshot: group.maxAge,
      },
    });
  } else if (c.action === 'UPDATE_COMPETITION_STATUS') {
    let canceledWaveId: string | undefined;
    if (c.ttThiDauMoi === 'WAVE_CANCELED') {
      const canceled =
        entry.registrationOrder.waveId &&
        (await tx.startWave.findFirst({
          where: {
            id: entry.registrationOrder.waveId,
            distanceId: distance,
            status: 'CANCELED',
            gunStartTime: null,
          },
          select: { id: true },
        }));
      if (!canceled)
        conflict(
          'WAVE_NOT_CANCELED',
          'Chỉ có thể xác nhận mất lượt cho wave đã hủy trước khi xuất phát.',
        );
      canceledWaveId = canceled.id;
    } else if (r.competitionStatus === 'WAVE_CANCELED')
      conflict(
        'WAVE_PARTICIPATION_REQUIRED',
        'Wave đã hủy. Cần xác minh bằng chứng tham gia trước khi đổi trạng thái VĐV.',
      );
    if (c.ttThiDauMoi === 'FINISHED') {
      // Re-evaluate even a prior DNS/DNF/DSQ under the distance lock.
      // A rejected confirmation rolls back both the unlock and recalculation.
      await unlock(tx, r.id);
      const summary = await recalculate(tx, distance, [entry.registrationId]);
      if (!summary.phanLoai.FINISHED)
        conflict(
          'FINISH_TIMING_REQUIRED',
          'Cần START cá nhân, FINISH và đủ mốc hợp lệ đúng thứ tự, trong COT để xác nhận FINISHED.',
        );
    }
    await markDecision(tx, r.id, user, reason, c.ttThiDauMoi, canceledWaveId);
  } else {
    const p = await tx.checkpoint.findFirst({
      where: { id: c.maTram, distanceId: distance },
    });
    if (!p) return absent();
    const chip = entry.registrationOrder.chipAssignment?.chipId;
    if (!chip) conflict('CHIP_REQUIRED', 'Đơn chưa có ánh xạ chip.');
    const pair = { chipId: chip, checkpointId: p.id },
      where = { chipId_checkpointId: pair };
    const old = await tx.checkpointScan.findUnique({ where }),
      supplement = c.action === 'SUPPLEMENT_STATION_TIME';
    if (supplement ? old && old.passageStatus !== 'INVALID' : !old)
      conflict(
        'PASSAGE_STATE_CONFLICT',
        'Chọn bổ sung cho mốc thiếu hoặc sửa cho mốc đã tồn tại.',
      );
    const stamp = new Date(c.timestampMoi!);
    if (stamp > new Date())
      throw new BadRequestException(
        'Mốc qua trạm không được nằm trong tương lai.',
      );
    const data = {
      rawTimestamp: stamp,
      passageStatus: supplement
        ? ('MANUALLY_ADDED' as const)
        : ('OVERRIDDEN' as const),
      verifiedByUserId: user,
      verificationNote: reason,
      isAbnormal: false,
      rfidReview: null,
    };
    const saved = await tx.checkpointScan.upsert({
      where,
      create: {
        ...pair,
        ...data,
        scanCode: randomUUID(),
        syncSource: 'MANUAL_BACKUP',
      },
      update: supplement
        ? {
            ...data,
            scanCode: randomUUID(),
            syncSource: 'MANUAL_BACKUP',
            selectedRawReadId: null,
            serverReceivedAt: new Date(),
          }
        : data,
    });
    if (old && supplement)
      await audit(
        tx,
        user,
        'CHECKPOINT_SCAN',
        old.scanCode,
        'REPLACE_INVALID_PASSAGE',
        old,
        { ...saved, registrationId: entry.registrationId },
        reason,
      );
    await unlock(tx, r.id);
    await recalculate(tx, distance, [entry.registrationId]);
    await markDecision(tx, r.id, user, reason);
  }
  await rankBoard(tx, boardId);
}
