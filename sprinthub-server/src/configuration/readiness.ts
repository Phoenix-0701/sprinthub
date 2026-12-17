import { ConflictException } from '@nestjs/common';
import type { Tx } from '../auth/auth.database.js';
type Group = { genderCategory: string | null; minAge: number; maxAge: number };
type Course = {
  minAge: number | null;
  ageGroups: Group[];
  checkpoints: { checkpointType: string }[];
  startWaves: { status: string; gunStartTime: Date | null }[];
};
export const courseFields = {
  minAge: true,
  ageGroups: { select: { genderCategory: true, minAge: true, maxAge: true } },
  checkpoints: { select: { checkpointType: true } },
  startWaves: { select: { status: true, gunStartTime: true } },
} as const;
export function courseIssue(
  d: Course,
  waiting = true,
  previous: Pick<Group, 'genderCategory'>[] = [],
) {
  if (
    !['START', 'FINISH'].every((t) =>
      d.checkpoints.some((c) => c.checkpointType === t),
    )
  )
    return 'trạm START/FINISH';
  if (
    !d.startWaves.some((w) =>
      waiting
        ? !w.gunStartTime && ['SCHEDULED', 'READY'].includes(w.status)
        : w.status !== 'CANCELED',
    )
  )
    return 'wave';
  if (!d.ageGroups.length) return 'nhóm tuổi';
  const categories = new Set(
    [...d.ageGroups, ...previous].flatMap((g) =>
      g.genderCategory ? [g.genderCategory] : ['MALE', 'FEMALE'],
    ),
  );
  for (const gender of categories) {
    const groups = d.ageGroups
      .filter((g) => !g.genderCategory || g.genderCategory === gender)
      .sort((a, b) => a.minAge - b.minAge);
    if (
      !groups.length ||
      (d.minAge !== null && groups[0].minAge !== d.minAge) ||
      groups.some(
        (g, i) =>
          g.minAge > g.maxAge ||
          (i > 0 && g.minAge !== groups[i - 1].maxAge + 1),
      )
    )
      return 'nhóm tuổi ' + gender;
  }
}
export function requireReady(
  d: Course,
  previous?: Pick<Group, 'genderCategory'>[],
) {
  const issue = courseIssue(d, true, previous);
  if (issue)
    throw new ConflictException({
      code: 'COURSE_NOT_READY',
      message: 'Cự ly thiếu cấu hình hợp lệ cho ' + issue + '.',
    });
}
export const approved = (status: string) =>
  ['APPROVED', 'OPEN_REGISTRATION', 'CLOSED_REGISTRATION'].includes(status);
export async function checkAfterEdit(
  tx: Tx,
  id: string,
  previous?: Pick<Group, 'genderCategory'>[],
) {
  const d = await tx.raceDistance.findUniqueOrThrow({
    where: { id },
    select: { ...courseFields, race: { select: { status: true } } },
  });
  if (approved(d.race.status)) requireReady(d, previous);
}
export function cotWarning(
  points: {
    checkpointType: string;
    isMandatory: boolean;
    sequenceOrder: number;
    cutoffDurationSeconds: number | null;
  }[],
) {
  const end = points.find((c) => c.checkpointType === 'FINISH');
  const limit = end?.cutoffDurationSeconds;
  return (
    !!end &&
    limit != null &&
    points.some(
      (c) =>
        c.checkpointType === 'CP' &&
        c.isMandatory &&
        c.sequenceOrder < end.sequenceOrder &&
        c.cutoffDurationSeconds != null &&
        c.cutoffDurationSeconds > limit,
    )
  );
}
