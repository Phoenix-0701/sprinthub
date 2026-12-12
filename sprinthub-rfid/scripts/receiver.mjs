import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startReceiver } from '../src/receiver.mjs';

const { values } = parseArgs({ options: {
  port: { type: 'string', default: '4080' }, 'ack-delay-ms': { type: 'string', default: '0' },
  db: { type: 'string', default: fileURLToPath(new URL('../.local-data/receiver.sqlite', import.meta.url)) },
} });
try {
  const port = Number(values.port), ackDelayMs = Number(values['ack-delay-ms']);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(ackDelayMs) || ackDelayMs < 0 || ackDelayMs > 60000) {
    throw new Error('Kiểm tra cổng và độ trễ ACK (0–60000 ms).');
  }
  mkdirSync(dirname(values.db), { recursive: true });
  const receiver = await startReceiver({ path: values.db, port, ackDelayMs });
  console.log('Đầu nhận thử RFID tại http://127.0.0.1:' + receiver.port + '/passings');
  let closing = false;
  function close() {
    if (!closing) { closing = true; void receiver.close(); }
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
