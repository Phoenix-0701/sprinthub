export function validSeconds(seconds: number | null): seconds is number {
  return (
    seconds !== null &&
    Number.isFinite(seconds) &&
    seconds >= 0 &&
    seconds <= Number.MAX_SAFE_INTEGER
  );
}

export function publicPace(seconds: number | null, km: number) {
  if (!validSeconds(seconds) || !Number.isFinite(km) || km <= 0) return null;
  const p = Math.round(seconds / km);
  if (!Number.isSafeInteger(p)) return null;
  return Math.floor(p / 60) + ':' + String(p % 60).padStart(2, '0') + ' /km';
}
