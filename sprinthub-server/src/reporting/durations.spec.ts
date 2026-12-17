import { elapsed, pace } from './pdf.js';
import { publicPace } from './durations.js';
import { officialTimes } from './official-times.js';

describe('P2-21 · public result and certificate formatting', () => {
  const finisher = {
    competitionStatus: 'FINISHED' as const,
    timingEvidence: null,
    gunTimeSeconds: 1200,
    chipTimeSeconds: 1100,
    genderRank: 2,
    ageGroupRank: 1,
  };
  it.each([null, -1, NaN, Infinity, -Infinity, Number.MAX_VALUE])(
    'never prints %s as a racing time',
    (value) => {
      expect(elapsed(value)).toBe('—');
      expect(pace(value, 5)).toBe('—');
      for (const field of ['gunTimeSeconds', 'chipTimeSeconds']) {
        expect(officialTimes({ ...finisher, [field]: value }, 5)).toEqual({
          gunTimeRoundedSec: null,
          chipTimeRoundedSec: null,
          pace: null,
          hangGioiTinh: null,
          hangNhomTuoi: null,
        });
      }
    },
  );
  it.each([0, -1, NaN, Infinity, -Infinity, Number.MIN_VALUE])(
    'rejects invalid speed calculations for %s km',
    (km) => {
      expect(pace(1234, km)).toBe('—');
      expect(publicPace(1234, km)).toBeNull();
      expect(officialTimes(finisher, km)).toMatchObject({
        pace: null,
        gunTimeRoundedSec: 1200,
        chipTimeRoundedSec: 1100,
      });
    },
  );
  it('preserves valid results, rounding and zero', () => {
    expect(elapsed(0)).toBe('00:00:00');
    expect(elapsed(3599.5)).toBe('01:00:00');
    expect(pace(1799, 5)).toBe('6:00 /km');
    expect(officialTimes(finisher, 5)).toMatchObject({
      pace: '3:40 /km',
      hangGioiTinh: 2,
      hangNhomTuoi: 1,
    });
  });
});
