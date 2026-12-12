import { DatabaseSync } from 'node:sqlite';

const vietnamOffsetMs = 7 * 60 * 60 * 1000;

function deviceTimestamp(instant) {
  const local = new Date(instant.getTime() + vietnamOffsetMs).toISOString();
  return [local.slice(0, 10), local.slice(11, 23)];
}

export class Decoder {
  #db;
  #clock;
  #boxId;
  #file;
  #startedAt = null;
  #relativeClock = false;
  #zeroMs = null;

  constructor(databasePath, clock = () => new Date(), boxId = 'D-7001') {
    this.#clock = clock;
    this.#boxId = boxId;
    this.#db = new DatabaseSync(databasePath);
    try {
      // One device owns its data file. TCP clients share the device instance.
      this.#db.exec(`
        PRAGMA locking_mode = EXCLUSIVE;
        PRAGMA foreign_keys = ON;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS timing_files (number INTEGER PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS passings (
          file_number INTEGER NOT NULL REFERENCES timing_files(number),
          number INTEGER NOT NULL,
          fields TEXT NOT NULL,
          PRIMARY KEY (file_number, number)
        ) WITHOUT ROWID;
        INSERT INTO timing_files (number)
          SELECT 6 WHERE NOT EXISTS (SELECT 1 FROM timing_files);
        COMMIT;
      `);
      this.#file = this.#db.prepare('SELECT MAX(number) AS n FROM timing_files').get().n;
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  get boxId() {
    return this.#boxId;
  }

  get clockFields() {
    return deviceTimestamp(this.#clock());
  }

  get relativeClock() {
    return this.#relativeClock;
  }

  setRelativeClock(enabled) {
    if (this.mode !== 'TEST') throw new Error('Chỉ đổi đồng hồ khi thảm ở TEST.');
    this.#relativeClock = enabled;
  }

  get timingClockFields() {
    if (!this.#relativeClock) return this.clockFields;
    const elapsed = this.#zeroMs === null ? 0 : Math.max(0, this.#clock().getTime() - this.#zeroMs);
    const day = String(Math.floor(elapsed / 86400000)).padStart(2, '0');
    return ['0000-00-' + day, new Date(elapsed).toISOString().slice(11, 23)];
  }

  get statusFields() {
    // Demo mains power, eight available UHF ports, no GPS or active extension.
    return [
      ...this.timingClockFields, 1, '11111111', Number(this.mode === 'OPERATION'),
      this.#file, 0, '', 1, 100, 25, 25, 0, 0, '', '', '', '', '',
      Number(!this.relativeClock || this.mode === 'OPERATION'), 0, 0, 0, // Manual source, no standby.
    ];
  }

  get mode() {
    return this.#startedAt === null ? 'TEST' : 'OPERATION';
  }

  start() {
    if (this.#startedAt !== null) return 'STARTOPERATION;OPERATIONMODE;' + this.#startedAt;
    const instant = this.#clock();
    const stamp = this.relativeClock ? '0000-00-00;00:00:00.000' : deviceTimestamp(instant).join(';');
    this.#openFile();
    if (this.relativeClock) this.#zeroMs = instant.getTime();
    this.#startedAt = stamp;
    return 'STARTOPERATION;OK;' + stamp;
  }

  #openFile() {
    const insert = this.#db.prepare('INSERT INTO timing_files DEFAULT VALUES').run();
    this.#file = Number(insert.lastInsertRowid);
  }

  newFile() {
    if (this.#startedAt === null) return 'NEWFILE;TESTMODE';
    this.#openFile();
    return 'NEWFILE;OK;' + this.#file;
  }

  stop() {
    if (this.#startedAt === null) return 'STOPOPERATION;TESTMODE';
    this.#startedAt = null;
    this.#zeroMs = null;
    return 'STOPOPERATION;OK';
  }

  crossMat({ code, eventId = '8801', hits = 5, maxRssi = 21, antenna = 2 }) {
    if (typeof code !== 'string' || !/^[\w-]+$/.test(code)) {
      throw new Error('Mã thẻ cần có chữ, số, gạch ngang hoặc gạch dưới.');
    }
    if (typeof eventId !== 'string' || !/^\d*$/.test(eventId) ||
        !Number.isSafeInteger(hits) || hits < 1 ||
        !Number.isInteger(maxRssi) || maxRssi < 0 || maxRssi > 31 ||
        !Number.isInteger(antenna) || antenna < 1 || antenna > 8) {
      throw new Error('Kiểm tra thông số của thẻ thụ động.');
    }
    if (this.#startedAt === null) return null;
    const [date, time] = this.timingClockFields;
    const fields = [
      code, date, time, eventId, hits, maxRssi, '', 0,
      '', '', '', '', '', '', '', this.#boxId, this.#file, antenna, this.#boxId,
    ].join(';');
    // Allocate the number and persist the record in a single SQLite statement.
    return this.#db.prepare(`
      INSERT INTO passings (file_number, number, fields)
      SELECT ?, COALESCE(MAX(number), 0) + 1, ? FROM passings WHERE file_number = ?
      RETURNING number
    `).get(this.#file, fields, this.#file).number;
  }

  get count() {
    return this.#countIn(this.#file);
  }

  #countIn(file) {
    return this.#db.prepare(
      'SELECT COALESCE(MAX(number), 0) AS n FROM passings WHERE file_number = ?',
    ).get(file).n;
  }

  get fileNumber() {
    return this.#file;
  }

  listFiles() {
    const files = this.#db.prepare(`
      SELECT f.number, (SELECT COALESCE(MAX(p.number), 0) FROM passings AS p
        WHERE p.file_number = f.number) AS count FROM timing_files AS f ORDER BY f.number
    `).all();
    return ['LISTFILES', files.length, ...files.map((f) => [f.number, f.count, '', ''].join(','))].join(';');
  }

  getFile(file, first, count) {
    if (!this.#db.prepare('SELECT 1 FROM timing_files WHERE number = ?').get(file)) {
      return 'GETFILE;ERROR\r\n';
    }
    const header = 'GETFILE;' + file + '\r\n';
    if (first !== undefined) return header + this.read(first, count, file);
    return header + (this.#countIn(file) ? this.read(1, -1, file) : '\r\n');
  }

  read(first, count, file = this.#file) {
    const rows = this.#db.prepare(`
      SELECT number, fields FROM passings WHERE file_number = ? AND number >= ?
      ORDER BY number LIMIT ?
    `).all(file, first, count);
    if (!rows.length) return 'ONLY ' + this.#countIn(file) + '\r\n';
    return rows.map((row) => row.number + ';' + row.fields).join('\r\n') + '\r\n\r\n';
  }

  history(before = null, limit = 12) {
    const clause = before ? 'WHERE (file_number, number) < (?, ?)' : '';
    const params = before ? [before.file, before.number, limit + 1] : [limit + 1];
    const rows = this.#db.prepare(`
      SELECT file_number AS file, number, fields FROM passings ${clause}
      ORDER BY file_number DESC, number DESC LIMIT ?
    `).all(...params);
    const more = rows.length > limit;
    const items = rows.slice(0, limit).map(({ file, number, fields }) => {
      const [code, date, time] = fields.split(';', 3);
      return { file, number, code, date, time, raw: number + ';' + fields };
    });
    const last = items.at(-1);
    return { items, next: more ? { file: last.file, number: last.number } : null };
  }

  close() {
    this.#db.close();
  }
}

// The single-mat T02 CLI and its callers use this name.
export { Decoder as StartDecoder };
