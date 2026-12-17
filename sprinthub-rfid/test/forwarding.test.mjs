import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compileMapping, loadMapping, normalize } from '../src/bridge/normalize.mjs';
import { parsePassing } from '../src/bridge/collect.mjs';
import { deliveryDetails } from '../src/bridge/outbox.mjs';
import { BridgeStore } from '../src/bridge/store.mjs';
import { forwardBatch, runSender } from '../src/bridge/forward.mjs';
import { startReceiver } from '../src/receiver.mjs';
import { startControlRoom } from '../src/web/control-room.mjs';

const run = promisify(execFile);
const bridge = fileURLToPath(new URL('../src/bridge/start.mjs', import.meta.url));
const box = 'D-7001';
const received = '2026-12-09T12:34:56.000Z';
const rule = { box, fromFile: 7, toFile: 7, race: 'DEMO', station: 'START', offset: '+07:00' };
const tag = { race: 'DEMO', bibSet: '8801', code: '125', chip: 'A' };
const row = { box_id: box, file_number: 7, passing_no: 1, event_id: '8801', code: '125',
  device_date: '2026-12-07', device_time: '00:00:01.234' };
const relativeLine = '1;TEAM-0098;0000-00-01;00:00:01.234;0;3;16;;0;;;;;;;;D-7001;7;1;D-7001';
const raw = '1;125;2026-12-07;00:00:01.234;8801;3;16;;0;;;;;;;;D-7001;7;1;D-7001';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sprinthub-t06-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('bib sets, leading zeroes, race and device file scope are independent', () => {
  const demo = loadMapping();
  assert.equal(normalize(demo, row).payload.chip, 'CHIP-A125');
  assert.equal(normalize(demo, { ...row, event_id: '8802' }).payload.chip, 'CHIP-B125');
  assert.equal(normalize(demo, { ...row, code: '0125' }).payload.chip, 'CHIP-A0125');
  const other = { ...rule, race: 'B', station: 'FINISH-B', fromFile: 8, toFile: 9 };
  const mapping = compileMapping({ assignments: [rule, other], tags: [tag, { ...tag, race: 'B', chip: 'B125' }] });
  const second = normalize(mapping, { ...row, file_number: 8 }).payload;
  assert.deepEqual([second.chip, second.race, second.station], ['B125', 'B', 'FINISH-B']);
  assert.notEqual(second.id, normalize(mapping, row).id);
  assert.match(normalize(mapping, { ...row, file_number: 10 }).issue, /hộp/);
  assert.match(normalize(mapping, { ...row, event_id: '8802' }).issue, /thẻ/);
  for (const set of ['', '0']) assert.equal(normalize(demo, { ...row, event_id: set, code: 'TEAM-0098' }).payload.chip, 'CHIP-TEAM-0098');
  assert.throws(() => compileMapping({ assignments: [rule, rule], tags: [] }), /chồng/);
  assert.throws(() => compileMapping({ assignments: [], tags: [tag, tag] }), /Trùng/);
});

test('time conversion preserves milliseconds, validates calendar and requires file-specific evidence for relative days', () => {
  const mapping = (r) => compileMapping({ assignments: [r], tags: [tag] });
  const resolve = (r, date) => normalize(mapping(r), { ...row, device_date: date });
  assert.equal(resolve(rule, '2026-12-07').payload.passedAt, '2026-12-06T17:00:01.234Z');
  assert.equal(resolve(rule, '2026-02-29').issue, 'INVALID_PASSING');
  assert.match(resolve({ ...rule, offset: null }, '2026-12-07').issue, /offset/);
  assert.match(resolve(rule, '0000-00-01').issue, /tham chiếu/);
  const anchored = { ...rule, relativeZeroUtc: '2026-12-01T18:00:00.000Z' };
  assert.equal(resolve(anchored, '0000-00-01').payload.passedAt, '2026-12-02T18:00:01.234Z');
  assert.throws(() => mapping({ ...anchored, toFile: 10 }), /một tệp/);
});

test('legacy and blocked passings retain raw evidence and are repaired on restart; normalized payload is frozen', (t) => {
  const dbPath = join(workspace(t), 'bridge.sqlite');
  const make = (r) => compileMapping({ assignments: [r], tags: [{ race: 'DEMO', code: 'TEAM-0098', chip: 'TEAM' }] });
  let store = new BridgeStore(dbPath, make(rule));
  try { store.saveBatch('START', box, 7, [parsePassing(relativeLine)], received); } finally { store.close(); }
  const db = new DatabaseSync(dbPath);
  try {
    assert.match(deliveryDetails(db, box, 7, 1).issue, /tham chiếu/);
    db.exec('DROP TABLE bridge_outbox'); // Simulate the T05 schema without touching the source rows.
    store = new BridgeStore(dbPath, make(rule));
    store.close();
    assert.equal(deliveryDetails(db, box, 7, 1).state, 'BLOCKED');
    store = new BridgeStore(dbPath, make({ ...rule, relativeZeroUtc: '2026-12-01T00:00:00.000Z' }));
    store.close();
    const fixed = deliveryDetails(db, box, 7, 1);
    assert.equal(fixed.state, 'PENDING');
    assert.equal(fixed.payload.passedAt, '2026-12-02T00:00:01.234Z');
    store = new BridgeStore(dbPath, make({ ...rule, relativeZeroUtc: '2025-01-01T00:00:00.000Z' }));
    store.close();
    assert.deepEqual(deliveryDetails(db, box, 7, 1), fixed);
    const source = db.prepare('SELECT * FROM bridge_passings').get();
    assert.equal(source.raw_line, relativeLine + '\r\n');
    assert.equal(source.received_at, received);
    assert.equal(source.device_date, '0000-00-01');
  } finally { db.close(); }
});

test('outage, timeout after durable receipt, and restart result in one accepted event and a matching ACK', async (t) => {
  const dir = workspace(t), path = join(dir, 'receiver.sqlite'), bridgeDb = join(dir, 'bridge.sqlite');
  let receiver = await startReceiver({ path, port: 0 });
  const { port } = receiver;
  await receiver.close();
  receiver = null;
  let store = new BridgeStore(bridgeDb);
  const lookup = new DatabaseSync(bridgeDb, { readOnly: true });
  try {
    store.saveBatch('START', box, 7, [parsePassing(raw)], received);
    assert.equal((await forwardBatch(store.outbox, port)).failed, 1);
    assert.equal(deliveryDetails(lookup, box, 7, 1).state, 'PENDING');
    receiver = await startReceiver({ path, port, ackDelayMs: 2000 });
    await sleep(1050);
    assert.equal((await forwardBatch(store.outbox, port, { timeoutMs: 250 })).failed, 1);
    const sink = new DatabaseSync(path, { readOnly: true });
    let first;
    try { first = sink.prepare('SELECT * FROM receiver_passings').get(); } finally { sink.close(); }
    assert.equal(first.id, 'rr:D-7001:7:1');
    assert.equal(deliveryDetails(lookup, box, 7, 1).acked_at, null);
    store.close();
    store = new BridgeStore(bridgeDb);
    await receiver.close();
    receiver = await startReceiver({ path, port });
    await sleep(2050);
    assert.equal((await forwardBatch(store.outbox, port)).acked, 1);
    const final = deliveryDetails(lookup, box, 7, 1);
    assert.equal(final.state, 'ACKED');
    assert.equal(final.attempts, 3);
    assert.deepEqual(final.receipt, { status: 'ACK', id: first.id, digest: first.digest, storedAt: first.stored_at });
    assert.equal((await forwardBatch(store.outbox, port)).claimed, 0);
    const conflict = await fetch('http://127.0.0.1:' + port + '/passings', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...final.payload, chip: 'OTHER' }) });
    assert.equal(conflict.status, 409);
    const sink2 = new DatabaseSync(path, { readOnly: true });
    try {
      assert.deepEqual(sink2.prepare('SELECT * FROM receiver_passings').all(), [first]);
    } finally { sink2.close(); }
  } finally {
    await receiver?.close();
    lookup.close();
    store.close();
  }
});

test('only the current lease may settle a delivery; HTTP 200 with the wrong identity stays pending', async (t) => {
  const bridgeDb = join(workspace(t), 'bridge.sqlite');
  const store = new BridgeStore(bridgeDb), db = new DatabaseSync(bridgeDb);
  const fake = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ACK', id: 'wrong' }));
  });
  fake.listen(0, '127.0.0.1');
  await once(fake, 'listening');
  try {
    store.saveBatch('START', box, 7, [parsePassing(raw)], received);
    const old = store.outbox.claim(1, 1000);
    assert.equal(store.outbox.claim(999, 1500), undefined);
    const next = store.outbox.claim(1000, 2000);
    assert.notEqual(next.lease, old.lease);
    assert.equal(store.outbox.acknowledge(old, {}), 0);
    assert.equal(store.outbox.failed(old, 'late', 0, true), 0);
    assert.equal(store.outbox.failed(next, 'retry', 0, false), 1);
    const result = await forwardBatch(store.outbox, fake.address().port);
    assert.equal(result.failed, 1);
    assert.match(deliveryDetails(db, box, 7, 1).issue, /ACK sai/);
    assert.equal(deliveryDetails(db, box, 7, 1).state, 'PENDING');
  } finally {
    await new Promise((resolve) => fake.close(resolve));
    db.close();
    store.close();
  }
});

test('web scan to TCP bridge CLI to test receiver distinguishes two BIB sets and exposes per-event status', async (t) => {
  const dir = workspace(t), db = join(dir, 'bridge.sqlite');
  const room = await startControlRoom({ dataDir: dir, webPort: 0, tcpPorts: [0, 0, 0] });
  const sink = await startReceiver({ path: join(dir, 'receiver.sqlite'), port: 0 });
  async function request(route, body) {
    return fetch(room.url + '/api/stations' + route, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
  }
  try {
    const stations = await (await request('')).json();
    const args = [bridge, '--db', db, '--ports', stations.map((s) => s.port).join(','), '--once'];
    assert.equal((await request('/START/mode', { mode: 'OPERATION' })).status, 200);
    for (const eventId of ['8801', '8802', '9999']) {
      assert.equal((await request('/START/scans', { code: '125', eventId })).status, 201);
    }
    assert.equal((await request('/START/scans', { code: '125', eventId: 'bad' })).status, 400);
    await run(process.execPath, [...args, '--receiver-port', String(sink.port)], { windowsHide: true });
    const { items } = await (await request('/START/history')).json();
    assert.deepEqual(items.map((r) => r.delivery.state), ['BLOCKED', 'ACKED', 'ACKED']);
    assert.deepEqual(items.slice(1).map((r) => r.delivery.payload.chip), ['CHIP-B125', 'CHIP-A125']);
    assert.ok(items.every((r) => r.receivedAt));
    assert.ok(items[0].delivery.issue.includes('thẻ'));
    assert.equal((await request('/START/clock', { relative: true })).status, 409);
    await request('/START/mode', { mode: 'TEST' });
    assert.equal((await request('/START/clock', { relative: true })).status, 200);
    await request('/START/mode', { mode: 'OPERATION' });
    await request('/START/scans', { code: '125', eventId: '8801' });
    await run(process.execPath, [...args, '--receiver-port', String(sink.port)], { windowsHide: true });
    const relative = (await (await request('/START/history')).json()).items[0];
    assert.equal(relative.date, '0000-00-00');
    assert.match(relative.delivery.issue, /tham chiếu/);
    assert.equal(relative.delivery.payload, null);
    const show = await run(process.execPath, [...args, '--show', 'D-7001/7/2'], { windowsHide: true });
    const shown = JSON.parse(show.stdout);
    assert.equal(shown.delivery.id, items[1].delivery.receipt.id);
    assert.equal(shown.raw_line, items[1].raw + '\r\n');
  } finally {
    await room.close();
    await sink.close();
  }
});

test('a failed outbox write rolls back the raw passing and cursor as one transaction', (t) => {
  const path = join(workspace(t), 'bridge.sqlite');
  const store = new BridgeStore(path), db = new DatabaseSync(path);
  try {
    db.exec("CREATE TRIGGER simulate_full BEFORE INSERT ON bridge_outbox BEGIN SELECT RAISE(ABORT, 'outbox write failed'); END");
    assert.throws(() => store.saveBatch('START', box, 7, [parsePassing(raw)], received), /write failed/);
    assert.equal(store.cursor(box, 7), 0);
    assert.equal(db.prepare('SELECT count(*) n FROM bridge_passings').get().n, 0);
    db.exec('DROP TRIGGER simulate_full');
    assert.equal(store.saveBatch('START', box, 7, [parsePassing(raw)], received), 1);
    assert.equal(deliveryDetails(db, box, 7, 1).state, 'PENDING');
  } finally { db.close(); store.close(); }
});

test('one-shot sending drains every eligible batch, retaining distinct passing IDs', async (t) => {
  const dir = workspace(t);
  const store = new BridgeStore(join(dir, 'bridge.sqlite'));
  const sinkPath = join(dir, 'receiver.sqlite');
  const sink = await startReceiver({ path: sinkPath, port: 0 });
  try {
    const rows = Array.from({ length: 35 }, (_, i) => parsePassing(raw.replace(/^1;/, (i + 1) + ';')));
    store.saveBatch('START', box, 7, rows, received);
    assert.equal(await runSender(store.outbox, sink.port, new AbortController().signal, true), true);
    const db = new DatabaseSync(sinkPath, { readOnly: true });
    try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receiver_passings').get().n, 35); }
    finally { db.close(); }
    assert.equal((await forwardBatch(store.outbox, sink.port)).claimed, 0);
  } finally { store.close(); await sink.close(); }
});
