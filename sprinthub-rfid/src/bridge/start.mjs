import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { stations } from '../stations.mjs';
import { connectDecoder } from './connection.mjs';
import { collectCurrent, identify } from './collect.mjs';
import { loadMapping } from './normalize.mjs';
import { deliveryDetails } from './outbox.mjs';
import { runSender } from './forward.mjs';
import { sprintHubDelivery } from './sprinthub-ledger.mjs';
import { readTarget, SprintHubAdapter } from './sprinthub.mjs';
import { BridgeStore } from './store.mjs';

const { values } = parseArgs({ options: {
  db: { type: 'string', default: fileURLToPath(new URL('../../.local-data/bridge.sqlite', import.meta.url)) },
  host: { type: 'string', default: '127.0.0.1' },
  ports: { type: 'string', default: '3601,3602,3603' },
  once: { type: 'boolean', default: false },
  show: { type: 'string' },
  mapping: { type: 'string' },
  sprinthub: { type: 'string' },
  'receiver-port': { type: 'string' },
} });

function showPassing(key) {
  const match = /^([^/]+)\/(\d+)\/(\d+)$/.exec(key);
  if (!match) throw new Error('Dùng --show D-7001/7/1 (mã hộp/số tệp/số lượt).');
  const db = new DatabaseSync(values.db, { readOnly: true });
  try {
    const row = db.prepare(
      'SELECT * FROM bridge_passings WHERE box_id = ? AND file_number = ? AND passing_no = ?',
    ).get(match[1], Number(match[2]), Number(match[3]));
    if (!row) throw new Error('Chưa thu được lượt ' + key);
    const hasQueue = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bridge_outbox'").get();
    row.delivery = hasQueue ? deliveryDetails(db, match[1], Number(match[2]), Number(match[3])) : null;
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sprinthub_deliveries'").get()) {
      row.sprintHub = sprintHubDelivery(db, match[1], Number(match[2]), Number(match[3]));
    }
    console.log(JSON.stringify(row, null, 2));
  } finally {
    db.close();
  }
}

async function watch(station, port, store, signal, adapter) {
  let connection;
  let identity;
  let previousFile;
  let previous = '';
  let previousLast = 0;
  let previousIssue = '';
  try {
    while (!signal.aborted) {
      let result;
      let live;
      try {
        if (!connection) {
          connection = await connectDecoder({ host: values.host, port, signal });
          identity = await identify(connection, station.boxId);
          previousFile = undefined;
        }
        result = await collectCurrent(connection, store, station.id, identity, previousFile, adapter?.needsInventory(station.boxId), adapter?.inventoryGuard(station.boxId));
        if (previousFile === result.file) live = { file: result.file, after: previousLast, last: result.last };
        previousLast = result.last;
        previousFile = result.file;
        const state = [station.id, result.boxId, result.mode, 'tệp', result.file,
          'đã lưu đến', result.last, 'nguồn giờ', result.timeSource,
          'đầu đọc', result.readerHealthy ? 'OK' : 'LỖI'].join(' ');
        if (state !== previous || result.added) console.log(state + ' | mới ' + result.added +
          (result.recovered ? ' (đọc bù từ tệp cũ: ' + result.recovered + ')' : ''));
        previous = state;
      } catch (error) {
        connection?.close();
        connection = undefined;
        if (signal.aborted) break;
        const issue = station.id + ' (' + values.host + ':' + port + ') ' + error.message;
        if (issue !== previous) console.error(issue);
        previous = issue;

      }
      let delivered = true;
      if (adapter) {
        try {
          const eligibleAt = Date.now();
          const reply = await adapter.tick(station.boxId, result, live, values.once);
          if (values.once) {
            while (adapter.ledger.pending(station.boxId, eligibleAt).length) await adapter.send(station.boxId, null, eligibleAt);
            if (connection && reply?.timingClosedAt && reply.timingClosedAt !== result?.verifiedForCloseAt) {
              result = await collectCurrent(connection, store, station.id, identity, previousFile, reply.timingClosedAt,
                adapter.inventoryGuard(station.boxId));
            }
            await adapter.tick(station.boxId, result, null, true);
          }
          delivered = adapter.ledger.progress(station.boxId).pendingBufferCount === 0;
          previousIssue = '';
        } catch (error) {
          delivered = false;
          if (!signal.aborted && previousIssue !== error.message) console.error(station.id + ' SprintHub: ' + error.message);
          previousIssue = error.message;
        }
      }
      if (values.once) return !!result && delivered;
      await sleep(1000, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    connection?.close();
  }
  return true;
}

async function main() {
  if (values.show !== undefined) return showPassing(values.show);
  const ports = values.ports.split(',').map(Number);
  if (ports.length !== stations.length || ports.some((n) => !Number.isInteger(n) || n < 1 || n > 65535)) {
    throw new Error('--ports cần ba cổng TCP theo thứ tự START, CP1, FINISH.');
  }
  mkdirSync(dirname(values.db), { recursive: true });
  const send = values['receiver-port'] !== undefined;
  const port = Number(values['receiver-port']);
  if (send && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('Cổng đầu nhận không hợp lệ.');
  const store = new BridgeStore(values.db, loadMapping(values.mapping));
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  try {
    const adapter = values.sprinthub ? new SprintHubAdapter(store, readTarget(values.sprinthub)) : null;
    const jobs = stations.map((station, i) => watch(station, ports[i], store, stop.signal, adapter));
    if (send && !values.once) jobs.push(runSender(store.outbox, port, stop.signal, false));
    const results = await Promise.allSettled(jobs);
    if (send && values.once && !await runSender(store.outbox, port, stop.signal, true)) process.exitCode = 1;
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      if (!result.value) process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
