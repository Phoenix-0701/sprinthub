import { retryTransaction } from '../prisma/transaction-errors.js';
import { courseFields } from '../configuration/readiness.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { Tx } from '../auth/auth.database.js';
import type { PrismaService } from '../prisma/prisma.service.js';
export function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}
export function absent(): never {
  throw new NotFoundException('Không tìm thấy dữ liệu trong phạm vi truy cập.');
}
export function hash(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}
export async function transact<T>(
  db: PrismaService,
  fn: (tx: Tx) => Promise<T>,
) {
  for (let i = 0; ; i++)
    try {
      return await db.$transaction(fn, {
        isolationLevel: 'ReadCommitted',
        timeout: 30000,
      });
    } catch (e) {
      if (retryTransaction(e, i)) continue;
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002')
          conflict('DUPLICATE_RECORD', 'Bản ghi đã tồn tại.');
      }
      throw e;
    }
}
export async function lockDistance(tx: Tx, id: string) {
  // Two statements keep PostgreSQL's join plan from locking the distance first.
  const [race] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT r.id FROM races r JOIN race_distances d ON d.race_id=r.id WHERE d.id=${id} FOR SHARE OF r`;
  if (!race) absent();
  const [distance] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM race_distances WHERE id=${id} AND race_id=${race.id} FOR UPDATE`;
  if (!distance) absent();
  return tx.raceDistance.findUniqueOrThrow({
    where: { id },
    include: {
      startWaves: courseFields.startWaves,
      checkpoints: courseFields.checkpoints,
      race: true,
      ageGroups: true,
    },
  });
}
export async function locked(tx: Tx, id: string, user?: string) {
  const entry = await tx.registrationEntry.findFirst({
    where: { registrationId: id, runnerId: user },
  });
  if (!entry) return absent();
  const distance = await lockDistance(tx, entry.distanceId);
  await tx.$queryRaw`SELECT id FROM registration_orders WHERE id=${id} FOR UPDATE`;
  const order = await tx.registrationOrder.findUniqueOrThrow({ where: { id } });
  return { order, distance };
}
export async function taken(tx: Tx, id: string, now: Date, except?: string) {
  return tx.registrationEntry.count({
    where: {
      distanceId: id,
      registrationId: except ? { not: except } : undefined,
      registrationOrder: {
        OR: [
          { reservationStatus: { in: ['CONFIRMED', 'LEGACY_UNVERIFIED'] } },
          { reservationStatus: 'HELD', paymentExpiresAt: { gt: now } },
        ],
      },
    },
  });
}
export async function once(
  tx: Tx,
  userId: string,
  path: string,
  key: string | undefined,
  payload: object,
  fn: () => Promise<Prisma.InputJsonObject>,
  responseStatus = 201,
) {
  if (
    !key ||
    !/^([a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})$/i.test(
      key,
    )
  )
    throw new BadRequestException('Idempotency-Key phải là UUID v4.');
  await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
  const scope = { userId, method: 'POST', path, key },
    where = { userId_method_path_key: scope },
    now = new Date();
  const digest = hash(
    JSON.stringify(payload, (_key, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          )
        : value,
    ),
  );
  const prev = await tx.idempotencyRecord.findUnique({ where });
  if (prev && prev.expiresAt > now) {
    if (prev.requestHash !== digest)
      conflict('IDEMPOTENCY_KEY_CONFLICT', 'Khóa đã dùng với nội dung khác.');
    if (prev.status === 'COMPLETED') return prev.responseBody;
    conflict('REQUEST_IN_PROGRESS', 'Yêu cầu đang được xử lý.');
  }
  if (prev) await tx.idempotencyRecord.delete({ where });
  const result = await fn();
  await tx.idempotencyRecord.create({
    data: {
      ...scope,
      requestHash: digest,
      leaseToken: randomUUID(),
      createdAt: now,
      expiresAt: new Date(+now + 86400000),
      leaseExpiresAt: new Date(+now + 30000),
      responseBody: result,
      responseStatus,
      status: 'COMPLETED',
    },
  });
  return result;
}
export async function paidMail(tx: Tx, orderId: string) {
  await tx.outboxJob.create({
    data: {
      deduplicationKey: 'paid-registration:' + orderId,
      type: 'SEND_NOTIFICATION',
      payload: { channel: 'REGISTRATION_PAID_EMAIL', orderId },
    },
  });
}
