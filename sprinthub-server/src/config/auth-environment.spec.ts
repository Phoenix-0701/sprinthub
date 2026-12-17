import { validateAuthEnvironment } from './auth-environment.js';
describe('Auth environment', () => {
  const base = {
    AUTH_JWT_SECRET: 'a'.repeat(64),
    AUTH_MAIL_KEY: 'b'.repeat(64),
  };
  it('never accepts missing keys or identical encryption/signing keys', () => {
    expect(() => validateAuthEnvironment({}, 'development')).toThrow(
      'AUTH_JWT_SECRET',
    );
    expect(() =>
      validateAuthEnvironment(
        { ...base, AUTH_MAIL_KEY: base.AUTH_JWT_SECRET },
        'development',
      ),
    ).toThrow('must differ');
  });
  it('trims sender names and defaults to Sprinthub before sending to Brevo', () => {
    const config = (name: string) =>
      validateAuthEnvironment(
        {
          ...base,
          MAIL_MODE: 'brevo',
          BREVO_API_KEY: 'test',
          MAIL_FROM_EMAIL: 'sender@test.invalid',
          MAIL_FROM_NAME: name,
        },
        'development',
      );
    expect(config('  \t  ').MAIL_FROM_NAME).toBe('Sprinthub');
    expect(config('  SprintHub Hà Nội  ').MAIL_FROM_NAME).toBe(
      'SprintHub Hà Nội',
    );
    expect(config('x'.repeat(150)).MAIL_FROM_NAME).toHaveLength(120);
  });
  it('rejects local mail mode in production', () => {
    expect(() => validateAuthEnvironment(base, 'production')).toThrow(
      'MAIL_MODE',
    );
  });
  it('requires sender credentials in Brevo mode without echoing values', () => {
    expect(() =>
      validateAuthEnvironment(
        { ...base, MAIL_MODE: 'brevo', BREVO_API_KEY: 'secret' },
        'development',
      ),
    ).toThrow('BREVO_API_KEY / MAIL_FROM_EMAIL');
  });
});
