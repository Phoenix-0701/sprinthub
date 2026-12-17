-- Run against either the pre-migration or the updated database.
-- Read-only. An empty result means these specific legacy cases were not found.
WITH snapshots AS (
  SELECT age_group_id_snapshot AS group_id, age_group_min_snapshot AS lo,
         age_group_max_snapshot AS hi, gender_category_snapshot AS gender
    FROM registration_orders WHERE snapshot_state = 'CAPTURED'
  UNION ALL
  SELECT age_group_id_snapshot, age_group_min_snapshot, age_group_max_snapshot,
         gender_category_snapshot
    FROM athlete_results WHERE snapshot_state = 'CAPTURED'
), groups_to_review AS (
  SELECT s.group_id, count(DISTINCT (s.lo, s.hi)) AS range_count
    FROM snapshots s JOIN age_groups g ON g.id = s.group_id
   GROUP BY s.group_id
  HAVING count(DISTINCT (s.lo, s.hi)) > 1
      OR bool_or((s.lo, s.hi) IS DISTINCT FROM (g.min_age, g.max_age))
      OR bool_or(g.gender_category IS NOT NULL AND g.gender_category <> s.gender)
), pending_receipts AS (
  SELECT o.id, count(m.transaction_id) AS receipt_count
    FROM registration_orders o
    LEFT JOIN payment_transactions p ON p.registration_id = o.id AND p.status = 'PAYMENT_PENDING'
    LEFT JOIN manual_bank_transfers m ON m.transaction_id = p.id AND m.reconciled_at IS NULL
   WHERE o.reservation_status = 'CONFIRMED' AND o.payment_status = 'PAYMENT_PENDING'
     AND o.settled_payment_transaction_id IS NULL
   GROUP BY o.id
  HAVING count(m.transaction_id) <> 1
)
SELECT 'CLASSIFICATION_SNAPSHOT_CONFLICT' AS issue, group_id AS reference_id,
       range_count AS observed_count FROM groups_to_review
UNION ALL
SELECT 'MANUAL_HOLD_REVIEW_REQUIRED', id, receipt_count FROM pending_receipts
ORDER BY issue, reference_id;
