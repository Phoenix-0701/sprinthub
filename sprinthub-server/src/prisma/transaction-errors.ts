import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// PostgreSQL has aborted the whole transaction. Never retry a unique constraint,
// an application error, or a connection failure with uncertain commit outcome.
export function retryTransaction(error: unknown, attempt: number): boolean {
  const transient =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.code === 'P2034' ||
        (error.code === 'P2010' &&
          ['40001', '40P01'].includes(String(error.meta?.code)))
      : error instanceof Prisma.PrismaClientUnknownRequestError &&
        /(?:code: "(?:40P01|40001)"|ERROR: deadlock detected\b|ERROR: could not serialize access due to\b)/.test(
          error.message,
        );
  if (!transient) return false;
  if (attempt < 2) return true;
  throw new ConflictException({
    code: 'CONCURRENT_UPDATE',
    message: 'Dữ liệu đang được cập nhật đồng thời. Vui lòng thử lại.',
  });
}
