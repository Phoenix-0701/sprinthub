import { validateEnvironment } from './environment.js';

const base = {
  AUTH_JWT_SECRET: 'a'.repeat(64),
  AUTH_MAIL_KEY: 'b'.repeat(64),
  MAIL_MODE: 'brevo',
  BREVO_API_KEY: 'test-key',
  MAIL_FROM_EMAIL: 'sender@test.invalid',
  FRONTEND_URL: 'https://sprinthub.example',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  DIRECT_URL: 'postgresql://test:test@localhost:5432/test',
};
describe('Environment validation', () => {
  it('defaults to port 3001 and developer Swagger', () => {
    expect(validateEnvironment(base)).toMatchObject({
      PORT: 3001,
      SWAGGER_ENABLED: true,
      CORS_ORIGINS: ['http://localhost:3000'],
      TRUST_PROXY_HOPS: 0,
    });
  });
  it('disables Swagger by default in production', () => {
    expect(
      validateEnvironment({
        ...base,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://sprinthub.example',
      }).SWAGGER_ENABLED,
    ).toBe(false);
  });
  it('requires an explicit frontend origin in production', () => {
    expect(() =>
      validateEnvironment({ ...base, NODE_ENV: 'production' }),
    ).toThrow('CORS_ORIGINS');
  });
  it.each(['0', '65536', 'abc', '3001.5'])(
    'rejects invalid port %s',
    (PORT) => {
      expect(() => validateEnvironment({ ...base, PORT })).toThrow('PORT');
    },
  );
  it('does not treat string false as truthy', () => {
    expect(
      validateEnvironment({ ...base, SWAGGER_ENABLED: 'false' })
        .SWAGGER_ENABLED,
    ).toBe(false);
  });
  it.each(['*', 'http://localhost:3000/path', 'not-a-url'])(
    'rejects invalid origin %s',
    (CORS_ORIGINS) => {
      expect(() => validateEnvironment({ ...base, CORS_ORIGINS })).toThrow(
        'CORS_ORIGINS',
      );
    },
  );
  it('never echoes database credentials on configuration failure', () => {
    expect(() =>
      validateEnvironment({
        ...base,
        DATABASE_URL: 'https://secret-password@host/db',
      }),
    ).toThrow(/^Invalid environment setting: DATABASE_URL$/);
  });
});
