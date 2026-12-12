import type { StationHeartbeat } from '@prisma/client';
import { heartbeatView } from './decoder-health.js';
const now = new Date('2026-12-08T01:00:00Z');
const decoder = {
  tcpConnected: true,
  mode: 'OPERATION',
  readerHealthy: true,
  clockRunning: true,
  timeSource: 'MANUAL',
  clockBasis: 'CALENDAR',
  observedAt: now.toISOString(),
  offsetMs: 0,
  uncertaintyMs: 0,
};
const beat: StationHeartbeat = {
  checkpointId: 'p',
  readerId: 'box',
  isReady: true,
  receivedAt: now,
  transmittedAt: now,
  clientSentAt: now,
  clockOffsetMs: 0,
  roundTripDelayMs: 0,
  lastCapturedSeq: 1,
  lastAckedSeq: 1,
  pendingBufferCount: 0,
  reconciledForCloseAt: null,
  decoderObservation: decoder,
};
describe('T08 heartbeat policy', () => {
  for (const sign of [-1, 1]) {
    for (const [magnitude, status] of [
      [500, 'SYNC_OK'],
      [501, 'CLOCK_DRIFT_WARNING'],
      [2000, 'CLOCK_DRIFT_WARNING'],
      [2001, 'CLOCK_OUT_OF_SYNC'],
    ] as const) {
      it('decoder minus server ' + sign * magnitude, () => {
        const h = {
          ...beat,
          clockOffsetMs: 100,
          decoderObservation: {
            ...decoder,
            observedAt: new Date(+now - 100).toISOString(),
            offsetMs: sign * magnitude + 100,
          },
        };
        const view = heartbeatView(h, now, null, 'box');
        expect(view.decoderSyncStatus).toBe(status);
        expect(view.isReadyEffective).toBe(magnitude <= 2000);
      });
    }
  }
  it('fails closed on missing, stale, future, uncertain samples or missing relative zero', () => {
    for (const sample of [
      null,
      { ...decoder, observedAt: new Date(+now - 60000).toISOString() },
      { ...decoder, observedAt: new Date(+now + 10000).toISOString() },
      { ...decoder, offsetMs: 1999, uncertaintyMs: 2 },
      { ...decoder, clockBasis: 'UNKNOWN' },
    ]) {
      expect(
        heartbeatView({ ...beat, decoderObservation: sample }, now, null, 'box')
          .isReadyEffective,
      ).toBe(false);
    }
    expect(
      heartbeatView({ ...beat, roundTripDelayMs: 4002 }, now, null, 'box')
        .isReadyEffective,
    ).toBe(false);
    expect(
      heartbeatView({ ...beat, decoderObservation: null }, now, null, null)
        .isReadyEffective,
    ).toBe(true);
  });
  it('only the exact close with a contiguous ACK qualifies and survives heartbeat expiry', () => {
    const h = { ...beat, reconciledForCloseAt: now };
    expect(
      heartbeatView(h, new Date(+now + 90000), now, 'box').allDataSynced,
    ).toBe(true);
    expect(heartbeatView(h, now, new Date(+now - 1), 'box').allDataSynced).toBe(
      false,
    );
    expect(
      heartbeatView({ ...h, lastAckedSeq: 0 }, now, now, 'box').allDataSynced,
    ).toBe(false);
  });
});
