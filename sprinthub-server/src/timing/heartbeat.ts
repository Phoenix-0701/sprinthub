import { BadRequestException } from '@nestjs/common';
import { Prisma, type Checkpoint } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { absent, conflict } from '../registrations/transactions.js';
import type { HeartbeatInput } from './timing.dto.js';
import { requireBridgeReader } from './access.js';
import { recordClockSample } from './timing-reviews.js';
import { heartbeatView, ttlMs } from './decoder-health.js';
export { heartbeatView, ttlMs, syncStatus } from './decoder-health.js';

// Only reads delivered by the assigned bridge share its sequence space.
// A backup import or a former reader can use unrelated sequence numbers.
export async function storedBridgeSequences(
  db: Pick<Tx, 'rawChipRead'>,
  stations: Pick<Checkpoint, 'id' | 'bridgeReaderId'>[],
) {
  const assigned = new Map(
    stations
      .filter((s) => s.bridgeReaderId !== null)
      .map((s) => [s.id, s.bridgeReaderId]),
  );
  const high = new Map<string, number>();
  if (!assigned.size) return high;
  const rows = await db.rawChipRead.groupBy({
    by: ['checkpointId', 'readerId'],
    where: {
      checkpointId: { in: [...assigned.keys()] },
      syncSource: { in: ['RFID_READER_LIVE', 'RFID_READER_OFFLINE_SYNC'] },
    },
    _max: { seqNo: true },
  });
  for (const row of rows) {
    if (assigned.get(row.checkpointId) === row.readerId)
      high.set(row.checkpointId, row._max.seqNo ?? 0);
  }
  return high;
}

export async function recordHeartbeat(
  tx: Tx,
  id: string,
  d: HeartbeatInput,
  received: Date,
  stationAuthenticated: boolean,
) {
  // Use separate row locks so the join plan cannot lock a checkpoint first.
  const [scope] = await tx.$queryRaw<{ raceId: string; distanceId: string }[]>`
    SELECT r.id AS "raceId", d.id AS "distanceId" FROM races r
    JOIN race_distances d ON d.race_id=r.id JOIN checkpoints p ON p.distance_id=d.id
    WHERE p.id=${id} FOR SHARE OF r`;
  if (!scope) return absent();
  const [distance] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM race_distances
    WHERE id=${scope.distanceId} AND race_id=${scope.raceId} FOR UPDATE`;
  if (!distance) return absent();
  const [point] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM checkpoints
    WHERE id=${id} AND distance_id=${distance.id} FOR UPDATE`;
  if (!point) return absent();
  const station = await tx.checkpoint.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      distanceId: true,
      bridgeReaderId: true,
      distance: { select: { timingClosedAt: true } },
    },
  });
  const bridge = station.bridgeReaderId !== null;
  requireBridgeReader(
    station.bridgeReaderId,
    stationAuthenticated ? d.maDauDoc : undefined,
  );
  const where = {
    checkpointId_readerId: { checkpointId: id, readerId: d.maDauDoc },
  };
  const old = await tx.stationHeartbeat.findUnique({ where }),
    t1 = new Date(d.t1ClientSendTime);
  if (old?.retiredAt) conflict('READER_RETIRED', 'Đầu đọc đã ngừng sử dụng.');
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
  const closed = station.distance.timingClosedAt;
  const confirmedAt = d.reconciledForCloseAt
    ? Date.parse(d.reconciledForCloseAt)
    : null;
  const sameProof =
    !!d.decoder &&
    (!d.decoder.tcpConnected || d.decoder.mode === 'TEST') &&
    !!closed &&
    old?.reconciledForCloseAt?.getTime() === +closed &&
    old.lastCapturedSeq === d.lastCapturedSeq;
  const checkedAfterClose =
    !!d.decoder?.tcpConnected &&
    d.decoder.mode === 'TEST' &&
    !!old &&
    !!closed &&
    old.receivedAt >= closed &&
    d.prevT4ClientReceiveTime !== undefined &&
    Date.parse(d.decoder.observedAt) >= Date.parse(d.prevT4ClientReceiveTime) &&
    Date.parse(d.decoder.observedAt) <= +t1 &&
    +t1 - Date.parse(d.decoder.observedAt) < ttlMs;
  const claimsComplete =
    bridge &&
    !!closed &&
    confirmedAt === +closed &&
    d.pendingBufferCount === 0 &&
    d.lastCapturedSeq === d.lastAckedSeq &&
    (checkedAfterClose || sameProof);
  // The distance lock orders this check against new reads and finalization.
  // A delayed heartbeat must not restore a proof invalidated by a later seqNo.
  const storedSeq = claimsComplete
    ? ((await storedBridgeSequences(tx, [station])).get(id) ?? 0)
    : 0;
  const proof = claimsComplete && d.lastAckedSeq >= storedSeq ? closed : null;
  const sent = new Date(),
    data = {
      decoderObservation:
        bridge && d.decoder
          ? {
              tcpConnected: d.decoder.tcpConnected,
              observedAt: d.decoder.observedAt,
              mode: d.decoder.mode,
              readerHealthy: d.decoder.readerHealthy,
              ...(d.decoder.antennas !== undefined && {
                antennas: d.decoder.antennas,
              }),
              ...(d.decoder.requiredAntennas !== undefined && {
                requiredAntennas: d.decoder.requiredAntennas,
              }),
              ...(d.decoder.mappingReady !== undefined && {
                mappingReady: d.decoder.mappingReady,
              }),
              ...(d.decoder.sourceBox !== undefined && {
                sourceBox: d.decoder.sourceBox,
              }),
              ...(d.decoder.degradedSources !== undefined && {
                degradedSources: d.decoder.degradedSources,
              }),
              clockRunning: d.decoder.clockRunning,
              timeSource: d.decoder.timeSource,
              clockBasis: d.decoder.clockBasis,
              offsetMs: d.decoder.offsetMs ?? null,
              uncertaintyMs: d.decoder.uncertaintyMs ?? null,
            }
          : Prisma.DbNull,
      reconciledForCloseAt: proof,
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
  const view = heartbeatView(row, sent, closed, station.bridgeReaderId);
  if (bridge) await recordClockSample(tx, station.distanceId, row, view);
  return {
    maTram: id,
    t2ServerReceiveTime: received,
    t3ServerTransmitTime: sent,
    timingClosedAt: closed,
    ...view,
    heartbeatTtlSeconds: 60,
  };
}
