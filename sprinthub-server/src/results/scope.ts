import { ForbiddenException } from '@nestjs/common';
import type { Prisma, SpecialistPermissionCode as Right } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import {
  absent,
  conflict,
  lockDistance,
} from '../registrations/transactions.js';
export const viewRights: Right[] = [
  'VIEW_PROVISIONAL_RESULTS',
  'VERIFY_ANOMALIES',
];
export async function scope(
  tx: Tx,
  user: string,
  id: string,
  rights: Right[] = [],
) {
  const d = await lockDistance(tx, id);
  if (d.race.organizerId === user) return d;
  const a = await tx.staffAssignment.findFirst({
    where: {
      raceId: d.raceId,
      staffId: user,
      permissionStatus: 'ACTIVE',
      raceStaff: { title: 'TECHNICAL_SPECIALIST' },
    },
  });
  if (!a) return absent();
  if (!rights.some((x) => a.grantedRights.includes(x)))
    throw new ForbiddenException('Thiếu quyền chuyên môn cho thao tác này.');
  return d;
}
export async function boardScope(
  tx: Tx,
  user: string,
  id: string,
  rights: Right[] = [],
) {
  const ref = await tx.leaderboardVersion.findUnique({
    where: { id },
    select: { distanceId: true },
  });
  if (!ref) return absent();
  const distance = await scope(tx, user, ref.distanceId, rights);
  if (distance.currentLeaderboardVersionId !== id)
    conflict(
      'RESULT_BOARD_VERSION_CONFLICT',
      'Bảng không còn là phiên bản hiện hành.',
    );
  return {
    distance,
    board: await tx.leaderboardVersion.findUniqueOrThrow({ where: { id } }),
  };
}
export const json = (v: unknown): Prisma.InputJsonObject =>
  JSON.parse(
    JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)),
  ) as Prisma.InputJsonObject;
export function audit(
  tx: Tx,
  user: string,
  kind: string,
  id: string,
  action: string,
  before: unknown,
  after: unknown,
  reason?: string,
) {
  return tx.auditLog.create({
    data: {
      entityType: kind,
      entityId: id,
      actorUserId: user,
      action,
      reason,
      beforeData: json(before),
      afterData: json(after),
    },
  });
}
export async function currentEntry(tx: Tx, distance: string, reg: string) {
  const row = await tx.leaderboardEntry.findFirst({
    where: {
      registrationId: reg,
      leaderboardVersion: {
        distance: { id: distance },
        currentForDistance: { id: distance },
      },
    },
    include: {
      athleteResult: true,
      registrationOrder: {
        select: { waveId: true, bibNumber: true, chipAssignment: true },
      },
    },
  });
  if (!row) return absent();
  return row;
}
