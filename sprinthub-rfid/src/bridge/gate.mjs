import { setTimeout as sleep } from 'node:timers/promises';
import { connectDecoder } from './connection.mjs';
import { collectCurrent, identify } from './collect.mjs';
import {
  observation,
  antennaReady,
  coversAssignedFiles,
} from './sprinthub.mjs';

function inRange(device, file) {
  return device.ranges.find((r) => r.fromFile <= file && file <= r.end);
}

// Read every physical box once per round. Keep sockets independent so that
// unplugging the main decoder never drops observations from the spare.
async function sample(source, store, signal, verify) {
  const { device } = source;
  try {
    if (!source.connection) {
      source.connection = await connectDecoder({ ...device, signal });
      source.identity = await identify(source.connection, device.boxId);
    }
    const snapshot = await collectCurrent(
      source.connection,
      store,
      device.id,
      source.identity,
      source.file,
      verify,
      { includesFile: (file) => !!inRange(device, file) },
    );
    source.file = snapshot.file;
    const decoder = observation(snapshot, inRange(device, snapshot.file));
    decoder.sourceBox = device.boxId;
    const ready =
      decoder.mode === 'OPERATION' &&
      decoder.readerHealthy &&
      decoder.clockRunning &&
      decoder.mappingReady &&
      antennaReady(decoder.antennas, decoder.requiredAntennas) &&
      decoder.offsetMs !== null &&
      decoder.uncertaintyMs !== null;
    const confirmed =
      !!verify &&
      snapshot.mode === 'TEST' &&
      coversAssignedFiles(
        snapshot.verifiedInventory,
        snapshot.file,
        device.ranges,
      );
    source.issue = null;
    return { decoder, ready, confirmed, online: true };
  } catch (error) {
    source.connection?.close();
    source.connection = null;
    source.file = null;
    if (!signal.aborted && source.issue !== error.message)
      console.error(device.boxId, error.message);
    source.issue = error.message;
    return {
      decoder: observation(null),
      ready: false,
      confirmed: false,
      online: false,
    };
  }
}

export function gateObservation(samples) {
  const active = samples.filter((s) => s.ready);
  // In TEST a second box can still provide offline passings. Include every
  // measurable source while retaining readiness based on OPERATION only.
  const measured = samples.filter(
    (s) =>
      s.online &&
      Number.isFinite(s.decoder?.offsetMs) &&
      Number.isFinite(s.decoder?.uncertaintyMs),
  );
  const selected =
    active[0] ?? measured[0] ?? samples.find((s) => s.online) ?? samples[0];
  const decoder = {
    ...selected.decoder,
    degradedSources: samples.length - active.length,
  };
  if (!measured.length) return decoder;
  decoder.uncertaintyMs = Math.max(
    ...measured.map(
      ({ decoder: d }) =>
        Math.abs(d.offsetMs - decoder.offsetMs) + d.uncertaintyMs,
    ),
  );
  return decoder;
}

export async function watchGate(gate, devices, store, signal, adapter, once) {
  const sources = devices
    .filter((d) => d.id === gate.id)
    .map((device) => ({ device }));
  const sessions = gate.stations.map((route) => ({
    route,
    nextBeat: 0,
    signature: '',
    closeAt: null,
  }));
  const ledger = adapter.ledger;
  const box = gate.id;
  try {
    let round = 0;
    while (!signal.aborted) {
      // A second inventory after each station's own close response is required.
      const verify = sessions.some((s) => s.closeAt) ? 'inventory' : null;
      const samples = await Promise.all(
        sources.map((source) => sample(source, store, signal, verify)),
      );
      if (signal.aborted) break;
      const decoder = gateObservation(samples);
      ledger.enroll(box);
      const eligibleAt = Date.now();
      do {
        await adapter.send(box, null, eligibleAt);
      } while (once && ledger.pending(box, eligibleAt).length);
      const progress = ledger.progress(box);
      const complete =
        !progress.pendingBufferCount && samples.every((s) => s.confirmed);
      const beats = await Promise.allSettled(
        sessions.map((s) =>
          adapter.heartbeat(
            box,
            s,
            decoder,
            progress,
            complete ? s.closeAt : null,
            once,
          ),
        ),
      );
      const failures = beats.filter((b) => b.status === 'rejected');
      for (const failure of failures)
        console.error(box, 'SprintHub', failure.reason.message);
      if (once) {
        if (++round < 2) continue;
        const needsClose = sessions.some((s) => s.closeAt);
        const closedOk = sessions.every(
          (s, i) => !s.closeAt || beats[i].value?.allDataSynced === true,
        );
        return (
          !failures.length &&
          !progress.pendingBufferCount &&
          (needsClose ? complete && closedOk : samples.some((s) => s.ready))
        );
      }
      await sleep(1000, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    for (const s of sources) s.connection?.close();
  }
  return true;
}
