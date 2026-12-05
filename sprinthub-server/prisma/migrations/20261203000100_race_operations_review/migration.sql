ALTER TABLE race_distances
  ADD COLUMN timing_canceled_at TIMESTAMP(3),
  ADD COLUMN shirt_change_deadline TIMESTAMP(3),
  ADD CONSTRAINT race_distance_closed_or_canceled CHECK (
    timing_closed_at IS NULL OR timing_canceled_at IS NULL
  );

-- Only races where every distance actually finished timing before this release.
WITH completed AS (
  UPDATE races r SET status = 'COMPLETED'
  WHERE r.status = 'IN_PROGRESS'
    AND EXISTS (SELECT 1 FROM race_distances d JOIN start_waves w ON w.distance_id=d.id
                WHERE d.race_id=r.id AND w.gun_start_time IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM race_distances d WHERE d.race_id = r.id
      AND (d.timing_closed_at IS NULL OR NOT EXISTS (
        SELECT 1 FROM start_waves w WHERE w.distance_id = d.id AND w.gun_start_time IS NOT NULL
      ))
    )
  RETURNING id
)
INSERT INTO audit_logs (id, entity_type, entity_id, action, before_data, after_data)
SELECT gen_random_uuid()::text, 'RACE', id, 'COMPLETE_RACE',
       '{"status":"IN_PROGRESS"}'::jsonb, '{"status":"COMPLETED","source":"migration"}'::jsonb FROM completed;

-- Restore missing review flags only on current editable boards, using recorded evidence.
WITH review AS (
  SELECT e.athlete_result_id,
    CASE WHEN EXISTS (
      SELECT 1 FROM raw_chip_reads rr JOIN checkpoints cp ON cp.id = rr.checkpoint_id
      WHERE rr.chip_id = ca.chip_id AND cp.distance_id = d.id
    ) OR EXISTS (
      SELECT 1 FROM checkpoint_scans sc JOIN checkpoints cp ON cp.id = sc.checkpoint_id
      WHERE sc.chip_id = ca.chip_id AND cp.distance_id = d.id
    ) THEN 'UNRESOLVED_READS' ELSE 'NO_READS_ON_COURSE' END AS flag
  FROM leaderboard_entries e
  JOIN leaderboard_versions v ON v.id = e.leaderboard_version_id
  JOIN race_distances d ON d.current_leaderboard_version_id = v.id
  JOIN registration_orders o ON o.id = e.registration_id
  JOIN start_waves w ON w.id = o.wave_id
  LEFT JOIN chip_assignments ca ON ca.registration_id = o.id
  JOIN athlete_results a ON a.id = e.athlete_result_id
  WHERE v.status = 'PROVISIONAL' AND d.timing_closed_at IS NOT NULL
    AND w.gun_start_time IS NOT NULL AND a.competition_status = 'DNS_PROPOSED'
    AND a.status_confirmed_by_id IS NULL
    AND (a.timing_evidence->>'isManualDecisionLocked') IS DISTINCT FROM 'true'
)
UPDATE athlete_results a SET
  competition_status = CASE WHEN r.flag = 'UNRESOLVED_READS' THEN 'NEEDS_VERIFICATION'::"CompetitionStatus"
                            ELSE a.competition_status END,
  timing_evidence = jsonb_set(coalesce(a.timing_evidence, '{}'::jsonb), '{flags}',
    (coalesce(a.timing_evidence->'flags', '[]'::jsonb) - 'NO_READS_ON_COURSE' - 'UNRESOLVED_READS')
    || jsonb_build_array(r.flag))
FROM review r WHERE a.id = r.athlete_result_id;
