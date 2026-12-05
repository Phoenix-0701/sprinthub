import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  GoneException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResultWorker } from '../results/result-worker.js';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  lockDistance,
  transact,
  conflict,
  absent,
} from '../registrations/transactions.js';
import { authorizeRace } from './access.js';
import { background, layout, certificatePdf, example } from './pdf.js';
import type { Upload } from '../registrations/files.js';
import type { Tx } from '../auth/auth.database.js';
const templateSelect = { layout: true, background: true };
const certMeta = {
  id: true,
  athleteResultId: true,
  issuedAt: true,
  validityStatus: true,
  replacedByCertificateId: true,
};
const link = (id: string) =>
  '/api/v1/runner/results/' + encodeURIComponent(id) + '/certificate';
async function batchScope(tx: Tx, user: string, id: string) {
  const d = await lockDistance(tx, id);
  await authorizeRace(tx, d.raceId, user);
  return d;
}
@Injectable()
export class CertificatesService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(ConfigService) private config: ConfigService,
    @Inject(ResultWorker) private worker: ResultWorker,
  ) {}
  async save(user: string, raceId: string, raw: string, file?: Upload) {
    await authorizeRace(this.db, raceId, user);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('layoutConfigJson phải là JSON hợp lệ.');
    }
    const data = {
      layout: layout(parsed),
      background: new Uint8Array(background(file)),
    };
    try {
      await certificatePdf(
        this.config.get('RESULT_CERT_FONT_PATH'),
        example,
        data,
      );
    } catch (e) {
      if (e instanceof Error && e.message === 'CERT_FONT_REQUIRED') throw e;
      throw new BadRequestException('Không thể kết xuất ảnh hoặc bố cục này.');
    }
    return this.db.certificateTemplate.upsert({
      where: { raceId },
      create: { raceId, ...data },
      update: data,
      select: { raceId: true, layout: true, updatedAt: true },
    });
  }
  async preview(user: string, raceId: string) {
    await authorizeRace(this.db, raceId, user);
    const template = await this.db.certificateTemplate.findUnique({
      where: { raceId },
      select: templateSelect,
    });
    if (!template) return absent();
    return certificatePdf(
      this.config.get('RESULT_CERT_FONT_PATH'),
      example,
      template,
    );
  }
  generate(user: string, id: string) {
    return transact(this.db, async (tx) => {
      const d = await batchScope(tx, user, id);
      const v =
        d.currentLeaderboardVersionId &&
        (await tx.leaderboardVersion.findUnique({
          where: { id: d.currentLeaderboardVersionId },
          select: { id: true, status: true },
        }));
      if (!v || !['FINAL', 'PUBLISHED'].includes(v.status))
        return conflict(
          'CERT_BOARD_NOT_SEALED',
          'Cần chốt bảng trước khi tạo chứng nhận.',
        );
      const template = await tx.certificateTemplate.findUnique({
        where: { raceId: d.raceId },
        select: templateSelect,
      });
      if (!template)
        return conflict(
          'CERT_TEMPLATE_REQUIRED',
          'Giải chưa có mẫu chứng nhận.',
        );
      const batch = await tx.certificateBatch.upsert({
        where: { versionId: v.id },
        create: {
          versionId: v.id,
          background: template.background,
          layout: template.layout as Prisma.InputJsonObject,
        },
        update: {},
        select: { id: true },
      });
      const eligible = await tx.leaderboardEntry.findMany({
        where: {
          leaderboardVersionId: v.id,
          athleteResult: { competitionStatus: 'FINISHED', eCertificate: null },
        },
        select: { athleteResultId: true, registrationId: true },
      });
      if (eligible.length)
        await tx.outboxJob.createMany({
          skipDuplicates: true,
          data: eligible.map((e) => ({
            type: 'GENERATE_CERT_PDF',
            deduplicationKey: 'result-cert:' + e.athleteResultId,
            athleteResultId: e.athleteResultId,
            leaderboardVersionId: v.id,
            payload: { registrationId: e.registrationId },
          })),
        });
      await tx.outboxJob.updateMany({
        where: {
          type: 'GENERATE_CERT_PDF',
          leaderboardVersionId: v.id,
          status: 'DEAD_LETTER',
          athleteResultId: { in: eligible.map((e) => e.athleteResultId) },
        },
        data: {
          status: 'PENDING',
          availableAt: new Date(),
          attempts: 0,
          lastError: null,
        },
      });
      return { batchJobId: batch.id, maPhienBan: v.id };
    });
  }
  status(user: string, id: string) {
    return this.db.$transaction(
      async (tx) => {
        const d = await tx.raceDistance.findUnique({
          where: { id },
          select: { raceId: true, currentLeaderboardVersionId: true },
        });
        if (!d) return absent();
        await authorizeRace(tx, d.raceId, user);
        const v = d.currentLeaderboardVersionId;
        const batch = v
          ? await tx.certificateBatch.findUnique({
              where: { versionId: v },
              select: { id: true },
            })
          : null;
        const eligible = {
          leaderboardVersionId: v ?? '',
          athleteResult: { competitionStatus: 'FINISHED' as const },
        };
        const totalEligibleFinishers = await tx.leaderboardEntry.count({
          where: eligible,
        });
        const generatedActiveCount = await tx.eCertificate.count({
          where: {
            validityStatus: 'VALID',
            athleteResult: { leaderboardEntry: eligible },
          },
        });
        const jobs = v
          ? await tx.outboxJob.groupBy({
              by: ['status'],
              where: { leaderboardVersionId: v, type: 'GENERATE_CERT_PDF' },
              _count: true,
            })
          : [];
        const count = (s: string) =>
          jobs.find((j) => j.status === s)?._count ?? 0;
        const queuedCount = count('PENDING') + count('PROCESSING'),
          failedCount = count('DEAD_LETTER');
        const status = queuedCount
          ? 'IN_PROGRESS'
          : failedCount
            ? 'FAILED'
            : (!!batch || generatedActiveCount > 0) &&
                generatedActiveCount === totalEligibleFinishers
              ? 'COMPLETED'
              : 'NOT_STARTED';
        return {
          batchJobId: batch?.id ?? null,
          maPhienBan: v,
          totalEligibleFinishers,
          generatedActiveCount,
          queuedCount,
          failedCount,
          failedResults: failedCount
            ? await tx.outboxJob.findMany({
                where: {
                  type: 'GENERATE_CERT_PDF',
                  leaderboardVersionId: v,
                  status: 'DEAD_LETTER',
                },
                select: { athleteResultId: true, lastError: true },
              })
            : [],
          status,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  private async issueMissing(user: string, id: string) {
    const entry = await this.db.leaderboardEntry.findFirst({
      where: {
        athleteResultId: id,
        athleteResult: { competitionStatus: 'FINISHED', eCertificate: null },
        registrationOrder: { registrationEntry: { runnerId: user } },
        leaderboardVersion: {
          status: 'PUBLISHED',
          currentForDistance: { isNot: null },
        },
      },
      select: {
        registrationId: true,
        leaderboardVersionId: true,
        leaderboardVersion: { select: { distanceId: true } },
      },
    });
    if (!entry) return;
    const job = await transact(this.db, async (tx) => {
      const d = await lockDistance(tx, entry.leaderboardVersion.distanceId);
      if (
        d.currentLeaderboardVersionId !== entry.leaderboardVersionId ||
        (await tx.eCertificate.count({ where: { athleteResultId: id } }))
      )
        return;
      const deduplicationKey = 'result-cert:' + id;
      const existing = await tx.outboxJob.findUnique({
        where: { deduplicationKey },
        select: { id: true },
      });
      if (existing) return existing;
      if (
        !(await tx.certificateTemplate.count({ where: { raceId: d.raceId } }))
      )
        return conflict(
          'CERT_TEMPLATE_REQUIRED',
          'Giải chưa có mẫu chứng nhận.',
        );
      return tx.outboxJob.create({
        data: {
          type: 'GENERATE_CERT_PDF',
          deduplicationKey,
          athleteResultId: id,
          leaderboardVersionId: entry.leaderboardVersionId,
          payload: { registrationId: entry.registrationId },
        },
        select: { id: true },
      });
    });
    if (job) await this.worker.runOnce(job.id);
  }
  async runner(user: string, id: string, download: boolean) {
    await this.issueMissing(user, id);
    const view = await this.db.$transaction(
      async (tx) => {
        const entry = await tx.leaderboardEntry.findFirst({
          where: {
            athleteResultId: id,
            leaderboardVersion: { status: 'PUBLISHED' },
            registrationOrder: { registrationEntry: { runnerId: user } },
          },
          select: {
            registrationId: true,
            athleteResult: { select: { eCertificate: { select: certMeta } } },
          },
        });
        if (!entry) return absent();
        const latest = await tx.leaderboardEntry.findFirstOrThrow({
          where: {
            registrationId: entry.registrationId,
            leaderboardVersion: { status: 'PUBLISHED' },
          },
          orderBy: { leaderboardVersion: { versionNumber: 'desc' } },
          select: {
            athleteResultId: true,
            athleteResult: { select: { competitionStatus: true } },
          },
        });
        const available = await tx.eCertificate.findFirst({
          where: {
            validityStatus: 'VALID',
            athleteResult: {
              leaderboardEntry: {
                registrationId: entry.registrationId,
                leaderboardVersion: { status: 'PUBLISHED' },
              },
            },
          },
          orderBy: {
            athleteResult: {
              leaderboardEntry: {
                leaderboardVersion: { versionNumber: 'desc' },
              },
            },
          },
          select: certMeta,
        });
        const requested = entry.athleteResult.eCertificate;
        if (requested?.validityStatus === 'REVOKED') {
          if (latest.athleteResult.competitionStatus !== 'FINISHED')
            throw new GoneException({
              code: 'CERTIFICATE_REVOKED_NOT_ELIGIBLE',
              message: 'Chứng nhận đã thu hồi vì VĐV không còn đủ điều kiện.',
              replacedByCertificateId: null,
            });
          return {
            metadata: {
              validityStatus: 'INVALIDATED',
              message: available
                ? 'Chứng nhận đã được thay thế.'
                : 'Đang chờ cấp chứng nhận mới.',
              replacedByCertificateId: available?.id ?? null,
              replacementUrl: link(
                available?.athleteResultId ?? latest.athleteResultId,
              ),
            },
          };
        }
        const cert = requested;
        if (!cert) {
          if (
            id === latest.athleteResultId &&
            latest.athleteResult.competitionStatus === 'FINISHED'
          )
            throw new ServiceUnavailableException(
              'Chứng nhận đang chờ tạo. Vui lòng thử lại.',
            );
          return absent();
        }
        if (!download)
          return {
            metadata: {
              id: cert.id,
              validityStatus: 'ACTIVE',
              issuedAt: cert.issuedAt,
              downloadUrl: link(cert.athleteResultId) + '?download=true',
            },
          };
        const file = await tx.eCertificate.findUniqueOrThrow({
          where: { id: cert.id },
          select: { pdfContent: true, pdfFileUrl: true },
        });
        return { file };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    if (!view.file) return view.metadata;
    if (view.file.pdfContent) return Buffer.from(view.file.pdfContent);
    const origin = this.config.get<string>('SUPABASE_URL'),
      key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY'),
      bucket = this.config.get<string>('RESULT_CERT_BUCKET'),
      stored = view.file.pdfFileUrl;
    const prefix = 'storage://' + bucket + '/';
    if (
      !origin?.startsWith('https://') ||
      !key ||
      !bucket ||
      !stored?.startsWith(prefix)
    )
      throw new ServiceUnavailableException();
    const object = stored.slice(prefix.length);
    if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.pdf$/.test(object))
      throw new ServiceUnavailableException();
    try {
      const url = new URL(
        '/storage/v1/object/authenticated/' +
          encodeURIComponent(bucket) +
          '/' +
          object,
        origin,
      );
      const resp = await fetch(url, {
        headers: { apikey: key, Authorization: 'Bearer ' + key },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) throw Error();
      return Buffer.from(await resp.arrayBuffer());
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
