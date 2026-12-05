import { ForbiddenException } from '@nestjs/common';
import type { Tx } from '../auth/auth.database.js';
import type { SpecialistPermissionCode } from '@prisma/client';
import { absent } from '../registrations/transactions.js';
export async function hasRight(
  tx: Tx,
  raceId: string,
  user: string,
  right: SpecialistPermissionCode,
) {
  return !!(await tx.staffAssignment.findFirst({
    where: {
      raceId,
      staffId: user,
      permissionStatus: 'ACTIVE',
      raceStaff: { title: 'TECHNICAL_SPECIALIST' },
      grantedRights: { has: right },
    },
    select: { staffId: true },
  }));
}
export async function authorizeRace(
  tx: Tx,
  raceId: string,
  user: string,
  right?: SpecialistPermissionCode,
) {
  const race = await tx.race.findUnique({
    where: { id: raceId },
    select: { id: true, name: true, organizerId: true },
  });
  if (!race) return absent();
  if (
    race.organizerId !== user &&
    !(right && (await hasRight(tx, raceId, user, right)))
  )
    throw new ForbiddenException(
      'Bạn chưa có quyền thực hiện thao tác này trong giải.',
    );
  return race;
}
