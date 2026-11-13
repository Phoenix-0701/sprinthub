import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthIdentity } from './token.service.js';
import { authError } from './auth.errors.js';

export type Tx = Prisma.TransactionClient;
export async function authTransaction<T>(
  prisma: PrismaService,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: 'Serializable',
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' &&
        attempt < 2
      )
        continue;
      throw error;
    }
  }
}
export async function lockUser(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
  return tx.user.findUniqueOrThrow({ where: { id } });
}
export async function assertSession(tx: Tx, identity: AuthIdentity) {
  const user = await lockUser(tx, identity.userId);
  const session = await tx.authSession.findUnique({
    where: { id: identity.sessionId },
  });
  if (
    !session ||
    session.userId !== user.id ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    user.accountStatus !== 'ACTIVE' ||
    !user.emailVerifiedAt
  )
    return authError(
      401,
      'SESSION_INVALID',
      'Phiên đăng nhập không còn hiệu lực.',
    );
  return user;
}
export async function findEmail(tx: Pick<Tx, '$queryRaw'>, email: string) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM users WHERE lower(btrim(email)) = ${email} LIMIT 1`;
  return rows[0]?.id;
}
