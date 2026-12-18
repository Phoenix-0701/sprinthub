import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startControlRoom } from '../src/web/control-room.mjs';

const bridge = fileURLToPath(new URL('../src/bridge/start.mjs', import.meta.url));
const execute = promisify(execFile);

test('live bridge, restart, file rollover and raw lookup through real CLIs and sockets',
  { timeout: 20000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sprinthub-bridge-test-'));
    const dbPath = join(dir, 'bridge.sqlite');
    const room = await startControlRoom({ dataDir: dir, webPort: 0, tcpPorts: [0, 0, 0] });
    let child;
    let exited;
    t.after(async () => {
      child?.kill();
      await exited;
      await room.close();
      rmSync(dir, { recursive: true });
    });
    async function post(id, action, body) {
      const res = await fetch(room.url + '/api/stations/' + id + '/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.ok(res.ok, await res.text());
    }
    const devices = await (await fetch(room.url + '/api/stations')).json();
    const ports = devices.map((d) => d.port);
    const args = [bridge, '--db', dbPath, '--ports', ports.join(',')];
    const run = (...extra) => execute(process.execPath, [...args, ...extra], { windowsHide: true });
    child = spawn(process.execPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    exited = once(child, 'exit');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function untilThree(phrase) {
      const seen = new Set();
      while (seen.size < 3) {
        const { done, value } = await lines.next();
        assert.ok(!done, 'Bridge exited before all three stations reported');
        if (value.includes(phrase)) seen.add(value.split(' ')[0]);
      }
    }
    await untilThree(' TEST ');
    for (const { id } of devices) {
      await post(id, 'mode', { mode: 'OPERATION' });
      await post(id, 'scans', { code: '0125' });
    }
    await untilThree('| mới 1');
    child.kill();
    await exited;
    for (const { id, boxId } of devices) {
      const row = JSON.parse((await run('--show', boxId + '/7/1')).stdout);
      const history = await (await fetch(room.url + '/api/stations/' + id + '/history')).json();
      assert.equal(row.raw_line, history.items[0].raw + '\r\n');
      assert.equal(row.code, '0125');
      assert.equal(row.station, id);
      assert.match(row.received_at, /Z$/);
    }
    const firstRestart = await run('--once');
    assert.equal(firstRestart.stdout.match(/mới 0/g)?.length, 3);
    await post('START', 'scans', { code: '0125' });
    await post('CP1', 'mode', { mode: 'TEST' });
    await post('CP1', 'mode', { mode: 'OPERATION' });
    await post('CP1', 'scans', { code: '0314' });
    // Point FINISH at CP1. Other stations still collect, process reports the mismatch.
    await assert.rejects(execute(process.execPath, [
      bridge, '--db', dbPath, '--ports', [ports[0], ports[1], ports[1]].join(','), '--once',
    ], { windowsHide: true }), (error) =>
      error.code === 1 && error.stderr.includes('Chờ hộp D-7003, nhận D-7002'));
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bridge_passings').get().n, 5);
      const cursors = db.prepare('SELECT * FROM bridge_cursors ORDER BY box_id, file_number').all();
      assert.deepEqual(cursors.map((r) => [r.box_id, r.file_number, r.last_passing]), [
        ['D-7001', 7, 2], ['D-7002', 7, 1], ['D-7002', 8, 1], ['D-7003', 7, 1],
      ]);
      const snapshots = db.prepare('SELECT snapshot FROM bridge_devices').all();
      assert.equal(snapshots.length, 3);
      for (const { snapshot } of snapshots) {
        const s = JSON.parse(snapshot);
        assert.equal(s.timeSource, 'MANUAL');
        assert.equal(s.gpsFix, false);
        assert.equal(s.readerHealthy, true);
        assert.equal(s.clockRunning, true);
        assert.equal(s.systemClock.offset, '+07:00');
      }
    } finally {
      db.close();
    }
  });

test(
  'P2-09 read commands wait for a short SQLite lock and report a persistent one',
  { timeout: 15000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sprinthub-busy-'));
    const path = join(dir, 'busy.sqlite');
    const db = new DatabaseSync(path);
    t.after(() => {
      db.close();
      rmSync(dir, { recursive: true });
    });
    db.exec(`CREATE TABLE bridge_passings(box_id TEXT,file_number INTEGER,passing_no INTEGER);
    INSERT INTO bridge_passings VALUES('D-7001',7,1);`);
    const read = () =>
      [['--show', 'D-7001/7/1'], ['--mapping-status']].map((args) =>
        execute(process.execPath, [bridge, '--db', path, ...args], {
          windowsHide: true,
        }),
      );
    db.exec('BEGIN EXCLUSIVE');
    const brief = Promise.allSettled(read());
    await new Promise((resolve) => setTimeout(resolve, 650));
    db.exec('COMMIT');
    for (const result of await brief) assert.equal(result.status, 'fulfilled');
    db.exec('BEGIN EXCLUSIVE');
    const start = Date.now();
    await Promise.all(
      read().map((cmd) =>
        assert.rejects(
          cmd,
          (error) =>
            error.code === 1 &&
            error.stderr.includes('SQLite vẫn đang bận sau 3 giây'),
        ),
      ),
    );
    assert.ok(Date.now() - start >= 2900);
    db.exec('ROLLBACK');
  },
);
