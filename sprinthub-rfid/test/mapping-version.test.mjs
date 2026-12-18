import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { BridgeStore } from '../src/bridge/store.mjs';
import {
  rememberMapping,
  versionedMapping,
  fingerprint,
} from '../src/bridge/mapping-version.mjs';
import { SprintHubLedger } from '../src/bridge/sprinthub-ledger.mjs';
import { compileMapping } from '../src/bridge/normalize.mjs';
import { parsePassing } from '../src/bridge/collect.mjs';

const race = 'R',
  box = 'D-7',
  station = 'FINISH';
const assignments = [{ race, box, station, fromFile: 2, offset: '+07:00' }];
const old = {
  race,
  bibSet: '77',
  code: '003',
  chip: 'A',
  holder: fingerprint(race, 'registration'),
};
const next = { ...old, code: '004', chip: 'B' };
const config = (tags, i) =>
  versionedMapping(
    { assignments, tags },
    race,
    new Date(1750000000000 + i).toISOString(),
  );
const v1 = config([old], 1),
  v2 = config([next], 2);
test('P2-12 replay preserves known and unknown holders and refuses either tag collision', (t) => {
  const store = new BridgeStore(':memory:');
  t.after(() => store.close());
  const db = store.outbox.db;
  const pin = (tag) => rememberMapping(db, { tags: [tag] }, race);
  const unknown = { ...old, holder: null };
  pin(unknown);
  pin(unknown);
  assert.throws(() => pin(old), /đổi chủ/);
  assert.throws(() => pin({ ...unknown, chip: 'new' }), /đổi chủ/);
  assert.throws(() => pin({ ...unknown, code: '005' }), /đổi chủ/);
  pin(next);
  pin(next);
  pin({ ...next, holder: null });
  assert.throws(
    () => pin({ ...next, holder: fingerprint(race, 'another') }),
    /đổi chủ/,
  );
  assert.deepEqual(
    db
      .prepare('SELECT holder FROM sprinthub_tag_history ORDER BY code')
      .all()
      .map((t) => t.holder),
    [null, next.holder],
  );
});

test('P1-09 refuses a changed snapshot or duplicate chip even for an offline file', () => {
  assert.throws(() => compileMapping({ ...v1, tags: [next] }), /Phiên bản/);
  assert.throws(
    () => compileMapping(config([old, { ...next, chip: 'A' }], 3)),
    /Phiên bản/,
  );
  assert.throws(
    () => compileMapping(config([old, { ...next, code: '003' }], 3)),
    /Trùng/,
  );
});
test('P1-09 offline restart resolves pending tags without editing receipts, abandoning file scope or reassigning old tags', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-map-')),
    file = join(dir, 'ledger.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function run(config, fn = () => {}) {
    const mapping = compileMapping(JSON.parse(JSON.stringify(config)));
    const store = new BridgeStore(file, mapping, { deferReconcile: true });
    try {
      const db = store.outbox.db;
      const ledger = new SprintHubLedger(
        db,
        'http://localhost/api/v1',
        race,
        [{ box, checkpoint: station }],
        mapping,
      );
      store.outbox.reconcile();
      const add = (number, code) =>
        store.saveBatch(
          station,
          box,
          2,
          [
            parsePassing(
              number +
                ';' +
                code +
                ';2026-12-06;07:01:12.345;77;5;21;;0;;;;;;;;D-7;2;2;D-7',
            ),
          ],
          new Date().toISOString(),
        );
      fn({ db, add, ledger });
    } finally {
      store.close();
    }
  }
  const first = (db) =>
    db
      .prepare(
        'SELECT d.receipt,q.payload,raw_line FROM sprinthub_deliveries d JOIN bridge_outbox q USING(id) JOIN bridge_passings USING(box_id,file_number,passing_no) WHERE seq=1',
      )
      .get();
  let saved;
  run(v1, ({ db, add, ledger }) => {
    add(1, '003');
    add(2, '004');
    ledger.enroll(box);
    const [a] = ledger.pending(box, Date.now());
    ledger.finish(a, { status: 'OK' });
    saved = first(db);
    assert.equal(ledger.progress(box).pendingBufferCount, 1);
  });
  run(v2, ({ db, add, ledger }) => {
    add(3, '003');
    ledger.enroll(box);
    const ready = ledger.pending(box, Date.now());
    assert.deepEqual(
      ready.map((r) => [r.seq, JSON.parse(r.payload).chip]),
      [[2, 'B']],
    );
    ledger.finish(ready[0], { status: 'OK' });
    assert.deepEqual(first(db), saved);
    assert.equal(ledger.progress(box).lastAckedSeq, 2);
    assert.equal(ledger.progress(box).pendingBufferCount, 1);
  });
  assert.throws(() => run(v1), /quay về/);
  assert.throws(() => run(config([{ ...old, code: '1' }], 3)), /đổi chủ/);
  assert.throws(() => run(config([{ ...old, bibSet: '78' }], 3)), /đổi chủ/);
  assert.throws(() => run({ assignments, tags: [old] }), /quay về/);
  assert.throws(() => run(config([{ ...old, chip: 'C' }], 3)), /đổi chủ/);
  assert.throws(
    () => run(config([{ ...next, holder: fingerprint(race, 'different') }], 4)),
    /đổi chủ/,
  );
  run(v2, ({ db }) => assert.deepEqual(first(db), saved));
  const info = JSON.parse(
    execFileSync(
      process.execPath,
      ['src/bridge/start.mjs', '--db', file, '--mapping-status'],
      { encoding: 'utf8' },
    ),
  );
  assert.equal(info.version, v2.snapshot.version);
  assert.equal(info.tagCount, 1);
  assert.ok(info.loadedAt);
});
