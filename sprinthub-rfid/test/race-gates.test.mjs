import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBridgeConfig } from '../src/bridge/config.mjs';
import { BridgeStore } from '../src/bridge/store.mjs';
import { compileMapping } from '../src/bridge/normalize.mjs';
import { configureCourses, routes } from '../src/bridge/routes.mjs';
import { parsePassing, collectCurrent } from '../src/bridge/collect.mjs';
import { SprintHubAdapter, antennaReady } from '../src/bridge/sprinthub.mjs';
import {
  excludePassing,
  sprintHubDelivery,
} from '../src/bridge/sprinthub-ledger.mjs';
import { gateObservation } from '../src/bridge/gate.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';

const rule = {
  race: 'race',
  box: 'D-1',
  station: 'PAD',
  fromFile: 8,
  offset: '+00:00',
  markerCodes: ['99999'],
};
const tag = { race: 'race', chip: 'A', code: '1', bibSet: '88' };
const fixture = () => ({
  assignments: [rule, { ...rule, box: 'D-2' }],
  tags: [
    { ...tag, course: '5K' },
    { ...tag, code: '2', chip: 'B', course: '10K' },
  ],
  courses: [
    {
      race: 'race',
      id: '5K',
      visits: [
        {
          gate: 'PAD',
          checkpoint: 'start5',
          fromUtc: '2026-12-14T06:00:00.000Z',
          untilUtc: '2026-12-14T06:15:00.000Z',
        },
        {
          gate: 'PAD',
          checkpoint: 'lap5',
          fromUtc: '2026-12-14T06:15:00.000Z',
          untilUtc: '2026-12-14T06:30:00.000Z',
        },
        {
          gate: 'PAD',
          checkpoint: 'end5',
          fromUtc: '2026-12-14T06:30:00.000Z',
          untilUtc: '2026-12-14T07:00:00.000Z',
        },
      ],
    },
    {
      race: 'race',
      id: '10K',
      visits: [{ gate: 'PAD', checkpoint: 'start10' }],
    },
  ],
});
const target = () => ({
  baseUrl: 'http://127.0.0.1:1234/api/v1',
  raceId: 'race',
  gates: [
    {
      id: 'PAD',
      sources: [{ box: 'D-1' }, { box: 'D-2' }],
      stations: ['start5', 'lap5', 'end5', 'start10'].map((checkpoint) => ({
        checkpoint,
        key: 'key-' + checkpoint,
      })),
    },
  ],
});
const stamp = '2026-12-14T06:30:00.000Z';
const row = (no, code, time = '06:00:10.000', box = 'D-1', marker = false) =>
  parsePassing(
    [
      no,
      code,
      '2026-12-14',
      time,
      marker ? 0 : 88,
      marker ? 1 : 4,
      marker ? 0 : 20,
      '',
      0,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      'Display',
      8,
      2,
      box,
    ].join(';'),
  );
function local(t, config = target()) {
  const mapping = compileMapping(fixture());
  configureCourses(mapping, config);
  const store = new BridgeStore(':memory:', mapping);
  t.after(() => store.close());
  const adapter = new SprintHubAdapter(store, config);
  return { store, adapter, db: store.outbox.db, ledger: adapter.ledger };
}

test('T12 rejects missing or malformed ports and checks the exact required mask', () => {
  assert(!antennaReady('00000000'));
  assert(!antennaReady('1111'));
  assert(!antennaReady('11100000', '10010000'));
  assert(antennaReady('11100000', '10100000'));
  assert.throws(
    () =>
      compileMapping({
        assignments: [{ ...rule, requiredAntennas: '0' }],
        tags: [],
      }),
    /requiredAntennas/,
  );
});

test('T12 keeps the cursor on an ambiguous reply with no file number', async (t) => {
  const { store, db, adapter } = local(t);
  const connection = {
    request: async (cmd) =>
      ({
        GETMODE: 'GETMODE;OPERATION',
        GETTIME: 'GETTIME;2026-12-14;06:00:00.000',
        GETSYSTIME: 'GETSYSTIME;2026-12-14;06:00:00.000;+00:00',
        GETSTATUS:
          'GETSTATUS;2026-12-14;06:00:00.000;1;11111111;1;8;1;0,0;1;92;32;36;0;0;;;;;;1;1;0;0',
        PASSINGS: 'PASSINGS;1;8',
        LISTFILES: 'LISTFILES;2;7,1,,;8,1,,',
        '1:1': ['1;A;2026-12-14;06:00:00.100;0;1;1;;1;;;;;;;;Test;;2;D-1'],
      })[cmd],
  };
  await assert.rejects(
    collectCurrent(connection, store, 'PAD', { boxId: 'D-1' }, null, null, {
      includesFile: (f) => f === 8,
    }),
    /Số thứ tự|hộp/,
  );
  assert.equal(store.cursor('D-1', 8), 0);
  assert.equal(db.prepare('SELECT file FROM bridge_quarantine').get().file, 8);
  assert.equal(adapter.ledger.proof('PAD'), undefined);
});

test('T14 configured markers require the fingerprint. Explicit exclusions retain reviewer and cannot touch valid reads', (t) => {
  const { store, ledger, db } = local(t);
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [row(1, '99999', undefined, undefined, true), row(2, '99999'), row(3, '1')],
    stamp,
  );
  ledger.enroll('PAD');
  assert.equal(sprintHubDelivery(db, 'D-1', 8, 1).state, 'MARKER');
  assert.equal(sprintHubDelivery(db, 'D-1', 8, 2).state, 'BLOCKED');
  assert.equal(ledger.progress('PAD').pendingBufferCount, 2);
  assert.throws(() => excludePassing(db, 'rr:D-1:8:3', 'user', 'reason'));
  assert.throws(() => excludePassing(db, 'rr:D-1:8:2', 'user', ' '));
  excludePassing(db, 'rr:D-1:8:2', 'user', 'Verified spectator');
  assert.equal(sprintHubDelivery(db, 'D-1', 8, 2).receipt.reviewer, 'user');
  const [read] = ledger.pending('PAD', Date.now());
  ledger.finish(read, { status: 'ACCEPTED' });
  assert.throws(() => excludePassing(db, read.id, 'user', 'reason'));
  assert.equal(ledger.progress('PAD').lastAckedSeq, 3);
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM bridge_passings').get().n,
    3,
  );
  assert.throws(
    () =>
      compileMapping({
        assignments: [rule],
        tags: [{ ...tag, code: '099999' }],
      }),
    /marker/,
  );
});

test('T15 routing by chip, distance and device time remains stable on backup replay and at lap boundaries', async (t) => {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    calls.push({ key: req.headers['x-station-api-key'], body });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        maTram: body.maTram,
        items: body.reads.map((r) => ({
          status: 'ACCEPTED',
          maLuotDoc: r.maLuotDoc,
        })),
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const config = target();
  config.baseUrl = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const { store, db, ledger, adapter } = local(t, config);
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [
      row(1, '1'),
      row(2, '2'),
      row(3, '1', '06:15:00.000'),
      row(4, '1', '06:30:00.000'),
    ],
    stamp,
  );
  ledger.enroll('PAD');
  await adapter.send('PAD', null);
  store.saveBatch(
    'PAD',
    'D-2',
    8,
    [row(1, '1', '06:00:11.000', 'D-2'), row(2, '1', '07:00:00.000', 'D-2')],
    stamp,
  );
  ledger.enroll('PAD');
  await adapter.send('PAD', null);
  assert.equal(sprintHubDelivery(db, 'D-2', 8, 2).issue, 'NO_VISIT_WINDOW');
  assert.deepEqual(
    calls.map((c) => c.body.maTram),
    ['start5', 'start10', 'lap5', 'end5', 'start5'],
  );
  for (const { key, body } of calls) {
    assert.equal(key, 'key-' + body.maTram);
    assert.equal(body.maDauDoc, 'PAD');
  }
  assert.equal(ledger.progress('PAD').lastAckedSeq, 5);
  assert.equal(ledger.progress('PAD').pendingBufferCount, 1);
  const missingBackup = structuredClone(config);
  missingBackup.gates[0].sources.pop();
  assert.throws(() => new SprintHubAdapter(store, missingBackup), /giữa phiên/);
  const restarted = new SprintHubAdapter(store, config);
  restarted.ledger.enroll('PAD');
  assert.equal(restarted.ledger.pending('PAD', Date.now()).length, 0);
});

test('T15 rejects conflicting gates, missing tag courses, overlaps and cross-gate checkpoint keys', () => {
  const duplicate = target();
  duplicate.gates[0].sources.push({ box: 'D-1' });
  assert.throws(() => routes(duplicate));
  for (const mutate of [
    (d) => (d.tags[0].course = 'other'),
    (d) => (d.courses[0].visits[1].fromUtc = '2026-12-14T06:14:00.000Z'),
    (d) => (d.courses[0].visits[0].checkpoint = 'other'),
  ]) {
    const data = fixture();
    mutate(data);
    assert.throws(() => configureCourses(compileMapping(data), target()));
  }
});
test('T15 uses backup while main is disconnected and bounds both clocks', () => {
  const sample = (sourceBox, offsetMs) => ({
    ready: true,
    online: true,
    decoder: { sourceBox, offsetMs, uncertaintyMs: 5 },
  });
  const spare = sample('D-2', -200);
  const degraded = gateObservation([{ ready: false, online: false }, spare]);
  assert.equal(degraded.sourceBox, 'D-2');
  assert.equal(degraded.degradedSources, 1);
  assert.equal(gateObservation([sample('D-1', 50), spare]).uncertaintyMs, 255);
});

test('T15 overlapping laps use the previous crossing of each chip, including a delayed second antenna', (t) => {
  const data = fixture();
  data.tags[1].course = '5K';
  const config = target();
  config.gates[0].stations.pop();
  data.courses.pop();
  const [start] = data.courses[0].visits;
  data.courses[0].visits = [
    start,
    ...['lap5', 'end5'].map((checkpoint) => ({
      gate: 'PAD',
      checkpoint,
      minAfterSeconds: 200,
      maxAfterSeconds: 900,
    })),
  ];
  const mapping = compileMapping(data);
  configureCourses(mapping, config);
  const store = new BridgeStore(':memory:', mapping);
  t.after(() => store.close());
  // A starts much earlier than B. An extra read at 06:01 cannot advance A.
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [
      row(1, '1', '06:00:01.000'),
      row(2, '1', '06:01:00.000'),
      row(3, '1', '06:04:00.000'),
      row(4, '2', '06:04:00.000'),
      row(5, '1', '06:09:00.000'),
    ],
    stamp,
  );
  store.saveBatch(
    'PAD',
    'D-2',
    8,
    [row(1, '1', '06:04:00.008', 'D-2'), row(2, '2', '06:10:00.000', 'D-2')],
    stamp,
  );
  const rows = store.outbox.db
    .prepare(
      'SELECT payload,issue FROM bridge_outbox ORDER BY box_id,passing_no',
    )
    .all();
  assert.deepEqual(
    rows.map((r) => (r.payload ? JSON.parse(r.payload).station : r.issue)),
    ['start5', 'NO_VISIT_WINDOW', 'lap5', 'start5', 'end5', 'lap5', 'lap5'],
  );
});

test('T14 a 429 defers queued and newly captured reads for the affected endpoint', async (t) => {
  let requests = 0;
  const server = createServer((request, response) => {
    request.resume();
    requests++;
    response
      .writeHead(429, {
        'Content-Type': 'application/json',
        'Retry-After': '12',
      })
      .end('{"code":"TOO_MANY_REQUESTS"}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const config = target();
  config.baseUrl = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const { store, db, ledger, adapter } = local(t, config);
  const before = Date.now();
  for (const n of [1, 2]) {
    store.saveBatch('PAD', 'D-1', 8, [row(n, '1')], stamp);
    ledger.enroll('PAD');
    await adapter.send('PAD', null);
  }
  assert.equal(requests, 1);
  assert.equal(ledger.progress('PAD').pendingBufferCount, 2);
  assert(
    db.prepare('SELECT min(due) AS first FROM sprinthub_deliveries').get()
      .first >=
      before + 11900,
  );
});

test('T15 committed example binds two decoder IPs and five checkpoints', () => {
  const config = loadBridgeConfig({
    sprinthub: new URL('../target.gate.example.json', import.meta.url),
    mapping: new URL('../mapping.gate.example.json', import.meta.url),
  });
  assert.equal(config.devices.length, 2);
  assert.equal(config.target.gates[0].stations.length, 5);
});

for (const reverse of [false, true]) {
  test(
    'RFID 01 · a backup 10 ms across a UTC boundary stays at the same gate visit (reverse=' +
      reverse +
      ')',
    (t) => {
      const { store, db, ledger } = local(t);
      const reads = [
        ['D-1', '06:14:59.995'],
        ['D-2', '06:15:00.005'],
      ];
      if (reverse) reads.reverse();
      for (const [box, at] of reads) {
        store.saveBatch('PAD', box, 8, [row(1, '1', at, box)], stamp);
        ledger.enroll('PAD');
      }
      const [first, second] = db
        .prepare('SELECT payload FROM bridge_outbox ORDER BY rowid')
        .all()
        .map((x) => JSON.parse(x.payload));
      assert.equal(first.station, reverse ? 'lap5' : 'start5');
      assert.equal(second.station, first.station);
      assert.equal(second.gateConflict, true);
      assert.equal(second.candidateStation, reverse ? 'start5' : 'lap5');
      assert.notEqual(first.id, second.id);
      assert.equal(ledger.progress('PAD').pendingBufferCount, 2);
      store.saveBatch(
        'PAD',
        'D-2',
        8,
        [row(2, '1', '06:15:10.000', 'D-2')],
        stamp,
      );
      const later = JSON.parse(
        db.prepare('SELECT payload FROM bridge_outbox WHERE passing_no=2').get()
          .payload,
      );
      assert.equal(later.station, 'lap5');
      assert.equal(later.gateConflict, undefined);
    },
  );
}

test('RFID 03 · restarting with a smaller range cannot hide a pending gap, including during upgrade', (t) => {
  const { store, db, ledger } = local(t);
  store.saveBatch('PAD', 'D-1', 8, [row(1, 'unknown')], stamp);
  ledger.enroll('PAD');
  const assignment = store.outbox.mapping.byBox.get('D-1')[0];
  assignment.fromFile = 9;
  assert.throws(() => new SprintHubAdapter(store, target()), /khoảng tệp/);
  assert.equal(ledger.progress('PAD').pendingBufferCount, 1);
  assert.equal(sprintHubDelivery(db, 'D-1', 8, 1).state, 'BLOCKED');
  db.exec('DELETE FROM sprinthub_range_pins');
  assert.throws(
    () => new SprintHubAdapter(store, target()),
    /ngoài khoảng tệp/,
  );
  assignment.fromFile = 8;
  const resumed = new SprintHubAdapter(store, target());
  assert.equal(resumed.ledger.progress('PAD').pendingBufferCount, 1);
  assignment.end = 8;
  assert.throws(() => new SprintHubAdapter(store, target()), /khoảng tệp/);
});

function relativeMapping() {
  const data = fixture();
  data.courses[0].visits = [
    data.courses[0].visits[0],
    ...['lap5', 'end5'].map((checkpoint) => ({
      gate: 'PAD',
      checkpoint,
      minAfterSeconds: 25,
      maxAfterSeconds: 900,
    })),
  ];
  const mapping = compileMapping(data);
  configureCourses(mapping, target());
  return mapping;
}
function relativeStore(t) {
  const store = new BridgeStore(':memory:', relativeMapping());
  t.after(() => store.close());
  const adapter = new SprintHubAdapter(store, target());
  const db = store.outbox.db;
  const marks = () =>
    db.prepare('SELECT * FROM bridge_lap_marks ORDER BY lap').all();
  return { store, adapter, db, marks };
}

test('RFID 04 · wait for individual ACKs, including response loss, restart and pre-gun evidence', (t) => {
  const { store, adapter, marks } = relativeStore(t);
  const { ledger } = adapter;
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [
      row(1, '1', '06:00:00.000'),
      row(2, '1', '06:00:29.995'),
      row(3, '1', '06:00:30.120'),
      row(4, '1', '06:01:05.000'),
      row(5, '2', '06:00:31.000'),
    ],
    stamp,
  );
  ledger.enroll('PAD');
  assert.equal(marks().length, 0);
  const rows = ledger.pending('PAD', Date.now());
  assert.equal(rows.length, 2);
  const [early, other] = rows;
  ledger.finish(other, { status: 'ACCEPTED' });
  ledger.fail(early, 'lost ACK', false, 60000);
  assert.equal(ledger.pending('PAD', Date.now()).length, 0);
  const resumed = new SprintHubAdapter(store, target()).ledger;
  const next = () => {
    const waiting = resumed.pending('PAD', Date.now() + 90000);
    assert.equal(waiting.length, 1);
    return waiting[0];
  };
  const replay = next();
  assert.equal(replay.payload, early.payload);
  resumed.finish(replay, {
    status: 'DUPLICATE',
    code: 'ALREADY_RECORDED',
    evidenceOnly: true,
  });
  const near = next();
  assert.equal(JSON.parse(near.payload).station, 'start5');
  resumed.finish(near, { status: 'ACCEPTED', code: 'START_CLOCK_REVIEW' });
  assert.equal(marks().length, 0);
  const start = next();
  assert.equal(JSON.parse(start.payload).station, 'start5');
  resumed.finish(start, { status: 'DUPLICATE', code: 'ALREADY_RECORDED' });
  resumed.finish(start, { status: 'ACCEPTED' });
  assert.equal(marks().length, 1);
  assert.equal(marks()[0].at, Date.parse('2026-12-14T06:00:30.120Z'));
  const lap = next();
  assert.equal(JSON.parse(lap.payload).station, 'lap5');
  resumed.finish(lap, { status: 'ACCEPTED' });
  assert.equal(resumed.progress('PAD').pendingBufferCount, 0);
  assert.deepEqual(
    marks().map((m) => m.checkpoint),
    ['start5', 'lap5'],
  );
  store.saveBatch('PAD', 'D-2', 8, [row(1, '1', '06:00:00.000', 'D-2')], stamp);
  resumed.enroll('PAD');
  const late = next();
  assert.equal(JSON.parse(late.payload).station, 'start5');
  resumed.finish(late, { status: 'ACCEPTED', code: 'PRESTART_EVIDENCE' });
  assert.equal(marks().length, 2);
});

test('RFID 02 · during TEST the spare can still send archived data with its own clock error', () => {
  const stopped = (sourceBox, offsetMs) => ({
    online: true,
    ready: false,
    decoder: { sourceBox, mode: 'TEST', offsetMs, uncertaintyMs: 3 },
  });
  const gate = gateObservation([stopped('D-1', 0), stopped('D-2', -1400)]);
  assert.equal(gate.sourceBox, 'D-1');
  assert.equal(gate.uncertaintyMs, 1403);
});

test('RFID 04 · reopen SQLite from disk between an early ACK, start and backup lap', (t) => {
  const path = join(tmpdir(), 'sprinthub-lap-' + randomUUID() + '.sqlite');
  t.after(() => rmSync(path, { force: true }));
  const open = () => {
    const mapping = relativeMapping();
    const store = new BridgeStore(path, mapping, { deferReconcile: true });
    const { ledger } = new SprintHubAdapter(store, target());
    store.outbox.reconcile();
    return { store, ledger };
  };
  const run = (insert, expected, item) => {
    const { store, ledger } = open();
    try {
      insert?.(store);
      ledger.enroll('PAD');
      const [queued, ...rest] = ledger.pending('PAD', Date.now());
      assert.equal(rest.length, 0);
      assert.equal(JSON.parse(queued.payload).station, expected);
      ledger.finish(queued, item);
      return ledger.progress('PAD').pendingBufferCount;
    } finally {
      store.close();
    }
  };
  assert.equal(
    run(
      (s) =>
        s.saveBatch(
          'PAD',
          'D-1',
          8,
          [row(1, '1', '06:00:00.000'), row(2, '1', '06:00:30.120')],
          stamp,
        ),
      'start5',
      { status: 'ACCEPTED', code: 'PRESTART_EVIDENCE' },
    ),
    1,
  );
  assert.equal(run(null, 'start5', { status: 'ACCEPTED' }), 0);
  assert.equal(
    run(
      (s) =>
        s.saveBatch(
          'PAD',
          'D-2',
          8,
          [row(1, '1', '06:01:00.000', 'D-2')],
          stamp,
        ),
      'lap5',
      { status: 'ACCEPTED' },
    ),
    0,
  );
});

test('RFID 04 · upgrade old optimistic marks without dropping a receipt or routing the real start as lap 2', (t) => {
  const { store, adapter, db, marks } = relativeStore(t);
  const { ledger } = adapter;
  // Simulate a pre-upgrade database that has already sent the warm-up.
  db.exec('DELETE FROM sprinthub_range_pins');
  store.outbox.mapping.deferLaps = false;
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [row(1, '1', '06:00:00.000'), row(2, '1', '06:00:30.120')],
    stamp,
  );
  ledger.enroll('PAD');
  const [early, actual] = ledger.pending('PAD', Date.now());
  assert.equal(JSON.parse(actual.payload).station, 'lap5');
  ledger.finish(early, { status: 'ACCEPTED', code: 'PRESTART_EVIDENCE' });
  assert.equal(marks().length, 2);
  const upgraded = new SprintHubAdapter(store, target()).ledger;
  assert.equal(marks().length, 0);
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM sprinthub_legacy_laps').get().n,
    2,
  );
  assert.equal(
    sprintHubDelivery(db, 'D-1', 8, 1).receipt.code,
    'PRESTART_EVIDENCE',
  );
  const [next] = upgraded.pending('PAD', Date.now());
  assert.equal(JSON.parse(next.payload).station, 'start5');
  upgraded.finish(next, { status: 'ACCEPTED' });
  assert.deepEqual(
    marks().map((m) => m.checkpoint),
    ['start5'],
  );
  assert.equal(upgraded.progress('PAD').pendingBufferCount, 0);
});

test('RFID 04 · an ambiguous old duplicate rolls back the index upgrade and leaves proof for review', (t) => {
  const { store, adapter, db, marks } = relativeStore(t);
  db.exec('DELETE FROM sprinthub_range_pins');
  store.outbox.mapping.deferLaps = false;
  store.saveBatch('PAD', 'D-1', 8, [row(1, '1', '06:00:00.000')], stamp);
  const { ledger } = adapter;
  ledger.enroll('PAD');
  const [first] = ledger.pending('PAD', Date.now());
  ledger.finish(first, { status: 'DUPLICATE', code: 'ALREADY_RECORDED' });
  const prior = marks();
  assert.throws(
    () => new SprintHubAdapter(store, target()),
    /Cần đối soát kho/,
  );
  assert.deepEqual(marks(), prior);
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM sprinthub_range_pins').get().n,
    0,
  );
  assert.equal(
    sprintHubDelivery(db, 'D-1', 8, 1).receipt.code,
    'ALREADY_RECORDED',
  );
});

const evidence = {
  reviewer: 'BTC',
  reason: 'Đối chiếu phiếu trạm',
  evidence: 'station-record-45',
};

function replaceMappedChip(store) {
  const data = fixture();
  data.courses = store.outbox.mapping.courses;
  data.tags[0] = { ...data.tags[0], chip: 'C', code: '3' };
  const mapping = compileMapping(data);
  configureCourses(mapping, target());
  store.outbox.mapping = mapping;
  store.outbox.reconcile();
  const next = new SprintHubAdapter(store, target()).ledger;
  next.enroll('PAD');
  return next;
}

test('P0+09 · retain the original plan across chip replacement and a lost ACK', (t) => {
  const { store, adapter, marks } = relativeStore(t);
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [row(1, '1'), row(2, '1', '06:01:00.000')],
    stamp,
  );
  adapter.ledger.enroll('PAD');
  const next = replaceMappedChip(store);
  const [first] = next.pending('PAD', Date.now());
  assert.equal(JSON.parse(first.payload).chip, 'A');
  assert.equal(JSON.parse(first.payload).station, 'start5');
  next.fail(first, 'TIMEOUT');
  const [replayed] = next.pending('PAD', Date.now() + 120000);
  assert.equal(replayed.payload, first.payload);
  next.finish(replayed, { status: 'ACCEPTED' });
  const [second] = next.pending('PAD', Date.now());
  assert.equal(JSON.parse(second.payload).station, 'lap5');
  assert.equal(JSON.parse(second.payload).chip, 'A');
  next.finish(second, { status: 'ACCEPTED' });
  assert.equal(marks().length, 2);
  assert.equal(next.progress('PAD').pendingBufferCount, 0);
});

for (const legacy of [false, true])
  test(
    'P0+09 · legacy gate without plan requires evidence, prior rejection ' +
      legacy,
    (t) => {
      const { store, adapter, db, marks } = relativeStore(t);
      store.saveBatch('PAD', 'D-1', 8, [row(1, '1')], stamp);
      adapter.ledger.enroll('PAD');
      db.exec(
        "UPDATE bridge_outbox SET payload=json_remove(payload,'$.lapPlan')",
      );
      if (legacy)
        db.exec(
          "UPDATE sprinthub_deliveries SET state='REJECTED',issue='ROUTE_MAPPING_MISMATCH'",
        );
      const next = replaceMappedChip(store);
      assert.equal(next.pending('PAD', Date.now()).length, 0);
      const id = 'rr:D-1:8:1';
      assert.throws(() => next.review(id, { ...evidence, decision: 'RETRY' }));
      assert.throws(() =>
        next.review(id, {
          ...evidence,
          decision: 'OUTSIDE_RACE',
          evidence: '',
        }),
      );
      next.review(id, { ...evidence, decision: 'OUTSIDE_RACE' });
      assert.equal(
        sprintHubDelivery(db, 'D-1', 8, 1).reviews[0].prior_issue,
        legacy ? 'ROUTE_MAPPING_MISMATCH' : 'MISSING_LAP_PLAN',
      );
      assert.equal(next.progress('PAD').pendingBufferCount, 0);
      assert.equal(marks().length, 0);
    },
  );

test('P0+09 · a legacy pinned payload after lost response is replayed unchanged, never discarded as an unsent gate', (t) => {
  const { store, adapter, db, marks } = relativeStore(t);
  store.saveBatch('PAD', 'D-1', 8, [row(1, '1')], stamp);
  adapter.ledger.enroll('PAD');
  db.exec("UPDATE bridge_outbox SET payload=json_remove(payload,'$.lapPlan')");
  const [first] = adapter.ledger.pending('PAD', Date.now());
  adapter.ledger.fail(first, 'TIMEOUT');
  const next = replaceMappedChip(store);
  assert.throws(() =>
    next.review(first.id, { ...evidence, decision: 'OUTSIDE_RACE' }),
  );
  const [retry] = next.pending('PAD', Date.now() + 120000);
  assert.equal(retry.payload, first.payload);
  assert.equal(retry.seq, first.seq);
  next.finish(retry, { status: 'DUPLICATE', code: 'ALREADY_RECORDED' });
  assert.equal(
    sprintHubDelivery(db, 'D-1', 8, 1).receipt.code,
    'ALREADY_RECORDED',
  );
  assert.equal(next.progress('PAD').pendingBufferCount, 0);
  assert.equal(marks().length, 0);
});

test('P0+08 · impossible calendar day remains auditable after upgrading an old store', (t) => {
  const { store, adapter, db } = relativeStore(t);
  const event = row(1, '1');
  event.date = '2026-02-31';
  event.raw = event.raw.replace('2026-12-14', event.date);
  assert.throws(() => parsePassing(event.raw.trimEnd()), /ngày giờ/);
  assert.equal(
    parsePassing(event.raw.trimEnd().replace(event.date, '2024-02-29')).date,
    '2024-02-29',
  );
  store.saveBatch('PAD', 'D-1', 8, [event], stamp);
  db.exec(
    "UPDATE bridge_outbox SET state='BLOCKED',payload=NULL,issue='Ngày thiết bị không hợp lệ'",
  );
  store.outbox.reconcile();
  adapter.ledger.enroll('PAD');
  assert.equal(
    db.prepare('SELECT issue FROM bridge_outbox').get().issue,
    'INVALID_PASSING',
  );
  assert.equal(adapter.ledger.progress('PAD').pendingBufferCount, 1);
  excludePassing(db, 'rr:D-1:8:1', 'BTC', 'Đối chiếu ngày trên sổ trạm');
  assert.equal(
    db.prepare('SELECT raw_line FROM bridge_passings').get().raw_line,
    event.raw,
  );
  assert.equal(adapter.ledger.progress('PAD').pendingBufferCount, 0);
});

test('P0-05 · chip retry preserves the original payload, waits per chip and never counts a stale ACK', (t) => {
  const { store, adapter, marks, db } = relativeStore(t);
  const ledger = adapter.ledger;
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [row(1, '1'), row(2, '1', '06:01:00.000')],
    stamp,
  );
  ledger.enroll('PAD');
  const [first] = ledger.pending('PAD', Date.now());
  ledger.fail(first, 'CHIP_NOT_ASSIGNED', true);
  assert.equal(ledger.pending('PAD', Date.now()).length, 0);
  assert.throws(() =>
    ledger.review(first.id, { ...evidence, evidence: '', decision: 'RETRY' }),
  );
  ledger.review(first.id, { ...evidence, decision: 'RETRY' });
  ledger.finish(first, { status: 'ACCEPTED' });
  assert.equal(marks().length, 0);
  const resumed = new SprintHubAdapter(store, target()).ledger;
  const [retry] = resumed.pending('PAD', Date.now());
  assert.equal(retry.payload, first.payload);
  assert.equal(retry.seq, first.seq);
  assert.equal(retry.id, first.id);
  resumed.finish(retry, { status: 'DUPLICATE', code: 'ALREADY_RECORDED' });
  assert.equal(marks().length, 1);
  assert.equal(
    sprintHubDelivery(db, 'D-1', 8, 1).reviews[0].prior_issue,
    'CHIP_NOT_ASSIGNED',
  );
  assert.throws(() =>
    resumed.review(first.id, { ...evidence, decision: 'RETRY' }),
  );
  assert.equal(
    JSON.parse(resumed.pending('PAD', Date.now())[0].payload).station,
    'lap5',
  );
});

test('P0-05 · review CLI reopens the matching ledger and records a pending retry without sending', (t) => {
  const stem = join(tmpdir(), 'sprinthub-cli-' + randomUUID());
  const db = stem + '.sqlite';
  const mapping = stem + '.mapping.json';
  const config = stem + '.target.json';
  t.after(() => {
    for (const file of [db, mapping, config]) rmSync(file, { force: true });
  });
  const settings = target();
  settings.gates[0].sources.forEach((s, i) => {
    s.host = '127.0.0.1';
    s.port = 3001 + i;
  });
  writeFileSync(mapping, JSON.stringify(fixture()));
  writeFileSync(config, JSON.stringify(settings));
  const opts = loadBridgeConfig({ mapping, sprinthub: config });
  const store = new BridgeStore(db, opts.mapping);
  try {
    const ledger = new SprintHubAdapter(store, opts.target).ledger;
    store.saveBatch('PAD', 'D-1', 8, [row(1, '1')], stamp);
    ledger.enroll('PAD');
    ledger.fail(
      ledger.pending('PAD', Date.now())[0],
      'RUNNER_NOT_ELIGIBLE',
      true,
    );
  } finally {
    store.close();
  }
  const cli = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--no-warnings',
          fileURLToPath(new URL('../src/bridge/start.mjs', import.meta.url)),
          '--db',
          db,
          ...args,
        ],
        { encoding: 'utf8', timeout: 10000 },
      ),
    );
  assert.equal(cli('--pending')[0].state, 'REJECTED');
  const receipt = cli(
    '--mapping',
    mapping,
    '--sprinthub',
    config,
    '--review',
    'rr:D-1:8:1',
    '--decision',
    'RETRY',
    '--reviewer',
    'test',
    '--reason',
    'approved',
    '--evidence',
    'approval-01',
  );
  assert.equal(receipt.priorIssue, 'RUNNER_NOT_ELIGIBLE');
  assert.equal(cli('--pending')[0].state, 'PENDING');
  const info = cli('--show', 'D-1/8/1').sprintHub;
  assert.equal(info.attempts, 1);
  assert.equal(info.reviews[0].evidence, 'approval-01');
});

test('P0-05 · rejected clock evidence survives SQLite reopen and cannot be retried as a valid time', (t) => {
  const path = join(tmpdir(), 'sprinthub-review-' + randomUUID() + '.sqlite');
  t.after(() => rmSync(path, { force: true }));
  let store = new BridgeStore(path, relativeMapping());
  try {
    const ledger = new SprintHubAdapter(store, target()).ledger;
    store.saveBatch('PAD', 'D-1', 8, [row(1, '1')], stamp);
    ledger.enroll('PAD');
    const [r] = ledger.pending('PAD', Date.now());
    ledger.fail(r, 'READ_IN_FUTURE', true);
    ledger.saveProof('PAD', stamp, [], 1);
  } finally {
    store.close();
  }
  store = new BridgeStore(path, relativeMapping(), { deferReconcile: true });
  try {
    const ledger = new SprintHubAdapter(store, target()).ledger;
    const id = 'rr:D-1:8:1';
    assert.equal(ledger.progress('PAD').pendingBufferCount, 1);
    assert.equal(ledger.pending('PAD', Date.now() + 86400000).length, 0);
    assert.throws(() => ledger.review(id, { ...evidence, decision: 'RETRY' }));
    assert.throws(() =>
      ledger.review(id, { ...evidence, decision: 'CORRECTED' }),
    );
    assert.throws(() => excludePassing(store.outbox.db, id, 'test', 'test'));
    ledger.review(id, { ...evidence, decision: 'OUTSIDE_RACE' });
    assert.equal(ledger.progress('PAD').pendingBufferCount, 0);
    assert.equal(ledger.proof('PAD'), undefined);
    const record = sprintHubDelivery(store.outbox.db, 'D-1', 8, 1);
    assert.equal(record.receipt.evidence, evidence.evidence);
    assert.equal(record.reviews[0].prior_issue, 'READ_IN_FUTURE');
    assert.equal(record.state, 'EXCLUDED');
    assert.throws(() =>
      ledger.review(id, { ...evidence, decision: 'OUTSIDE_RACE' }),
    );
  } finally {
    store.close();
  }
});

test('P0-05 · isolate unkeyed INVALID_READ before allowing a documented correction', async (t) => {
  const { store, adapter, ledger, db } = local(t);
  store.saveBatch('PAD', 'D-1', 8, [row(1, '1'), row(2, '1')], stamp);
  ledger.enroll('PAD');
  adapter.postReads = async (_point, _path, batch) => ({
    maTram: batch.maTram,
    items: batch.reads.map((r) =>
      r.seqNo === 1
        ? {
            status: 'REJECTED',
            maLuotDoc: null,
            code: 'INVALID_READ',
            retryable: false,
          }
        : { status: 'ACCEPTED', maLuotDoc: r.maLuotDoc },
    ),
  });
  await adapter.send('PAD', null);
  const state = () => sprintHubDelivery(db, 'D-1', 8, 1);
  assert.equal(state().state, 'PENDING');
  assert.equal(ledger.progress('PAD').lastAckedSeq, 0);
  await adapter.send('PAD', null, Date.now() + 60000);
  assert.equal(state().state, 'REJECTED');
  const id = 'rr:D-1:8:1';
  assert.throws(() => ledger.review(id, { ...evidence, decision: 'RETRY' }));
  ledger.review(id, {
    ...evidence,
    decision: 'CORRECTED',
    correctedAt: '2025-01-01T06:00:10.000Z',
  });
  assert.equal(ledger.progress('PAD').lastAckedSeq, 2);
  assert.equal(state().receipt.correctedAt, '2025-01-01T06:00:10.000Z');
});

test('P0-06 · restore an audited START once on a relative course without rewriting the ACK', (t) => {
  const { store, adapter, db, marks } = relativeStore(t);
  const ledger = adapter.ledger;
  store.saveBatch(
    'PAD',
    'D-1',
    8,
    [row(1, '1'), row(2, '1', '06:01:00.000')],
    stamp,
  );
  ledger.enroll('PAD');
  const [first] = ledger.pending('PAD', Date.now());
  ledger.finish(first, {
    status: 'ACCEPTED',
    code: 'PRESTART_EVIDENCE',
    evidenceOnly: true,
  });
  ledger.review(first.id, { ...evidence, decision: 'RESTORED_START' });
  assert.throws(() =>
    ledger.review(first.id, { ...evidence, decision: 'RESTORED_START' }),
  );
  assert.equal(marks().length, 1);
  assert.equal(sprintHubDelivery(db, 'D-1', 8, 1).receipt.evidenceOnly, true);
  assert.equal(
    JSON.parse(ledger.pending('PAD', Date.now())[0].payload).station,
    'lap5',
  );
});
