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
