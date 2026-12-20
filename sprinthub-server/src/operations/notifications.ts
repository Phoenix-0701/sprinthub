import type { Tx } from '../auth/auth.database.js';
/** Mã ngắn cho người đọc thông báo, thay cho UUID đầy đủ. */
export const shortId = (id: string) => id.slice(0, 8).toUpperCase();
export async function notify(
  tx: Tx,
  id: string,
  raceId: string,
  event: string,
  message: string,
) {
  const entry = await tx.registrationEntry.findUniqueOrThrow({
    where: { registrationId: id },
  });
  const note = await tx.raceNotification.create({
    data: {
      userId: entry.runnerId,
      raceId,
      eventKey: event + ':' + id,
      message,
    },
  });
  await tx.outboxJob.create({
    data: {
      type: 'SEND_NOTIFICATION',
      deduplicationKey: 'registration-notice:' + note.id,
      payload: {
        channel:
          event === 'KIT_HANDED_OVER'
            ? 'KIT_HANDOVER_EMAIL'
            : 'ORDER_DECISION_EMAIL',
        notificationId: note.id,
      },
    },
  });
}
