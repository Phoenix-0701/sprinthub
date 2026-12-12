import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { seedDemoRace } from './race.mjs';
import { presenter } from './presenter.mjs';
import { runAcceptance } from '../../../sprinthub-rfid/scripts/acceptance/t09.mjs';

const { values } = parseArgs({
  options: { auto: { type: 'boolean' }, 'pg-bin': { type: 'string' } },
});
const serverRoot = fileURLToPath(new URL('../../', import.meta.url));
const exec = promisify(execFile);
async function ensurePrismaClient(directory) {
  const schema = join(serverRoot, 'prisma/schema.prisma');
  const client = join(serverRoot, 'node_modules/.prisma/client');
  const prisma = join(serverRoot, 'node_modules/prisma/build/index.js');
  const options = { cwd: serverRoot, windowsHide: true };
  const installed = await readFile(join(client, 'schema.prisma'), 'utf8').catch(
    () => '',
  );
  if (installed) {
    // Prisma embeds a formatted schema. Format only a private copy so a running
    // Windows client can keep its DLL loaded when the source differs in layout.
    const copy = join(directory, 'compare.prisma');
    await copyFile(schema, copy);
    try {
      await exec(
        process.execPath,
        [prisma, 'format', '--schema', copy],
        options,
      );
      const normalize = (s) => s.replaceAll('\r\n', '\n').trim();
      if (normalize(installed) === normalize(await readFile(copy, 'utf8')))
        return;
    } finally {
      await rm(copy, { force: true });
    }
  }
  await exec(
    process.execPath,
    [prisma, 'generate', '--schema', schema],
    options,
  );
}
const controller = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, () => controller.abort());
let app, db, screen;
try {
  if (Number(process.versions.node.split('.')[0]) < 24)
    throw new Error('Cần Node.js 24 trở lên.');
  const pgBin = values['pg-bin'] ? resolve(values['pg-bin']) : null;
  const parent = fileURLToPath(
    new URL('../../../sprinthub-rfid/.local-data/rehearsals/', import.meta.url),
  );
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(
    join(
      parent,
      new Date()
        .toISOString()
        .replaceAll(':', '-')
        .replace(/\.\d{3}Z$/, 'Z-'),
    ),
  );
  console.log('Thư mục phiên: ' + directory);
  // Set isolated defaults before loading Nest or Prisma. ConfigModule reads .env relative to cwd.
  process.chdir(directory);
  const local = 'postgresql://demo@127.0.0.1:1/demo';
  Object.assign(process.env, {
    DATABASE_URL: local,
    DIRECT_URL: local,
    NODE_ENV: 'development',
    MAIL_MODE: 'local',
    MAIL_WORKER_ENABLED: 'false',
    SWAGGER_ENABLED: 'true',
    REQUEST_LOG_ENABLED: 'false',
    RATE_LIMIT_MAX: '1000',
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_MAIL_KEY: randomBytes(32).toString('hex'),
    FRONTEND_URL: 'http://127.0.0.1:3000',
    CORS_ORIGINS: 'http://127.0.0.1:3000',
    HOST: '127.0.0.1',
    PORT: '3001',
    TRUST_PROXY_HOPS: '0',
  });
  const nest = join(serverRoot, 'node_modules/@nestjs/cli/bin/nest.js');
  await access(nest).catch(() => {
    throw new Error(
      'Tại sprinthub-server, chạy npm ci --include=dev trước buổi báo cáo.',
    );
  });
  await ensurePrismaClient(directory);
  console.log('Đang build NestJS và chuẩn bị PostgreSQL cục bộ…');
  await exec(process.execPath, [nest, 'build'], {
    cwd: serverRoot,
    windowsHide: true,
  });
  controller.signal.throwIfAborted();
  const { startDemoDatabase } = await import('./database.mjs');
  db = await startDemoDatabase(directory, serverRoot, pgBin);
  process.env.DATABASE_URL = db.url;
  process.env.DIRECT_URL = db.url;
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../../dist/app.module.js');
  const { setupApp } = await import('../../dist/setup-app.js');
  const { PrismaService } = await import('../../dist/prisma/prisma.service.js');
  const { PasswordService } =
    await import('../../dist/auth/password.service.js');
  app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ['error'],
    abortOnError: false,
  });
  await setupApp(app);
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const baseUrl = origin + '/api/v1';
  for (const path of ['/api/v1/health/ready', '/docs', '/docs-json']) {
    const res = await fetch(origin + path, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok)
      throw new Error('Không thể mở ' + path + ' (HTTP ' + res.status + ').');
    await res.arrayBuffer();
  }
  const fixture = await seedDemoRace(
    app.get(PrismaService),
    app.get(PasswordService),
    baseUrl,
  );
  screen = presenter({
    directory,
    engine: db.engine,
    race: fixture.target.raceId,
    automatic: !!values.auto,
    controller,
  });
  console.log(
    'DB: ' +
      db.engine +
      ' · Swagger: ' +
      origin +
      '/docs\nGiải: ' +
      fixture.target.raceId,
  );
  await runAcceptance({ ...fixture, scenario: 'lan', presentation: screen });
  console.log(
    'Đã đối chiếu 6 lượt và 2 bảng công khai. Biên bản: ' +
      join(directory, 'transcript.md'),
  );
} catch (error) {
  process.exitCode = 1;
  console.error(
    controller.signal.aborted
      ? 'Đã dừng phiên demo.'
      : String(error.message).replace(
          /postgres(?:ql)?:\/\/[^\s'"]+/gi,
          '[DB demo]',
        ),
  );
} finally {
  screen?.close();
  try {
    await app?.close();
  } finally {
    await db?.close();
  }
}
