import type { Tx } from '../auth/auth.database.js';
import { conflict } from './transactions.js';

export function years(birth: Date, event: Date) {
  const local = new Date(event.getTime() + 7 * 3600000);
  return (
    local.getUTCFullYear() -
    birth.getUTCFullYear() -
    Number(
      local.getUTCMonth() < birth.getUTCMonth() ||
        (local.getUTCMonth() === birth.getUTCMonth() &&
          local.getUTCDate() < birth.getUTCDate()),
    )
  );
}

// Report legacy drift without modifying historical results or order snapshots.
export async function checkClassification(tx: Tx, distanceId: string) {
  const [mismatch] = await tx.$queryRaw<{ id: string }[]>`
    SELECT g.id FROM age_groups g
    WHERE g.distance_id=${distanceId} AND (
      EXISTS (SELECT 1 FROM registration_orders o
        WHERE o.age_group_id_snapshot=g.id AND o.snapshot_state='CAPTURED'
          AND ((o.age_group_min_snapshot,o.age_group_max_snapshot)
            IS DISTINCT FROM (g.min_age,g.max_age)
            OR (g.gender_category IS NOT NULL AND g.gender_category <> o.gender_category_snapshot)))
      OR EXISTS (SELECT 1 FROM athlete_results a
        WHERE a.age_group_id_snapshot=g.id AND a.snapshot_state='CAPTURED'
          AND ((a.age_group_min_snapshot,a.age_group_max_snapshot)
            IS DISTINCT FROM (g.min_age,g.max_age)
            OR (g.gender_category IS NOT NULL AND g.gender_category <> a.gender_category_snapshot)))
    ) LIMIT 1`;
  if (mismatch)
    conflict(
      'CLASSIFICATION_SNAPSHOT_CONFLICT',
      'Cần đối chiếu các khoảng tuổi đã lưu cho nhóm ' + mismatch.id + '.',
    );
}
