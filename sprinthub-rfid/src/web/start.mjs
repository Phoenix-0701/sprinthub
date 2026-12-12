import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startControlRoom } from './control-room.mjs';

const { values } = parseArgs({ options: {
  port: { type: 'string', default: '3080' },
  'tcp-base': { type: 'string', default: '3601' },
  'data-dir': { type: 'string' },
  'bridge-db': { type: 'string' },
} });
function portNumber(value, max) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < 1 || n > max) throw new Error('Cổng ngoài phạm vi: ' + value);
  return n;
}

try {
  const first = portNumber(values['tcp-base'], 65533);
  const room = await startControlRoom({
    dataDir: values['data-dir'] ?? fileURLToPath(new URL('../../.local-data/', import.meta.url)),
    bridgeDb: values['bridge-db'],
    webPort: portNumber(values.port, 65535),
    tcpPorts: [first, first + 1, first + 2],
  });
  console.log('Bàn điều khiển RFID: ' + room.url);
  console.log('TCP START / CP1 / FINISH: ' + [first, first + 1, first + 2].join(' / '));
  process.once('SIGINT', () => room.close());
  process.once('SIGTERM', () => room.close());
} catch (error) {
  console.error('Không mở được bàn điều khiển. Kiểm tra cổng và đóng decoder đang dùng cùng SQLite.');
  console.error(error.message);
  process.exitCode = 1;
}
