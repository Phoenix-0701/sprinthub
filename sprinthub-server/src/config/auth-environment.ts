export interface AuthEnvironment {
  GOOGLE_CLIENT_ID: string;
  AUTH_JWT_SECRET: string;
  AUTH_MAIL_KEY: string;
  FRONTEND_URL: string;
  MAIL_MODE: 'local' | 'brevo';
  MAIL_WORKER_ENABLED: boolean;
  BREVO_API_KEY: string;
  MAIL_FROM_EMAIL: string;
  MAIL_FROM_NAME: string;
}
export function validateAuthEnvironment(
  raw: Record<string, unknown>,
  nodeEnv: string,
): AuthEnvironment {
  const fail = (name: string): never => {
    throw new Error(
      `Invalid environment setting: ${name}. See docs/auth-api-guide.md`,
    );
  };
  const secret = (name: string) =>
    typeof raw[name] === 'string' && /^[0-9a-fA-F]{64}$/.test(raw[name])
      ? raw[name]
      : fail(name);
  const jwt = secret('AUTH_JWT_SECRET'),
    mail = secret('AUTH_MAIL_KEY');
  if (jwt.toLowerCase() === mail.toLowerCase())
    fail('AUTH_MAIL_KEY (must differ from JWT secret)');
  const value = raw.GOOGLE_CLIENT_ID ?? '';
  if (typeof value !== 'string') return fail('GOOGLE_CLIENT_ID');
  const google = value.trim();
  if (google && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(google))
    return fail('GOOGLE_CLIENT_ID');
  const mode = raw.MAIL_MODE ?? 'local';
  if (mode !== 'local' && mode !== 'brevo') return fail('MAIL_MODE');
  if (nodeEnv === 'production' && mode === 'local')
    return fail('MAIL_MODE (local is development-only)');
  const frontend =
    raw.FRONTEND_URL ??
    (nodeEnv === 'production' ? '' : 'http://localhost:3000');
  try {
    if (typeof frontend !== 'string') return fail('FRONTEND_URL');
    const url = new URL(frontend);
    if (
      url.origin !== frontend ||
      !['http:', 'https:'].includes(url.protocol) ||
      (nodeEnv === 'production' && url.protocol !== 'https:')
    )
      return fail('FRONTEND_URL');
  } catch {
    return fail('FRONTEND_URL');
  }
  const enabled =
    raw.MAIL_WORKER_ENABLED ?? (nodeEnv === 'test' ? 'false' : 'true');
  if (![true, false, 'true', 'false'].includes(enabled as string | boolean))
    return fail('MAIL_WORKER_ENABLED');
  const key =
    typeof raw.BREVO_API_KEY === 'string' ? raw.BREVO_API_KEY.trim() : '';
  const from =
    typeof raw.MAIL_FROM_EMAIL === 'string' ? raw.MAIL_FROM_EMAIL.trim() : '';
  if (mode === 'brevo' && (!key || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)))
    return fail('BREVO_API_KEY / MAIL_FROM_EMAIL');
  return {
    GOOGLE_CLIENT_ID: google,
    AUTH_JWT_SECRET: jwt,
    AUTH_MAIL_KEY: mail,
    FRONTEND_URL: frontend as string,
    MAIL_MODE: mode,
    MAIL_WORKER_ENABLED: enabled === true || enabled === 'true',
    BREVO_API_KEY: key,
    MAIL_FROM_EMAIL: from,
    MAIL_FROM_NAME:
      (typeof raw.MAIL_FROM_NAME === 'string' &&
        raw.MAIL_FROM_NAME.trim().slice(0, 120).trim()) ||
      'Sprinthub',
  };
}
