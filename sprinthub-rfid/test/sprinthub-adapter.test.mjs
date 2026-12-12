import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { BridgeStore } from '../src/bridge/store.mjs';
import { parsePassing } from '../src/bridge/collect.mjs';
import { compileMapping } from '../src/bridge/normalize.mjs';
import {
  SprintHubAdapter,
  coversAssignedFiles,
} from '../src/bridge/sprinthub.mjs';
import { sprintHubDelivery } from '../src/bridge/sprinthub-ledger.mjs';
import { stations } from '../src/stations.mjs';

test('SprintHub ACK is per item and per sink; a gap survives partial replies and terminal failures', async (t) => {
  let attempt = 0;
  const http = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url !== '/api/v1/rfid/reads/batch-sync') {
      res.writeHead(404).end();
      return;
    }
    ++attempt;
    const reports = data.reads.flatMap((r) => {
      const items = {
        1: ['ACCEPTED'],
        2: [attempt === 1 ? 'REJECTED' : 'DUPLICATE', 'WAVE_NOT_RUNNING', true],
        3: ['DUPLICATE', 'ALREADY_RECORDED'],
        4: ['REJECTED', 'RESULT_BOARD_LOCKED_USE_CORRECTION', false],
        5: ['CONFLICT_PAYLOAD', 'CONFLICT_PAYLOAD', false],
      };
      const item = items[r.seqNo];
      if (!item) return []; // A 200 with this ID missing stays pending.
      return [
        {
          maLuotDoc: r.maLuotDoc,
          status: item[0],
          code: item[1],
          retryable: item[2] ?? false,
        },
      ];
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ maTram: data.maTram, items: reports.reverse() }));
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise((resolve) => http.close(resolve)));
  const store = new BridgeStore(':memory:');
  t.after(() => store.close());
  const box = stations[0].boxId;
  const config = {
    raceId: 'DEMO',
    baseUrl: 'http://127.0.0.1:' + http.address().port + '/api/v1',
    devices: stations.map((s) => ({
      box: s.boxId,
      checkpoint: s.id,
      key: 'local-test',
    })),
  };
  const adapter = new SprintHubAdapter(store, config);
  const db = store.outbox.db;
  const rows = Array.from({ length: 7 }, (_, i) =>
    parsePassing(
      i +
        1 +
        ';' +
        (i === 6 ? 'NO_TAG' : '125') +
        ';2026-12-08;07:00:01.001;8801;3;16;;0;;;;;;;;D-7001;7;1;D-7001',
    ),
  );
  store.saveBatch('START', box, 7, rows, new Date().toISOString());
  db.prepare("UPDATE bridge_outbox SET state='ACKED' WHERE passing_no=1").run();
  adapter.ledger.enroll(box);
  assert.equal(adapter.ledger.progress(box).pendingBufferCount, 7);
  await adapter.send(box, null);
  const state = (n) => sprintHubDelivery(db, box, 7, n);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((n) => state(n).state),
    ['ACKED', 'PENDING', 'ACKED', 'REJECTED', 'REJECTED', 'PENDING', 'BLOCKED'],
  );
  assert.equal(state(6).issue, 'ACK_ID_MISMATCH');
  assert.equal(state(4).issue, 'RESULT_BOARD_LOCKED_USE_CORRECTION');
  assert.equal(adapter.ledger.progress(box).lastAckedSeq, 1);
  db.prepare('UPDATE sprinthub_deliveries SET due=0 WHERE seq IN (2,6)').run();
  const restarted = new SprintHubAdapter(store, config);
  restarted.ledger.enroll(box);
  await restarted.send(box, null);
  assert.equal(state(2).seq, 2);
  assert.equal(restarted.ledger.progress(box).lastAckedSeq, 3);
  assert.equal(restarted.ledger.progress(box).pendingBufferCount, 4);
  assert.throws(
    () => new SprintHubAdapter(store, { ...config, raceId: 'OTHER' }),
    /thuộc một giải/,
  );
});

function reusedDecoder(t) {
  const box = stations[0].boxId;
  const range = (race, station, file) => ({
    box,
    race,
    station,
    fromFile: file,
    toFile: file,
    offset: '+07:00',
  });
  const mapping = compileMapping({
    assignments: [
      range('OLD', 'START', 7),
      range('NEW', 'START', 8),
      range('NEW', 'CP1', 9),
      range('NEW', 'START', 10),
    ],
    tags: ['OLD', 'NEW'].map((race) => ({
      race,
      code: '125',
      bibSet: '8801',
      chip: 'chip-' + race,
    })),
  });
  const store = new BridgeStore(':memory:', mapping);
  t.after(() => store.close());
  const open = () =>
    new SprintHubAdapter(store, {
      raceId: 'NEW',
      baseUrl: 'http://127.0.0.1/api/v1',
      devices: stations.map((s) => ({
        box: s.boxId,
        checkpoint: s.id,
        key: 'local-test',
      })),
    });
  const save = (file, code = '125') => {
    const row = parsePassing(
      '1;' +
        code +
        ';2026-12-08;07:00:01.001;8801;3;16;;0;;;;;;;;' +
        box +
        ';' +
        file +
        ';1;' +
        box,
    );
    store.saveBatch('START', box, file, [row], new Date().toISOString());
  };
  return { box, store, db: store.outbox.db, open, save };
}

test('SprintHub scopes deliveries and close inventory by box, race, checkpoint and file interval', (t) => {
  const { box, store, db, open, save } = reusedDecoder(t);
  const adapter = open();
  const { ledger } = adapter;
  for (const file of [6, 7, 8, 9]) save(file);
  ledger.enroll(box);
  const pending = ledger.pending(box, Date.now());
  assert.deepEqual(
    pending.map((row) => row.file_number),
    [8],
  );
  assert.equal(pending[0].seq, 1);
  for (const file of [6, 7, 9]) {
    assert.equal(store.cursor(box, file), 1);
    assert.equal(sprintHubDelivery(db, box, file, 1), null);
  }
  ledger.finish(pending[0], { status: 'ACCEPTED', maLuotDoc: pending[0].id });
  assert.deepEqual(
    { ...ledger.progress(box) },
    { lastCapturedSeq: 1, lastAckedSeq: 1, pendingBufferCount: 0 },
  );
  ledger.saveProof(
    box,
    '2026-12-08T01:00:00Z',
    [
      { file: 7, count: 1 },
      { file: 8, count: 1 },
    ],
    1,
  );
  const guard = adapter.inventoryGuard(box);
  assert.deepEqual(guard.inventory, [{ file: 8, count: 1 }]);
  assert.equal(guard.includesFile(9), false);
  save(10, 'NO_TAG');
  ledger.enroll(box);
  assert.equal(sprintHubDelivery(db, box, 10, 1).state, 'BLOCKED');
  assert.deepEqual(
    { ...ledger.progress(box) },
    { lastCapturedSeq: 2, lastAckedSeq: 1, pendingBufferCount: 1 },
  );
});

test('reopening a pre-filter ledger excludes old pending deliveries and preserves existing sequence numbers', (t) => {
  const { box, db, open, save } = reusedDecoder(t);
  open();
  save(7);
  save(8);
  // The old bridge enrolled file 7 and assigned sequence 2 to the first real read.
  db.exec(`INSERT INTO sprinthub_deliveries (id,box,seq,state)
    SELECT id,box_id,file_number-6,CASE WHEN file_number=8 THEN 'ACKED' ELSE 'PENDING' END FROM bridge_outbox`);
  const { ledger } = open();
  ledger.enroll(box);
  assert.deepEqual(ledger.pending(box, Date.now()), []);
  assert.deepEqual(
    { ...ledger.progress(box) },
    { lastCapturedSeq: 2, lastAckedSeq: 2, pendingBufferCount: 0 },
  );
  assert.equal(sprintHubDelivery(db, box, 7, 1).state, 'PENDING');
  assert.equal(sprintHubDelivery(db, box, 8, 1).seq, 2);
  save(10);
  ledger.enroll(box);
  assert.deepEqual(
    ledger.pending(box, Date.now()).map((row) => row.seq),
    [3],
  );
  assert.deepEqual(
    { ...ledger.progress(box) },
    { lastCapturedSeq: 3, lastAckedSeq: 2, pendingBufferCount: 1 },
  );
});

test('a missing file in a configured race interval prevents close proof', () => {
  const assigned = [
    { fromFile: 7, end: 12 },
    { fromFile: 15, end: 20 },
  ];
  const files = [6, 7, 8, 9].map((file) => ({ file, count: 0 }));
  assert.equal(coversAssignedFiles(files, 9, assigned), true);
  assert.equal(
    coversAssignedFiles(
      files.filter((f) => f.file !== 8),
      9,
      assigned,
    ),
    false,
  );
  assert.equal(coversAssignedFiles(files, 6, assigned), false);
});
