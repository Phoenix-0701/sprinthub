import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
const read = (file) =>
  existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
const env = { ...read('.env'), ...read('.env.local'), ...process.env };
async function check() {
  if (env.MAIL_MODE !== 'brevo') {
    console.log('MAIL_MODE is not brevo; real email delivery is disabled.');
    return;
  }
  if (!env.BREVO_API_KEY || !env.MAIL_FROM_EMAIL)
    throw new Error('Set BREVO_API_KEY and MAIL_FROM_EMAIL locally first.');
  if (env.MAIL_FROM_EMAIL.trim().toLowerCase().endsWith('@smtp-brevo.com'))
    throw new Error(
      'MAIL_FROM_EMAIL must be a verified sender email, not the SMTP login.',
    );
  const res = await fetch('https://api.brevo.com/v3/senders', {
    headers: {
      'api-key': env.BREVO_API_KEY.trim(),
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const diagnostic = await res.json().catch(() => ({}));
    if (res.status === 403 && diagnostic.code === 'permission_denied') {
      console.log(
        'This API key cannot read account/sender metadata. Verify the sender in the Brevo dashboard.',
      );
      console.log(
        'This read-only check cannot determine whether transactional sending is permitted. No emails were sent.',
      );
      process.exitCode = 2;
      return;
    }
    throw new Error(
      `Brevo returned HTTP ${res.status}. Check API key (not SMTP key), API access and IP restrictions.`,
    );
  }
  const data = await res.json();
  const sender = data.senders?.find(
    (item) =>
      item.email?.toLowerCase() === env.MAIL_FROM_EMAIL.trim().toLowerCase(),
  );
  console.log('API key accepted: yes');
  console.log(`Configured sender found: ${sender ? 'yes' : 'no'}`);
  console.log(`Configured sender active: ${sender?.active ? 'yes' : 'no'}`);
  console.log(
    'Read-only check: no emails were sent. This does not guarantee inbox delivery.',
  );
  if (!sender?.active) process.exitCode = 1;
}
await check().catch((error) => {
  // These errors originate above; never print API response bodies or environment values.
  console.error(
    error instanceof Error &&
      !['TypeError', 'TimeoutError'].includes(error.name)
      ? error.message
      : 'Cannot reach Brevo. Check network and API access.',
  );
  process.exitCode = 1;
});
