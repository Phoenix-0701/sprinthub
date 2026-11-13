import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const read = (file) =>
  existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
const existing = { ...read('.env'), ...read('.env.local'), ...process.env };
const defaults = {
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  AUTH_MAIL_KEY: randomBytes(32).toString('hex'),
  FRONTEND_URL: 'http://localhost:3000',
  MAIL_MODE: 'local',
  MAIL_WORKER_ENABLED: 'true',
  MAIL_FROM_NAME: 'Sprinthub',
};
const missing = Object.entries(defaults).filter(([key]) => !existing[key]);
if (missing.length)
  appendFileSync(
    '.env.local',
    '\n# Authentication configuration (generated locally; do not commit)\n' +
      missing.map(([key, value]) => `${key}=${value}`).join('\n') +
      '\n',
    { mode: 0o600 },
  );
console.log(
  missing.length
    ? `Configured missing settings: ${missing.map(([key]) => key).join(', ')}. Secret values are not printed.`
    : 'Auth settings already exist; no values replaced.',
);
