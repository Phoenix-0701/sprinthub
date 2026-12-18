import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SprintHubLedger,
  excludePassing,
} from '../src/bridge/sprinthub-ledger.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { connectDecoder, decoderLines } from '../src/bridge/connection.mjs';
import {
  collectCurrent,
  identify,
  parsePassing,
} from '../src/bridge/collect.mjs';
import { BridgeStore } from '../src/bridge/store.mjs';

const {
  scenarios: [race, relative],
} = JSON.parse(
  readFileSync(new URL('./fixtures/race-result-2.9.json', import.meta.url)),
);
const sample = race.steps.find((s) => s.request === '1:2\r\n').response;
const rows = sample.split('\r\n').slice(0, 2);
const boxId = 'D-7001';
const headers = {
  GETPROTOCOL: 'GETPROTOCOL;1.1;1.0;3.2',
  'SETPROTOCOL;2.9': 'SETPROTOCOL;2.9;1.0;3.2',
  'GETCONFIG;GENERAL;BOXNAME':
    'GETCONFIG;GENERAL;BOXNAME;Some other name;D-7001',
  GETMODE: 'GETMODE;OPERATION',
  GETTIME: 'GETTIME;0000-00-01;00:00:02.012',
  GETSYSTIME: 'GETSYSTIME;2026-12-07;11:01:02.345;+07:00',
  GETSTATUS:
    'GETSTATUS;0000-00-01;00:00:02.012;1;11111111;1;7;0;;1;100;25;25;0;0;;;;;;1;0;0;0',
  PASSINGS: 'PASSINGS;2;7',
  LISTFILES: 'LISTFILES;2;6,0,,;7,2,,',
};

test('P2-10 preserves old quarantine rows and separates batch failures from a bad first passing', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sprinthub-quarantine-'));
  const file = join(dir, 'old.sqlite');
  t.after(() => rmSync(dir, { recursive: true }));
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE bridge_quarantine (
    box TEXT NOT NULL, file INTEGER NOT NULL, first_no INTEGER NOT NULL,
    received_at TEXT NOT NULL, raw_batch TEXT NOT NULL, issue TEXT NOT NULL,
    PRIMARY KEY(box,file,first_no));
    INSERT INTO bridge_quarantine VALUES('D-7',6,3,'previous','old data','prior issue');`);
  old.close();
  const store = new BridgeStore(file);
  try {
    const db = store.outbox.db;
    let frame = ['bad frame', rows[1]];
    const conn = { request: async (cmd) => headers[cmd] ?? frame };
    const identity = await identify(conn, boxId);
    const collect = () => collectCurrent(conn, store, 'START', identity);
    await assert.rejects(collect(), /hộp/);
    await assert.rejects(collect(), /hộp/);
    assert.equal(store.cursor(boxId, 7), 0);
    const parts = rows[0].split(';');
    parts[2] = '2026-02-31';
    frame = [parts.join(';'), rows[1]];
    await collect();
    assert.equal(store.cursor(boxId, 7), 2);
    const issues = db
      .prepare(
        'SELECT scope,issue,raw_batch FROM bridge_quarantine WHERE file=7 AND first_no=1 ORDER BY scope',
      )
      .all();
    assert.deepEqual(
      issues.map((r) => r.scope),
      ['BATCH', 'PASSING'],
    );
    assert.match(issues[0].raw_batch, /bad frame/);
    assert.match(issues[1].raw_batch, /2026-02-31/);
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM bridge_passings').get().n,
      2,
    );
    assert.equal(
      db.prepare('SELECT issue FROM bridge_outbox WHERE passing_no=1').get()
        .issue,
      'INVALID_PASSING',
    );
  } finally {
    store.close();
  }
  const reopened = new BridgeStore(file);
  try {
    const db = reopened.outbox.db;
    assert.equal(
      db.prepare('SELECT count(*) AS n FROM bridge_quarantine').get().n,
      3,
    );
    assert.equal(
      db.prepare('SELECT raw_batch FROM bridge_quarantine WHERE file=6').get()
        .raw_batch,
      'old data',
    );
  } finally {
    reopened.close();
  }
});

test('response framing survives every byte boundary, UTF-8 and coalesced records', async () => {
  const message = Buffer.from('Hộp số 1\r\n' + sample);
  for (let i = 0; i <= message.length; i++) {
    const lines = await Array.fromAsync(
      decoderLines([message.subarray(0, i), message.subarray(i)]),
    );
    assert.deepEqual(lines, ['Hộp số 1', ...rows, '']);
  }
  await assert.rejects(
    Array.fromAsync(decoderLines([Buffer.from('1;0125\r')])),
    /giữa dòng/,
  );
  await assert.rejects(
    Array.fromAsync(decoderLines([Buffer.from('a\nb\r\n')])),
    /không hợp lệ/,
  );
});

test('a reread is idempotent, conflicts and noncontiguous batches roll back', () => {
  const store = new BridgeStore(':memory:');
  const [a, b] = rows.map(parsePassing);
  const save = (batch) =>
    store.saveBatch('START', boxId, 7, batch, '2026-12-07T07:08:09.000Z');
  try {
    assert.equal(save([a]), 1);
    assert.equal(save([a]), 0);
    assert.equal(save([a, b]), 1);
    const third = parsePassing(rows[1].replace(/^2;/, '3;'));
    assert.throws(
      () => save([third, parsePassing(rows[0].replace('0125', '0126'))]),
      /khác dòng gốc/,
    );
    assert.equal(store.cursor(boxId, 7), 2);
    assert.throws(
      () => save([parsePassing(rows[1].replace(/^2;/, '4;'))]),
      /Thiếu lượt/,
    );
    assert.equal(save([third]), 1);
    const relativeRaw = relative.steps
      .find((s) => s.request === '1:1\r\n')
      .response.slice(0, -2);
    const rel = parsePassing(relativeRaw.slice(0, -2));
    assert.equal(rel.date, '0000-00-01');
    assert.equal(rel.raw, relativeRaw);
    assert.equal(
      store.saveBatch('CP1', rel.boxId, 7, [rel], '2026-12-07T08:09:10.000Z'),
      1,
    );
  } finally {
    store.close();
  }
});

test('collection rejects a switched file, short range, missing terminator and stalled decoder', async (t) => {
  let reply;
  const server = createServer(async (socket) => {
    try {
      for await (const command of decoderLines(socket)) {
        if (Object.hasOwn(headers, command))
          socket.write(headers[command] + '\r\n');
        else if (command === '1:2') {
          if (reply === 'disconnect') {
            socket.end(rows[0] + '\r\n');
            return;
          }
          if (reply === 'stall') continue;
          // Split inside CRLF, then deliver the remaining records together.
          const split = reply.indexOf('\r') + 1;
          socket.write(reply.slice(0, split));
          await sleep(2);
          socket.write(reply.slice(split));
        }
      }
    } catch {
      socket.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const store = new BridgeStore(':memory:');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  async function collect(expectedId = boxId) {
    const connection = await connectDecoder({
      host: '127.0.0.1',
      port: server.address().port,
      timeoutMs: 500,
    });
    try {
      const identity = await identify(connection, expectedId);
      return await collectCurrent(connection, store, 'START', identity);
    } finally {
      connection.close();
    }
  }
  await assert.rejects(collect('D-7003'), /Chờ hộp/);
  for (const bad of [
    sample.replace(';7;1;D-7001', ';8;1;D-7001'),
    rows[0] + '\r\n\r\n',
    'ONLY 0\r\n',
    'disconnect',
    'stall',
  ]) {
    reply = bad;
    await assert.rejects(collect());
    assert.equal(store.cursor(boxId, 7), 0);
  }
  reply = sample;
  const result = await collect();
  assert.equal(result.added, 2);
  assert.equal(result.boxName, 'Some other name');
  assert.equal(result.timingClock.date, '0000-00-01');
  assert.equal(result.systemClock.offset, '+07:00');
  assert.equal(result.timeSource, 'MANUAL');
});

test('each complete batch commits independently; the next poll resumes exactly at the failed range', async () => {
  const store = new BridgeStore(':memory:');
  const ranges = [];
  let failLast = true;
  const connection = {
    async request(command) {
      if (command === 'PASSINGS') return 'PASSINGS;65;7';
      if (command === 'LISTFILES') return 'LISTFILES;1;7,65,,';
      if (Object.hasOwn(headers, command)) return headers[command];
      const [start, count] = command.split(':').map(Number);
      ranges.push(command);
      if (start === 65 && failLast) return [];
      return Array.from({ length: count }, (_, i) =>
        rows[0].replace(/^1;/, start + i + ';'),
      );
    },
  };
  try {
    const id = await identify(connection, boxId);
    await assert.rejects(
      collectCurrent(connection, store, 'START', id),
      /thiếu lượt/,
    );
    assert.equal(store.cursor(boxId, 7), 64);
    failLast = false;
    const result = await collectCurrent(connection, store, 'START', id);
    assert.equal(result.added, 1);
    assert.equal(result.last, 65);
    assert.deepEqual(ranges, ['1:64', '65:1', '65:1']);
  } finally {
    store.close();
  }
});

test('historical GETFILE rejects mismatched headers, partial frames and inconsistent file lists before commit', async (t) => {
  let historical, list;
  const server = createServer(async (socket) => {
    try {
      for await (const command of decoderLines(socket)) {
        if (command === 'LISTFILES') socket.write(list + '\r\n');
        else if (command === 'GETFILE;6;1:2') socket.end(historical);
        else socket.write(headers[command] + '\r\n');
      }
    } catch {
      socket.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const store = new BridgeStore(':memory:');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const collect = async () => {
    const c = await connectDecoder({
      host: '127.0.0.1',
      port: server.address().port,
    });
    try {
      return await collectCurrent(c, store, 'START', await identify(c, boxId));
    } finally {
      c.close();
    }
  };
  for (list of [
    'LISTFILES;2;7,2,,',
    'LISTFILES;2;7,2,,;7,2,,',
    'LISTFILES;1;7,1,,',
  ]) {
    await assert.rejects(collect(), /LISTFILES|Danh sách/);
  }
  list = 'LISTFILES;2;7,2,,;6,2,,';
  const data = sample.replaceAll(';7;', ';6;');
  for (historical of [
    'GETFILE;ERROR\r\n',
    'GETFILE;7\r\n' + data,
    'GETFILE;6\r\nONLY 0\r\n',
    'GETFILE;6\r\n' + sample,
    'GETFILE;6\r\n' + data.slice(0, -2),
  ]) {
    await assert.rejects(collect());
    assert.equal(store.cursor(boxId, 6), 0);
    assert.equal(store.cursor(boxId, 7), 0);
  }
});

test('P1-08 captures A and C, holds B across restart until a reviewed decision, never guesses identity', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sprint-passing-'));
  const file = join(dir, 'test.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const b = rows[1].replace('07:01:15.005', 'invalid');
  const c = rows[1].replace(/^2;/, '3;');
  const connection = {
    async request(cmd) {
      if (cmd === 'PASSINGS') return 'PASSINGS;3;7';
      if (cmd === 'LISTFILES') return 'LISTFILES;1;7,3,,';
      return headers[cmd] ?? [rows[0], b, c];
    },
  };
  const open = (store) =>
    new SprintHubLedger(
      store.outbox.db,
      'http://127.0.0.1/api/v1',
      'DEMO',
      [{ box: boxId, checkpoint: 'START' }],
      store.outbox.mapping,
    );
  let store = new BridgeStore(file);
  try {
    const id = await identify(connection, boxId);
    const result = await collectCurrent(connection, store, 'START', id);
    assert.equal(result.last, 3);
    let ledger = open(store);
    ledger.enroll(boxId);
    const ready = ledger.pending(boxId, Date.now());
    assert.deepEqual(
      ready.map((r) => r.seq),
      [1, 3],
    );
    for (const row of ready) ledger.finish(row, { status: 'OK' });
    store.close();
    store = new BridgeStore(file);
    ledger = open(store);
    ledger.enroll(boxId);
    assert.deepEqual(
      { ...ledger.progress(boxId) },
      { lastCapturedSeq: 3, lastAckedSeq: 1, pendingBufferCount: 1 },
    );
    const db = store.outbox.db;
    assert.equal(
      db
        .prepare('SELECT raw_line FROM bridge_passings WHERE passing_no=2')
        .get().raw_line,
      b + '\r\n',
    );
    assert.equal(
      db.prepare('SELECT issue FROM bridge_outbox WHERE passing_no=2').get()
        .issue,
      'INVALID_PASSING',
    );
    assert.equal(
      (await collectCurrent(connection, store, 'START', id)).added,
      0,
    );
    assert.throws(() => excludePassing(db, 'rr:D-7001:7:2', '', 'lost'));
    excludePassing(db, 'rr:D-7001:7:2', 'BTC', 'Đối chiếu sổ tay');
    assert.equal(ledger.progress(boxId).lastAckedSeq, 3);
    assert.equal(
      db.prepare('SELECT reviewer FROM sprinthub_reviews').get().reviewer,
      'BTC',
    );
  } finally {
    store.close();
  }
});
