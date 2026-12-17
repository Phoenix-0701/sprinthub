import type { StationHeartbeat } from '@prisma/client';
import type { DecoderObservation } from './timing.dto.js';

export const ttlMs = 60_000;
export function syncStatus(offset: number | null) {
  if (offset === null || Math.abs(offset) > 2000) return 'CLOCK_OUT_OF_SYNC';
  return Math.abs(offset) > 500 ? 'CLOCK_DRIFT_WARNING' : 'SYNC_OK';
}

export function heartbeatView(
  h: StationHeartbeat,
  now: Date,
  closed: Date | null,
  bridgeReaderId: string | null,
  storedSeq = 0,
) {
  const fresh = +now - +h.receivedAt < ttlMs;
  const drained =
    h.pendingBufferCount === 0 && h.lastCapturedSeq === h.lastAckedSeq;
  const decoder = h.decoderObservation as unknown as DecoderObservation | null;
  const bridge = bridgeReaderId !== null;
  const rightReader = !bridge || h.readerId === bridgeReaderId;
  const linkReady =
    !!decoder?.tcpConnected &&
    decoder.mode === 'OPERATION' &&
    decoder.readerHealthy &&
    decoder.clockRunning;
  const antennas = decoder?.antennas;
  const connected =
    !!antennas &&
    /^[01]{8}$/.test(antennas) &&
    antennas.includes('1') &&
    (decoder?.requiredAntennas ?? '')
      .split('')
      .every((bit, i) => bit !== '1' || antennas[i] === '1');
  const ready =
    h.isReady &&
    fresh &&
    rightReader &&
    (!bridge || (linkReady && connected && decoder?.mappingReady === true));
  const http = h.clockOffsetMs;
  const delay = h.roundTripDelayMs;
  const offset =
    decoder?.offsetMs != null && http !== null ? decoder.offsetMs - http : null;
  const uncertainty =
    decoder?.uncertaintyMs != null && delay !== null
      ? decoder.uncertaintyMs + delay / 2
      : null;
  const sampleAge =
    decoder && http !== null
      ? +now - (Date.parse(decoder.observedAt) + http)
      : null;
  const sampleFresh =
    sampleAge !== null &&
    uncertainty !== null &&
    sampleAge >= -uncertainty &&
    sampleAge + uncertainty < ttlMs;
  const worstDecoderOffset =
    sampleFresh &&
    decoder?.clockBasis !== 'UNKNOWN' &&
    offset !== null &&
    uncertainty !== null
      ? Math.abs(offset) + uncertainty
      : null;
  const decoderSyncStatus = bridge ? syncStatus(worstDecoderOffset) : null;
  const httpOk =
    http !== null &&
    Math.abs(http) + (bridge ? (delay ?? Infinity) / 2 : 0) <= 2000;
  let readinessReason: string | null = null;
  if (!fresh) readinessReason = 'HEARTBEAT_EXPIRED';
  else if (!rightReader) readinessReason = 'READER_MISMATCH';
  else if (bridge && !decoder?.tcpConnected)
    readinessReason = 'DECODER_OFFLINE';
  else if (bridge && !linkReady) readinessReason = 'DECODER_NOT_RECORDING';
  else if (bridge && !connected) readinessReason = 'ANTENNA_MISSING';
  else if (bridge && !decoder?.mappingReady)
    readinessReason = 'TAG_MAPPING_MISSING';
  else if (!h.isReady) readinessReason = 'STATION_NOT_READY';
  // Keep the diagnostic drift bands. Starting a bridge wave requires the stricter band.
  else if (!httpOk || (bridge && decoderSyncStatus !== 'SYNC_OK'))
    readinessReason = 'CLOCK_OUT_OF_SYNC';
  // Older databases may still contain proofs from before read-side invalidation.
  const reconciledForCloseAt =
    h.lastAckedSeq >= storedSeq ? h.reconciledForCloseAt : null;
  const confirmed =
    !!closed &&
    h.receivedAt >= closed &&
    drained &&
    rightReader &&
    (!bridge || reconciledForCloseAt?.getTime() === +closed);
  return {
    maDauDoc: h.readerId,
    clockOffsetMs: http,
    absClockOffsetMs: http === null ? null : Math.abs(http),
    roundTripDelayMs: delay,
    syncStatus: syncStatus(http),
    isReady: ready,
    isReadyEffective: readinessReason === null,
    heartbeatExpiresAt: new Date(+h.receivedAt + ttlMs),
    pendingBufferCount: h.pendingBufferCount,
    lastCapturedSeq: h.lastCapturedSeq,
    lastAckedSeq: h.lastAckedSeq,
    bufferDrained: drained,
    allDataSynced: confirmed,
    decoder,
    decoderOffsetMs: offset,
    decoderUncertaintyMs: uncertainty,
    decoderSyncStatus,
    reconciledForCloseAt,
    readinessReason,
  };
}
