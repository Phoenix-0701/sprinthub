import { routes } from './routes.mjs';
import { validateTarget } from './config.mjs';
import { deviceInstant } from './normalize.mjs';
import { SprintHubLedger } from './sprinthub-ledger.mjs';

export function antennaReady(mask, required) {
  return (
    typeof mask === 'string' &&
    /^[01]{8}$/.test(mask) &&
    mask.includes('1') &&
    (!required ||
      [...required].every((bit, i) => bit !== '1' || mask[i] === '1'))
  );
}

export function observation(snapshot, rule, mappingReady = true) {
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
    antennas: snapshot.antennas,
    requiredAntennas: rule?.requiredAntennas ?? '00000000',
    mappingReady: !!rule && mappingReady,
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
      retryMs:
        res.status === 429
          ? Math.max(
              1000,
              Number(res.headers.get('retry-after')) * 1000 || 3000,
            )
          : 0,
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
    this.baseUrl = validateTarget(config);
    this.race = config.raceId;
    this.mappingReady = store.outbox.mapping.tagRaces.has(this.race);
    this.sessions = new Map();
    this.retryAt = new Map();
    const paths = routes(config);
    for (const route of paths) {
      this.sessions.set(route.box, {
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
      paths,
      store.outbox.mapping,
    );
    store.outbox.mapping.deferLaps = true;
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

  async postReads(point, path, body) {
    const bucket = JSON.stringify([point.checkpoint, path]);
    const wait = (this.retryAt.get(bucket) ?? 0) - Date.now();
    if (wait > 0)
      throw Object.assign(new Error('429 TOO_MANY_REQUESTS'), {
        retryMs: wait,
      });
    try {
      return await post(this.baseUrl, path, point.key, body);
    } catch (error) {
      if (error.retryMs) this.retryAt.set(bucket, Date.now() + error.retryMs);
      throw error;
    }
  }

  async send(box, live, eligibleAt = Date.now()) {
    const { route } = this.sessions.get(box);
    const batches = new Map();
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
      const point =
        route.stations?.find((s) => s.checkpoint === p.station) ??
        (!route.stations && p.station === route.checkpoint ? route : null);
      if (!point || p.race !== this.race) {
        this.ledger.fail(row, 'ROUTE_MAPPING_MISMATCH', true);
        continue;
      }
      const read = {
        maLuotDoc: row.id,
        maChip: p.chip,
        timestampGoc: p.passedAt,
        seqNo: row.seq,
        ...(p.gateConflict ? { gateConflict: true } : {}),
      };
      if (
        !route.stations &&
        live?.file === row.file_number &&
        live.after < row.passing_no &&
        row.passing_no <= live.last &&
        row.attempts === 0 &&
        live.last - live.after === 1
      ) {
        try {
          deliver(
            row,
            await this.postReads(point, '/rfid/reads', {
              maTram: point.checkpoint,
              maDauDoc: box,
              ...read,
              nguonDongBo: 'ONLINE_READER',
            }),
          );
        } catch (error) {
          // API-62 returns the authoritative retryable flag on the next attempt.
          this.ledger.fail(row, error.message, false, error.retryMs);
        }
      } else {
        // Isolate an unkeyed rejection on the next attempt. Never infer identity from batch order.
        const group =
          row.issue === 'INVALID_READ_UNMATCHED' ? { ...point } : point;
        const batch = batches.get(group) ?? [];
        batch.push({ row, read: { ...read, nguonDongBo: 'OFFLINE_BUFFER' } });
        batches.set(group, batch);
      }
    }
    for (const [point, batch] of batches) {
      try {
        const reply = await this.postReads(point, '/rfid/reads/batch-sync', {
          maTram: point.checkpoint,
          maDauDoc: box,
          reads: batch.map((x) => x.read),
        });
        const items =
          reply?.maTram === point.checkpoint && Array.isArray(reply.items)
            ? reply.items
            : [];
        const unkeyed = items.some(
          (i) =>
            i?.maLuotDoc === null &&
            i.status === 'REJECTED' &&
            i.retryable === false &&
            i.code === 'INVALID_READ',
        );
        for (const { row } of batch) {
          const matches = items.filter((i) => i?.maLuotDoc === row.id);
          if (!matches.length && unkeyed) {
            const isolated = batch.length === 1 && items.length === 1;
            this.ledger.fail(
              row,
              isolated ? 'INVALID_READ' : 'INVALID_READ_UNMATCHED',
              isolated,
            );
          } else deliver(row, matches.length === 1 ? matches[0] : null);
        }
      } catch (error) {
        for (const { row } of batch)
          this.ledger.fail(row, error.message, false, error.retryMs);
      }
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
    const decoder = observation(snapshot, rule, this.mappingReady);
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
    const reply = await this.heartbeat(
      box,
      s,
      decoder,
      counts,
      reconciledForCloseAt,
      force,
    );
    if (proof && reply && proof.closed_at !== s.closeAt)
      this.ledger.clearProof(box);
    return reply;
  }

  async heartbeat(box, s, decoder, counts, reconciledForCloseAt, force) {
    if (s.retryAt > Date.now()) {
      if (force) throw new Error('HTTP 429, đang chờ Retry-After.');
      return;
    }
    const signature = JSON.stringify([
      decoder.tcpConnected,
      decoder.mode,
      decoder.clockRunning,
      decoder.readerHealthy,
      decoder.antennas,
      decoder.requiredAntennas,
      decoder.mappingReady,
      decoder.clockBasis,
      decoder.sourceBox,
      decoder.degradedSources,
      decoder.offsetMs == null ||
        Math.abs(decoder.offsetMs) + decoder.uncertaintyMs > 500,
      reconciledForCloseAt,
    ]);
    const dirty = s.counts !== JSON.stringify(counts);
    if (
      !force &&
      signature === s.signature &&
      Date.now() < s.nextBeat &&
      (!dirty || Date.now() < s.sendCountsAt)
    )
      return;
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
            decoder.readerHealthy &&
            decoder.mappingReady &&
            antennaReady(decoder.antennas, decoder.requiredAntennas),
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
      s.counts = JSON.stringify(counts);
      s.sendCountsAt = Date.now() + 2000;
      s.signature = signature;
      s.nextBeat = Date.now() + (reply.clockOffsetMs === null ? 1000 : 8000);
      return reply;
    } catch (error) {
      // A lost HTTP reply may have replaced the server's previous four timestamps.
      s.previous = null;
      s.signature = signature;
      s.retryAt = Date.now() + (error.retryMs ?? 0);
      s.nextBeat = Date.now() + 3000;
      throw error;
    }
  }
}
