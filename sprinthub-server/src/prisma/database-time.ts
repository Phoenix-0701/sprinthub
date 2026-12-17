import type { Prisma } from '@prisma/client';

// Sample after acquiring locks. PostgreSQL now() would return the time the
// transaction began, even if another operation held the lock for several seconds.
export async function databaseNow(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
) {
  const [row] = await db.$queryRaw<
    { instant: Date }[]
  >`SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS instant`;
  return row.instant;
}

// Include the wait for the DB response in the estimate. During signing and
// commit this clock can advance without trusting the application wall clock.
export async function databaseClock(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
) {
  const started = performance.now();
  const instant = await databaseNow(db);
  return () =>
    new Date(instant.getTime() + Math.max(0, performance.now() - started));
}
