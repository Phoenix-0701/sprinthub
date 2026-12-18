import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { transact, absent } from '../registrations/transactions.js';
import { authorizeRace } from './access.js';
import { Broadcast, InboxQuery } from './dto.js';

async function recipients(tx: Tx, raceId: string, d: Broadcast) {
  const ids = d.targetIds ?? [],
    scope = d.phamVi;
  if (scope === 'ALL' || scope === 'PERSONNEL') {
    if (ids.length)
      throw new BadRequestException('Phạm vi này không cần targetIds.');
  } else {
    if (!ids.length)
      throw new BadRequestException('Cần chọn ít nhất một đối tượng.');
    const count =
      scope === 'BY_DISTANCE'
        ? await tx.raceDistance.count({ where: { raceId, id: { in: ids } } })
        : scope === 'BY_WAVE'
          ? await tx.startWave.count({
              where: { distance: { raceId }, id: { in: ids } },
            })
          : await tx.ageGroup.count({
              where: { distance: { raceId }, id: { in: ids } },
            });
    if (count !== ids.length)
      throw new BadRequestException('Có đối tượng nằm ngoài giải.');
  }
  if (scope === 'PERSONNEL')
    return (
      await tx.staffAssignment.findMany({
        where: { raceId, permissionStatus: 'ACTIVE' },
        select: { staffId: true },
      })
    ).map((s) => s.staffId);
  const rows = await tx.registrationEntry.findMany({
    where: {
      distanceId: scope === 'BY_DISTANCE' ? { in: ids } : undefined,
      registrationOrder: {
        raceId,
        approvalStatus: { notIn: ['CANCELED', 'REJECTED'] },
        waveId: scope === 'BY_WAVE' ? { in: ids } : undefined,
        ageGroupIdSnapshot: scope === 'BY_AGE_GROUP' ? { in: ids } : undefined,
      },
    },
    select: { runnerId: true },
    distinct: ['runnerId'],
  });
  return rows.map((r) => r.runnerId);
}
export type AnnouncementPayload = {
  channel: 'RACE_ANNOUNCEMENT';
  raceId: string;
  userIds: string[];
  title: string;
  message: string;
};
export async function deliverAnnouncement(
  tx: Tx,
  id: string,
  p: AnnouncementPayload,
) {
  for (let i = 0; i < p.userIds.length; i += 500) {
    const notes = p.userIds.slice(i, i + 500).map((userId) => ({
      id: randomUUID(),
      raceId: p.raceId,
      userId,
      title: p.title,
      message: p.message,
      eventKey: 'ANNOUNCE:' + id,
    }));
    await tx.raceNotification.createMany({ data: notes });
    await tx.outboxJob.createMany({
      data: notes.map((n) => ({
        type: 'SEND_NOTIFICATION',
        deduplicationKey: 'announcement-mail:' + n.id,
        maxAttempts: 4,
        payload: { channel: 'ANNOUNCEMENT_EMAIL', notificationId: n.id },
      })),
    });
  }
}
export async function queueAnnouncement(tx: Tx, race: string, d: Broadcast) {
  const userIds = await recipients(tx, race, d);
  if (!userIds.length)
    return { jobId: null, soNguoiNhan: 0, trangThai: 'NO_RECIPIENTS' };
  const payload: AnnouncementPayload = {
    channel: 'RACE_ANNOUNCEMENT',
    raceId: race,
    userIds,
    title: d.tieuDe.trim(),
    message: d.noiDung.trim(),
  };
  const job = await tx.outboxJob.create({
    data: {
      type: 'SEND_NOTIFICATION',
      deduplicationKey: 'announcement:' + randomUUID(),
      payload,
    },
    select: { id: true },
  });
  return { jobId: job.id, soNguoiNhan: userIds.length, trangThai: 'QUEUED' };
}
@Injectable()
export class NotificationsService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  send(user: string, race: string, d: Broadcast) {
    return transact(this.db, async (tx) => {
      await authorizeRace(tx, race, user);
      return queueAnnouncement(tx, race, d);
    });
  }
  // C4: lịch sử thông báo BTC đã gửi cho giải.
  async history(user: string, race: string) {
    await authorizeRace(this.db, race, user);
    const rows = await this.db.$queryRaw<
      {
        event_key: string;
        title: string | null;
        message: string;
        sent_at: Date;
        recipients: bigint;
        read: bigint;
      }[]
    >`SELECT event_key, max(title) AS title, max(message) AS message, min(created_at) AS sent_at,
        count(*) AS recipients, count(read_at) AS read
      FROM race_notifications WHERE race_id=${race} AND event_key LIKE 'ANNOUNCE:%'
      GROUP BY event_key ORDER BY min(created_at) DESC LIMIT 100`;
    return {
      items: rows.map((r) => ({
        maThongBao: r.event_key.slice('ANNOUNCE:'.length),
        tieuDe: r.title,
        noiDung: r.message,
        guiLuc: r.sent_at,
        soNguoiNhan: Number(r.recipients),
        soDaDoc: Number(r.read),
      })),
    };
  }
  inbox(userId: string, q: InboxQuery) {
    const where = {
      userId,
      readAt: q.unreadOnly === 'true' ? null : undefined,
    };
    return this.db.$transaction(
      async (tx) => {
        const items = await tx.raceNotification.findMany({
          where,
          select: {
            id: true,
            raceId: true,
            title: true,
            message: true,
            createdAt: true,
            readAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (q.page - 1) * q.limit,
          take: q.limit,
        });
        return {
          items,
          total: await tx.raceNotification.count({ where }),
          unreadCount: await tx.raceNotification.count({
            where: { userId, readAt: null },
          }),
          page: q.page,
          limit: q.limit,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  read(userId: string, id: string) {
    return transact(this.db, async (tx) => {
      await tx.raceNotification.updateMany({
        where: { id, userId, readAt: null },
        data: { readAt: new Date() },
      });
      return (
        (await tx.raceNotification.findFirst({
          where: { id, userId },
          select: { id: true, readAt: true },
        })) ?? absent()
      );
    });
  }
  async readAll(userId: string) {
    const { count } = await this.db.raceNotification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updatedCount: count };
  }
}
