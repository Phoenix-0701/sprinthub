import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startControlRoom } from '../../src/web/control-room.mjs';
import { openStationLink } from './station-link.mjs';

const cli = fileURLToPath(
  new URL('../../src/bridge/start.mjs', import.meta.url),
);
const stationNames = ['START', 'CP1', 'FINISH'];

async function until(label, probe, timeout = 25000) {
  const end = performance.now() + timeout;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(120);
  } while (performance.now() < end);
  throw new Error('Hết thời gian chờ: ' + label);
}

async function request(
  url,
  method = 'GET',
  body,
  headers = {},
  expected = 200,
) {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  assert.equal(
    response.status,
    expected,
    new URL(url).pathname + ' ' + (data.code ?? ''),
  );
  return data;
}

function launchBridge(args) {
  const child = spawn(process.execPath, [cli, ...args], {
    stdio: 'ignore',
    windowsHide: true,
  });
  const stopped = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('close', resolve);
  });
  const kill = () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
  };
  process.once('exit', kill);
  return {
    async stop() {
      kill();
      await stopped;
      process.removeListener('exit', kill);
    },
  };
}

function checkPassages(physical, logs, runner, target, gunMs) {
  assert.equal(logs.maDangKy, runner.registration);
  assert.equal(logs.luotDocGoc.length, 3);
  assert.equal(logs.mocQuaTram.length, 3);
  const times = stationNames.map((id, i) => {
    const p = physical[i].find((row) => row.code === runner.bib);
    assert.ok(p, id + ' thiếu BIB ' + runner.bib);
    const fields = p.raw.split(';');
    const { box, checkpoint } = target.devices[i];
    const code = 'rr:' + box + ':' + p.file + ':' + p.number;
    assert.equal(fields.length, 20);
    assert.deepEqual(
      [fields[19], Number(fields[17]), Number(fields[0]), fields[1], fields[4]],
      [box, p.file, p.number, runner.bib, '8801'],
    );
    assert.equal(p.receiptStatus, 'RECEIVED');
    assert.equal(p.sprintHub.state, 'ACKED');
    const raw = logs.luotDocGoc.find((r) => r.scanCode === code);
    const passage = logs.mocQuaTram.find((r) => r.checkpointId === checkpoint);
    const stamp = new Date(
      fields[2] + 'T' + fields[3] + '+07:00',
    ).toISOString();
    assert.ok(raw && passage, code);
    assert.deepEqual(
      [
        raw.chipId,
        raw.checkpointId,
        raw.readerId,
        raw.deviceTimestamp,
        raw.seqNo,
      ],
      [runner.chip, checkpoint, box, stamp, p.sprintHub.seq],
    );
    assert.equal(p.sprintHub.receipt.maLuotDoc, code);
    assert.deepEqual(
      [
        passage.passageStatus,
        passage.isAbnormal,
        passage.selectedRawReadId,
        passage.rawTimestamp,
        passage.chipId,
      ],
      ['VALID', false, raw.id, stamp, runner.chip],
    );
    return Date.parse(stamp);
  });
  assert.ok(gunMs < times[0] && times[0] < times[1] && times[1] < times[2]);
  return {
    gun: Math.ceil((times[2] - gunMs) / 1000),
    chip: Math.ceil((times[2] - times[0]) / 1000),
  };
}

export async function runAcceptance({
  scenario,
  presentation,
  target,
  runners,
  token,
  distance,
  wave,
}) {
  assert.equal(new URL(target.baseUrl).hostname, '127.0.0.1');
  const [a, b] = runners;
  const root =
    presentation?.directory ??
    (await mkdtemp(join(tmpdir(), 'sprinthub-t09-')));
  const operator = (path, method, body, expected) =>
    request(
      target.baseUrl + path,
      method,
      body,
      { Authorization: token, 'Idempotency-Key': randomUUID() },
      expected,
    );
  const dashboard = async () =>
    (
      await operator('/operator/races/' + target.raceId + '/dashboard')
    ).cuLy.find((d) => d.maCuLy === distance);
  const log = (runner) =>
    operator('/operator/registrations/' + runner.registration + '/read-logs');
  const distPath = '/operator/distances/' + distance;
  const board = () => operator(distPath + '/recalculate', 'POST');
  const anomalies = () => operator(distPath + '/anomalies');
  const gun = (status) =>
    operator(
      '/operator/waves/' + wave + '/gun-start',
      'POST',
      { expectedWaveStatus: 'WAITING' },
      status,
    );
  let room, bridge, link;
  let drift = scenario === 'normal' ? 3000 : 0;
  try {
    room = await startControlRoom({
      dataDir: root,
      webPort: 0,
      tcpPorts: [0, 0, 0],
      clock: (id) => new Date(Date.now() + (id === 'START' ? drift : 0)),
    });
    const devices = await request(room.url + '/api/stations');
    assert.deepEqual(
      devices.map((d) => d.id),
      stationNames,
    );
    const station = (id, action, body, expected) =>
      request(
        room.url + '/api/stations/' + id + '/' + action,
        'POST',
        body,
        {},
        expected,
      );
    const history = async (id) =>
      (await request(room.url + '/api/stations/' + id + '/history')).items;
    const passage = async (id, who) =>
      (await history(id)).find((row) => row.code === who.bib);
    const waitForAck = (id, who) =>
      until(
        id + ' ACK ' + who.bib,
        async () => (await passage(id, who))?.sprintHub?.state === 'ACKED',
      );
    const physical = () => Promise.all(stationNames.map(history));
    const allModes = async (mode) => {
      for (const id of stationNames) await station(id, 'mode', { mode });
    };
    if (scenario === 'http') link = await openStationLink(target);
    const mapping = {
      assignments: target.devices.map((d) => ({
        box: d.box,
        station: d.checkpoint,
        race: target.raceId,
        fromFile: 7,
        offset: '+07:00',
      })),
      tags: runners.map((r) => ({
        race: target.raceId,
        bibSet: '8801',
        code: r.bib,
        chip: r.chip,
      })),
    };
    const mappingPath = join(root, 'mapping.json'),
      targetPath = join(root, 'target.json');
    await writeFile(mappingPath, JSON.stringify(mapping));
    await writeFile(
      targetPath,
      JSON.stringify({ ...target, baseUrl: link?.baseUrl ?? target.baseUrl }),
      { mode: 0o600 },
    );
    const args = [
      '--ports',
      devices.map((d) => d.port).join(','),
      '--db',
      join(root, 'bridge.sqlite'),
      '--mapping',
      mappingPath,
      '--sprinthub',
      targetPath,
    ];
    await allModes('OPERATION');
    bridge = launchBridge(args);
    if (drift) {
      await until('đo được đồng hồ START nhanh 3 giây', async () => {
        const p = (await dashboard()).tram;
        const reader = p[0].dauDoc[0];
        return (
          reader?.decoderSyncStatus === 'CLOCK_OUT_OF_SYNC' &&
          reader.decoderOffsetMs > 2000 &&
          reader.syncStatus === 'SYNC_OK' &&
          p.slice(1).every((s) => s.isReady)
        );
      });
      assert.equal((await gun(409)).code, 'STATION_CLOCK_OUT_OF_SYNC');
      drift = 0;
    }
    await until('ba trạm sẵn sàng', async () =>
      (await dashboard()).tram.every((p) => p.isReady),
    );
    if (presentation) {
      await presentation.report('ready', {
        room: room.url,
        bibs: runners.map((r) => r.bib),
        stations: (await dashboard()).tram.map((p) => ({
          name: p.tenTram,
          ready: p.isReady,
        })),
      });
    }
    const gunMs = Date.parse((await gun(200)).gunStartTime);
    // Use real elapsed time; expected ranks and seconds below are derived independently from TCP records.
    async function cross(id, who, offset) {
      await sleep(Math.max(0, gunMs + offset - Date.now()), undefined, {
        signal: presentation?.signal,
      });
      await station(id, 'scans', { code: who.bib }, 201);
    }
    await cross('START', a, 1800);
    await cross('START', b, 9800);
    await cross('CP1', a, 14800);
    await waitForAck('CP1', a);
    if (scenario === 'lan') await station('CP1', 'lan', { connected: false });
    if (presentation)
      console.log(
        'CP1 đã ngắt LAN. Hộp tiếp tục ghi BIB B; START và FINISH vẫn gửi về SprintHub.',
      );
    if (link) link.connected = false;
    await cross('CP1', b, 19800);
    await cross('FINISH', a, 31450);
    await cross('FINISH', b, 35450);

    let intermediate;
    if (scenario === 'lan') {
      await waitForAck('FINISH', b);
      const missed = await passage('CP1', b);
      assert.equal(missed.receivedAt, null);
      assert.equal(missed.sprintHub, null);
      assert.equal((await log(b)).luotDocGoc.length, 2);
      const partial = await board();
      assert.deepEqual(partial.phanLoai, {
        FINISHED: 1,
        NEEDS_VERIFICATION: 1,
      });
      for (const table of [partial.bangGioiTinh, partial.bangNhomTuoi])
        assert.deepEqual(
          table.map((row) => row.maDangKy),
          [a.registration],
        );
      const flagged = (await anomalies()).items;
      assert.equal(flagged.length, 1);
      assert.equal(flagged[0].maDangKy, b.registration);
      assert.equal(flagged[0].ttThiDau, 'NEEDS_VERIFICATION');
      assert.ok(
        flagged[0].timingEvidence.flags.includes('MISSING_MANDATORY_CP'),
      );
      intermediate = 'B NEEDS_VERIFICATION / MISSING_MANDATORY_CP';
      if (presentation) {
        await presentation.report('missing', {
          raw: missed.raw,
          arrivedAtBridge: missed.receivedAt,
          status: flagged[0].ttThiDau,
          flags: flagged[0].timingEvidence.flags,
          backendReads: (await log(b)).luotDocGoc.length,
          rankedBibs: partial.bangGioiTinh.map((r) => r.soBIB),
        });
        await station('CP1', 'lan', { connected: true });
        await waitForAck('CP1', b);
        const late = (await log(b)).luotDocGoc.find(
          (r) => r.checkpointId === target.devices[1].checkpoint,
        );
        const finish = (await log(b)).luotDocGoc.find(
          (r) => r.checkpointId === target.devices[2].checkpoint,
        );
        assert.equal(late.syncSource, 'RFID_READER_OFFLINE_SYNC');
        assert.ok(
          Date.parse(late.deviceTimestamp) < Date.parse(finish.deviceTimestamp),
        );
        assert.ok(
          Date.parse(late.serverReceivedAt) >
            Date.parse(finish.serverReceivedAt),
        );
        const corrected = await board();
        assert.deepEqual(corrected.phanLoai, { FINISHED: 2 });
        await presentation.report('recovered', {
          code: late.scanCode,
          passedAt: late.deviceTimestamp,
          receivedAt: late.serverReceivedAt,
          finishAt: finish.deviceTimestamp,
          finished: corrected.phanLoai.FINISHED,
          overall: corrected.bangGioiTinh.map((r) => r.soBIB),
          age: corrected.bangNhomTuoi.map((r) => r.soBIB),
        });
      }
    }

    if (link) {
      await until(
        'ba lượt đã nằm trong SQLite khi bridge mất đường đến NestJS',
        async () => {
          const rows = await Promise.all([
            passage('CP1', b),
            passage('FINISH', a),
            passage('FINISH', b),
          ]);
          return rows.every(
            (p) =>
              p?.receiptStatus === 'RECEIVED' &&
              p.sprintHub?.state === 'PENDING',
          );
        },
      );
      assert.ok(link.lostRequests > 0);
      const before = await Promise.all(runners.map(log));
      assert.deepEqual(
        before.map((l) => l.luotDocGoc.length),
        [2, 1],
      );
      assert.equal((await board()).bangGioiTinh.length, 0);
      link.holdId = 'rr:' + target.devices[2].box + ':7:2';
      link.connected = true;
      await until(
        'NestJS đã commit FINISH của B trong khi bridge còn chờ ACK',
        () => link.first,
      );
      await bridge.stop();
      assert.equal(link.first.item.status, 'ACCEPTED');
      const committed = (await log(b)).luotDocGoc.find(
        (r) => r.scanCode === link.holdId,
      );
      assert.ok(committed);
      assert.equal((await passage('FINISH', b)).sprintHub.state, 'PENDING');
      bridge = launchBridge(args);
      await until(
        'ACK bị lặp trong cùng lô vẫn để lượt ở trạng thái chờ',
        async () => {
          const delivery = (await passage('FINISH', b))?.sprintHub;
          return (
            link.repeated &&
            delivery?.state === 'PENDING' &&
            delivery.issue === 'ACK_ID_MISMATCH'
          );
        },
      );
      assert.deepEqual(link.repeated.event, link.first.event);
      assert.equal(link.repeated.item.status, 'DUPLICATE');
      await waitForAck('FINISH', b);
      const ack = (await passage('FINISH', b)).sprintHub.receipt;
      assert.deepEqual(link.replay.event, link.first.event);
      assert.deepEqual(
        [ack.maLuotDoc, ack.status, ack.code],
        [link.holdId, 'DUPLICATE', 'ALREADY_RECORDED'],
      );
      assert.deepEqual(link.replay.item, ack);
      assert.equal(
        (await log(b)).luotDocGoc.find((r) => r.scanCode === link.holdId).id,
        committed.id,
      );
      intermediate =
        '3 lượt chờ trên bridge; FINISH B commit → dừng bridge → ACK lặp trong lô vẫn chờ → DUPLICATE / ALREADY_RECORDED';
    }

    if (scenario !== 'lan') {
      // Finish processing before closing in the normal and HTTP-recovery scenarios.
      for (const id of stationNames)
        for (const who of runners) await waitForAck(id, who);
    }
    const close = await operator(distPath + '/close', 'POST');
    await allModes('TEST');
    if (scenario === 'lan' && !presentation) {
      await until(
        'START/FINISH đối soát xong nhưng CP1 vẫn mất LAN',
        async () => {
          const points = (await dashboard()).tram;
          return (
            points[0].allDataSynced &&
            points[2].allDataSynced &&
            !points[1].allDataSynced &&
            points[1].dauDoc[0]?.decoder?.tcpConnected === false
          );
        },
      );
      assert.deepEqual((await anomalies()).tramChuaDongBo, [
        target.devices[1].checkpoint,
      ]);
      await station('CP1', 'lan', { connected: true });
      await waitForAck('CP1', b);
      const raw = (await log(b)).luotDocGoc;
      const late = raw.find(
        (r) => r.checkpointId === target.devices[1].checkpoint,
      );
      const finish = raw.find(
        (r) => r.checkpointId === target.devices[2].checkpoint,
      );
      assert.equal(late.syncSource, 'RFID_READER_OFFLINE_SYNC');
      assert.ok(
        Date.parse(late.deviceTimestamp) < Date.parse(finish.deviceTimestamp),
      );
      assert.ok(
        Date.parse(late.serverReceivedAt) > Date.parse(finish.serverReceivedAt),
      );
    }
    await until(
      'ba heartbeat đối soát đúng lần đóng và đủ 2 ACK liên tiếp',
      async () => {
        const d = await dashboard();
        return (
          d.closedAt === close.closedAt &&
          d.tram.length === 3 &&
          d.tram.every((p) => {
            const h = p.dauDoc[0];
            return (
              p.allDataSynced &&
              h.reconciledForCloseAt === close.closedAt &&
              h.lastCapturedSeq === 2 &&
              h.lastAckedSeq === 2 &&
              h.pendingBufferCount === 0
            );
          })
        );
      },
    );
    const all = await physical(),
      logs = await Promise.all(runners.map(log));
    assert.deepEqual(
      all.map((rows) => rows.length),
      [2, 2, 2],
    );
    const times = runners.map((r, i) =>
      checkPassages(all, logs[i], r, target, gunMs),
    );
    assert.equal(
      new Set(logs.flatMap((l) => l.luotDocGoc.map((r) => r.id))).size,
      6,
    );
    const final = await board();
    assert.deepEqual(final.phanLoai, { FINISHED: 2 });
    assert.deepEqual(
      final.bangGioiTinh.map((r) => [r.maDangKy, r.genderRank]),
      [
        [a.registration, 1],
        [b.registration, 2],
      ],
    );
    assert.deepEqual(
      final.bangNhomTuoi.map((r) => [r.maDangKy, r.ageGroupRank]),
      [
        [b.registration, 1],
        [a.registration, 2],
      ],
    );
    assert.ok(times[0].gun < times[1].gun && times[1].chip < times[0].chip);
    for (const table of [final.bangGioiTinh, final.bangNhomTuoi]) {
      for (const [i, r] of runners.entries()) {
        const row = table.find((x) => x.maDangKy === r.registration);
        assert.deepEqual(
          [row.gunTimeSeconds, row.chipTimeSeconds],
          [times[i].gun, times[i].chip],
        );
      }
    }
    const remaining = await anomalies();
    assert.equal(remaining.total, 0);
    assert.deepEqual(remaining.tramChuaDongBo, []);
    await operator(
      '/operator/result-boards/' + final.maPhienBan + '/verify',
      'POST',
    );
    const sealed = await operator(
      '/organizer/result-boards/' + final.maPhienBan + '/finalize',
      'POST',
      {},
    );
    assert.equal(sealed.ttBang, 'FINAL');
    const published = await operator(
      '/organizer/result-boards/' + final.maPhienBan + '/publish',
      'POST',
    );
    assert.equal(published.ttBang, 'PUBLISHED');
    const publicBoard =
      target.baseUrl + '/public/distances/' + distance + '/leaderboard?';
    const tables = [];
    for (const [rankingType, ordered] of [
      ['OVERALL_GUN', [0, 1]],
      ['AGE_GROUP_CHIP', [1, 0]],
    ]) {
      const query = new URLSearchParams({ rankingType, gioiTinh: 'MALE' });
      if (rankingType === 'AGE_GROUP_CHIP')
        query.set('maNhomTuoi', final.bangNhomTuoi[0].ageGroupIdSnapshot);
      const url = publicBoard + query.toString();
      const view = await request(url);
      if (presentation)
        tables.push({
          rankingType,
          url,
          rows: view.items.map((r) => ({
            bib: r.soBIB,
            rank: r.hang,
            gun: r.gunTimeRoundedSec,
            chip: r.chipTimeRoundedSec,
          })),
        });
      assert.deepEqual(
        view.items.map((row) => [
          row.soBIB,
          row.hang,
          row.gunTimeRoundedSec,
          row.chipTimeRoundedSec,
        ]),
        ordered.map((i, rank) => [
          runners[i].bib,
          rank + 1,
          times[i].gun,
          times[i].chip,
        ]),
      );
    }
    if (presentation) {
      // All stations are reconciled and both public boards have been verified.
      // Keep the UI and API available while the presenter discusses the results.
      await bridge.stop();
      bridge = undefined;
      await presentation.report('published', {
        tables,
        version: final.maPhienBan,
        reads: logs.reduce((n, l) => n + l.luotDocGoc.length, 0),
        valid: logs.reduce((n, l) => n + l.mocQuaTram.length, 0),
        stations: (await dashboard()).tram.map((p) => ({
          name: p.tenTram,
          synced: p.allDataSynced,
          ack: p.dauDoc[0].lastAckedSeq,
        })),
        closedAt: close.closedAt,
        gunAt: new Date(gunMs).toISOString(),
      });
    }
    return {
      scenario,
      board: final.maPhienBan,
      raw: 6,
      valid: 6,
      finishers: 2,
      times,
      intermediate,
      closedStations: 3,
      publicBoards: 2,
    };
  } finally {
    try {
      await bridge?.stop();
    } finally {
      try {
        await link?.close();
      } finally {
        try {
          await room?.close();
        } finally {
          if (presentation)
            await rm(join(root, 'target.json'), { force: true });
          else await rm(root, { recursive: true, force: true });
        }
      }
    }
  }
}
