import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const exec = promisify(execFile);
const host = '127.0.0.1';

export async function startDemoDatabase(directory, serverRoot, pgBin) {
  const pgData = join(directory, 'postgres');
  if (!pgBin) {
    const db = await PGlite.create(pgData);
    const socket = new PGLiteSocketServer({
      db,
      host,
      port: 0,
      maxConnections: 1,
    });
    let started = false;
    async function close() {
      try {
        if (started) await socket.stop();
      } finally {
        await db.close();
      }
    }
    try {
      const root = join(serverRoot, 'prisma', 'migrations');
      const migrations = (await readdir(root, { withFileTypes: true }))
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      for (const name of migrations)
        await db.exec(
          await readFile(join(root, name, 'migration.sql'), 'utf8'),
        );
      await socket.start();
      started = true;
      return {
        close,
        engine: 'PGlite',
        url:
          'postgresql://postgres:postgres@' +
          socket.getServerConn() +
          '/postgres?connection_limit=1&sslmode=disable',
      };
    } catch (error) {
      await close();
      throw error;
    }
  }

  const binary = (name) =>
    resolve(pgBin, name + (process.platform === 'win32' ? '.exe' : ''));
  const options = { cwd: directory, windowsHide: true, timeout: 60000 };
  const password = randomBytes(24).toString('hex');
  const pwfile = join(directory, '.initdb-password');
  await writeFile(pwfile, password + '\n', { mode: 0o600, flag: 'wx' });
  try {
    await exec(
      binary('initdb'),
      [
        '-D',
        pgData,
        '-U',
        'demo',
        '--auth=scram-sha-256',
        '--pwfile=' + pwfile,
        '--encoding=UTF8',
        '--no-locale',
      ],
      options,
    );
  } finally {
    await rm(pwfile, { force: true });
  }
  const reserved = createServer();
  reserved.listen(0, host);
  await once(reserved, 'listening');
  const port = reserved.address().port;
  await new Promise((ok, fail) => reserved.close((e) => (e ? fail(e) : ok())));
  const ctl = binary('pg_ctl');
  const close = () =>
    exec(ctl, ['-D', pgData, '-m', 'fast', '-w', 'stop'], options);
  const url =
    'postgresql://demo:' +
    password +
    '@' +
    host +
    ':' +
    port +
    '/postgres?connection_limit=1&sslmode=disable';
  try {
    await exec(
      ctl,
      [
        '-D',
        pgData,
        '-l',
        join(directory, 'postgres.log'),
        '-w',
        '-t',
        '30',
        '-o',
        '-h 127.0.0.1 -p ' + port,
        'start',
      ],
      options,
    );
    await exec(
      process.execPath,
      [
        join(serverRoot, 'node_modules/prisma/build/index.js'),
        'migrate',
        'deploy',
        '--schema',
        join(serverRoot, 'prisma/schema.prisma'),
      ],
      {
        ...options,
        env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      },
    );
    const { stdout } = await exec(binary('postgres'), ['--version'], options);
    return { close, engine: stdout.trim(), url };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
