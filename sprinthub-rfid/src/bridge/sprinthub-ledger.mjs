import { rememberMapping } from './mapping-version.mjs';
import { destination, relativeDestination, visitPlan } from './routes.mjs';
import { reviewPassing } from './review.mjs';
import { assignedRanges } from './normalize.mjs';

const evidenceCodes = new Set([
  'RAW_EVIDENCE_ONLY',
  'PRESTART_EVIDENCE',
  'START_CLOCK_REVIEW',
  'DEBOUNCED',
]);
function recordsVisit(item) {
  return (
    ['ACCEPTED', 'DUPLICATE'].includes(item.status) &&
    !item.evidenceOnly &&
    !evidenceCodes.has(item.code)
  );
}

// Old releases recorded a lap at enqueue time. On the first pinned session
// rebuild only this derived index from receipts, preserving all box data,
// earlier marks and ACKs. Roll the entire upgrade back on an ambiguous ACK.
function upgradeLapMarks(db, mapping, race, gate) {
  if (
    !db
      .prepare('SELECT 1 FROM bridge_lap_marks WHERE race=? AND gate=? LIMIT 1')
      .get(race, gate)
  )
    return;
  const rows = db
    .prepare(
      `SELECT q.id,q.payload,d.state,d.attempts,d.receipt
    FROM sprinthub_assigned_outbox q LEFT JOIN sprinthub_deliveries d ON d.id=q.id
    WHERE q.route_box=? AND json_extract(q.payload,'$.race')=?
      AND EXISTS (SELECT 1 FROM bridge_lap_marks m WHERE m.race=? AND m.gate=q.route_box
        AND m.chip=json_extract(q.payload,'$.chip'))
    ORDER BY json_extract(q.payload,'$.passedAt'),d.seq`,
    )
    .all(gate, race, race);
  const inconsistent = () =>
    new Error(
      'Mốc vòng cũ của ' +
        gate +
        ' không khớp xác nhận từ máy chủ. Cần đối soát kho trước khi tiếp tục.',
    );
  if (!rows.length) throw inconsistent();
  db.exec(
    'CREATE TABLE IF NOT EXISTS sprinthub_legacy_laps AS SELECT * FROM bridge_lap_marks WHERE 0',
  );
  db.prepare(
    'INSERT INTO sprinthub_legacy_laps SELECT * FROM bridge_lap_marks WHERE race=? AND gate=?',
  ).run(race, gate);
  db.prepare('DELETE FROM bridge_lap_marks WHERE race=? AND gate=?').run(
    race,
    gate,
  );
  const update = db.prepare('UPDATE bridge_outbox SET payload=? WHERE id=?');
  for (const row of rows) {
    const p = JSON.parse(row.payload);
    if (row.state === 'ACKED') {
      const ack = JSON.parse(row.receipt);
      if (
        !ack ||
        (ack.code === 'ALREADY_RECORDED' && ack.evidenceOnly === undefined)
      )
        throw inconsistent();
      if (
        recordsVisit(ack) &&
        destination(
          mapping,
          { race, station: gate },
          p.chip,
          p.passedAt,
          db,
        ) !== p.station
      )
        throw inconsistent();
    } else if (!row.state || row.state === 'PENDING') {
      // Never move an event already sent with an unknown server outcome.
      update.run(
        JSON.stringify({
          ...p,
          relativeGate: gate,
          station: row.attempts ? p.station : gate,
        }),
        row.id,
      );
    }
  }
}

// Each bridge database belongs to one SprintHub race and one target API.
// The T06 receiver keeps its own independent delivery history.
export class SprintHubLedger {
  constructor(db, baseUrl, raceId, devices, mapping) {
    this.db = db;
    this.mapping = mapping;
    this.gates = new Set(devices.filter((d) => d.stations).map((d) => d.box));
    this.assignments = new Map();
    db.exec(`
      CREATE TABLE IF NOT EXISTS sprinthub_routes (
        box TEXT PRIMARY KEY, checkpoint TEXT NOT NULL UNIQUE, api TEXT NOT NULL, race TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sprinthub_gate_layout (
        id TEXT PRIMARY KEY, layout TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sprinthub_range_pins (
        route_box TEXT PRIMARY KEY REFERENCES sprinthub_routes(box), ranges TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sprinthub_close_proofs (
        box TEXT PRIMARY KEY REFERENCES sprinthub_routes(box), closed_at TEXT NOT NULL, inventory TEXT NOT NULL,
        captured INTEGER NOT NULL, verified_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sprinthub_deliveries (
        id TEXT PRIMARY KEY REFERENCES bridge_outbox(id), box TEXT NOT NULL REFERENCES sprinthub_routes(box),
        seq INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING',
        attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0,
        issue TEXT, receipt TEXT, acked_at TEXT, UNIQUE(box,seq)
      );
      CREATE TABLE IF NOT EXISTS sprinthub_reviews (
        id TEXT PRIMARY KEY REFERENCES sprinthub_deliveries(id),
        decision TEXT NOT NULL, reviewer TEXT NOT NULL, reason TEXT NOT NULL,
        prior_issue TEXT NOT NULL, decided_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sprinthub_review_history (
        id TEXT NOT NULL REFERENCES sprinthub_deliveries(id), attempt INTEGER NOT NULL,
        decision TEXT NOT NULL, reviewer TEXT NOT NULL, reason TEXT NOT NULL,
        evidence TEXT NOT NULL, prior_issue TEXT NOT NULL, decided_at TEXT NOT NULL,
        corrected_at TEXT, PRIMARY KEY (id,attempt)
      );
      CREATE INDEX IF NOT EXISTS sprinthub_due ON sprinthub_deliveries(box,state,due);
      CREATE TEMP TABLE IF NOT EXISTS sprinthub_file_ranges (
        box TEXT NOT NULL, route_box TEXT NOT NULL, first_file INTEGER NOT NULL, last_file INTEGER NOT NULL,
        PRIMARY KEY (box,first_file)
      );
      CREATE TEMP VIEW IF NOT EXISTS sprinthub_assigned_outbox AS
        SELECT q.*,r.route_box FROM bridge_outbox q JOIN sprinthub_file_ranges r
          ON q.box_id=r.box AND q.file_number BETWEEN r.first_file AND r.last_file;
    `);
    db.exec('BEGIN IMMEDIATE');
    try {
      // A new fleet may have no box IDs in common with the previous one.
      if (
        db
          .prepare(
            'SELECT 1 FROM sprinthub_routes WHERE race<>? OR api<>? LIMIT 1',
          )
          .get(raceId, baseUrl)
      )
        throw new Error(
          'Kho bridge đã thuộc một giải hoặc địa chỉ API khác. Chọn --db riêng.',
        );
      rememberMapping(db, mapping, raceId);
      // Scope this connection only. Keep old raw data, receipts and allocated
      // sequence numbers intact when reopening a pre-filter bridge database.
      db.exec('DELETE FROM temp.sprinthub_file_ranges');
      const addRange = db.prepare(
        'INSERT INTO temp.sprinthub_file_ranges VALUES (?,?,?,?)',
      );
      const insert = db.prepare(
        'INSERT OR IGNORE INTO sprinthub_routes VALUES (?,?,?,?)',
      );
      for (const { box, checkpoint, sources, stations } of devices) {
        // A removed backup must not make the next inventory look complete.
        const layout = JSON.stringify({
          sources: (sources ?? [{ box }]).map((s) => s.box).sort(),
          checkpoints: (stations ?? [{ checkpoint }])
            .map((s) => s.checkpoint)
            .sort(),
        });
        db.prepare(
          'INSERT OR IGNORE INTO sprinthub_gate_layout VALUES (?,?)',
        ).run(box, layout);
        if (
          db
            .prepare('SELECT layout FROM sprinthub_gate_layout WHERE id=?')
            .get(box).layout !== layout
        )
          throw new Error(
            'Không được đổi danh sách hộp hoặc checkpoint giữa phiên. Cần đối soát phiên trước.',
          );
        insert.run(box, checkpoint, baseUrl, raceId);
        const route = db
          .prepare('SELECT * FROM sprinthub_routes WHERE box=?')
          .get(box);
        if (
          !route ||
          route.checkpoint !== checkpoint ||
          route.race !== raceId ||
          route.api !== baseUrl
        )
          throw new Error(
            'Kho bridge đã thuộc một giải, trạm hoặc địa chỉ API khác. Chọn --db riêng.',
          );
        const ranges = (sources ?? [{ box }]).flatMap((source) =>
          assignedRanges(mapping, source.box, raceId, checkpoint),
        );
        this.assignments.set(box, ranges);
        for (const r of ranges) addRange.run(r.box, box, r.fromFile, r.end);
        // Pin the file scope, not the tag list: a missing tag can still be resolved.
        const scope = JSON.stringify(
          ranges.map((r) => [r.box, r.fromFile, r.end]).sort(),
        );
        const saved = db
          .prepare('SELECT ranges FROM sprinthub_range_pins WHERE route_box=?')
          .get(box);
        if (saved && saved.ranges !== scope)
          throw new Error(
            'Không được đổi khoảng tệp của ' +
              box +
              ' giữa phiên. Khôi phục cấu hình cũ và đối soát --pending.',
          );
        if (!saved) {
          // Upgrading an existing ledger must not hide unresolved in-race rows.
          // A legacy payload explicitly belonging to a different race is out of scope.
          const hidden = db
            .prepare(
              `
            SELECT d.id FROM sprinthub_deliveries d JOIN bridge_outbox q ON q.id=d.id
            WHERE d.box=? AND d.state IN ('PENDING','REJECTED')
              AND (q.payload IS NULL OR json_extract(q.payload,'$.race')=?)
              AND NOT EXISTS (SELECT 1 FROM sprinthub_assigned_outbox a WHERE a.id=d.id AND a.route_box=d.box)
            LIMIT 1`,
            )
            .get(box, raceId);
          if (hidden)
            throw new Error(
              'Kho cũ còn lượt chưa xử lý ngoài khoảng tệp: ' +
                hidden.id +
                '. Khôi phục phạm vi tệp trước khi đối soát.',
            );
          if (stations) upgradeLapMarks(db, mapping, raceId, box);
          db.prepare('INSERT INTO sprinthub_range_pins VALUES (?,?)').run(
            box,
            scope,
          );
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  enroll(box) {
    this.db
      .prepare(
        `
      INSERT INTO sprinthub_deliveries (id,box,seq)
      SELECT q.id,q.route_box,
        (SELECT coalesce(max(seq),0) FROM sprinthub_deliveries WHERE box=?) +
        row_number() OVER (ORDER BY q.box_id,q.file_number,q.passing_no)
      FROM sprinthub_assigned_outbox q LEFT JOIN sprinthub_deliveries d ON d.id=q.id
      WHERE q.route_box=? AND d.id IS NULL
    `,
      )
      .run(box, box);
    const markers = this.db
      .prepare(
        `
      SELECT d.id FROM sprinthub_deliveries d JOIN sprinthub_assigned_outbox q ON d.id=q.id
      WHERE d.box=? AND d.state='PENDING' AND q.payload IS NULL AND q.issue='IMPULSE_MARKER'
    `,
      )
      .all(box);
    for (const { id } of markers)
      excludePassing(this.db, id, 'bridge', 'Configured impulse marker', true);
  }

  pending(box, now) {
    // Ordinary routes keep the indexed batch path. With relative visits only
    // one crossing per chip can be in flight, including during retry backoff.
    if (!this.gates.has(box))
      return this.db
        .prepare(
          `
      SELECT d.id,d.seq,d.attempts,d.issue,q.payload,q.file_number,q.passing_no
      FROM sprinthub_deliveries d JOIN sprinthub_assigned_outbox q ON q.id=d.id
      WHERE d.box=? AND d.state='PENDING' AND d.due<=? AND q.payload IS NOT NULL
      ORDER BY d.seq LIMIT 100
    `,
        )
        .all(box, now);
    const rows = this.db
      .prepare(
        `WITH candidates AS (
      SELECT d.id,d.seq,d.state,d.attempts,d.due,d.issue,q.payload,q.file_number,q.passing_no,
        row_number() OVER (
          PARTITION BY CASE WHEN json_extract(q.payload,'$.relativeGate') IS NULL THEN d.id END,
                       json_extract(q.payload,'$.chip')
          ORDER BY CASE WHEN json_extract(q.payload,'$.station') <> d.box THEN 0 ELSE 1 END,
                   json_extract(q.payload,'$.passedAt'),d.seq
        ) AS position
      FROM sprinthub_deliveries d JOIN sprinthub_assigned_outbox q ON q.id=d.id
      WHERE d.box=? AND q.payload IS NOT NULL AND (d.state='PENDING'
          OR (d.state='REJECTED' AND json_extract(q.payload,'$.relativeGate') IS NOT NULL))
    ) SELECT * FROM candidates WHERE position=1 AND state='PENDING' AND due<=? ORDER BY seq LIMIT 100`,
      )
      .all(box, now);
    return rows.filter((row) => {
      const p = JSON.parse(row.payload);
      if (!p.relativeGate) return true;
      // Once pinned, an HTTP request might already have succeeded. Only replay
      // the same payload, even for an old row without an archived lap plan.
      if (p.station !== box) return true;
      if (!visitPlan(this.mapping, p)) {
        // Legacy rows may predate the saved plan. Do not guess a checkpoint.
        this.fail(row, 'MISSING_LAP_PLAN', true);
        return false;
      }
      const station = relativeDestination(
        this.mapping,
        p,
        this.db,
        p.passedAt,
        false,
      );
      if (!station) {
        this.db
          .prepare(
            "UPDATE bridge_outbox SET state='BLOCKED',payload=NULL,issue='NO_VISIT_WINDOW' WHERE id=? AND payload=?",
          )
          .run(row.id, row.payload);
        return false;
      }
      // Pin the proposed destination before the HTTP call. If the response is
      // lost the exact same event must be replayed before a later crossing.
      const pinned = JSON.stringify({ ...p, station });
      const saved = this.db
        .prepare('UPDATE bridge_outbox SET payload=? WHERE id=? AND payload=?')
        .run(pinned, row.id, row.payload);
      row.payload = pinned;
      return saved.changes === 1;
    });
  }

  finish(row, item) {
    const p = JSON.parse(row.payload);
    // A legacy pinned row can be acknowledged without inventing the next lap
    // if its chip and original plan are no longer present on this bridge.
    const advance =
      p.relativeGate && recordsVisit(item) && !!visitPlan(this.mapping, p);
    if (advance) this.db.exec('BEGIN IMMEDIATE');
    try {
      const saved = this.db
        .prepare(
          `UPDATE sprinthub_deliveries SET state='ACKED', receipt=?, acked_at=?,
      attempts=attempts+1, issue=NULL WHERE id=? AND state='PENDING' AND attempts=?`,
        )
        .run(
          JSON.stringify(item),
          new Date().toISOString(),
          row.id,
          row.attempts,
        );
      if (advance && saved.changes) {
        const station = relativeDestination(this.mapping, p, this.db);
        if (station !== p.station)
          throw new Error(
            'Lộ trình khác lượt đã gửi. Cần đối soát trước khi tăng vòng.',
          );
      }
      if (advance) this.db.exec('COMMIT');
    } catch (error) {
      if (advance) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  fail(row, issue, permanent = false, retryMs = 0) {
    // A delayed response from another sender can never demote an ACK.
    const delay = Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6));
    this.db
      .prepare(
        `UPDATE sprinthub_deliveries SET state=?, issue=?, due=?, attempts=attempts+1
      WHERE id=? AND state='PENDING' AND attempts=?`,
      )
      .run(
        permanent ? 'REJECTED' : 'PENDING',
        issue,
        Date.now() + Math.max(delay, retryMs),
        row.id,
        row.attempts,
      );
  }

  review(id, input) {
    return reviewPassing(this, id, input);
  }

  proof(box) {
    return this.db
      .prepare('SELECT * FROM sprinthub_close_proofs WHERE box=?')
      .get(box);
  }

  clearProof(box) {
    this.db.prepare('DELETE FROM sprinthub_close_proofs WHERE box=?').run(box);
  }

  saveProof(box, closed, inventory, captured) {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO sprinthub_close_proofs VALUES (?,?,?,?,?)',
      )
      .run(
        box,
        closed,
        JSON.stringify(inventory),
        captured,
        new Date().toISOString(),
      );
  }

  progress(box) {
    return this.db
      .prepare(
        `
      WITH assigned AS (
        SELECT d.seq,
          count(*) FILTER (WHERE d.state NOT IN ('ACKED','EXCLUDED','MARKER')) OVER (ORDER BY d.seq) AS gaps
        FROM sprinthub_deliveries d JOIN sprinthub_assigned_outbox q ON q.id=d.id
        WHERE d.box=?
      )
      SELECT coalesce(max(seq),0) AS lastCapturedSeq,
        coalesce(max(seq) FILTER (WHERE gaps=0),0) AS lastAckedSeq,
        coalesce(max(gaps),0) AS pendingBufferCount
      FROM assigned
    `,
      )
      .get(box);
  }
}

// Only explicit, auditable dispositions can close a gap. A transport failure,
// conflicting ID or post-finalization rejection must stay unresolved.
export function excludePassing(db, id, reviewer, reason, automatic = false) {
  if (!reviewer?.trim() || !reason?.trim())
    throw new Error('Cần tên người duyệt và lý do loại.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        `SELECT d.box,d.state,q.payload,coalesce(d.issue,q.issue) AS issue
      FROM sprinthub_deliveries d JOIN bridge_outbox q ON d.id=q.id WHERE d.id=?`,
      )
      .get(id);
    const marker =
      row?.issue === 'IMPULSE_MARKER' &&
      !row.payload &&
      row.state === 'PENDING';
    const unknown =
      row?.state === 'PENDING' &&
      !row.payload &&
      (row.issue === 'Thiếu ánh xạ thẻ trong giải' ||
        row.issue === 'NO_VISIT_WINDOW' ||
        row.issue === 'INVALID_PASSING');
    const rejected =
      row?.state === 'REJECTED' &&
      [
        'OUTSIDE_WAVE',
        'WAVE_NOT_RUNNING',
        'CHIP_NOT_ASSIGNED',
        'RUNNER_NOT_ELIGIBLE',
      ].includes(row.issue);
    if (automatic ? !marker : !(unknown || rejected))
      throw new Error('Lượt này không thể loại qua đối soát.');
    const decision = automatic ? 'MARKER' : 'EXCLUDED';
    const time = new Date().toISOString();
    const receipt = {
      decision,
      reviewer: reviewer.trim(),
      reason: reason.trim(),
      priorIssue: row.issue,
      decidedAt: time,
    };
    db.prepare('INSERT INTO sprinthub_reviews VALUES (?,?,?,?,?,?)').run(
      id,
      decision,
      receipt.reviewer,
      receipt.reason,
      row.issue,
      time,
    );
    db.prepare(
      'UPDATE sprinthub_deliveries SET state=?,receipt=?,issue=? WHERE id=?',
    ).run(decision, JSON.stringify(receipt), row.issue, id);
    db.prepare('DELETE FROM sprinthub_close_proofs WHERE box=?').run(row.box);
    db.exec('COMMIT');
    return receipt;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function sprintHubDelivery(db, box, file, number) {
  const row = db
    .prepare(
      `SELECT d.seq,d.state,d.attempts,coalesce(d.issue,q.issue) AS issue,
    d.acked_at,d.receipt,q.payload IS NULL AS blocked FROM sprinthub_deliveries d
    JOIN bridge_outbox q ON q.id=d.id WHERE box_id=? AND file_number=? AND passing_no=?`,
    )
    .get(box, file, number);
  if (!row) return null;
  const { blocked, receipt, ...details } = row;
  const reviews = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sprinthub_review_history'",
    )
    .get()
    ? db
        .prepare(
          `SELECT h.* FROM sprinthub_review_history h JOIN bridge_outbox q ON q.id=h.id
      WHERE q.box_id=? AND q.file_number=? AND q.passing_no=? ORDER BY h.attempt`,
        )
        .all(box, file, number)
    : [];
  return {
    ...details,
    ...(reviews.length ? { reviews } : {}),
    state: blocked && row.state === 'PENDING' ? 'BLOCKED' : row.state,
    receipt: receipt ? JSON.parse(receipt) : null,
  };
}
