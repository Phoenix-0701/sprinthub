import {
  Injectable,
  BadRequestException,
  Inject,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent } from '../registrations/transactions.js';
import { hasRight } from './access.js';
import { visible } from '../races/races.service.js';
import type { RankingQuery } from './dto.js';
import { pace } from './pdf.js';
import { spectatorProgress } from './spectator-progress.js';
@Injectable()
export class OptionalAccess implements CanActivate {
  constructor(@Inject(AccessTokenGuard) private guard: AccessTokenGuard) {}
  canActivate(ctx: ExecutionContext) {
    return (
      ctx.switchToHttp().getRequest<{ headers: { authorization?: string } }>()
        .headers.authorization === undefined || this.guard.canActivate(ctx)
    );
  }
}
@Injectable()
export class PublicResultsService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  versions(id: string, user?: string) {
    return this.db.$transaction(
      async (tx) => {
        const d = await tx.raceDistance.findUnique({
          where: { id },
          select: {
            race: { select: { id: true, organizerId: true, status: true } },
          },
        });
        if (!d) return absent();
        const internal =
          !!user &&
          (d.race.organizerId === user ||
            (await hasRight(tx, d.race.id, user, 'VIEW_PROVISIONAL_RESULTS')));
        if (!internal && !visible.includes(d.race.status)) return absent();
        const items = await tx.leaderboardVersion.findMany({
          where: { distanceId: id, status: internal ? undefined : 'PUBLISHED' },
          orderBy: { versionNumber: 'desc' },
          select: {
            id: true,
            versionNumber: true,
            status: true,
            publishedAt: true,
          },
        });
        return {
          items,
          defaultVersion:
            (internal ? items[0] : items.find((v) => v.status === 'PUBLISHED'))
              ?.versionNumber ?? null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  progress(id: string, q: RankingQuery) {
    if (
      !q.soBIB ||
      q.version !== undefined ||
      q.rankingType ||
      q.gioiTinh ||
      q.maNhomTuoi ||
      q.page !== 1 ||
      q.limit !== 20
    )
      throw new BadRequestException(
        'Tra cứu theo giải cần soBIB và không dùng bộ lọc bảng xếp hạng.',
      );
    const bib = q.soBIB;
    return this.db.$transaction((tx) => spectatorProgress(tx, id, bib), {
      isolationLevel: 'RepeatableRead',
    });
  }
  board(id: string, q: RankingQuery) {
    if (!q.rankingType || (!q.gioiTinh && !q.soBIB))
      throw new BadRequestException(
        'Chọn rankingType và giới tính phân hạng hoặc BIB.',
      );
    return this.db.$transaction(
      async (tx) => {
        const d = await tx.raceDistance.findFirst({
          where: { id, race: { status: { in: visible } } },
          select: { name: true },
        });
        if (!d) return absent();
        const board = await tx.leaderboardVersion.findFirst({
          where: {
            distanceId: id,
            status: 'PUBLISHED',
            versionNumber: q.version,
          },
          orderBy: { versionNumber: 'desc' },
          select: { id: true, versionNumber: true, publishedAt: true },
        });
        if (!board && q.version !== undefined) return absent();
        const paging = { page: q.page, limit: q.limit };
        if (!board) return { version: null, items: [], total: 0, ...paging };
        const byAge = q.rankingType === 'AGE_GROUP_CHIP';
        const where: Prisma.LeaderboardEntryWhereInput = {
          leaderboardVersionId: board.id,
          athleteResult: {
            genderCategorySnapshot: q.gioiTinh,
            ageGroupIdSnapshot: q.maNhomTuoi,
            competitionStatus: q.soBIB ? undefined : 'FINISHED',
          },
          registrationOrder: { bibNumber: q.soBIB },
        };
        const rows = await tx.leaderboardEntry.findMany({
          where,
          skip: (q.page - 1) * q.limit,
          take: q.limit,
          orderBy: [
            {
              athleteResult: byAge
                ? { chipTimeSeconds: 'asc' }
                : { gunTimeSeconds: 'asc' },
            },
            { registrationOrder: { bibNumber: 'asc' } },
            { registrationId: 'asc' },
          ],
          select: {
            registrationOrder: {
              select: {
                bibNumber: true,
                registrationEntry: {
                  select: {
                    runner: {
                      select: { user: { select: { fullName: true } } },
                    },
                  },
                },
              },
            },
            athleteResult: {
              select: {
                competitionStatus: true,
                gunTimeSeconds: true,
                chipTimeSeconds: true,
                genderRank: true,
                ageGroupRank: true,
                genderCategorySnapshot: true,
                ageGroupIdSnapshot: true,
                ageGroupLabelSnapshot: true,
                distanceKmSnapshot: true,
              },
            },
          },
        });
        const items = rows.map(
          ({ registrationOrder: o, athleteResult: r }) => ({
            soBIB: o.bibNumber,
            hoTen: o.registrationEntry?.runner.user.fullName,
            cuLy: d.name,
            gioiTinh: r.genderCategorySnapshot,
            maNhomTuoi: r.ageGroupIdSnapshot,
            nhomTuoi: r.ageGroupLabelSnapshot,
            ttThiDau: r.competitionStatus,
            gunTimeRoundedSec: r.gunTimeSeconds,
            chipTimeRoundedSec: r.chipTimeSeconds,
            hangGioiTinh: r.genderRank,
            hangNhomTuoi: r.ageGroupRank,
            hang: byAge ? r.ageGroupRank : r.genderRank,
            pace: pace(r.chipTimeSeconds, Number(r.distanceKmSnapshot)),
          }),
        );
        return {
          version: board,
          items,
          total: await tx.leaderboardEntry.count({ where }),
          ...paging,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
