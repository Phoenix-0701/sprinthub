import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';

// Loopback-only fault injection on the station link. Hold one committed response,
// then repeat its ACK item in a single batch response on the first replay.
export async function openStationLink(target) {
  const api = new URL(target.baseUrl);
  assert.equal(api.hostname, '127.0.0.1');
  const routes = new Set(
    [
      '/rfid/reads',
      '/rfid/reads/batch-sync',
      ...target.devices.map(
        (d) =>
          '/rfid/stations/' + encodeURIComponent(d.checkpoint) + '/heartbeat',
      ),
    ].map((path) => api.pathname + path),
  );
  const link = {
    connected: true,
    lostRequests: 0,
    holdId: null,
    first: null,
    repeated: null,
    replay: null,
  };
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !routes.has(req.url))
      return res.writeHead(404).end();
    if (!link.connected) {
      link.lostRequests++;
      res.destroy();
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      const msg = JSON.parse(buffer.toString());
      const upstream = await fetch(api.origin + req.url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Station-Api-Key': req.headers['x-station-api-key'],
        },
        body: buffer,
        signal: AbortSignal.timeout(8000),
      });
      let bytes = await upstream.text();
      if (upstream.ok && link.holdId) {
        const reply = JSON.parse(bytes);
        const item = (reply.items ?? [reply]).find(
          (r) => r.maLuotDoc === link.holdId,
        );
        if (item) {
          const read = (msg.reads ?? [msg]).find(
            (r) => r.maLuotDoc === link.holdId,
          );
          const { maLuotDoc, maChip, timestampGoc, seqNo } = read;
          const event = {
            maTram: msg.maTram,
            maDauDoc: msg.maDauDoc,
            maLuotDoc,
            maChip,
            timestampGoc,
            seqNo,
          };
          if (!link.first) {
            link.first = { item, event };
            // Leave this connection open until the original bridge process is killed.
            return;
          }
          if (!link.repeated && Array.isArray(reply.items)) {
            link.repeated = { item, event };
            bytes = JSON.stringify({ ...reply, items: [...reply.items, item] });
          } else {
            link.replay = { item, event };
          }
        }
      }
      res
        .writeHead(upstream.status, { 'Content-Type': 'application/json' })
        .end(bytes);
    } catch {
      res.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return Object.assign(link, {
    baseUrl: 'http://127.0.0.1:' + server.address().port + api.pathname,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  });
}
