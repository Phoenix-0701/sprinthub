import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { retryTransaction } from './transaction-errors.js';

describe('transaction retry', () => {
  const known = (code: string, sql?: string) =>
    new Prisma.PrismaClientKnownRequestError('db', {
      code,
      clientVersion: 'test',
      meta: { code: sql },
    });
  const unknown = (message: string) =>
    new Prisma.PrismaClientUnknownRequestError(message, {
      clientVersion: 'test',
    });
  it('limits retries to confirmed transaction aborts', () => {
    for (const error of [
      known('P2034'),
      known('P2010', '40001'),
      known('P2010', '40P01'),
      unknown('PostgresError { code: "40P01" }'),
    ]) {
      expect(retryTransaction(error, 0)).toBe(true);
      expect(retryTransaction(error, 1)).toBe(true);
      expect(() => retryTransaction(error, 2)).toThrow(ConflictException);
    }
    for (const error of [
      known('P2002'),
      known('P2010', '23505'),
      known('P2010'),
      unknown('connection lost'),
      new Error('ERROR: deadlock detected'),
    ]) {
      expect(retryTransaction(error, 0)).toBe(false);
    }
  });
});
