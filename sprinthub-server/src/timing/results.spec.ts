import { classify } from './results.js';
import type { CheckpointType } from '@prisma/client';
const gun = new Date('2026-11-30T00:00:00Z');
const route = (['START', 'CP', 'FINISH'] as CheckpointType[]).map(
  (checkpointType, i) => ({
    id: String(i),
    checkpointType,
    isMandatory: true,
    cutoffDurationSeconds: 100,
  }),
);
function read(id: number, seconds: number) {
  return {
    checkpointId: String(id),
    rawTimestamp: new Date(+gun + seconds * 1000),
    selectedRawReadId: 'read' + id,
    isAbnormal: false,
    passageStatus: 'VALID' as const,
  };
}
describe('UC07/08 classification priority', () => {
  it('distinguishes no evidence before and after close', () => {
    expect(classify(route, [], gun, false).competitionStatus).toBe(
      'REGISTERED',
    );
    expect(classify(route, [], gun, true)).toMatchObject({
      competitionStatus: 'DNS_PROPOSED',
      flags: ['NO_READS_ON_COURSE'],
    });
    expect(classify(route, [], gun, false).flags).toEqual([]);
  });
  it('sends a raw-only or invalid passage to review', () => {
    for (const result of [
      classify(route, [], gun, true, true),
      classify(route, [{ ...read(0, 1), passageStatus: 'INVALID' }], gun, true),
    ])
      expect(result).toMatchObject({
        competitionStatus: 'NEEDS_VERIFICATION',
        flags: ['UNRESOLVED_READS'],
      });
  });
  it('retains all review flags even when COT was exceeded', () => {
    const r = classify(route, [read(2, 110)], gun, true);
    expect(r.competitionStatus).toBe('NEEDS_VERIFICATION');
    expect(r.flags).toEqual(
      expect.arrayContaining([
        'MISSING_START',
        'MISSING_MANDATORY_CP',
        'COT_EXCEEDED',
      ]),
    );
    expect(r.temporaryStart).toBe(gun.toISOString());
  });
  it('reviews equal or reversed timestamps and ambiguous passages', () => {
    const r = classify(
      route,
      [read(0, 1), { ...read(1, 3), isAbnormal: true }, read(2, 3)],
      gun,
      true,
    );
    expect(r.flags).toEqual(
      expect.arrayContaining(['OUT_OF_ORDER_TIMESTAMP', 'AMBIGUOUS_PASSAGE']),
    );
    expect(r.competitionStatus).toBe('NEEDS_VERIFICATION');
  });
  it('uses each runner’s actual wave gun even when both cross together', () => {
    const laterGun = new Date(+gun + 15000);
    const scans = [read(0, 16), read(1, 50), read(2, 115)];
    expect(classify(route, scans, gun, true).flags).toContain('COT_EXCEEDED');
    expect(classify(route, scans, laterGun, true).competitionStatus).toBe(
      'FINISHED',
    );
  });
  it('distinguishes a missing wave gun, an organizer cancellation and conflicting real evidence', () => {
    for (const closed of [false, true]) {
      expect(classify(route, [], null, closed, false, true)).toMatchObject({
        competitionStatus: 'WAVE_CANCELED',
        flags: [],
      });
      expect(classify(route, [], null, closed, true, true)).toMatchObject({
        competitionStatus: 'NEEDS_VERIFICATION',
        flags: expect.arrayContaining(['CANCELED_WAVE_HAS_EVIDENCE']),
      });
      expect(classify(route, [read(0, 1)], null, closed)).toMatchObject({
        competitionStatus: 'NEEDS_VERIFICATION',
        flags: expect.arrayContaining(['WAVE_PARTICIPATION_UNCONFIRMED']),
      });
    }
    expect(classify(route, [], null, true)).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      flags: ['MISSING_WAVE_START'],
    });
  });
  it('applies per-wave COT strictly after the cutoff', () => {
    expect(
      classify(route, [read(0, 1), read(1, 3), read(2, 100)], gun, true)
        .competitionStatus,
    ).toBe('FINISHED');
    expect(
      classify(route, [read(0, 1), read(1, 3), read(2, 100.001)], gun, true)
        .competitionStatus,
    ).toBe('DNF_PROPOSED');
  });
});
