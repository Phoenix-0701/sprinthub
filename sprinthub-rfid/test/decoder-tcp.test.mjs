import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { StartDecoder } from '../src/decoder/decoder.mjs';
import { createDecoderServer } from '../src/decoder/tcp.mjs';

const { scenarios: [race] } = JSON.parse(
  readFileSync(new URL('./fixtures/race-result-2.9.json', import.meta.url), 'utf8'),
);
const root = fileURLToPath(new URL('../', import.meta.url));

async function connect(port) {
  const socket = createConnection({ host: '127.0.0.1', port });
  await once(socket, 'connect');
  socket.setEncoding('utf8');
  const input = socket[Symbol.asyncIterator]();
  let pending = '';
  return {
    write: (bytes) => socket.write(bytes),
    close: () => socket.destroy(),
    async expect(expected) {
      while (pending.length < expected.length) {
        const { value, done } = await input.next();
        assert.ok(!done, 'Decoder closed before the full reply');
        pending += value;
      }
      assert.equal(pending.slice(0, expected.length), expected);
      pending = pending.slice(expected.length);
    },
  };
}

test('T01 contract over TCP, including disconnected crossings and split/coalesced commands',
  { timeout: 10000 }, async (t) => {
    const instant = (date, time) => new Date(date + 'T' + time + '+07:00');
    let now = instant(race.initialState.clockDate, race.initialState.clockTime);
    const decoder = new StartDecoder(':memory:', () => now);
    const server = createDecoderServer(decoder);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let host;
    t.after(async () => {
      host?.close();
      await new Promise((resolve) => server.close(resolve));
      decoder.close();
    });

    for (const step of race.steps) {
      switch (step.action) {
        case 'connect': host = await connect(server.address().port); break;
        case 'disconnect': host.close(); break;
        case 'setDemoClock': now = instant(step.date, step.time); break;
        case 'crossMat':
          now = instant(step.date, step.time);
          decoder.crossMat(step);
          break;
        default:
          host.write(step.request);
          await host.expect(step.response);
      }
    }

    // Another host can query the same device while the incomplete command waits.
    host.write('GETMODE\r');
    const observer = await connect(server.address().port);
    try {
      observer.write('GETMODE\r\n');
      await observer.expect('GETMODE;TEST\r\n');
    } finally {
      observer.close();
    }
    host.write('\nPASSINGS\r\nSTOPOPERATION\r\nSTOPOPERATION\r\n');
    await host.expect('GETMODE;TEST\r\nPASSINGS;1;8\r\nSTOPOPERATION;TESTMODE\r\nSTOPOPERATION;TESTMODE\r\n');
    host.write('NEWFILE\r\nLISTFILES\r\nGETFILE;6\r\nGETFILE;7;3:1\r\n');
    await host.expect('NEWFILE;TESTMODE\r\nLISTFILES;3;6,0,,;7,2,,;8,1,,\r\nGETFILE;6\r\n\r\nGETFILE;7\r\nONLY 2\r\n');
    host.write('SETPROTOCOL;1.0\r\nSETPROTOCOL;2.9\r\n');
    await host.expect('SETPROTOCOL;UNKNOWN_VERSION;2.9;2.9\r\nSETPROTOCOL;2.9;2.9;2.9\r\n');
  });

async function startDevice(database, t) {
  const child = spawn(process.execPath, [
    'src/decoder/start.mjs', '--db', database, '--port', '0',
  ], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function nextLine() {
    const result = await lines.next();
    assert.ok(!result.done, 'Decoder stopped: ' + errors);
    return result.value;
  }
  const startup = await nextLine();
  const port = /127\.0\.0\.1:(\d+)/.exec(startup)?.[1];
  assert.ok(port, startup);
  await nextLine(); // Operator instructions.
  return {
    async scan(code) {
      child.stdin.write('scan ' + code + '\n');
      return nextLine();
    },
    async quit() {
      child.stdin.end('quit\n');
      assert.deepEqual(await exit, [0, null]);
    },
    async halt() {
      child.kill('SIGKILL');
      await exit;
    },
    async query(...commands) {
      return new Promise((resolve, reject) => {
        const reader = execFile(process.execPath, ['scripts/tcp-client.mjs', '--port', port],
          { cwd: root, windowsHide: true, timeout: 4000 },
          (error, stdout) => error ? reject(error) : resolve(stdout));
        reader.stdin.end(commands.join('\n') + '\n');
      });
    },
  };
}

test('independent CLI reads two scans before and after the decoder process restarts',
  { timeout: 20000 }, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'sprinthub-decoder-test-'));
    const database = join(folder, 'start.sqlite');
    try {
      await t.test('run two device processes against the same data file', async (phase) => {
        const first = await startDevice(database, phase);
        assert.match(await first.scan('0125'), /TEST/);
        assert.equal(await first.query('PASSINGS'), 'PASSINGS;0;6\r\n');
        const started = await first.query('STARTOPERATION', 'STARTOPERATION', 'PASSINGS');
        const [stamp, repeated, count] = started.trimEnd().split('\r\n');
        assert.match(stamp, /^STARTOPERATION;OK;\d{4}-\d\d-\d\d;\d\d:\d\d:\d\d\.\d{3}$/);
        assert.equal(repeated, stamp.replace(';OK;', ';OPERATIONMODE;'));
        assert.equal(count, 'PASSINGS;0;7');
        assert.match(await first.scan('0125'), /lượt 1/);
        assert.match(await first.scan('0314'), /lượt 2/);
        const records = await first.query('1:5');
        const rows = records.split('\r\n');
        assert.equal(rows.length, 4);
        assert.ok(rows[0].startsWith('1;0125;') && rows[1].startsWith('2;0314;'));
        assert.deepEqual(rows.slice(2), ['', '']);
        await first.halt();

        const second = await startDevice(database, phase);
        assert.equal(await second.query('GETMODE', 'PASSINGS', '1:2'),
          'GETMODE;TEST\r\nPASSINGS;2;7\r\n' + records);
        assert.match(await second.scan('0999'), /TEST/);
        assert.equal(await second.query('PASSINGS'), 'PASSINGS;2;7\r\n');
        await second.query('STARTOPERATION');
        assert.match(await second.scan('0099'), /lượt 1/);
        assert.equal(await second.query('PASSINGS'), 'PASSINGS;1;8\r\n');
        await second.quit();
      });
    } finally {
      for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(database + suffix, { force: true });
      rmdirSync(folder);
    }
  });
