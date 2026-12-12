import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { connectDecoder } from '../src/bridge/connection.mjs';
import { collectCurrent, identify } from '../src/bridge/collect.mjs';
import { BridgeStore } from '../src/bridge/store.mjs';
import { Decoder } from '../src/decoder/decoder.mjs';
import { createDecoderServer } from '../src/decoder/tcp.mjs';
import { startControlRoom } from '../src/web/control-room.mjs';

const cli = fileURLToPath(new URL('../src/bridge/start.mjs', import.meta.url));
const run = promisify(execFile);

async function waitFor(check) {
  const until = Date.now() + 6500;
  do {
    if (await check()) return;
    await sleep(50);
  } while (Date.now() < until);
  assert.fail('Timed out waiting for the bridge');
}

test('CP1 drops established TCP, records offline across files, recovers three original rows after restart',
  { timeout: 25000 }, async (t) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'sprinthub-t05-'));
    const dbPath = join(dataDir, 'bridge.sqlite');
    const room = await startControlRoom({ dataDir, webPort: 0, tcpPorts: [0, 0, 0] });
    const stations = await (await fetch(room.url + '/api/stations')).json();
    const args = [cli, '--db', dbPath, '--ports', stations.map((s) => s.port).join(',')];
    let child, exit, probe, errors = '';
    function start() {
      child = spawn(process.execPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      exit = once(child, 'exit');
      child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
    }
    async function stop() {
      child?.kill();
      await exit;
      child = undefined;
    }
    t.after(async () => {
      probe?.close();
      await stop();
      await room.close();
      rmSync(dataDir, { recursive: true });
    });
    async function api(station, action, body, expected = 200) {
      const response = await fetch(room.url + '/api/stations/' + station + '/' + action,
        body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      assert.equal(response.status, expected, JSON.stringify(result));
      return result;
    }
    const history = async (id = 'CP1') => (await api(id, 'history')).items;
    const scan = (id, code) => api(id, 'scans', { code }, 201);
    const lan = (connected) => api('CP1', 'lan', { connected });
    const next = (currentFile) => api('CP1', 'new-file', { currentFile }, 201);
    assert.equal((await api('CP1', 'new-file', { currentFile: 6 }, 409)).error.includes('OPERATION'), true);
    for (const station of stations) await api(station.id, 'mode', { mode: 'OPERATION' });
    await scan('CP1', 'online');
    assert.equal((await history())[0].receiptStatus, 'NOT_CREATED');
    start();
    await waitFor(async () => Boolean((await history())[0].receivedAt));
    const originalReceipt = (await history())[0].receivedAt;
    const endpoint = { host: '127.0.0.1', port: stations[1].port };
    probe = await connectDecoder(endpoint);
    assert.equal(await probe.request('GETMODE'), 'GETMODE;OPERATION');
    assert.equal((await lan(false)).lanConnected, false);
    await assert.rejects(probe.request('GETMODE'));
    await assert.rejects(async () => {
      const fresh = await connectDecoder(endpoint);
      try { await fresh.request('GETMODE'); } finally { fresh.close(); }
    });
    await scan('CP1', '0125');
    await next(7);
    await api('CP1', 'new-file', { currentFile: 7 }, 409);
    await scan('CP1', '0125');
    await next(8);
    await scan('CP1', '0125');
    const offline = (await history()).slice(0, 3);
    assert.deepEqual(offline.map((r) => [r.file, r.number, r.receiptStatus, r.receivedAt]), [
      [9, 1, 'PENDING', null], [8, 1, 'PENDING', null], [7, 2, 'PENDING', null],
    ]);
    for (const id of ['START', 'FINISH']) {
      await scan(id, 'running');
      await waitFor(async () => Boolean((await history(id))[0].receivedAt));
    }
    await stop();
    errors = '';
    start();
    await waitFor(() => errors.includes('CP1 ('));
    assert.ok((await history()).slice(0, 3).every((r) => !r.receivedAt));
    const restoredAt = Date.now();
    await lan(true);
    await waitFor(async () => (await history()).every((r) => Boolean(r.receivedAt)));
    const recovered = await history();
    assert.equal(recovered.length, 4);
    assert.equal(recovered[3].receivedAt, originalReceipt);
    for (const [i, before] of offline.entries()) {
      assert.equal(recovered[i].raw, before.raw);
      assert.equal(recovered[i].time, before.time);
      assert.ok(Date.parse(recovered[i].receivedAt) >= restoredAt);
      assert.ok(Date.parse(before.date + 'T' + before.time + '+07:00') < Date.parse(recovered[i].receivedAt));
    }
    await stop();
    const again = await run(process.execPath, [...args, '--once'], { windowsHide: true });
    assert.equal(again.stdout.match(/mới 0/g)?.length, 3);
    assert.deepEqual(await history(), recovered);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const actual = db.prepare('SELECT raw_line FROM bridge_passings WHERE box_id = ? ORDER BY file_number DESC, passing_no DESC').all('D-7002');
      assert.deepEqual(actual.map((r) => r.raw_line), recovered.map((r) => r.raw + '\r\n'));
    } finally {
      db.close();
    }
  });

test('a live socket discovers whole files created between polls and resumes the old tail', async (t) => {
  const decoder = new Decoder(':memory:');
  const store = new BridgeStore(':memory:');
  const server = createDecoderServer(decoder);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const connection = await connectDecoder({ host: '127.0.0.1', port: server.address().port });
  t.after(async () => {
    connection.close();
    await new Promise((resolve) => server.close(resolve));
    decoder.close();
    store.close();
  });
  const identity = await identify(connection, 'D-7001');
  decoder.start();
  decoder.crossMat({ code: 'online' });
  const before = await collectCurrent(connection, store, 'START', identity);
  decoder.crossMat({ code: 'late-in-7' });
  decoder.newFile();
  decoder.crossMat({ code: 'only-in-8' });
  decoder.newFile();
  decoder.crossMat({ code: 'current' });
  const after = await collectCurrent(connection, store, 'START', identity, before.file);
  assert.deepEqual([after.added, after.recovered, after.last], [3, 2, 1]);
  const again = await collectCurrent(connection, store, 'START', identity, after.file);
  assert.equal(again.added, 0);
});
