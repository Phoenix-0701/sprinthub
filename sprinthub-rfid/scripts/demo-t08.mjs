// Invoked by the isolated NestJS scenario. Its private configuration is supplied on stdin.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { startControlRoom } from '../src/web/control-room.mjs';
import { BridgeStore } from '../src/bridge/store.mjs';
import { compileMapping } from '../src/bridge/normalize.mjs';
import { connectDecoder } from '../src/bridge/connection.mjs';
import { identify, collectCurrent } from '../src/bridge/collect.mjs';
import { SprintHubAdapter } from '../src/bridge/sprinthub.mjs';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { target, token, wave, distance, registration, chip, bib } = JSON.parse(
  Buffer.concat(chunks).toString(),
);
const backend = new URL(target.baseUrl);
assert.equal(
  backend.hostname,
  '127.0.0.1',
  'Kịch bản chỉ chạy trên NestJS thử ở loopback.',
);
const root = await mkdtemp(join(tmpdir(), 'sprinthub-rfid-t08-'));
let drift = 3000;
let room, store, adapter;
const sessions = new Map();
const dbPath = join(root, 'bridge.sqlite');
const mappingConfig = {
  assignments: target.devices.map((d) => ({
    box: d.box,
    race: target.raceId,
    station: d.checkpoint,
    fromFile: 7,
    offset: '+07:00',
  })),
  tags: [{ race: target.raceId, bibSet: '8801', code: bib, chip }],
};
const mapping = compileMapping(mappingConfig);

async function json(url, options, expected = 200) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json();
  assert.equal(
    res.status,
    expected,
    JSON.stringify({
      path: new URL(url).pathname,
      code: body.code,
      message: body.message,
    }),
  );
  return body;
}
function operator(path, method = 'GET', body, expected) {
  return json(
    target.baseUrl + path,
    {
      method,
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    expected,
  );
}
const gun = (status = 200) =>
  operator(
    '/operator/waves/' + wave + '/gun-start',
    'POST',
    { expectedWaveStatus: 'WAITING' },
    status,
  );
const dashboard = () =>
  operator('/operator/races/' + target.raceId + '/dashboard');
const control = (id, action, data, expected) =>
  json(
    room.url + '/api/stations/' + id + '/' + action,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
    expected,
  );
function openAdapter() {
  store = new BridgeStore(dbPath, mapping);
  adapter = new SprintHubAdapter(store, target);
}
async function poll(id) {
  const s = sessions.get(id);
  let result;
  try {
    if (!s.connection) {
      s.connection = await connectDecoder({ host: '127.0.0.1', port: s.port });
      s.identity = await identify(s.connection, s.boxId);
      s.previous = null;
    }
    result = await collectCurrent(
      s.connection,
      store,
      id,
      s.identity,
      s.previous?.file,
      adapter.needsInventory(s.boxId),
      adapter.inventoryGuard(s.boxId),
    );
  } catch (error) {
    s.connection?.close();
    s.connection = null;
    s.previous = null;
    if (!s.expectOffline) throw error;
  }
  const live =
    result && s.previous?.file === result.file
      ? { file: result.file, after: s.previous.last, last: result.last }
      : null;
  s.previous = result;
  return adapter.tick(s.boxId, result, live, true);
}
try {
  room = await startControlRoom({
    dataDir: root,
    webPort: 0,
    tcpPorts: [0, 0, 0],
    clock: (id) => new Date(Date.now() + (id === 'START' ? drift : 0)),
  });
  openAdapter();
  const devices = await json(room.url + '/api/stations');
  const first = target.devices[0];
  function probeHeartbeat(body, expected = 200) {
    return json(
      target.baseUrl + '/rfid/stations/' + first.checkpoint + '/heartbeat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Station-Api-Key': first.key,
        },
        body: JSON.stringify({
          maDauDoc: first.box,
          isReady: true,
          lastCapturedSeq: 0,
          lastAckedSeq: 0,
          pendingBufferCount: 0,
          t1ClientSendTime: new Date().toISOString(),
          ...body,
        }),
      },
      expected,
    );
  }
  assert.equal(
    (await probeHeartbeat({ maDauDoc: 'WRONG_BOX' }, 403)).code,
    'BRIDGE_READER_REQUIRED',
  );
  assert.equal((await probeHeartbeat({})).isReadyEffective, false);
  for (const s of devices) {
    sessions.set(s.id, s);
    await control(s.id, 'mode', { mode: 'OPERATION' });
    await poll(s.id);
    await poll(s.id);
  }
  const stations = (await dashboard()).cuLy[0].tram;
  assert.equal(stations[0].dauDoc[0].decoderSyncStatus, 'CLOCK_OUT_OF_SYNC');
  assert.equal((await gun(409)).code, 'STATION_CLOCK_OUT_OF_SYNC');
  drift = 0;
  await poll('START');
  await control('CP1', 'lan', { connected: false });
  sessions.get('CP1').expectOffline = true;
  assert.equal((await poll('CP1')).readinessReason, 'DECODER_OFFLINE');
  assert.equal((await gun(409)).code, 'STATIONS_NOT_READY_FOR_START');
  await control('CP1', 'lan', { connected: true });
  sessions.get('CP1').expectOffline = false;
  await poll('CP1');
  assert.ok((await dashboard()).cuLy[0].tram.every((s) => s.isReady));
  const gunTime = Date.parse((await gun()).gunStartTime);
  await sleep(1100);
  for (const s of devices) {
    await control(s.id, 'scans', { code: bib }, 201);
    await poll(s.id);
  }
  const logPath = '/operator/registrations/' + registration + '/read-logs';
  const logs = await operator(logPath);
  assert.equal(logs.luotDocGoc.length, 3);
  assert.equal(logs.mocQuaTram.length, 3);
  const codes = devices.map((s) => 'rr:' + s.boxId + ':7:1');
  assert.deepEqual(
    logs.luotDocGoc.map((r) => r.scanCode),
    codes,
  );
  for (const [i, r] of logs.luotDocGoc.entries()) {
    assert.equal(r.checkpointId, target.devices[i].checkpoint);
    assert.equal(r.syncSource, 'RFID_READER_LIVE');
    assert.equal(r.seqNo, 1);
    const raw = store.outbox.db
      .prepare(
        'SELECT raw_line FROM bridge_passings WHERE box_id=? AND file_number=7 AND passing_no=1',
      )
      .get(r.readerId);
    const fields = raw.raw_line.split(';');
    assert.equal(
      Date.parse(r.deviceTimestamp),
      Date.parse(fields[2] + 'T' + fields[3] + '+07:00'),
    );
    assert.equal(adapter.ledger.progress(r.readerId).lastAckedSeq, 1);
    const history = await json(
      room.url + '/api/stations/' + devices[i].id + '/history',
    );
    assert.equal(history.items[0].sprintHub.state, 'ACKED');
    assert.equal(history.items[0].delivery.state, 'PENDING');
  }
  const board = await operator(
    '/operator/distances/' + distance + '/recalculate',
    'POST',
  );
  assert.equal(board.phanLoai.FINISHED, 1);
  const times = logs.luotDocGoc.map((r) => Date.parse(r.deviceTimestamp));
  const row = board.bangGioiTinh[0];
  assert.equal(row.maDangKy, registration);
  assert.equal(row.gunTimeSeconds, Math.ceil((times[2] - gunTime) / 1000));
  assert.equal(row.chipTimeSeconds, Math.ceil((times[2] - times[0]) / 1000));
  assert.ok(row.gunTimeSeconds > row.chipTimeSeconds);
  assert.equal(row.genderRank, 1);
  assert.equal(board.bangNhomTuoi[0].ageGroupRank, 1);
  const wrong = await json(
    target.baseUrl + '/rfid/reads/batch-sync',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Station-Api-Key': target.devices[0].key,
      },
      body: JSON.stringify({
        maTram: target.devices[1].checkpoint,
        maDauDoc: devices[1].boxId,
        reads: [
          {
            maLuotDoc: codes[1],
            maChip: chip,
            timestampGoc: logs.luotDocGoc[1].deviceTimestamp,
            seqNo: 1,
            nguonDongBo: 'OFFLINE_BUFFER',
          },
        ],
      }),
    },
    403,
  );
  assert.equal(wrong.code, 'CHECKPOINT_SCOPE_MISMATCH');
  console.log(
    JSON.stringify({
      bib,
      scanCodes: codes,
      result: 'FINISHED',
      gunTimeSeconds: row.gunTimeSeconds,
      chipTimeSeconds: row.chipTimeSeconds,
      genderRank: row.genderRank,
      ageGroupRank: row.ageGroupRank,
      wrongKey: wrong.code,
    }),
  );

  // A previously complete runner can still have duplicate raw reads buffered on CP1.
  await control('CP1', 'lan', { connected: false });
  sessions.get('CP1').expectOffline = true;
  for (let i = 0; i < 3; i++) {
    if (i === 1) await control('CP1', 'new-file', { currentFile: 7 }, 201);
    await control('CP1', 'scans', { code: bib }, 201);
  }
  for (const s of devices) await control(s.id, 'mode', { mode: 'TEST' });
  const close = await operator(
    '/operator/distances/' + distance + '/close',
    'POST',
  );
  const cp = await poll('CP1');
  assert.equal(cp.timingClosedAt, close.closedAt);
  assert.equal(cp.bufferDrained, true);
  assert.equal(cp.allDataSynced, false);
  for (const id of ['START', 'FINISH']) {
    await poll(id);
    assert.equal((await poll(id)).allDataSynced, true);
  }
  const missing = await operator(
    '/operator/distances/' + distance + '/anomalies',
  );
  assert.deepEqual(missing.tramChuaDongBo, [target.devices[1].checkpoint]);
  const verify = '/operator/result-boards/' + board.maPhienBan + '/verify';
  const finalize = '/organizer/result-boards/' + board.maPhienBan + '/finalize';
  await operator(verify, 'POST');
  assert.equal(
    (await operator(finalize, 'POST', {}, 409)).code,
    'INCOMPLETE_STATION_SYNC',
  );
  store.close();
  store = null;
  openAdapter();
  await control('CP1', 'lan', { connected: true });
  sessions.get('CP1').expectOffline = false;
  assert.equal((await poll('CP1')).allDataSynced, false);
  assert.equal((await poll('CP1')).allDataSynced, true);
  assert.equal(adapter.ledger.progress(devices[1].boxId).lastAckedSeq, 4);
  const after = await operator(logPath);
  assert.equal(after.luotDocGoc.length, 6);
  assert.equal(after.mocQuaTram.length, 3);
  assert.equal(
    after.luotDocGoc.filter((r) => r.syncSource === 'RFID_READER_OFFLINE_SYNC')
      .length,
    3,
  );
  assert.deepEqual(
    (await operator('/operator/distances/' + distance + '/anomalies'))
      .tramChuaDongBo,
    [],
  );
  const exec = promisify(execFile);
  const privateConfig = join(root, 'target.json'),
    mappingFile = join(root, 'mapping.json');
  await writeFile(privateConfig, JSON.stringify(target), { mode: 0o600 });
  await writeFile(mappingFile, JSON.stringify(mappingConfig));
  const cli = fileURLToPath(
    new URL('../src/bridge/start.mjs', import.meta.url),
  );
  const args = [
    cli,
    '--db',
    dbPath,
    '--mapping',
    mappingFile,
    '--sprinthub',
    privateConfig,
  ];
  await exec(
    process.execPath,
    [...args, '--ports', devices.map((d) => d.port).join(','), '--once'],
    { windowsHide: true, timeout: 20000 },
  );
  const shown = await exec(
    process.execPath,
    [...args, '--show', 'D-7002/8/2'],
    { windowsHide: true },
  );
  assert.equal(JSON.parse(shown.stdout).sprintHub.state, 'ACKED');
  await operator(verify, 'POST');
  await operator(finalize, 'POST', {});
  console.log(
    'CP1: 3 lượt đọc bù qua 2 tệp, ACK liên tiếp 4/4, 3 mốc chính thức; chốt bảng thành công.',
  );
} finally {
  for (const s of sessions.values()) s.connection?.close();
  store?.close();
  await room?.close();
  await rm(root, { recursive: true, force: true });
}
