import { BadRequestException } from '@nestjs/common';
import { ValidateBy } from 'class-validator';

type Format = 'day' | 'instant' | 'filter';
const day = /^\d{4}-\d{2}-\d{2}$/;
const instant =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/i;

export function validDate(value: unknown, format: Format): value is string {
  if (typeof value !== 'string' || value.startsWith('0000-')) return false;
  if (!(
    (format !== 'instant' && day.test(value)) ||
    (format !== 'day' && instant.test(value))
  ))
    return false;
  // JS normalizes e.g. Feb 30 to March. Validate the local calendar day
  // before applying its UTC offset, which may legitimately cross midnight.
  const localDay = value.slice(0, 10);
  const midnight = new Date(localDay + 'T00:00:00Z');
  if (
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== localDay
  )
    return false;
  const year = new Date(value).getUTCFullYear();
  return year >= 1 && year <= 9999;
}

export function IsSupportedDate(format: Format) {
  const message = {
    day: 'Cần ngày hợp lệ dạng YYYY-MM-DD.',
    instant:
      'Cần ngày giờ ISO có Z hoặc độ lệch múi giờ, ví dụ 2026-05-01T06:00:00+07:00.',
    filter: 'Cần ngày YYYY-MM-DD hoặc ngày giờ ISO có múi giờ.',
  };
  return ValidateBy({
    name: 'isSupportedDate',
    validator: {
      validate: (value: unknown) => validDate(value, format),
      defaultMessage: (args) => args?.property + ' — ' + message[format],
    },
  });
}

export function filterDate(value: string | undefined, end = false) {
  if (value === undefined) return undefined;
  if (!validDate(value, 'filter'))
    throw new BadRequestException('Ngày lọc giải không hợp lệ.');
  if (value.length !== 10) return new Date(value);
  return new Date(value + (end ? 'T23:59:59.999Z' : 'T00:00:00.000Z'));
}
