import { DatabaseSync } from 'node:sqlite';

import { loadMapping } from './normalize.mjs';
import { Outbox } from './outbox.mjs';

export class BridgeStore {
  #db;

  constructor(path, mapping = loadMapping(), { deferReconcile = false } = {}) {
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 3000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS bridge_passings (
          box_id TEXT NOT NULL, file_number INTEGER NOT NULL, passing_no INTEGER NOT NULL,
          station TEXT NOT NULL, code TEXT NOT NULL, event_id TEXT NOT NULL,
          device_date TEXT NOT NULL, device_time TEXT NOT NULL,
          received_at TEXT NOT NULL, raw_line TEXT NOT NULL,
          PRIMARY KEY (box_id, file_number, passing_no)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS bridge_cursors (
          box_id TEXT NOT NULL, file_number INTEGER NOT NULL, last_passing INTEGER NOT NULL,
          PRIMARY KEY (box_id, file_number)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS bridge_quarantine (
          box TEXT NOT NULL, file INTEGER NOT NULL, first_no INTEGER NOT NULL,
          received_at TEXT NOT NULL, raw_batch TEXT NOT NULL, issue TEXT NOT NULL,
          PRIMARY KEY(box,file,first_no)
        );
        CREATE TABLE IF NOT EXISTS bridge_devices (
          box_id TEXT PRIMARY KEY, station TEXT NOT NULL, observed_at TEXT NOT NULL,
          snapshot TEXT NOT NULL
        );
      `);
      this.outbox = new Outbox(this.#db, mapping);
      if (!deferReconcile) this.outbox.reconcile();
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  quarantine(box, file, first, lines, received, issue) {
    this.#db
      .prepare('INSERT OR IGNORE INTO bridge_quarantine VALUES (?,?,?,?,?,?)')
      .run(box, file, first, received, lines.join('\r\n') + '\r\n\r\n', issue);
  }

  observe(station, snapshot) {
    this.#db
      .prepare(
        `
      INSERT INTO bridge_devices VALUES (?, ?, ?, ?)
      ON CONFLICT(box_id) DO UPDATE SET station = excluded.station,
        observed_at = excluded.observed_at, snapshot = excluded.snapshot
    `,
      )
      .run(
        snapshot.boxId,
        station,
        new Date().toISOString(),
        JSON.stringify(snapshot),
      );
  }

  knownFiles(boxId) {
    return this.#db
      .prepare('SELECT file_number AS file FROM bridge_cursors WHERE box_id=?')
      .all(boxId);
  }

  cursor(boxId, file) {
    return (
      this.#db
        .prepare(
          `
      SELECT last_passing FROM bridge_cursors WHERE box_id = ? AND file_number = ?
    `,
        )
        .get(boxId, file)?.last_passing ?? 0
    );
  }

  saveBatch(station, boxId, file, rows, receivedAt) {
    const exists = this.#db.prepare(`
      SELECT raw_line FROM bridge_passings WHERE box_id = ? AND file_number = ? AND passing_no = ?
    `);
    const insert = this.#db.prepare(
      'INSERT INTO bridge_passings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      let last = this.cursor(boxId, file);
      let added = 0;
      for (const row of rows) {
        if (row.boxId !== boxId || row.file !== file)
          throw new Error('Passing sai hộp hoặc tệp.');
        if (row.number <= last) {
          if (exists.get(boxId, file, row.number)?.raw_line !== row.raw) {
            throw new Error('Cùng định danh passing nhưng khác dòng gốc.');
          }
          continue;
        }
        if (row.number !== last + 1)
          throw new Error('Thiếu lượt trước passing ' + row.number);
        insert.run(
          boxId,
          file,
          row.number,
          station,
          row.code,
          row.eventId,
          row.date,
          row.time,
          receivedAt,
          row.raw,
        );
        if (row.parseError)
          this.quarantine(
            boxId,
            file,
            row.number,
            [row.raw.slice(0, -2)],
            receivedAt,
            row.parseError,
          );
        this.outbox.enqueue({
          parse_issue: row.parseError ? 'INVALID_PASSING' : null,
          box_id: boxId,
          file_number: file,
          passing_no: row.number,
          raw_line: row.raw,
          code: row.code,
          event_id: row.eventId,
          device_date: row.date,
          device_time: row.time,
        });
        last = row.number;
        added++;
      }
      this.#db
        .prepare(
          `
        INSERT INTO bridge_cursors VALUES (?, ?, ?)
        ON CONFLICT(box_id, file_number) DO UPDATE SET last_passing = excluded.last_passing
      `,
        )
        .run(boxId, file, last);
      this.#db.exec('COMMIT');
      return added;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
