import { randomUUID } from 'node:crypto';
import { normalize } from './normalize.mjs';

export class Outbox {
  constructor(db, mapping) {
    this.db = db;
    this.mapping = mapping;
    db.exec(`
      CREATE TABLE IF NOT EXISTS bridge_gate_hits (
        race TEXT NOT NULL, gate TEXT NOT NULL, chip TEXT NOT NULL, at INTEGER NOT NULL,
        checkpoint TEXT NOT NULL, PRIMARY KEY(race,gate,chip,at)
      );
      CREATE TABLE IF NOT EXISTS bridge_lap_marks (
        race TEXT NOT NULL, gate TEXT NOT NULL, chip TEXT NOT NULL, lap INTEGER NOT NULL,
        at INTEGER NOT NULL, checkpoint TEXT NOT NULL, PRIMARY KEY(race,gate,chip,lap)
      );
      CREATE TABLE IF NOT EXISTS bridge_outbox (
        id TEXT PRIMARY KEY,
        box_id TEXT NOT NULL, file_number INTEGER NOT NULL, passing_no INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('BLOCKED','PENDING','SENDING','ACKED','REJECTED')),
        payload TEXT, issue TEXT, attempts INTEGER NOT NULL DEFAULT 0,
        due INTEGER NOT NULL DEFAULT 0, lease TEXT, acked_at TEXT, receipt TEXT,
        UNIQUE(box_id, file_number, passing_no),
        FOREIGN KEY(box_id, file_number, passing_no) REFERENCES bridge_passings
      );
      CREATE INDEX IF NOT EXISTS bridge_outbox_due ON bridge_outbox (state, due);
    `);
    this.upsert = db.prepare(`
      INSERT INTO bridge_outbox (id, box_id, file_number, passing_no, state, payload, issue)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET state=excluded.state, payload=excluded.payload, issue=excluded.issue
      WHERE bridge_outbox.state='BLOCKED'
    `);
  }

  enqueue(row) {
    const { id, payload, issue } = normalize(this.mapping, row, this.db);
    this.upsert.run(
      id,
      row.box_id,
      row.file_number,
      row.passing_no,
      payload ? 'PENDING' : 'BLOCKED',
      payload ? JSON.stringify(payload) : null,
      issue ?? null,
    );
  }

  // Upgrade pre-T06 databases and recheck blocked events after a mapping change.
  reconcile() {
    const reviewed = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sprinthub_reviews'",
      )
      .get();
    const page = this.db.prepare(`
      SELECT p.*,q.issue AS parse_issue FROM bridge_passings p LEFT JOIN bridge_outbox q USING (box_id, file_number, passing_no)
      WHERE (p.box_id, p.file_number, p.passing_no) > (?, ?, ?)
        AND (q.id IS NULL OR q.state='BLOCKED')
        ${reviewed ? 'AND NOT EXISTS (SELECT 1 FROM sprinthub_reviews x WHERE x.id=q.id)' : ''}
      ORDER BY p.box_id, p.file_number, p.passing_no LIMIT 256
    `);
    let cursor = ['', 0, 0];
    for (;;) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const rows = page.all(...cursor);
        for (const row of rows) this.enqueue(row);
        this.db.exec('COMMIT');
        if (rows.length < 256) return;
        const last = rows.at(-1);
        cursor = [last.box_id, last.file_number, last.passing_no];
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  claim(eligibleAt, leaseUntil) {
    return this.db
      .prepare(
        `
      UPDATE bridge_outbox SET state='SENDING', attempts=attempts+1, lease=?, due=?
      WHERE id=(SELECT id FROM bridge_outbox WHERE state IN ('PENDING','SENDING') AND due<=?
        ORDER BY due, rowid LIMIT 1)
      RETURNING id, payload, attempts, lease
    `,
      )
      .get(randomUUID(), leaseUntil, eligibleAt);
  }

  acknowledge(row, receipt) {
    return this.db
      .prepare(
        `
      UPDATE bridge_outbox SET state='ACKED', acked_at=?, receipt=?, issue=NULL, lease=NULL
      WHERE id=? AND state='SENDING' AND lease=?
    `,
      )
      .run(new Date().toISOString(), JSON.stringify(receipt), row.id, row.lease)
      .changes;
  }

  failed(row, message, due, permanent) {
    return this.db
      .prepare(
        `
      UPDATE bridge_outbox SET state=?, issue=?, due=?, lease=NULL
      WHERE id=? AND state='SENDING' AND lease=?
    `,
      )
      .run(permanent ? 'REJECTED' : 'PENDING', message, due, row.id, row.lease)
      .changes;
  }
}

export function deliveryDetails(db, box, file, number) {
  const row = db
    .prepare(
      `
    SELECT id, state, payload, issue, attempts, acked_at, receipt FROM bridge_outbox
    WHERE box_id=? AND file_number=? AND passing_no=?
  `,
    )
    .get(box, file, number);
  return row
    ? {
        ...row,
        payload: JSON.parse(row.payload),
        receipt: JSON.parse(row.receipt),
      }
    : null;
}
