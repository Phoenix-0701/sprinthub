import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { StartDecoder } from '../src/decoder/decoder.mjs';
import { startControlRoom } from '../src/web/control-room.mjs';

async function clientRead(port, command) {
  const socket = createConnection({ host: '127.0.0.1', port });
  await once(socket, 'connect');
  socket.setEncoding('utf8');
  socket.end(command + '\r\n');
  let received = '';
  for await (const chunk of socket) received += chunk;
  return received;
}

async function demo(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'sprinthub-three-mats-'));
  const options = { dataDir, webPort: 0, tcpPorts: [0, 0, 0] };
  let room;
  t.after(async () => {
    await room?.close();
    rmSync(dataDir, { recursive: true });
  });
  return {
    dataDir,
    async boot() {
      await room?.close();
      room = await startControlRoom(options);
    },
    async request(path, json, status = 200) {
      const response = await fetch(room.url + path, json === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json),
      });
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      return body;
    },
  };
}

test('web scans and independent TCP reads use the same three decoders and durable history', async (t) => {
  const app = await demo(t);
  const old = new StartDecoder(join(app.dataDir, 'start.sqlite'));
  old.start();
  old.crossMat({ code: '0099' });
  const legacyRaw = old.read(1, 1).split('\r\n')[0];
  old.close();
  await app.boot();
  const stations = await app.request('/api/stations');
  assert.deepEqual(stations.map((s) => [s.id, s.boxId, s.mode, s.count]), [
    ['START', 'D-7001', 'TEST', 1], ['CP1', 'D-7002', 'TEST', 0], ['FINISH', 'D-7003', 'TEST', 0],
  ]);
  assert.equal((await app.request('/api/stations/START/history')).items[0].raw, legacyRaw);
  const rawById = {};
  for (const station of stations) {
    const prefix = '/api/stations/' + station.id;
    assert.equal((await app.request(prefix + '/scans', { code: '0125' })).number, null);
    assert.equal(await clientRead(station.port, 'PASSINGS'), 'PASSINGS;' + station.count + ';' + station.file + '\r\n');
    if (station.id === 'CP1') {
      assert.match(await clientRead(station.port, 'STARTOPERATION'), /^STARTOPERATION;OK;/);
    } else {
      await app.request(prefix + '/mode', { mode: 'OPERATION' });
    }
    const scan = await app.request(prefix + '/scans', { code: '0125' }, 201);
    const first = (await app.request(prefix + '/history')).items[0];
    assert.equal(scan.number, 1);
    assert.equal(first.number, 1);
    assert.equal(first.file, station.file + 1);
    assert.equal(first.code, '0125');
    assert.equal(first.raw.split(';')[19], station.boxId);
    assert.equal(await clientRead(station.port, '1'), first.raw + '\r\n\r\n');
    rawById[station.id] = first.raw;
  }
  await app.boot();
  const reopened = await app.request('/api/stations');
  assert.ok(reopened.every((device) => device.mode === 'TEST'));
  for (const device of reopened) {
    const history = await app.request('/api/stations/' + device.id + '/history');
    assert.equal(history.items[0].raw, rawById[device.id]);
    assert.equal(await clientRead(device.port, '1'), rawById[device.id] + '\r\n\r\n');
  }
});

test('history pages retain their cursor when a new passing arrives and file numbers roll over', async (t) => {
  const app = await demo(t);
  await app.boot();
  const prefix = '/api/stations/CP1';
  await app.request(prefix + '/mode', { mode: 'OPERATION' });
  for (let index = 0; index < 13; index++) await app.request(prefix + '/scans', { code: '0314' }, 201);
  const page = await app.request(prefix + '/history');
  assert.deepEqual(page.items.map((row) => row.number), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  await app.request(prefix + '/mode', { mode: 'TEST' });
  await app.request(prefix + '/mode', { mode: 'OPERATION' });
  await app.request(prefix + '/scans', { code: '0001' }, 201);
  const tail = await app.request(prefix + '/history?' + new URLSearchParams(page.next));
  assert.deepEqual(tail.items.map((row) => [row.file, row.number]), [[7, 1]]);
  assert.equal(tail.next, null);
  assert.equal((await app.request(prefix + '/history')).items[0].file, 8);
  await app.request(prefix + '/history?file=7', undefined, 400);
  await app.request(prefix + '/scans', { code: '' }, 400);
  await app.request(prefix + '/mode', { mode: 'UNKNOWN' }, 400);
  assert.equal((await app.request('/api/stations'))[1].count, 1);
});

test('a busy control port releases all three decoder databases and TCP listeners', async (t) => {
  const outer = await demo(t);
  await outer.boot();
  const [{ port: occupied }] = await outer.request('/api/stations');
  const candidate = await demo(t);
  await assert.rejects(startControlRoom({ dataDir: candidate.dataDir, webPort: occupied, tcpPorts: [0, 0, 0] }), { code: 'EADDRINUSE' });
  await candidate.boot();
  assert.equal((await candidate.request('/api/stations')).length, 3);
});
