import { BadRequestException } from '@nestjs/common';
import type { StationHeartbeat } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { absent, conflict } from '../registrations/transactions.js';
import type { HeartbeatInput } from './timing.dto.js';
export const ttlMs = 60000;
export function syncStatus(offset: number | null) {
  if (offset === null || Math.abs(offset) > 2000) return 'CLOCK_OUT_OF_SYNC';
  return Math.abs(offset) > 500 ? 'CLOCK_DRIFT_WARNING' : 'SYNC_OK';
}
export function heartbeatView(
  h: StationHeartbeat,
  now: Date,
  closed: Date | null,
) {
  const fresh = +now - +h.receivedAt < ttlMs,
    synced = h.pendingBufferCount === 0 && h.lastCapturedSeq === h.lastAckedSeq;
  return {
    maDauDoc: h.readerId,
    clockOffsetMs: h.clockOffsetMs,
    absClockOffsetMs:
      h.clockOffsetMs === null ? null : Math.abs(h.clockOffsetMs),
    roundTripDelayMs: h.roundTripDelayMs,
    syncStatus: syncStatus(h.clockOffsetMs),
    isReady: h.isReady && fresh,
    isReadyEffective:
      h.isReady &&
      fresh &&
      h.clockOffsetMs !== null &&
      Math.abs(h.clockOffsetMs) <= 2000,
    heartbeatExpiresAt: new Date(+h.receivedAt + ttlMs),
    pendingBufferCount: h.pendingBufferCount,
    lastCapturedSeq: h.lastCapturedSeq,
    lastAckedSeq: h.lastAckedSeq,
    bufferDrained: synced,
    allDataSynced: !!closed && h.receivedAt >= closed && synced,
  };
}
export async function recordHeartbeat(
  tx: Tx,
  id: string,
  d: HeartbeatInput,
  received: Date,
) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT p.id FROM checkpoints p JOIN race_distances d ON d.id=p.distance_id WHERE p.id=${id} FOR SHARE OF d FOR UPDATE OF p`;
  if (!rows.length) return absent();
  const station = await tx.checkpoint.findUniqueOrThrow({
    where: { id },
    select: { distance: { select: { timingClosedAt: true } } },
  });
  const where = {
    checkpointId_readerId: { checkpointId: id, readerId: d.maDauDoc },
  };
  const old = await tx.stationHeartbeat.findUnique({ where }),
    t1 = new Date(d.t1ClientSendTime);
  if (old && old.receivedAt > received)
    conflict('STALE_HEARTBEAT', 'Nhịp mới hơn đã được ghi.');
  const prev = [d.prevT1, d.prevT2, d.prevT3, d.prevT4ClientReceiveTime];
  if (
    d.lastAckedSeq > d.lastCapturedSeq ||
    (prev.some(Boolean) && !prev.every(Boolean))
  )
    throw new BadRequestException('Kiểm tra bộ bốn mốc trước và bộ đếm ACK.');
  let offset: number | null = null,
    delay: number | null = null;
  if (d.prevT1) {
    const [a, b, c, e] = prev.map((v) => Date.parse(v!));
    if (
      !old ||
      a !== +old.clientSentAt ||
      b !== +old.receivedAt ||
      c !== +old.transmittedAt ||
      e < a ||
      e > +t1 ||
      +received - c >= ttlMs
    )
      conflict(
        'CLOCK_SAMPLE_MISMATCH',
        'Gửi heartbeat khởi tạo rồi dùng bộ mốc của nhịp vừa nhận.',
      );
    offset = (b - a + (c - e)) / 2;
    delay = Math.max(0, e - a - (c - b));
  }
  const sent = new Date(),
    data = {
      clientSentAt: t1,
      receivedAt: received,
      transmittedAt: sent,
      isReady: d.isReady,
      clockOffsetMs: offset,
      roundTripDelayMs: delay,
      pendingBufferCount: d.pendingBufferCount,
      lastCapturedSeq: d.lastCapturedSeq,
      lastAckedSeq: d.lastAckedSeq,
    };
  const row = await tx.stationHeartbeat.upsert({
    where,
    create: { ...where.checkpointId_readerId, ...data },
    update: data,
  });
  return {
    maTram: id,
    t2ServerReceiveTime: received,
    t3ServerTransmitTime: sent,
    ...heartbeatView(row, sent, station.distance.timingClosedAt),
    heartbeatTtlSeconds: 60,
  };
}
