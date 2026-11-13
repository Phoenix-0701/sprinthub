import {
  validateAuthEnvironment,
  type AuthEnvironment,
} from './auth-environment.js';
export interface Environment extends AuthEnvironment {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  HOST: string;
  DATABASE_URL: string;
  DIRECT_URL: string;
  CORS_ORIGINS: string[];
  SWAGGER_ENABLED: boolean;
  REQUEST_LOG_ENABLED: boolean;
  RATE_LIMIT_MAX: number;
  HEALTH_DATABASE_TIMEOUT_MS: number;
  TRUST_PROXY_HOPS: number;
}

// Errors name the invalid setting, never its value (URLs can contain passwords).
export function validateEnvironment(raw: Record<string, unknown>): Environment {
  const invalid = (key: string): never => {
    throw new Error(`Invalid environment setting: ${key}`);
  };
  const number = (key: string, fallback: number, min: number, max: number) => {
    const value = raw[key] ?? fallback;
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      !/^\d+$/.test(String(value))
    )
      return invalid(key);
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max
      ? parsed
      : invalid(key);
  };
  const boolean = (key: string, fallback: boolean) => {
    const value = raw[key] ?? fallback;
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return invalid(key);
  };
  const databaseUrl = (key: string) => {
    const value = raw[key];
    if (typeof value !== 'string') return invalid(key);
    try {
      const url = new URL(value);
      if (
        !['postgres:', 'postgresql:'].includes(url.protocol) ||
        !url.hostname ||
        url.pathname.length < 2
      )
        return invalid(key);
      return value;
    } catch {
      return invalid(key);
    }
  };
  const nodeEnv = raw.NODE_ENV ?? 'development';
  if (
    typeof nodeEnv !== 'string' ||
    !['development', 'test', 'production'].includes(nodeEnv)
  )
    return invalid('NODE_ENV');
  const originSetting =
    raw.CORS_ORIGINS ??
    (nodeEnv === 'production' ? '' : 'http://localhost:3000');
  if (typeof originSetting !== 'string') return invalid('CORS_ORIGINS');
  const origins = originSetting
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!origins.length) return invalid('CORS_ORIGINS');
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin)
        return invalid('CORS_ORIGINS');
    } catch {
      return invalid('CORS_ORIGINS');
    }
  }
  const host = raw.HOST ?? '0.0.0.0';
  if (typeof host !== 'string' || !host.trim()) return invalid('HOST');
  return {
    ...validateAuthEnvironment(raw, nodeEnv),
    NODE_ENV: nodeEnv as Environment['NODE_ENV'],
    PORT: number('PORT', 3001, 1, 65535),
    HOST: host,
    DATABASE_URL: databaseUrl('DATABASE_URL'),
    DIRECT_URL: databaseUrl('DIRECT_URL'),
    CORS_ORIGINS: origins,
    SWAGGER_ENABLED: boolean('SWAGGER_ENABLED', nodeEnv !== 'production'),
    REQUEST_LOG_ENABLED: boolean('REQUEST_LOG_ENABLED', true),
    RATE_LIMIT_MAX: number('RATE_LIMIT_MAX', 120, 1, 10000),
    HEALTH_DATABASE_TIMEOUT_MS: number(
      'HEALTH_DATABASE_TIMEOUT_MS',
      3000,
      100,
      10000,
    ),
    TRUST_PROXY_HOPS: number('TRUST_PROXY_HOPS', 0, 0, 5),
  };
}
