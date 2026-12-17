// RR relative dates encode a day counter, not a Gregorian month.
export function validDeviceDate(date) {
  if (/^0000-00-\d{2}$/.test(date)) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000'))
    return false;
  const d = new Date(date + 'T00:00:00.000Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === date;
}
