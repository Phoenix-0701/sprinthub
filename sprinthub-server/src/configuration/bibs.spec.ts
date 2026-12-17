import { it, expect } from 'vitest';
import { bibPlan, inRange } from './bibs.js';
import { cotWarning } from './readiness.js';
const a = {
  id: 'a',
  capacity: 1,
  bibPrefix: 'A',
  bibStart: 12,
  bibEnd: 12,
  timingCanceledAt: null,
};
const b = { ...a, id: 'b' };
it('counts actual printed BIBs across shared and distinct ranges', () => {
  expect(bibPlan([a, b], []).missing).toBe(1);
  expect(bibPlan([a, { ...b, bibPrefix: 'B' }], []).missing).toBe(0);
  expect(
    bibPlan([a, { ...b, bibPrefix: 'A1', bibStart: 2, bibEnd: 2 }], []).missing,
  ).toBe(1);
  expect(
    bibPlan([{ ...a, bibStart: 1, bibEnd: 2000000000 }, b], [], 'a').bib,
  ).toBe('A1');
  expect(bibPlan([{ ...a, bibEnd: 13 }, b], [], 'a').bib).toBe('A13');
  expect(
    bibPlan(
      [a, b],
      [{ bibNumber: 'A12', registrationEntry: { distanceId: 'a' } }],
      'b',
    ).bib,
  ).toBeUndefined();
  expect(inRange(a, 'A012')).toBe(false);
});
it('warns only if a mandatory CP cutoff strictly exceeds FINISH', () => {
  const end = {
    checkpointType: 'FINISH',
    sequenceOrder: 3,
    isMandatory: true,
    cutoffDurationSeconds: 3600,
  };
  const cp = {
    ...end,
    checkpointType: 'CP',
    sequenceOrder: 2,
    cutoffDurationSeconds: 3601,
  };
  expect(cotWarning([cp, end])).toBe(true);
  expect(cotWarning([cp, { ...end, cutoffDurationSeconds: null }])).toBe(false);
  expect(cotWarning([{ ...cp, isMandatory: false }, end])).toBe(false);
  expect(cotWarning([cp, { ...end, cutoffDurationSeconds: 3601 }])).toBe(false);
});
