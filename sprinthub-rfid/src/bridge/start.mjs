import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connectionOptions, loadBridgeConfig } from './config.mjs';
import { connectDecoder } from './connection.mjs';
import { collectCurrent, identify } from './collect.mjs';
import { deliveryDetails } from './outbox.mjs';
import { runSender } from './forward.mjs';
import { excludePassing, sprintHubDelivery } from './sprinthub-ledger.mjs';
import { SprintHubAdapter } from './sprinthub.mjs';
import { watchGate } from './gate.mjs';
import { BridgeStore } from './store.mjs';

const { values } = parseArgs({
  options: {
    db: {
      type: 'string',
      default: fileURLToPath(
        new URL('../../.local-data/bridge.sqlite', import.meta.url),
      ),
    },
    ...connectionOptions,
    once: { type: 'boolean', default: false },
    show: { type: 'string' },
    exclude: { type: 'string' },
    review: { type: 'string' },
    decision: { type: 'string' },
    evidence: { type: 'string' },
    'corrected-at': { type: 'string' },
    reviewer: { type: 'string' },
    reason: { type: 'string' },
    pending: { type: 'boolean' },
    'mapping-status': { type: 'boolean' },
    'receiver-port': { type: 'string' },
  },
});

function showPassing(key) {
  const match = /^([^/]+)\/(\d+)\/(\d+)$/.exec(key);
  if (!match)
    throw new Error('Dùng --show D-7001/7/1 (mã hộp/số tệp/số lượt).');
  const db = new DatabaseSync(values.db, { readOnly: true });
  try {
    const row = db
      .prepare(
        'SELECT * FROM bridge_passings WHERE box_id = ? AND file_number = ? AND passing_no = ?',
      )
      .get(match[1], Number(match[2]), Number(match[3]));
    if (!row) throw new Error('Chưa thu được lượt ' + key);
    const hasQueue = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='bridge_outbox'",
      )
      .get();
    row.delivery = hasQueue
      ? deliveryDetails(db, match[1], Number(match[2]), Number(match[3]))
      : null;
    if (
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sprinthub_deliveries'",
        )
        .get()
    ) {
      row.sprintHub = sprintHubDelivery(
        db,
        match[1],
        Number(match[2]),
        Number(match[3]),
      );
    }
    console.log(JSON.stringify(row, null, 2));
  } finally {
    db.close();
  }
}

async function watch(station, store, signal, adapter) {
  const { host, port } = station;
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
          connection = await connectDecoder({ host, port, signal });
          identity = await identify(connection, station.boxId);
          previousFile = undefined;
        }
        result = await collectCurrent(
          connection,
          store,
          station.id,
          identity,
          previousFile,
          adapter?.needsInventory(station.boxId),
          adapter?.inventoryGuard(station.boxId),
        );
        if (previousFile === result.file)
          live = { file: result.file, after: previousLast, last: result.last };
        previousLast = result.last;
        previousFile = result.file;
        const assigned =
          !adapter ||
          station.ranges.some(
            (r) => r.fromFile <= result.file && result.file <= r.end,
          );
        const state = [
          station.id,
          result.boxId,
          result.mode,
          'tệp',
          result.file,
          'đã lưu đến',
          result.last,
          'nguồn giờ',
          result.timeSource,
          'đầu đọc',
          result.readerHealthy ? 'OK' : 'LỖI',
          ...(assigned
            ? []
            : ['| Tệp ngoài phạm vi SprintHub, bỏ qua tệp ngoài giải']),
        ].join(' ');
        if (state !== previous || result.added)
          console.log(
            state +
              ' | mới ' +
              result.added +
              (result.recovered
                ? ' (đọc bù từ tệp cũ: ' + result.recovered + ')'
                : ''),
          );
        previous = state;
      } catch (error) {
        connection?.close();
        connection = undefined;
        if (signal.aborted) break;
        const issue =
          station.id + ' (' + host + ':' + port + ') ' + error.message;
        if (issue !== previous) console.error(issue);
        previous = issue;
      }
      let delivered = true;
      if (adapter) {
        try {
          const eligibleAt = Date.now();
          const reply = await adapter.tick(
            station.boxId,
            result,
            live,
            values.once,
          );
          if (values.once) {
            while (adapter.ledger.pending(station.boxId, eligibleAt).length)
              await adapter.send(station.boxId, null, eligibleAt);
            if (
              connection &&
              reply?.timingClosedAt &&
              reply.timingClosedAt !== result?.verifiedForCloseAt
            ) {
              result = await collectCurrent(
                connection,
                store,
                station.id,
                identity,
                previousFile,
                reply.timingClosedAt,
                adapter.inventoryGuard(station.boxId),
              );
            }
            await adapter.tick(station.boxId, result, null, true);
          }
          delivered =
            adapter.ledger.progress(station.boxId).pendingBufferCount === 0;
          previousIssue = '';
        } catch (error) {
          delivered = false;
          if (!signal.aborted && previousIssue !== error.message)
            console.error(station.id + ' SprintHub: ' + error.message);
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
  if (
    [
      values.show,
      values.exclude,
      values.review,
      values.pending,
      values['mapping-status'],
    ].filter((v) => v !== undefined).length > 1
  )
    throw new Error('Chỉ chọn một thao tác kiểm tra hoặc đối soát.');
  if (values['mapping-status']) {
    const db = new DatabaseSync(values.db, { readOnly: true });
    try {
      const has = db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE name='sprinthub_mapping_versions'",
        )
        .get();
      const result =
        has &&
        db
          .prepare(
            'SELECT race,version,synced_at AS syncedAt,loaded_at AS loadedAt,tag_count AS tagCount FROM sprinthub_mapping_versions ORDER BY synced_at DESC LIMIT 1',
          )
          .get();
      console.log(JSON.stringify(result ?? { version: null, mode: 'manual' }));
    } finally {
      db.close();
    }
    return;
  }
  if (values.review !== undefined) {
    if (!values.sprinthub || !values.mapping || !values.db)
      throw new Error('Cần --sprinthub và --mapping của phiên đang đối soát.');
    if (!existsSync(values.db))
      throw new Error('Không tìm thấy tệp dữ liệu Bridge cần đối soát.');
    const { target, mapping } = loadBridgeConfig(values);
    const store = new BridgeStore(values.db, mapping, { deferReconcile: true });
    try {
      const adapter = new SprintHubAdapter(store, target);
      const result = adapter.ledger.review(values.review, {
        decision: values.decision,
        reviewer: values.reviewer,
        reason: values.reason,
        evidence: values.evidence,
        correctedAt: values['corrected-at'],
      });
      console.log(JSON.stringify(result));
    } finally {
      store.close();
    }
    return;
  }
  if (values.show !== undefined) return showPassing(values.show);
  if (values.pending || values.exclude !== undefined) {
    const db = new DatabaseSync(values.db, {
      readOnly: values.pending === true,
    });
    try {
      db.exec('PRAGMA busy_timeout = 3000');
      if (values.pending) {
        console.log(
          JSON.stringify(
            db
              .prepare(
                `SELECT d.id,d.box,d.seq,d.state,coalesce(d.issue,q.issue) AS issue
          FROM sprinthub_deliveries d JOIN bridge_outbox q ON q.id=d.id
          WHERE d.state IN ('PENDING','REJECTED') ORDER BY d.box,d.seq`,
              )
              .all(),
            null,
            2,
          ),
        );
      } else
        console.log(
          JSON.stringify(
            excludePassing(db, values.exclude, values.reviewer, values.reason),
          ),
        );
    } catch (error) {
      if (error.errcode === 5)
        throw new Error(
          'SQLite vẫn đang bận sau 3 giây. Kiểm tra sổ gửi và thử lại.',
          { cause: error },
        );
      throw error;
    } finally {
      db.close();
    }
    return;
  }
  const { target, devices, mapping } = loadBridgeConfig(values);
  if (target && !mapping.tagRaces.has(target.raceId)) {
    console.error(
      'Thiếu ánh xạ thẻ cho giải ' +
        target.raceId +
        '. Lượt mới sẽ chờ trong SQLite.',
    );
  }
  mkdirSync(dirname(values.db), { recursive: true });
  const send = values['receiver-port'] !== undefined;
  const port = Number(values['receiver-port']);
  if (send && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error('Cổng đầu nhận không hợp lệ.');
  // Check pinned assignments before re-normalizing any archived rows.
  const store = new BridgeStore(values.db, mapping, {
    deferReconcile: !!target,
  });
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  try {
    const adapter = target ? new SprintHubAdapter(store, target) : null;
    if (target) {
      store.outbox.reconcile();
      const synced = mapping.snapshot;
      console.error(
        synced
          ? 'RFID ' +
              synced.race +
              ' | ' +
              synced.count +
              ' thẻ | xuất ' +
              synced.syncedAt +
              ' | phiên bản ' +
              synced.version
          : 'Cấu hình thẻ thủ công. Chưa xác minh phiên bản từ SprintHub.',
      );
    }
    const gates = target?.gates ?? [];
    const jobs = devices
      .filter((d) => !gates.some((g) => g.id === d.id))
      .map((station) => watch(station, store, stop.signal, adapter));
    for (const gate of gates)
      jobs.push(
        watchGate(gate, devices, store, stop.signal, adapter, values.once),
      );
    if (send && !values.once)
      jobs.push(runSender(store.outbox, port, stop.signal, false));
    const results = await Promise.allSettled(jobs);
    if (
      send &&
      values.once &&
      !(await runSender(store.outbox, port, stop.signal, true))
    )
      process.exitCode = 1;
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
