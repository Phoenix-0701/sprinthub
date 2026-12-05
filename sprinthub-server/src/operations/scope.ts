import type { Prisma } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { owner } from '../configuration/scope.js';
import { absent, conflict, locked } from '../registrations/transactions.js';

export async function kitAccess(tx: Tx, user: string, raceId: string) {
  const [race] = await tx.$queryRaw<
    { organizer_id: string; status: string }[]
  >`SELECT organizer_id,status FROM races WHERE id=${raceId} FOR SHARE`;
  if (!race) return absent();
  if (race.organizer_id !== user) {
    const rows = await tx.$queryRaw<
      { staff_id: string }[]
    >`SELECT a.staff_id FROM staff_assignments a JOIN race_staff s ON s.id=a.staff_id WHERE a.race_id=${raceId} AND a.staff_id=${user} AND a.permission_status='ACTIVE' AND a.duty_type='KIT_COUNTER' AND s.title='FIELD_STAFF' FOR SHARE OF a,s`;
    if (!rows.length) return absent();
  }
  return race;
}
export async function scopedOrder(
  tx: Tx,
  user: string,
  id: string,
  kit = false,
) {
  const row = await tx.registrationOrder.findUnique({
    where: { id },
    select: { raceId: true },
  });
  if (!row) return absent();
  if (kit) await kitAccess(tx, user, row.raceId);
  else await owner(tx, user, row.raceId);
  const context = await locked(tx, id);
  if (context.order.raceId !== row.raceId) return absent();
  if (kit && context.distance.timingCanceledAt)
    conflict('DISTANCE_CANCELED', 'Cự ly đã hủy.');
  return context;
}
export async function waitingWave(
  tx: Tx,
  id: string | null,
  distanceId: string,
) {
  if (!id)
    conflict('WAVE_REQUIRED', 'Cần gán wave để xác nhận chưa xuất phát.');
  const [wave] = await tx.$queryRaw<
    { distance_id: string; status: string; gun_start_time: Date | null }[]
  >`SELECT distance_id,status,gun_start_time FROM start_waves WHERE id=${id} FOR SHARE`;
  if (!wave || wave.distance_id !== distanceId)
    conflict('WAVE_DISTANCE_MISMATCH', 'Wave phải thuộc cùng cự ly.');
  if (wave.gun_start_time || !['SCHEDULED', 'READY'].includes(wave.status))
    conflict('WAVE_NOT_WAITING', 'Wave không còn chờ xuất phát.');
}
export async function audit(
  tx: Tx,
  user: string,
  id: string,
  action: string,
  beforeData: Prisma.InputJsonObject,
  afterData: Prisma.InputJsonObject,
  reason?: string,
) {
  await tx.auditLog.create({
    data: {
      actorUserId: user,
      entityId: id,
      entityType: 'REGISTRATION_ORDER',
      action,
      beforeData,
      afterData,
      reason,
    },
  });
}
