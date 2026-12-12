import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StartDecoder } from './decoder.mjs';
import { createDecoderServer } from './tcp.mjs';

const { values } = parseArgs({
  options: { port: { type: 'string', default: '3601' }, db: { type: 'string' } },
});
const port = Number(values.port);
if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('Cổng TCP không hợp lệ.');
const path = values.db ?? fileURLToPath(new URL('../../.local-data/start.sqlite', import.meta.url));
mkdirSync(dirname(path), { recursive: true });
const decoder = new StartDecoder(path);
const server = createDecoderServer(decoder);
const clients = new Set();
let input;
let closing = false;

function shutdown() {
  if (closing) return;
  closing = true;
  input?.close();
  for (const socket of clients) socket.destroy();
  server.close(() => decoder.close());
}

server.on('connection', (socket) => {
  clients.add(socket);
  socket.once('close', () => clients.delete(socket));
});
server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
  shutdown();
});
server.listen(port, '127.0.0.1', () => {
  console.log('Decoder START D-7001 · 127.0.0.1:' + server.address().port);
  console.log('Tại thảm: scan <BIB> để quét, quit để thoát. Chọn chế độ qua TCP.');
  input = createInterface({ input: process.stdin, output: process.stdout });
  input.on('line', (line) => {
    const [command, bib, ...extra] = line.trim().split(/\s+/);
    if (command === 'quit') return shutdown();
    if (command !== 'scan' || !bib || extra.length) {
      console.log('Cú pháp: scan <BIB> hoặc quit');
      return;
    }
    try {
      const number = decoder.crossMat({ code: bib });
      if (number === null) {
        console.log('TEST · chỉ phát hiện thẻ ' + bib);
      } else {
        console.log('OPERATION · đã lưu thẻ ' + bib + ', tệp ' + decoder.fileNumber + ', lượt ' + number);
      }
    } catch (error) {
      console.error(error.message);
    }
  });
});
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
