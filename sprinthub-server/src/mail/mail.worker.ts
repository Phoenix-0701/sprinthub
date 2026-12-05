import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Environment } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  deliverAnnouncement,
  type AnnouncementPayload,
} from '../reporting/notifications.service.js';
import { transact } from '../registrations/transactions.js';
import { isEmail } from 'class-validator';
import { MailService } from './mail.service.js';
import { normalizeEmail } from '../auth/auth.errors.js';
import { tokenHash } from '../auth/token.service.js';

type Job = {
  id: string;
  payload: Prisma.JsonValue;
  attempts: number;
  max_attempts: number;
};
@Injectable()
export class MailWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private lastWarning = 0;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}
  onApplicationBootstrap() {
    if (!this.config.get('MAIL_WORKER_ENABLED', { infer: true })) return;
    this.timer = setInterval(() => {
      if (this.pending) return;
      this.pending = this.runOnce()
        .catch(() => {
          if (Date.now() - this.lastWarning > 30_000) {
            this.logger.warn(
              'Mail worker unavailable; check migrations and database.',
            );
            this.lastWarning = Date.now();
          }
        })
        .finally(() => {
          this.pending = undefined;
        });
    }, 2000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }
  async runOnce() {
    const lease = randomUUID();
    await this.prisma
      .$executeRaw`UPDATE outbox_jobs SET status='DEAD_LETTER', locked_by=NULL, lease_token=NULL, lease_expires_at=NULL, last_error='LEASE_EXHAUSTED', updated_at=now()
      WHERE type='SEND_NOTIFICATION' AND payload->>'channel' IN ('AUTH_EMAIL','RACE_CANCEL_EMAIL','REGISTRATION_PAID_EMAIL','ORDER_DECISION_EMAIL','KIT_HANDOVER_EMAIL','RESULT_EMAIL','ANNOUNCEMENT_EMAIL','RACE_ANNOUNCEMENT') AND status='PROCESSING' AND lease_expires_at<now() AND attempts>=max_attempts`;
    const jobs = await this.prisma.$queryRaw<
      Job[]
    >`UPDATE outbox_jobs SET status='PROCESSING', attempts=attempts+1, locked_by='auth-mail-worker', lease_token=${lease}::uuid, lease_expires_at=now()+interval '60 seconds', updated_at=now()
      WHERE id=(SELECT id FROM outbox_jobs WHERE type='SEND_NOTIFICATION' AND payload->>'channel' IN ('AUTH_EMAIL','RACE_CANCEL_EMAIL','REGISTRATION_PAID_EMAIL','ORDER_DECISION_EMAIL','KIT_HANDOVER_EMAIL','RESULT_EMAIL','ANNOUNCEMENT_EMAIL','RACE_ANNOUNCEMENT') AND attempts<max_attempts
        AND ((status='PENDING' AND available_at<=now()) OR (status='PROCESSING' AND lease_expires_at<now()))
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id,payload,attempts,max_attempts`;
    const job = jobs[0];
    if (!job) return;
    const where = {
      id: job.id,
      leaseToken: lease,
      status: 'PROCESSING' as const,
    };
    try {
      const payload = job.payload;
      if (
        payload &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        payload.channel === 'RACE_ANNOUNCEMENT'
      ) {
        await transact(this.prisma, async (tx) => {
          const locked = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM outbox_jobs WHERE id=${job.id} AND lease_token=${lease}::uuid FOR UPDATE`;
          if (!locked.length) return;
          await deliverAnnouncement(tx, job.id, payload as AnnouncementPayload);
          await tx.outboxJob.updateMany({
            where,
            data: {
              status: 'COMPLETED',
              completedAt: new Date(),
              lockedBy: null,
              leaseToken: null,
              leaseExpiresAt: null,
              lastError: null,
            },
          });
        });
        return;
      }
      if (
        payload &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        (payload.channel === 'RACE_CANCEL_EMAIL' ||
          payload.channel === 'ORDER_DECISION_EMAIL' ||
          payload.channel === 'KIT_HANDOVER_EMAIL' ||
          payload.channel === 'RESULT_EMAIL' ||
          payload.channel === 'ANNOUNCEMENT_EMAIL') &&
        typeof payload.notificationId === 'string'
      ) {
        const note = await this.prisma.raceNotification.findUniqueOrThrow({
          where: { id: payload.notificationId },
          include: { user: { select: { email: true } } },
        });
        if (
          payload.channel === 'ANNOUNCEMENT_EMAIL' &&
          !isEmail(note.user.email)
        ) {
          await this.prisma.outboxJob.updateMany({
            where,
            data: {
              status: 'DEAD_LETTER',
              lastError: 'INVALID_RECIPIENT',
              lockedBy: null,
              leaseToken: null,
              leaseExpiresAt: null,
            },
          });
          return;
        }
        await this.mail.deliver(
          job.id,
          note.user.email,
          payload.channel === 'ANNOUNCEMENT_EMAIL'
            ? (note.title ?? 'Sprinthub – Thông báo giải')
            : payload.channel === 'RESULT_EMAIL'
              ? 'Sprinthub – Thông báo kết quả giải chạy'
              : payload.channel === 'RACE_CANCEL_EMAIL'
                ? 'Sprinthub – Thông báo hủy giải'
                : payload.channel === 'KIT_HANDOVER_EMAIL'
                  ? 'Sprinthub – Đã nhận race-kit'
                  : 'Sprinthub – Kết quả xét duyệt đăng ký',
          note.message,
        );
      } else if (
        payload &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        payload.channel === 'REGISTRATION_PAID_EMAIL' &&
        typeof payload.orderId === 'string'
      ) {
        const entry = await this.prisma.registrationEntry.findUniqueOrThrow({
          where: { registrationId: payload.orderId },
          include: {
            runner: { select: { user: { select: { email: true } } } },
            distance: {
              select: { name: true, race: { select: { name: true } } },
            },
          },
        });
        await this.mail.deliver(
          job.id,
          entry.runner.user.email,
          'Sprinthub – Xác nhận đăng ký và thanh toán',
          'Đơn ' +
            entry.registrationId +
            ' cho ' +
            entry.distance.name +
            ' tại ' +
            entry.distance.race.name +
            ' đã ghi nhận thanh toán. BTC sẽ xét duyệt đăng ký.',
        );
      } else {
        const mail = this.mail.decrypt(job.payload);
        const invitation =
          mail.purpose === 'STAFF_INVITE'
            ? await this.prisma.staffInvitation.findUnique({
                where: { id: mail.tokenId },
                include: { race: { select: { status: true } } },
              })
            : null;
        const token =
          mail.purpose === 'STAFF_INVITE'
            ? null
            : await this.prisma.authToken.findUnique({
                where: { id: mail.tokenId },
                include: {
                  user: { select: { email: true, accountStatus: true } },
                },
              });
        if (
          mail.purpose === 'STAFF_INVITE'
            ? !invitation ||
              invitation.status !== 'PENDING' ||
              invitation.expiresAt <= new Date() ||
              invitation.email !== mail.to ||
              invitation.tokenHash !== tokenHash(mail.token) ||
              invitation.race.status === 'CANCELED'
            : !token ||
              token.revokedAt ||
              token.consumedAt ||
              token.expiresAt <= new Date() ||
              token.tokenHash !== tokenHash(mail.token) ||
              token.purpose !== mail.purpose ||
              token.email !== mail.to ||
              normalizeEmail(token.user.email) !== mail.to ||
              ['LOCKED', 'INACTIVE'].includes(token.user.accountStatus)
        ) {
          await this.prisma.outboxJob.updateMany({
            where,
            data: {
              status: 'CANCELED',
              lockedBy: null,
              leaseToken: null,
              leaseExpiresAt: null,
              lastError: 'TOKEN_NO_LONGER_VALID',
            },
          });
          return;
        }
        await this.mail.send(job.id, mail);
      }
      await this.prisma.outboxJob.updateMany({
        where,
        data: {
          status: 'COMPLETED',
          lockedBy: null,
          leaseToken: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
          lastError: null,
        },
      });
    } catch {
      // Never persist provider response, recipient or token in logs/errors.
      await this.prisma.outboxJob.updateMany({
        where,
        data: {
          status: job.attempts >= job.max_attempts ? 'DEAD_LETTER' : 'PENDING',
          lockedBy: null,
          leaseToken: null,
          leaseExpiresAt: null,
          availableAt: new Date(Date.now() + 30_000 * 2 ** (job.attempts - 1)),
          lastError: 'MAIL_DELIVERY_FAILED',
        },
      });
      this.logger.warn({
        jobId: job.id,
        message: 'Mail delivery failed; queued retry or dead letter.',
      });
    }
  }
}
