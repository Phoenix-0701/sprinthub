import type { AthleteResult } from '@prisma/client';
import { publicPace, validSeconds } from './durations.js';

// Public ranking and race-scoped BIB lookup must agree, including legacy versions.
export function officialTimes(
  r: Pick<
    AthleteResult,
    | 'competitionStatus'
    | 'timingEvidence'
    | 'gunTimeSeconds'
    | 'chipTimeSeconds'
    | 'genderRank'
    | 'ageGroupRank'
  >,
  km: number,
) {
  const e = r.timingEvidence;
  const provisional = !!(
    e &&
    typeof e === 'object' &&
    !Array.isArray(e) &&
    (e.temporaryStart ||
      (Array.isArray(e.flags) && e.flags.includes('MISSING_START')))
  );
  const finished =
    r.competitionStatus === 'FINISHED' &&
    !provisional &&
    validSeconds(r.chipTimeSeconds) &&
    Number.isInteger(r.chipTimeSeconds) &&
    validSeconds(r.gunTimeSeconds) &&
    Number.isInteger(r.gunTimeSeconds);
  return {
    gunTimeRoundedSec: finished ? r.gunTimeSeconds : null,
    chipTimeRoundedSec: finished ? r.chipTimeSeconds : null,
    hangGioiTinh: finished ? r.genderRank : null,
    hangNhomTuoi: finished ? r.ageGroupRank : null,
    pace: finished ? publicPace(r.chipTimeSeconds, km) : null,
  };
}
