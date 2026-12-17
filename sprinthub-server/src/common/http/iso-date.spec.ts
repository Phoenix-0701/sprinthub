import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PublicQuery } from '../../races/race.dto.js';
import { ReadFields } from '../../timing/timing.dto.js';
import { filterDate, validDate } from './iso-date.js';

describe('P2-21 · calendar days and instants', () => {
  const fails = (date: unknown) =>
    validateSync(plainToInstance(PublicQuery, { fromDate: date })).some(
      (e) => e.property === 'fromDate',
    );
  it.each([
    '20260501',
    '2026-02-29',
    '2100-02-29',
    '2024-02-30',
    '0000-01-01',
    '2026-10-01T12:00:00',
    '2026-10-01T24:00:00Z',
    '2026-10-01T01:59:60Z',
    '2026-10-01T03:00:00+14:10',
    '2026-10-01T03:00:00+0700',
    '20260501T070000Z',
    '2026-W04-1',
    '2026-001',
    ' 2026-01-01',
    '',
  ])('rejects %s before Prisma', (input) => {
    expect(fails(input)).toBe(true);
    expect(() => filterDate(input)).toThrow();
  });
  it('uses UTC day boundaries and compares actual instants across offsets', () => {
    expect(fails(['2024-02-29'])).toBe(true);
    expect(fails('2024-02-29')).toBe(false);
    expect(filterDate('2024-02-29')?.toISOString()).toBe(
      '2024-02-29T00:00:00.000Z',
    );
    expect(filterDate('2024-02-29', true)?.toISOString()).toBe(
      '2024-02-29T23:59:59.999Z',
    );
    expect(
      filterDate('2024-02-29T00:10:00.555+07:00', true)?.toISOString(),
    ).toBe('2024-02-28T17:10:00.555Z');
    expect(validDate('2000-02-29', 'day')).toBe(true);
    expect(validDate('2024-02-29T23:00:00-02:00', 'day')).toBe(false);
    expect(validDate('2024-02-29', 'instant')).toBe(false);
    expect(validDate('2024-02-29T23:00:00-02:00', 'instant')).toBe(true);
  });
  it('keeps the same timestamp rules for offline reads', () => {
    const invalid = (timestampGoc: string) =>
      validateSync(plainToInstance(ReadFields, { timestampGoc })).some(
        (e) => e.property === 'timestampGoc',
      );
    expect(invalid('2026-01-01T00:00:00.110Z')).toBe(false);
    expect(invalid('2026-01-01T00:00:00')).toBe(true);
    expect(invalid('20260101T000000Z')).toBe(true);
  });
});
