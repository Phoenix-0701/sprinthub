// Each bridge database belongs to one SprintHub race and one target API.
// The T06 receiver keeps its own independent delivery history.
export class SprintHubLedger {
  constructor(db, baseUrl, raceId, devices, mapping) {
    this.db = db;
    this.assignments = new Map();
    db.exec(`
      CREATE TABLE IF NOT EXISTS sprinthub_routes (
        box TEXT PRIMARY KEY, checkpoint TEXT NOT NULL UNIQUE, api TEXT NOT NULL, race TEXT NOT NULL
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
      CREATE INDEX IF NOT EXISTS sprinthub_due ON sprinthub_deliveries(box,state,due);
      CREATE TEMP TABLE IF NOT EXISTS sprinthub_file_ranges (
        box TEXT NOT NULL, first_file INTEGER NOT NULL, last_file INTEGER NOT NULL,
        PRIMARY KEY (box,first_file)
      );
      CREATE TEMP VIEW IF NOT EXISTS sprinthub_assigned_outbox AS
        SELECT q.* FROM bridge_outbox q JOIN sprinthub_file_ranges r
          ON q.box_id=r.box AND q.file_number BETWEEN r.first_file AND r.last_file;
    `);
    db.exec('BEGIN IMMEDIATE');
    try {
      // Scope this connection only. Keep old raw data, receipts and allocated
      // sequence numbers intact when reopening a pre-filter bridge database.
      db.exec('DELETE FROM temp.sprinthub_file_ranges');
      const addRange = db.prepare(
        'INSERT INTO temp.sprinthub_file_ranges VALUES (?,?,?)',
      );
      const insert = db.prepare(
        'INSERT OR IGNORE INTO sprinthub_routes VALUES (?,?,?,?)',
      );
      for (const { box, checkpoint } of devices) {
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
        const ranges = (mapping.byBox.get(box) ?? []).filter(
          (r) => r.race === raceId && r.station === checkpoint,
        );
        this.assignments.set(box, ranges);
        for (const r of ranges) addRange.run(box, r.fromFile, r.end);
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
      SELECT q.id,q.box_id,
        (SELECT coalesce(max(seq),0) FROM sprinthub_deliveries WHERE box=?) +
        row_number() OVER (ORDER BY q.file_number,q.passing_no)
      FROM sprinthub_assigned_outbox q LEFT JOIN sprinthub_deliveries d ON d.id=q.id
      WHERE q.box_id=? AND d.id IS NULL
    `,
      )
      .run(box, box);
  }

  pending(box, now) {
    return this.db
      .prepare(
        `
      SELECT d.id,d.seq,d.attempts,q.payload,q.file_number,q.passing_no
      FROM sprinthub_deliveries d JOIN sprinthub_assigned_outbox q ON q.id=d.id
      WHERE d.box=? AND d.state='PENDING' AND d.due<=? AND q.payload IS NOT NULL
      ORDER BY d.seq LIMIT 100
    `,
      )
      .all(box, now);
  }

  finish(row, item) {
    this.db
      .prepare(
        `UPDATE sprinthub_deliveries SET state='ACKED', receipt=?, acked_at=?,
      attempts=attempts+1, issue=NULL WHERE id=? AND state='PENDING'`,
      )
      .run(JSON.stringify(item), new Date().toISOString(), row.id);
  }

  fail(row, issue, permanent = false) {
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
        Date.now() + delay,
        row.id,
        row.attempts,
      );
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
          count(*) FILTER (WHERE d.state!='ACKED') OVER (ORDER BY d.seq) AS gaps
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
  return {
    ...details,
    state: blocked && row.state === 'PENDING' ? 'BLOCKED' : row.state,
    receipt: receipt ? JSON.parse(receipt) : null,
  };
}
