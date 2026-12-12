import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { port: { type: 'string', default: '3601' } } });
const socket = createConnection({ host: '127.0.0.1', port: Number(values.port) });
const input = createInterface({ input: process.stdin });
input.on('line', (command) => {
  if (command.trim() === 'quit') input.close();
  else if (!input.closed) socket.write(command + '\r\n');
});
input.on('close', () => socket.end());
socket.pipe(process.stdout, { end: false });
socket.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
socket.once('close', () => {
  input.close();
  process.stdin.unref?.();
});
