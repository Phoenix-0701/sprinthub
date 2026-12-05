import type { Checkpoint, Prisma } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { absent } from '../registrations/transactions.js';
import { visible } from '../races/races.service.js';
import { pace } from './pdf.js';
import { validPublicPassage } from '../timing/results.js';

const publicPoint = {
  id: true,
  name: true,
  sequenceOrder: true,
  checkpointType: true,
  cumulativeDistanceKm: true,
  isMandatory: true,
} satisfies Prisma.CheckpointSelect;
const orderedPoints = {
  select: publicPoint,
  orderBy: { sequenceOrder: 'asc' },
} satisfies Prisma.CheckpointFindManyArgs;
const runnerName = {
  select: { user: { select: { fullName: true } } },
} satisfies Prisma.RunnerDefaultArgs;
type Point = Pick<Checkpoint, keyof typeof publicPoint>;
type Passage = { at: Date; valid: boolean };

function progress(
  points: Point[],
  reads: Map<string, Passage>,
  gun: Date | null,
) {
  const mocQuaTram: {
    maTram: string;
    tenTram: string | null;
    thuTu: number;
    loaiTram: string;
    km: number;
    quaLuc: string;
  }[] = [];
  let missingRequired = false,
    choXacMinh = false;
  let start: Date | null = null,
    last: Date | null = null;
  for (const point of points) {
    const read = reads.get(point.id);
    const required =
      point.isMandatory ||
      point.checkpointType === 'START' ||
      point.checkpointType === 'FINISH';
    if (!read) {
      if (required) missingRequired = true;
      continue;
    }
    if (
      missingRequired ||
      !read.valid ||
      !gun ||
      read.at < gun ||
      (last && read.at <= last) ||
      (!start && point.checkpointType !== 'START')
    ) {
      choXacMinh = true;
      if (required) missingRequired = true;
      continue;
    }
    if (point.checkpointType === 'START') start = read.at;
    last = read.at;
    mocQuaTram.push({
      maTram: point.id,
      tenTram: point.name,
      thuTu: point.sequenceOrder,
      loaiTram: point.checkpointType,
      km: point.cumulativeDistanceKm.toNumber(),
      quaLuc: last.toISOString(),
    });
  }
  const km = mocQuaTram.at(-1)?.km ?? 0;
  const elapsed = start && last ? (+last - +start) / 1000 : null;
  return {
    mocQuaTram,
    daQuaKm: km,
    choXacMinh,
    chipTimeRoundedSec: elapsed === null ? null : Math.ceil(elapsed),
    gunTimeRoundedSec: last && gun ? Math.ceil((+last - +gun) / 1000) : null,
    pace: elapsed !== null && km > 0 ? pace(elapsed, km) : null,
  };
}

function snapshotReads(evidence: Prisma.JsonValue) {
  const reads = new Map<string, Passage>();
  if (
    !evidence ||
    typeof evidence !== 'object' ||
    Array.isArray(evidence) ||
    !Array.isArray(evidence.passages)
  )
    return reads;
  // Older snapshots identify ambiguity for the whole result, without naming the disputed checkpoint.
  const legacyValid =
    Array.isArray(evidence.flags) &&
    !evidence.flags.includes('AMBIGUOUS_PASSAGE');
  for (const row of evidence.passages) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      typeof row.checkpointId !== 'string' ||
      typeof row.timestamp !== 'string'
    )
      continue;
    const at = new Date(row.timestamp);
    if (Number.isFinite(+at))
      reads.set(row.checkpointId, {
        at,
        valid:
          typeof row.validForProgress === 'boolean'
            ? row.validForProgress
            : legacyValid,
      });
  }
  return reads;
}

export async function spectatorProgress(tx: Tx, raceId: string, bib: string) {
  const race = await tx.race.findFirst({
    where: { id: raceId, status: { in: visible } },
    select: { status: true, liveTrackingEnabled: true },
  });
  if (!race) return absent();
  // This query may reveal only a result the organizer has already published.
  const published = await tx.leaderboardEntry.findFirst({
    where: {
      registrationOrder: { raceId, bibNumber: bib },
      leaderboardVersion: { status: 'PUBLISHED', distance: { raceId } },
    },
    orderBy: { leaderboardVersion: { versionNumber: 'desc' } },
    select: {
      leaderboardVersion: {
        select: {
          id: true,
          versionNumber: true,
          publishedAt: true,
          distance: {
            select: {
              id: true,
              name: true,
              distanceKm: true,
              checkpoints: orderedPoints,
            },
          },
        },
      },
      registrationOrder: {
        select: {
          registrationEntry: {
            select: {
              runner: runnerName,
            },
          },
        },
      },
      athleteResult: {
        select: {
          competitionStatus: true,
          gunStartTimeSnapshot: true,
          timingEvidence: true,
          gunTimeSeconds: true,
          chipTimeSeconds: true,
          distanceKmSnapshot: true,
          genderRank: true,
          ageGroupRank: true,
          genderCategorySnapshot: true,
        },
      },
    },
  });
  if (published) {
    const {
      leaderboardVersion: v,
      athleteResult: r,
      registrationOrder: o,
    } = published;
    const d = v.distance;
    const km = r.distanceKmSnapshot?.toNumber() ?? d.distanceKm.toNumber();
    const params = new URLSearchParams({
      version: String(v.versionNumber),
      soBIB: bib,
      rankingType: 'OVERALL_GUN',
    });
    if (r.genderCategorySnapshot)
      params.set('gioiTinh', r.genderCategorySnapshot);
    const priorPublished =
      v.versionNumber > 1 &&
      (await tx.leaderboardVersion.findFirst({
        where: {
          distanceId: d.id,
          status: 'PUBLISHED',
          versionNumber: { lt: v.versionNumber },
        },
        select: { id: true },
      }));
    return {
      trangThai: priorPublished ? 'DA_CAP_NHAT' : 'CHINH_THUC',
      maGiai: raceId,
      maCuLy: d.id,
      cuLy: d.name,
      soBIB: bib,
      hoTen: o.registrationEntry?.runner.user.fullName,
      chieuDaiKm: km,
      ...progress(
        d.checkpoints,
        snapshotReads(r.timingEvidence),
        r.gunStartTimeSnapshot,
      ),
      ttThiDau: r.competitionStatus,
      gunTimeRoundedSec: r.gunTimeSeconds,
      chipTimeRoundedSec: r.chipTimeSeconds,
      pace:
        r.chipTimeSeconds !== null && km > 0
          ? pace(r.chipTimeSeconds, km)
          : null,
      hangGioiTinh: r.genderRank,
      hangNhomTuoi: r.ageGroupRank,
      version: {
        id: v.id,
        versionNumber: v.versionNumber,
        publishedAt: v.publishedAt,
      },
      ketQuaChinhThucUrl:
        '/api/v1/public/distances/' +
        encodeURIComponent(d.id) +
        '/leaderboard?' +
        params.toString(),
    };
  }
  if (
    !race.liveTrackingEnabled ||
    !['IN_PROGRESS', 'COMPLETED'].includes(race.status)
  )
    return {
      trangThai: 'CHUA_MO',
      message: 'Giải chưa mở theo dõi trực tiếp.',
    };
  const o = await tx.registrationOrder.findUnique({
    where: { raceId_bibNumber: { raceId, bibNumber: bib } },
    select: {
      approvalStatus: true,
      wave: { select: { gunStartTime: true, status: true } },
      chipAssignment: { select: { chipId: true } },
      registrationEntry: {
        select: {
          runner: runnerName,
          distance: {
            select: {
              id: true,
              name: true,
              distanceKm: true,
              timingCanceledAt: true,
              firstPublishedAt: true,
              checkpoints: orderedPoints,
            },
          },
        },
      },
    },
  });
  const entry = o?.registrationEntry;
  if (
    !entry ||
    o.approvalStatus !== 'APPROVED' ||
    entry.distance.timingCanceledAt ||
    entry.distance.firstPublishedAt ||
    o.wave?.status === 'CANCELED'
  )
    return absent();
  const d = entry.distance;
  const scans = o.chipAssignment
    ? await tx.checkpointScan.findMany({
        where: {
          chipId: o.chipAssignment.chipId,
          checkpoint: { distanceId: d.id },
        },
        select: {
          checkpointId: true,
          rawTimestamp: true,
          passageStatus: true,
          isAbnormal: true,
        },
      })
    : [];
  const reads = new Map(
    scans.map((s) => [
      s.checkpointId,
      {
        at: s.rawTimestamp,
        valid: validPublicPassage(s),
      },
    ]),
  );
  return {
    trangThai: 'TAM_THOI',
    maGiai: raceId,
    maCuLy: d.id,
    cuLy: d.name,
    chieuDaiKm: d.distanceKm.toNumber(),
    soBIB: bib,
    hoTen: entry.runner.user.fullName,
    ...progress(d.checkpoints, reads, o.wave?.gunStartTime ?? null),
  };
}
