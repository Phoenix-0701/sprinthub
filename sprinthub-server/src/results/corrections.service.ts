import { lockUserRow } from '../auth/auth.database.js';
import { pinTemplate } from '../reporting/certificate-template.js';
import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AthleteResult, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  once,
  transact,
  conflict,
  absent,
} from '../registrations/transactions.js';
import { audit, json, scope } from './scope.js';
import { parseChange, type Correction } from './inputs.js';
import { applyChange } from './changes.js';
import { checkClassification } from '../registrations/classification.js';
import { checkRoster, completeResults, queueNews } from './boards.service.js';
function printable(r: AthleteResult) {
  return [
    r.competitionStatus,
    r.gunTimeMs,
    r.chipTimeMs,
    r.genderRank,
    r.ageGroupRank,
    r.genderCategorySnapshot,
    r.ageGroupIdSnapshot,
    r.ageGroupLabelSnapshot,
    r.waveIdSnapshot,
    r.gunStartTimeSnapshot?.getTime(),
    r.distanceKmSnapshot?.toString(),
  ];
}
@Injectable()
export class CorrectionsService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  correct(user: string, id: string, key: string | undefined, d: Correction) {
    const c = parseChange(d.thayDoi);
    return transact(this.db, async (tx) => {
      // Check current permissions even when once() can replay an old response.
      await lockUserRow(tx, user);
      const distance = await scope(tx, user, id);
      return once(
        tx,
        user,
        '/organizer/distances/' + id + '/corrections',
        key,
        d,
        async () => {
          const previous = await tx.leaderboardVersion.findFirst({
            where: { distanceId: id },
            orderBy: { versionNumber: 'desc' },
          });
          if (previous?.versionNumber !== d.expectedVersion)
            conflict(
              'RESULT_BOARD_VERSION_CONFLICT',
              'Phiên bản đã thay đổi, cần đọc lại trước khi hiệu chỉnh.',
            );
          if (previous.status !== 'FINAL' && previous.status !== 'PUBLISHED')
            conflict(
              'RESULT_BOARD_NOT_SEALED',
              'Hiệu chỉnh phiên bản dành cho bảng đã chốt.',
            );
          if (d.maKhieuNai) {
            const complaint = await tx.complaintOrder.findFirst({
              where: {
                id: d.maKhieuNai,
                complaintResolution: {
                  athleteResult: {
                    leaderboardEntry: {
                      leaderboardVersion: { distanceId: id },
                    },
                  },
                },
              },
            });
            if (!complaint) return absent();
            if (
              complaint.resolutionStatus === 'PENDING_CORRECTION' &&
              complaint.reviewedVersion !== previous.versionNumber
            )
              conflict(
                'DISPUTE_VERSION_CONFLICT',
                'Bảng đã thay đổi. Cần xét lại đề xuất tại API-76 trên phiên bản hiện hành.',
              );
            if (
              complaint.resolutionStatus !== 'PENDING_CORRECTION' ||
              !isDeepStrictEqual(complaint.proposedChange, json(c))
            )
              conflict(
                'DISPUTE_PROPOSAL_MISMATCH',
                'Đơn phải đang chờ hiệu chỉnh đúng nội dung đã đề xuất.',
              );
          }
          await checkClassification(tx, id);
          await checkRoster(tx, previous.id, id);
          const before = await tx.leaderboardEntry.findMany({
            where: { leaderboardVersionId: previous.id },
            include: {
              athleteResult: true,
              registrationOrder: {
                select: { registrationEntry: { select: { runnerId: true } } },
              },
            },
          });
          const next = await tx.leaderboardVersion.create({
            data: {
              distanceId: id,
              versionNumber: previous.versionNumber + 1,
              previousVersionId: previous.id,
              createdByUserId: user,
              correctionAction: c.action,
              correctionReason: d.lyDoHieuChinh,
              correctionPayload: json(c),
            },
          });
          const links: Prisma.LeaderboardEntryCreateManyInput[] = [];
          const rows: Prisma.AthleteResultCreateManyInput[] = before.map(
            (e) => {
              const {
                id: _old,
                updatedAt: _time,
                timingEvidence,
                ...copy
              } = e.athleteResult;
              const resultId = randomUUID();
              links.push({
                registrationId: e.registrationId,
                athleteResultId: resultId,
                leaderboardVersionId: next.id,
              });
              return {
                ...copy,
                id: resultId,
                timingEvidence: timingEvidence
                  ? json(timingEvidence)
                  : undefined,
              };
            },
          );
          if (rows.length) {
            await tx.athleteResult.createMany({ data: rows });
            await tx.leaderboardEntry.createMany({ data: links });
          }
          const doiChieuStart = await applyChange(
            tx,
            id,
            next.id,
            user,
            c,
            d.lyDoHieuChinh,
          );
          await completeResults(tx, next.id);
          await tx.leaderboardVersion.update({
            where: { id: next.id },
            data: { status: 'VERIFIED' },
          });
          await tx.leaderboardVersion.update({
            where: { id: next.id },
            data: {
              status: 'FINAL',
              isForceFinalized: previous.isForceFinalized,
              finalizeReason: previous.finalizeReason,
            },
          });
          if (previous.status === 'PUBLISHED')
            await tx.leaderboardVersion.update({
              where: { id: next.id },
              data: { status: 'PUBLISHED' },
            });
          const after = await tx.leaderboardEntry.findMany({
            where: { leaderboardVersionId: next.id },
            include: { athleteResult: true },
          });
          const prior = new Map(before.map((e) => [e.registrationId, e]));
          if (after.length !== prior.size)
            conflict(
              'RESULT_ROSTER_MISMATCH',
              'Hiệu chỉnh không được thay đổi danh sách thi đấu.',
            );
          const priorEntry = (registrationId: string) =>
            prior.get(registrationId) ??
            conflict(
              'RESULT_ROSTER_MISMATCH',
              'Đơn không có trong phiên bản trước.',
            );
          const affected = after.filter((e) => {
            const old = priorEntry(e.registrationId).athleteResult,
              latest = e.athleteResult;
            return (
              !isDeepStrictEqual(printable(old), printable(latest)) ||
              !isDeepStrictEqual(old.timingEvidence, latest.timingEvidence)
            );
          });
          const registrations = affected
            .filter(
              (e) =>
                !isDeepStrictEqual(
                  printable(priorEntry(e.registrationId).athleteResult),
                  printable(e.athleteResult),
                ),
            )
            .map((e) => e.registrationId);
          const revoked = await tx.eCertificate.findMany({
            where: {
              validityStatus: 'VALID',
              athleteResult: {
                leaderboardEntry: { registrationId: { in: registrations } },
              },
            },
            select: { id: true },
          });
          await tx.eCertificate.updateMany({
            where: { id: { in: revoked.map((x) => x.id) } },
            data: {
              validityStatus: 'REVOKED',
              revokedAt: new Date(),
              revocationReason: d.lyDoHieuChinh,
            },
          });
          const unfinishedJobs = await tx.outboxJob.findMany({
            where: {
              leaderboardVersionId: previous.id,
              type: 'GENERATE_CERT_PDF',
              status: { in: ['PENDING', 'PROCESSING', 'DEAD_LETTER'] },
            },
            select: { athleteResultId: true },
          });
          const inFlight = new Set(
              unfinishedJobs.map((j) => j.athleteResultId),
            ),
            changed = new Set(registrations);
          const candidates = after.filter(
            (e) =>
              e.athleteResult.competitionStatus === 'FINISHED' &&
              (changed.has(e.registrationId) ||
                inFlight.has(priorEntry(e.registrationId).athleteResultId)),
          );
          const certificateTemplateRequired =
            candidates.length > 0 &&
            !(await pinTemplate(tx, next.id, distance.raceId));
          const jobs = certificateTemplateRequired ? [] : candidates;
          if (jobs.length)
            await tx.outboxJob.createMany({
              data: jobs.map((e) => ({
                type: 'GENERATE_CERT_PDF',
                deduplicationKey: 'result-cert:' + e.athleteResultId,
                leaderboardVersionId: next.id,
                athleteResultId: e.athleteResultId,
                payload: { registrationId: e.registrationId },
              })),
            });
          const users = affected.flatMap((e) => {
            const runner = prior.get(e.registrationId)?.registrationOrder
              .registrationEntry?.runnerId;
            return runner ? [runner] : [];
          });
          await queueNews(
            tx,
            next.id,
            distance.raceId,
            users,
            'Kết quả cự ly ' +
              distance.name +
              ' đã hiệu chỉnh sang phiên bản ' +
              next.versionNumber +
              '.',
            'RESULT_CORRECTED',
          );
          if (d.maKhieuNai) {
            await tx.complaintOrder.update({
              where: { id: d.maKhieuNai },
              data: { resolutionStatus: 'ACCEPTED', resolvedAt: new Date() },
            });
            await audit(
              tx,
              user,
              'COMPLAINT',
              d.maKhieuNai,
              'APPLY_CORRECTION',
              { status: 'PENDING_CORRECTION' },
              { status: 'ACCEPTED', versionId: next.id },
              d.lyDoHieuChinh,
            );
          }
          const response = {
            maCuLy: id,
            ...(doiChieuStart ? { doiChieuStart } : {}),
            previousVersion: previous.versionNumber,
            newVersion: next.versionNumber,
            maPhienBanMoi: next.id,
            ttBang: previous.status,
            firstPublishedAt: distance.firstPublishedAt?.toISOString() ?? null,
            disputeWindowReopened: false,
            affectedRunnersCount: affected.length,
            invalidatedCertificateIds: revoked.map((v) => v.id),
            postProcessStatus: 'QUEUED_IN_OUTBOX',
            certificateJobCount: jobs.length,
            certificateTemplateRequired,
          };
          await audit(
            tx,
            user,
            'LEADERBOARD_VERSION',
            next.id,
            'CORRECTION',
            { previousVersionId: previous.id },
            { ...response, thayDoi: c },
            d.lyDoHieuChinh,
          );
          return response;
        },
      );
    });
  }
}
