import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadBridgeConfig } from '../src/bridge/config.mjs';
import { Decoder } from '../src/decoder/decoder.mjs';
import { createDecoderServer } from '../src/decoder/tcp.mjs';

const run = promisify(execFile);
const raceId = 'TEST_RACE';
const local = '127.0.0.1';
const device = (number, host = local, port = 3601) => ({
  box: 'D-' + (8400 + number),
  checkpoint: 'POINT_' + number,
  host,
  port,
  key: 'private-test-key-' + number,
});

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sprinthub-t11-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const paths = {
    sprinthub: join(dir, 'target.json'),
    mapping: join(dir, 'mapping.json'),
  };
  const db = join(dir, 'bridge.sqlite');
  function configure(devices, baseUrl = 'http://127.0.0.1:1/api/v1') {
    const target = { baseUrl, raceId, devices };
    const mapping = {
      assignments: devices.map(({ box, checkpoint }) => ({
        box,
        station: checkpoint,
        race: raceId,
        fromFile: 7,
        offset: '+07:00',
      })),
      tags: [{ race: raceId, code: '0125', bibSet: '8801', chip: 'CHIP-A' }],
    };
    function save() {
      writeFileSync(paths.sprinthub, JSON.stringify(target));
      writeFileSync(paths.mapping, JSON.stringify(mapping));
    }
    save();
    return { target, mapping, save };
  }

  async function cli(name, expected = 0) {
    const script = fileURLToPath(
      new URL('../src/bridge/' + name + '.mjs', import.meta.url),
    );
    const args = [
      script,
      '--sprinthub',
      paths.sprinthub,
      '--mapping',
      paths.mapping,
    ];
    if (name === 'start') args.push('--once', '--db', db);
    const result = await run(process.execPath, args, {
      windowsHide: true,
      timeout: 12000,
    }).catch((e) => e);
    const output = result.stdout + result.stderr;
    assert.equal(result.code ?? 0, expected, output);
    assert.doesNotMatch(output, /private-test-key/);
    return output;
  }
  return { configure, paths, db, cli };
}

async function listen(t, server, host = local, port = 0) {
  server.listen(port, host);
  await once(server, 'listening');
  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  });
  return server.address().port;
}

function mat(t, route, skew = 0) {
  const decoder = new Decoder(
    ':memory:',
    () => new Date(Date.now() + skew),
    route.box,
  );
  t.after(() => decoder.close());
  decoder.start();
  return decoder;
}

test('T11 loads independent endpoints for 1, 2, 5 and 10 stations and retains demo defaults', (t) => {
  const { configure, paths } = setup(t);
  for (const n of [1, 2, 5, 10]) {
    const routes = Array.from({ length: n }, (_, i) =>
      device(i, 'reader-' + i + '.local'),
    );
    configure(routes);
    const { devices } = loadBridgeConfig(paths);
    assert.deepEqual(
      devices.map((d) => [d.boxId, d.id, d.host, d.port]),
      routes.map((d) => [d.box, d.checkpoint, d.host, d.port]),
    );
  }
  assert.deepEqual(
    loadBridgeConfig({}).devices.map((d) => d.port),
    [3601, 3602, 3603],
  );
  const old = ['START', 'CP1', 'FINISH'].map((checkpoint, i) => ({
    box: 'D-700' + (i + 1),
    checkpoint,
    key: 'private-test-key-' + i,
  }));
  configure(old.reverse());
  const legacy = loadBridgeConfig({
    ...paths,
    host: 'localhost',
    ports: '6101,6102,6103',
  });
  assert.deepEqual(
    legacy.devices.map((d) => [d.boxId, d.port]),
    [
      ['D-7001', 6101],
      ['D-7002', 6102],
      ['D-7003', 6103],
    ],
  );
});

test('T11 rejects ambiguous devices, invalid addresses and wrong assignments before opening SQLite', async (t) => {
  const { configure, paths, db, cli } = setup(t);
  const first = device(1),
    second = device(2, local, 3602);
  for (const [patch, why] of [
    [{ box: first.box }, /Trùng mã hộp/],
    [{ checkpoint: first.checkpoint }, /Trùng checkpoint/],
    [{ port: 3601 }, /Trùng địa chỉ/],
    [{ key: ' ' }, /key/],
    [{ host: 'http://wrong' }, /host/],
    [{ host: undefined }, /host/],
    [{ port: '3602' }, /port/],
    [{ port: 65536 }, /port/],
    [{ port: 0 }, /port/],
  ]) {
    configure([first, { ...second, ...patch }]);
    assert.throws(() => loadBridgeConfig(paths), why);
  }
  configure([first, second]);
  assert.throws(
    () => loadBridgeConfig({ ...paths, ports: '1,2,3' }),
    /--ports/,
  );
  assert.throws(
    () => loadBridgeConfig({ sprinthub: paths.sprinthub }),
    /--mapping/,
  );
  for (const patch of [
    { race: 'OTHER' },
    { station: 'OTHER' },
    { box: 'OTHER' },
  ]) {
    const { mapping, save } = configure([first, second]);
    Object.assign(mapping.assignments[0], patch);
    save();
    assert.throws(() => loadBridgeConfig(paths), /Thiếu ánh xạ/);
  }
  assert.match(await cli('start', 1), /Thiếu ánh xạ/);
  assert.equal(existsSync(db), false);
  writeFileSync(paths.sprinthub, '{"key":"private-test-key-1", BAD JSON');
  assert.match(await cli('check', 1), /JSON không hợp lệ/);
});

test('T11 uses two IPs on one port, isolates a lost link and replays only missing reads on restart', async (t) => {
  const { configure, cli, db } = setup(t);
  const a = device(1),
    b = device(2, '127.0.0.2');
  const first = mat(t, a),
    second = mat(t, b);
  const serverA = createDecoderServer(first);
  a.port = await listen(t, serverA);
  b.port = await listen(t, createDecoderServer(second), b.host, a.port);
  const requests = [];
  const http = httpServer(async (req, res) => {
    const bytes = [];
    for await (const part of req) bytes.push(part);
    const body = JSON.parse(Buffer.concat(bytes).toString());
    const maTram = body.maTram ?? req.url.split('/').at(-2);
    requests.push({ maTram, body, key: req.headers['x-station-api-key'] });
    const now = new Date().toISOString();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify(
        body.reads
          ? {
              maTram,
              items: body.reads.map((r) => ({
                maLuotDoc: r.maLuotDoc,
                status: 'ACCEPTED',
              })),
            }
          : {
              maTram,
              t2ServerReceiveTime: now,
              t3ServerTransmitTime: now,
              clockOffsetMs: 0,
            },
      ),
    );
  });
  const baseUrl = 'http://127.0.0.1:' + (await listen(t, http)) + '/api/v1';
  configure([b, a], baseUrl);
  first.crossMat({ code: '0125' });
  second.crossMat({ code: '0125' });
  assert.match(await cli('check'), /sẵn sàng tại chỗ 2\/2/);
  assert.equal(existsSync(db), false);
  assert.equal(requests.length, 0);
  await cli('start');
  const ids = () =>
    requests
      .flatMap((r) => (r.body.reads ?? []).map((row) => row.maLuotDoc))
      .sort();
  assert.deepEqual(ids(), ['rr:D-8401:7:1', 'rr:D-8402:7:1']);
  await new Promise((resolve) => serverA.close(resolve));
  first.crossMat({ code: '0125' });
  second.crossMat({ code: '0125' });
  assert.match(await cli('check', 1), /Kết nối TCP 1\/2/);
  await cli('start', 1);
  assert.deepEqual(ids(), ['rr:D-8401:7:1', 'rr:D-8402:7:1', 'rr:D-8402:7:2']);
  assert.ok(
    requests.some(
      (r) =>
        r.maTram === a.checkpoint && r.body.decoder?.tcpConnected === false,
    ),
  );
  // The IP/port can change while the box, checkpoint and sequence history stay intact.
  a.port = await listen(t, createDecoderServer(first));
  configure([a, b], baseUrl);
  await cli('start');
  await cli('start');
  assert.deepEqual(ids(), [
    'rr:D-8401:7:1',
    'rr:D-8401:7:2',
    'rr:D-8402:7:1',
    'rr:D-8402:7:2',
  ]);
  for (const { maTram, body, key } of requests) {
    const route = [a, b].find((d) => d.box === body.maDauDoc);
    assert.equal(maTram, route.checkpoint);
    assert.equal(key, route.key);
    for (const event of body.reads ?? []) {
      assert.equal(event.maChip, 'CHIP-A');
      assert.equal(event.seqNo, Number(event.maLuotDoc.split(':').at(-1)));
    }
  }
  const sqlite = new DatabaseSync(db, { readOnly: true });
  try {
    assert.equal(
      sqlite
        .prepare(
          "SELECT count(*) AS n FROM sprinthub_deliveries WHERE state='ACKED'",
        )
        .get().n,
      4,
    );
  } finally {
    sqlite.close();
  }
  const other = configure([device(3)], baseUrl);
  other.target.raceId = 'OTHER';
  other.mapping.assignments[0].race = 'OTHER';
  other.save();
  assert.match(await cli('start', 1), /thuộc một giải/);
});

test('T11 preflight identifies a swapped box, incompatible protocol, stopped reader and clock drift', async (t) => {
  const { configure, cli } = setup(t);
  const wrong = device(1),
    old = device(2),
    stopped = device(3),
    fast = device(4);
  wrong.port = await listen(t, createDecoderServer(mat(t, device(9))));
  old.port = await listen(
    t,
    tcpServer((socket) => {
      socket.on('data', (data) =>
        socket.write(
          data.toString().startsWith('GETPROTOCOL')
            ? 'GETPROTOCOL;2.8;1.0;2.8\r\n'
            : 'SETPROTOCOL;UNKNOWN_VERSION;1.0;2.8\r\n',
        ),
      );
    }),
  );
  const idle = mat(t, stopped);
  idle.stop();
  stopped.port = await listen(t, createDecoderServer(idle));
  fast.port = await listen(t, createDecoderServer(mat(t, fast, 3000)));
  configure([wrong, old, stopped, fast]);
  const output = await cli('check', 1);
  assert.match(output, /Chờ hộp D-8401, nhận D-8409/);
  assert.match(output, /chưa chấp nhận giao thức 2\.9/);
  assert.match(output, /TEST/);
  assert.match(output, /vượt 2\.000 ms/);
  assert.match(output, /sẵn sàng tại chỗ 0\/4/);
  assert.equal(idle.mode, 'TEST');
});

test('T11 preflight reports missing tag mapping, time basis and current file outside the assignment', async (t) => {
  const { configure, cli } = setup(t);
  const a = device(1),
    b = device(2);
  a.port = await listen(t, createDecoderServer(mat(t, a)));
  b.port = await listen(t, createDecoderServer(mat(t, b)));
  const { mapping, save } = configure([a, b]);
  mapping.assignments[0].fromFile = 8;
  mapping.assignments[1].offset = '+06:00';
  mapping.tags = [];
  save();
  const output = await cli('check', 1);
  assert.match(output, /Thiếu ánh xạ thẻ/);
  assert.match(output, /ngoài khoảng/);
  assert.match(output, /UTC offset/);
});
