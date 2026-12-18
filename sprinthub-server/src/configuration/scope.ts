import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type RaceStatus } from '@prisma/client';
import { authTransaction, type Tx } from '../auth/auth.database.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export function missing(): never {
  throw new NotFoundException(
    'Không tìm thấy đối tượng thuộc giải bạn quản lý.',
  );
}
export async function owner(
  tx: Tx,
  user: string,
  id: string,
  lockConfig = false,
) {
  const rows = await tx.$queryRaw<
    { status: RaceStatus }[]
  >`SELECT status FROM races WHERE id=${id} AND organizer_id=${user} FOR UPDATE`;
  if (!rows[0]) return missing();
  if (
    lockConfig &&
    ['IN_PROGRESS', 'COMPLETED', 'CANCELED'].includes(rows[0].status)
  )
    throw new ConflictException({
      code: 'RACE_CONFIG_LOCKED',
      message: 'Giải đã khóa cấu hình.',
    });
  return rows[0];
}
export async function write<T>(db: PrismaService, fn: (tx: Tx) => Promise<T>) {
  try {
    // All configuration writers take owner() first. Reads after waiting must
    // include entries committed by holders of the shared race lock.
    return await authTransaction(db, fn, 'ReadCommitted');
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2002', 'P2003', 'P2014', 'P2034'].includes(e.code)
    )
      throw new ConflictException(
        'Dữ liệu trùng, đang được tham chiếu hoặc vừa thay đổi. Hãy tải lại.',
      );
    throw e;
  }
}
