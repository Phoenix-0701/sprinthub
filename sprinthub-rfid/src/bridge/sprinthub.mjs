import { readFileSync } from 'node:fs';
import { deviceInstant } from './normalize.mjs';
import { SprintHubLedger } from './sprinthub-ledger.mjs';
import { stations } from '../stations.mjs';

export function readTarget(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function observation(snapshot, rule) {
  const offline = {
    tcpConnected: false,
    observedAt: new Date().toISOString(),
    mode: 'UNKNOWN',
    readerHealthy: false,
    clockRunning: false,
    timeSource: 'UNKNOWN',
    clockBasis: 'UNKNOWN',
    offsetMs: null,
    uncertaintyMs: null,
  };
  if (!snapshot) return offline;
  const {
    timingClock,
    clockSample,
    mode,
    readerHealthy,
    clockRunning,
    timeSource,
  } = snapshot;
  const converted = rule
    ? deviceInstant(timingClock.date, timingClock.time, rule)
    : {};
  const offsetKnown =
    converted.at &&
    (!converted.clockBasis.offset ||
      rule.offset === snapshot.systemClock.offset);
  return {
    tcpConnected: true,
    observedAt: new Date(Math.round(clockSample.midpoint)).toISOString(),
    mode,
    readerHealthy,
    clockRunning,
    timeSource,
    clockBasis: offsetKnown
      ? converted.clockBasis.relativeZeroUtc
        ? 'RELATIVE'
        : 'CALENDAR'
      : 'UNKNOWN',
    offsetMs: offsetKnown
      ? Date.parse(converted.at) - clockSample.midpoint
      : null,
    uncertaintyMs: clockSample.uncertaintyMs,
  };
}

async function post(baseUrl, path, key, body) {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Station-Api-Key': key },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const issue = /^[A-Z0-9_]{1,80}$/.test(data?.code ?? '')
      ? data.code
      : 'HTTP_' + res.status;
    throw Object.assign(new Error(res.status + ' ' + issue), {
      code: issue,
      status: res.status,
    });
  }
  return data;
}

// LISTFILES guarantees unique file numbers. For this dedicated decoder each configured
// interval up to the current file must also be complete, including files missed offline.
export function coversAssignedFiles(inventory, current, assignments) {
  if (
    !inventory ||
    !assignments.some((r) => r.fromFile <= current && current <= r.end)
  )
    return false;
  return assignments
    .filter((r) => r.fromFile <= current)
    .every((r) => {
      const last = Math.min(current, r.end);
      return (
        inventory.filter(
          (entry) => entry.file >= r.fromFile && entry.file <= last,
        ).length ===
        last - r.fromFile + 1
      );
    });
}

export class SprintHubAdapter {
  constructor(store, config) {
    const url = new URL(config.baseUrl);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        ))
    )
      throw new Error('Địa chỉ API cần HTTPS hoặc HTTP trên loopback.');
    if (
      !config.raceId ||
      !Array.isArray(config.devices) ||
      config.devices.length !== stations.length
    )
      throw new Error('Cần raceId và cấu hình cho ba hộp demo.');
    this.baseUrl = url.href.replace(/\/$/, '');
    this.race = config.raceId;
    this.sessions = new Map();
    const ids = new Set();
    for (const { boxId } of stations) {
      const route = config.devices.find((d) => d.box === boxId);
      if (!route?.key || !route.checkpoint || ids.has(route.checkpoint))
        throw new Error('Thiếu khóa hoặc sai mã Checkpoint của ' + boxId);
      ids.add(route.checkpoint);
      this.sessions.set(boxId, {
        route,
        previous: null,
        closeAt: null,
        nextBeat: 0,
        signature: '',
      });
    }
    this.ledger = new SprintHubLedger(
      store.outbox.db,
      this.baseUrl,
      this.race,
      config.devices,
      store.outbox.mapping,
    );
  }

  inventoryGuard(box) {
    const prior = this.ledger.proof(box);
    const ranges = this.ledger.assignments.get(box);
    const includesFile = (file) =>
      ranges.some((r) => r.fromFile <= file && file <= r.end);
    return {
      includesFile,
      inventory: prior
        ? JSON.parse(prior.inventory).filter((entry) =>
            includesFile(entry.file),
          )
        : null,
      invalidate: () => this.ledger.clearProof(box),
    };
  }

  needsInventory(box) {
    return this.sessions.get(box).closeAt;
  }

  async send(box, live, eligibleAt = Date.now()) {
    const { route } = this.sessions.get(box);
    const common = { maTram: route.checkpoint, maDauDoc: box };
    const batch = [];
    const deliver = (row, item) => {
      if (item?.maLuotDoc !== row.id)
        return this.ledger.fail(row, 'ACK_ID_MISMATCH');
      if (['ACCEPTED', 'DUPLICATE'].includes(item.status))
        return this.ledger.finish(row, item);
      const permanent =
        item.status === 'CONFLICT_PAYLOAD' ||
        (item.status === 'REJECTED' && item.retryable === false);
      this.ledger.fail(row, item.code ?? 'INCOMPLETE_ACK', permanent);
    };
    for (const row of this.ledger.pending(box, eligibleAt)) {
      const p = JSON.parse(row.payload);
      if (p.station !== route.checkpoint || p.race !== this.race) {
        this.ledger.fail(row, 'ROUTE_MAPPING_MISMATCH', true);
        continue;
      }
      const read = {
        maLuotDoc: row.id,
        maChip: p.chip,
        timestampGoc: p.passedAt,
        seqNo: row.seq,
      };
      if (
        live?.file === row.file_number &&
        live.after < row.passing_no &&
        row.passing_no <= live.last &&
        row.attempts === 0 &&
        live.last - live.after === 1
      ) {
        try {
          deliver(
            row,
            await post(this.baseUrl, '/rfid/reads', route.key, {
              ...common,
              ...read,
              nguonDongBo: 'ONLINE_READER',
            }),
          );
        } catch (error) {
          // API-62 returns the authoritative retryable flag on the next attempt.
          this.ledger.fail(row, error.message);
        }
      } else
        batch.push({ row, read: { ...read, nguonDongBo: 'OFFLINE_BUFFER' } });
    }
    if (!batch.length) return;
    try {
      const reply = await post(
        this.baseUrl,
        '/rfid/reads/batch-sync',
        route.key,
        { ...common, reads: batch.map((x) => x.read) },
      );
      const items =
        reply?.maTram === route.checkpoint && Array.isArray(reply.items)
          ? reply.items
          : [];
      for (const { row } of batch) {
        const matches = items.filter((i) => i?.maLuotDoc === row.id);
        deliver(row, matches.length === 1 ? matches[0] : null);
      }
    } catch (error) {
      for (const { row } of batch) this.ledger.fail(row, error.message);
    }
  }

  async tick(box, snapshot, live = null, force = false) {
    const s = this.sessions.get(box);
    const assignments = this.ledger.assignments.get(box);
    const rule =
      snapshot &&
      assignments.find(
        (r) => r.fromFile <= snapshot.file && snapshot.file <= r.end,
      );
    const complete =
      snapshot &&
      coversAssignedFiles(
        snapshot.verifiedInventory,
        snapshot.file,
        assignments,
      );
    const decoder = observation(snapshot, rule);
    this.ledger.enroll(box);
    const known = this.ledger.proof(box);
    if (
      known &&
      (known.captured !== this.ledger.progress(box).lastCapturedSeq ||
        (snapshot && (snapshot.mode !== 'TEST' || (s.closeAt && !complete))))
    ) {
      this.ledger.clearProof(box);
    }
    await this.send(box, live);
    const counts = this.ledger.progress(box);
    if (
      s.closeAt &&
      snapshot?.verifiedForCloseAt === s.closeAt &&
      complete &&
      counts.pendingBufferCount === 0
    ) {
      this.ledger.saveProof(
        box,
        s.closeAt,
        snapshot.verifiedInventory,
        counts.lastCapturedSeq,
      );
    }
    const proof = this.ledger.proof(box);
    const reconciledForCloseAt =
      counts.pendingBufferCount === 0 ? (proof?.closed_at ?? null) : null;
    const signature = JSON.stringify([
      decoder.tcpConnected,
      decoder.mode,
      decoder.clockRunning,
      decoder.readerHealthy,
      decoder.clockBasis,
      reconciledForCloseAt,
      counts,
    ]);
    if (!force && signature === s.signature && Date.now() < s.nextBeat) return;
    const t1 = new Date().toISOString();
    const previous =
      s.previous &&
      Date.now() - Date.parse(s.previous.prevT4ClientReceiveTime) < 55000
        ? s.previous
        : {};
    try {
      const reply = await post(
        this.baseUrl,
        '/rfid/stations/' +
          encodeURIComponent(s.route.checkpoint) +
          '/heartbeat',
        s.route.key,
        {
          maDauDoc: box,
          t1ClientSendTime: t1,
          ...previous,
          ...counts,
          decoder,
          reconciledForCloseAt,
          isReady:
            decoder.tcpConnected &&
            decoder.mode === 'OPERATION' &&
            decoder.clockRunning &&
            decoder.readerHealthy,
        },
      );
      const t4 = new Date().toISOString();
      if (
        reply?.maTram !== s.route.checkpoint ||
        !Number.isFinite(Date.parse(reply.t2ServerReceiveTime)) ||
        !Number.isFinite(Date.parse(reply.t3ServerTransmitTime))
      )
        throw new Error('Phản hồi heartbeat thiếu mốc thời gian.');
      s.previous = {
        prevT1: t1,
        prevT2: reply.t2ServerReceiveTime,
        prevT3: reply.t3ServerTransmitTime,
        prevT4ClientReceiveTime: t4,
      };
      s.closeAt = reply.timingClosedAt ?? null;
      if (proof && proof.closed_at !== s.closeAt) this.ledger.clearProof(box);
      s.signature = signature;
      s.nextBeat = Date.now() + (reply.clockOffsetMs === null ? 1000 : 8000);
      return reply;
    } catch (error) {
      // A lost HTTP reply may have replaced the server's previous four timestamps.
      s.previous = null;
      s.signature = signature;
      s.nextBeat = Date.now() + 3000;
      throw error;
    }
  }
}
