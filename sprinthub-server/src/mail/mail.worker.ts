import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Environment } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
      WHERE type='SEND_NOTIFICATION' AND payload->>'channel'='AUTH_EMAIL' AND status='PROCESSING' AND lease_expires_at<now() AND attempts>=max_attempts`;
    const jobs = await this.prisma.$queryRaw<
      Job[]
    >`UPDATE outbox_jobs SET status='PROCESSING', attempts=attempts+1, locked_by='auth-mail-worker', lease_token=${lease}::uuid, lease_expires_at=now()+interval '60 seconds', updated_at=now()
      WHERE id=(SELECT id FROM outbox_jobs WHERE type='SEND_NOTIFICATION' AND payload->>'channel'='AUTH_EMAIL' AND attempts<max_attempts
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
      const mail = this.mail.decrypt(job.payload);
      const token = await this.prisma.authToken.findUnique({
        where: { id: mail.tokenId },
        include: { user: { select: { email: true, accountStatus: true } } },
      });
      if (
        !token ||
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
