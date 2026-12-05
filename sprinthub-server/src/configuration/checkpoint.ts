export function cutoffMinutes(seconds: number | null) {
  return seconds === null ? null : seconds / 60;
}
