import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

// Independent local test sink. A successful response acknowledges a committed row.
export async function startReceiver({ path, port, ackDelayMs = 0 }) {
  const db = new DatabaseSync(path);
  let server;
  const stop = new AbortController();
  try {
    db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS receiver_passings (id TEXT PRIMARY KEY, payload TEXT NOT NULL, digest TEXT NOT NULL, stored_at TEXT NOT NULL)');
    const insert = db.prepare('INSERT INTO receiver_passings VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
    const find = db.prepare('SELECT digest, stored_at FROM receiver_passings WHERE id=?');
    server = createServer(async (req, res) => {
      const reply = (status, data) => {
        if (!res.destroyed) res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
      };
      if (req.method !== 'POST' || req.url !== '/passings') return reply(404, { error: 'Route' });
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(415, { error: 'Content-Type' });
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 32768) return reply(413, { error: 'Body too large' });
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks).toString('utf8');
        let event;
        try { event = JSON.parse(body); } catch { return reply(422, { error: 'Invalid JSON' }); }
        const source = event?.source;
        if (![event?.race, event?.chip, event?.station, source?.box].every((s) => typeof s === 'string' && s.length) ||
            ![source.file, source.number].every((n) => Number.isSafeInteger(n) && n > 0) ||
            event.id !== 'rr:' + encodeURIComponent(source.box) + ':' + source.file + ':' + source.number ||
            typeof event.passedAt !== 'string' || !event.passedAt.endsWith('Z') || !Number.isFinite(Date.parse(event.passedAt))) {
          return reply(422, { error: 'Invalid passing' });
        }
        const digest = createHash('sha256').update(body).digest('hex');
        const first = insert.run(event.id, body, digest, new Date().toISOString()).changes;
        const stored = find.get(event.id);
        if (stored.digest !== digest) return reply(409, { error: 'Same ID with different payload' });
        if (first && ackDelayMs) await sleep(ackDelayMs, undefined, { signal: stop.signal });
        reply(200, { status: 'ACK', id: event.id, digest, storedAt: stored.stored_at });
      } catch (error) {
        if (!stop.signal.aborted) reply(500, { error: 'Could not store passing' });
      }
    });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    db.close();
    throw error;
  }
  return { port: server.address().port, async close() {
    stop.abort();
    const closing = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closing;
    db.close();
  } };
}
