import { databaseNow } from '../prisma/database-time.js';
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
import { freeOrderEvidence } from '../registrations/settlement.js';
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
  // One regular delivery after at most three consecutive priority claims.
  private priorityStreak = 0;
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
      .$executeRaw`UPDATE outbox_jobs SET status='DEAD_LETTER', locked_by=NULL, lease_token=NULL, lease_expires_at=NULL, last_error='LEASE_EXHAUSTED', updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      WHERE type='SEND_NOTIFICATION' AND payload->>'channel' IN ('AUTH_EMAIL','RACE_CANCEL_EMAIL','REGISTRATION_PAID_EMAIL','ORDER_DECISION_EMAIL','KIT_HANDOVER_EMAIL','RESULT_EMAIL','ANNOUNCEMENT_EMAIL','RACE_ANNOUNCEMENT') AND status='PROCESSING' AND lease_expires_at<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AND attempts>=max_attempts`;
    const preferRegular = this.priorityStreak >= 3;
    // Use the deadlines of the underlying tokens, including queued messages
    // from earlier versions. A stale token must not jump ahead of a live one.
    const jobs = await this.prisma.$queryRaw<Job[]>`
      UPDATE outbox_jobs AS claimed SET status='PROCESSING', attempts=claimed.attempts+1,
        locked_by='auth-mail-worker', lease_token=${lease}::uuid,
        lease_expires_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')+interval '60 seconds', updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      WHERE claimed.id=(
        SELECT j.id FROM outbox_jobs j
        LEFT JOIN auth_tokens t ON j.payload->>'channel'='AUTH_EMAIL'
          AND t.id=j.payload->>'tokenId' AND t.consumed_at IS NULL
          AND t.revoked_at IS NULL AND t.expires_at>(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        LEFT JOIN staff_invitations i ON j.payload->>'channel'='AUTH_EMAIL'
          AND i.id=j.payload->>'tokenId' AND i.status='PENDING' AND i.expires_at>(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        WHERE j.type='SEND_NOTIFICATION'
          AND j.payload->>'channel' IN ('AUTH_EMAIL','RACE_CANCEL_EMAIL','REGISTRATION_PAID_EMAIL','ORDER_DECISION_EMAIL','KIT_HANDOVER_EMAIL','RESULT_EMAIL','ANNOUNCEMENT_EMAIL','RACE_ANNOUNCEMENT')
          AND j.attempts<j.max_attempts
          AND ((j.status='PENDING' AND j.available_at<=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) OR (j.status='PROCESSING' AND j.lease_expires_at<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')))
        ORDER BY CASE WHEN ${preferRegular} AND j.payload->>'channel'<>'AUTH_EMAIL' THEN 0 ELSE 1 END,
          COALESCE(t.expires_at, i.expires_at) ASC NULLS LAST, j.created_at, j.id
        FOR UPDATE OF j SKIP LOCKED LIMIT 1)
      RETURNING claimed.id,claimed.payload,claimed.attempts,claimed.max_attempts`;
    const job = jobs[0];
    if (!job) {
      this.priorityStreak = 0;
      return;
    }
    this.priorityStreak =
      job.payload &&
      typeof job.payload === 'object' &&
      !Array.isArray(job.payload) &&
      job.payload.channel === 'AUTH_EMAIL'
        ? Math.min(3, this.priorityStreak + 1)
        : 0;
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
              completedAt: await databaseNow(tx),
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
        // Cả đơn miễn phí lẫn đơn đã thu tiền đều dùng PAID và chung hàng đợi.
        const free = await this.prisma.registrationOrder.findFirst({
          where: { id: payload.orderId, ...freeOrderEvidence },
          select: { id: true },
        });
        const label =
          'Đơn đăng ký ' +
          entry.distance.name +
          ' tại ' +
          entry.distance.race.name;
        await this.mail.deliver(
          job.id,
          entry.runner.user.email,
          free
            ? 'Sprinthub – Xác nhận đăng ký miễn phí'
            : 'Sprinthub – Xác nhận đăng ký và thanh toán',
          label +
            (free
              ? ' đã được ghi nhận miễn phí. Bạn không cần chuyển khoản. BTC sẽ xét duyệt đăng ký.'
              : ' đã ghi nhận thanh toán. BTC sẽ xét duyệt đăng ký.'),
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
        const now = await databaseNow(this.prisma);
        if (
          mail.purpose === 'STAFF_INVITE'
            ? !invitation ||
              invitation.status !== 'PENDING' ||
              invitation.expiresAt <= now ||
              invitation.email !== mail.to ||
              invitation.tokenHash !== tokenHash(mail.token) ||
              invitation.race.status === 'CANCELED'
            : !token ||
              token.revokedAt ||
              token.consumedAt ||
              token.expiresAt <= now ||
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
          completedAt: await databaseNow(this.prisma),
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
          availableAt: new Date(
            +(await databaseNow(this.prisma)) +
              30_000 * 2 ** (job.attempts - 1),
          ),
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
