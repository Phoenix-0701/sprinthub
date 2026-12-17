import { databaseNow } from '../prisma/database-time.js';
import {
  pinTemplate,
  activeForRegistration,
} from '../reporting/certificate-template.js';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type OutboxJob } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { certificatePdf, elapsed, pace } from '../reporting/pdf.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { expireDisputes } from './disputes.service.js';
import { lockDistance, transact } from '../registrations/transactions.js';
import type { Tx } from '../auth/auth.database.js';
@Injectable()
export class ResultWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private logger = new Logger(ResultWorker.name);
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(ConfigService) private config: ConfigService,
  ) {}
  onApplicationBootstrap() {
    if (!this.config.get('MAIL_WORKER_ENABLED')) return;
    this.timer = setInterval(() => {
      if (!this.running)
        this.running = this.runOnce()
          .catch(() => this.logger.warn('Result worker unavailable'))
          .finally(() => {
            this.running = undefined;
          });
    }, 2500);
    this.timer.unref();
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }
  private async certificate(job: OutboxJob) {
    const e = await this.db.leaderboardEntry.findUniqueOrThrow({
      where: { athleteResultId: job.athleteResultId! },
      include: {
        athleteResult: true,
        leaderboardVersion: {
          include: { distance: { include: { race: true } } },
        },
        registrationOrder: {
          include: {
            registrationEntry: {
              include: {
                runner: { include: { user: { select: { fullName: true } } } },
              },
            },
          },
        },
      },
    });
    const v = e.leaderboardVersion,
      r = e.athleteResult;
    if (
      v.distance.currentLeaderboardVersionId !== v.id ||
      r.competitionStatus !== 'FINISHED'
    )
      return null;
    const template = await transact(this.db, async (tx) => {
      const d = await lockDistance(tx, v.distanceId);
      if (
        d.currentLeaderboardVersionId !== v.id ||
        (await tx.registrationOrder.count({
          where: { id: e.registrationId, ...activeForRegistration },
        }))
      )
        return null;
      const batch = await pinTemplate(tx, v.id, d.raceId);
      if (!batch) return null;
      return tx.certificateBatch.findUniqueOrThrow({
        where: { id: batch.id },
        select: { background: true, layout: true },
      });
    });
    if (!template) return null;
    const bytes = await certificatePdf(
      this.config.get('RESULT_CERT_FONT_PATH'),
      {
        fullName: e.registrationOrder.registrationEntry!.runner.user.fullName,
        bib: e.registrationOrder.bibNumber ?? '—',
        raceName: v.distance.race.name,
        eventDate:
          v.distance.race.eventDate?.toLocaleDateString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
          }) ?? '—',
        distance: v.distance.name,
        gunTime: elapsed(r.gunTimeSeconds),
        chipTime: elapsed(r.chipTimeSeconds),
        pace: pace(r.chipTimeSeconds, Number(r.distanceKmSnapshot)),
        genderRank: String(r.genderRank ?? '—'),
        ageGroupRank: String(r.ageGroupRank ?? '—'),
        version: 'v' + v.versionNumber,
      },
      template,
    );
    const bucket = this.config.get<string>('RESULT_CERT_BUCKET');
    if (!bucket)
      return {
        distanceId: v.distanceId,
        url: 'db:result-certificate/' + r.id,
        bytes: new Uint8Array(bytes),
      };
    const origin = this.config.get<string>('SUPABASE_URL'),
      key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    if (!origin || !key || !origin.startsWith('https://'))
      throw Error('CERT_STORAGE_CONFIG');
    const object =
      encodeURIComponent(v.id) + '/' + encodeURIComponent(r.id) + '.pdf';
    const resp = await fetch(
      new URL(
        '/storage/v1/object/' + encodeURIComponent(bucket) + '/' + object,
        origin,
      ),
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          apikey: key,
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/pdf',
          'x-upsert': 'true',
        },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!resp.ok) throw Error('CERT_STORAGE_UPLOAD');
    return {
      distanceId: v.distanceId,
      url: 'storage://' + bucket + '/' + object,
      bytes: undefined,
    };
  }
  private async notify(tx: Tx, job: OutboxJob) {
    const payload = job.payload as {
      raceId: string;
      userIds: string[];
      message: string;
      event: string;
    };
    const notes = payload.userIds.map((userId) => ({
      id: randomUUID(),
      userId,
      raceId: payload.raceId,
      eventKey: payload.event + ':' + job.leaderboardVersionId,
      message: payload.message,
    }));
    if (!notes.length) return;
    await tx.raceNotification.createMany({ data: notes });
    await tx.outboxJob.createMany({
      data: notes.map((n) => ({
        type: 'SEND_NOTIFICATION',
        deduplicationKey: 'result-mail:' + n.id,
        payload: { channel: 'RESULT_EMAIL', notificationId: n.id },
      })),
    });
  }
  async runOnce(certificateJobId?: string) {
    if (!certificateJobId) await expireDisputes(this.db);
    const types = certificateJobId
      ? Prisma.sql`type='GENERATE_CERT_PDF' AND id=${certificateJobId}`
      : Prisma.sql`type IN ('GENERATE_CERT_PDF','SEND_AFFECTED_NOTIFICATIONS')`;
    await this.db
      .$executeRaw`UPDATE outbox_jobs SET status='DEAD_LETTER',locked_by=NULL,lease_token=NULL,lease_expires_at=NULL,last_error='LEASE_EXHAUSTED',updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') WHERE ${types} AND status='PROCESSING' AND lease_expires_at<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AND attempts>=max_attempts`;
    const lease = randomUUID();
    const [claim] = await this.db.$queryRaw<
      { id: string }[]
    >`UPDATE outbox_jobs SET status='PROCESSING',attempts=attempts+1,locked_by='result-worker',lease_token=${lease}::uuid,lease_expires_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')+interval '90 seconds',updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') WHERE id=(SELECT id FROM outbox_jobs WHERE ${types} AND attempts<max_attempts AND ((status='PENDING' AND available_at<=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) OR (status='PROCESSING' AND lease_expires_at<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`;
    if (!claim) return;
    const job = await this.db.outboxJob.findUniqueOrThrow({
        where: { id: claim.id },
      }),
      leaseWhere = {
        id: claim.id,
        leaseToken: lease,
        status: 'PROCESSING' as const,
      },
      release = { lockedBy: null, leaseToken: null, leaseExpiresAt: null };
    try {
      const cert =
        job.type === 'GENERATE_CERT_PDF' ? await this.certificate(job) : null;
      await transact(this.db, async (tx) => {
        const locked = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM outbox_jobs WHERE id=${job.id} AND lease_token=${lease}::uuid FOR UPDATE`;
        if (!locked.length) return;
        let canceled = false;
        if (job.type === 'SEND_AFFECTED_NOTIFICATIONS')
          await this.notify(tx, job);
        else if (!cert) canceled = true;
        else {
          const d = await lockDistance(tx, cert.distanceId);
          if (d.currentLeaderboardVersionId !== job.leaderboardVersionId)
            canceled = true;
          else {
            const id = job.athleteResultId!,
              saved = await tx.eCertificate.upsert({
                where: { athleteResultId: id },
                create: {
                  athleteResultId: id,
                  pdfFileUrl: cert.url,
                  pdfContent: cert.bytes,
                },
                update: {},
              });
            const reg = (
              await tx.leaderboardEntry.findUniqueOrThrow({
                where: { athleteResultId: id },
              })
            ).registrationId;
            const prev = await tx.eCertificate.findFirst({
              where: {
                validityStatus: 'REVOKED',
                replacedByCertificateId: null,
                athleteResult: { leaderboardEntry: { registrationId: reg } },
              },
              orderBy: {
                athleteResult: {
                  leaderboardEntry: {
                    leaderboardVersion: { versionNumber: 'desc' },
                  },
                },
              },
            });
            if (prev)
              await tx.eCertificate.update({
                where: { id: prev.id },
                data: { replacedByCertificateId: saved.id },
              });
          }
        }
        await tx.outboxJob.updateMany({
          where: leaseWhere,
          data: {
            ...release,
            status: canceled ? 'CANCELED' : 'COMPLETED',
            completedAt: await databaseNow(tx),
          },
        });
      });
    } catch {
      await this.db.outboxJob.updateMany({
        where: leaseWhere,
        data: {
          ...release,
          status: job.attempts >= job.maxAttempts ? 'DEAD_LETTER' : 'PENDING',
          lastError: 'RESULT_POST_PROCESS_FAILED',
          availableAt: new Date(
            +(await databaseNow(this.db)) + 30000 * 2 ** (job.attempts - 1),
          ),
        },
      });
    }
  }
}
