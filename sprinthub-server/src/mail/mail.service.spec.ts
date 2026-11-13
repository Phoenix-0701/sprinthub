import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service.js';
import type { Environment } from '../config/environment.js';
import { opaqueToken } from '../auth/token.service.js';

describe('Mail encryption and Brevo transport (mock HTTP only)', () => {
  const service = () =>
    new MailService(
      new ConfigService({
        AUTH_MAIL_KEY: 'b'.repeat(64),
        MAIL_MODE: 'brevo',
        FRONTEND_URL: 'https://app.test.invalid',
        BREVO_API_KEY: 'test-secret',
        MAIL_FROM_EMAIL: 'sender@test.invalid',
        MAIL_FROM_NAME: 'Sprinthub',
      }) as ConfigService<Environment, true>,
    );
  afterEach(() => vi.unstubAllGlobals());
  it('encrypts, decrypts and rejects tampered ciphertext and token binding', () => {
    const mail = service();
    const data = {
      to: 'recipient@test.invalid',
      token: opaqueToken(),
      purpose: 'VERIFY_EMAIL' as const,
    };
    const encrypted = mail.encrypt(data, 'id-1');
    expect(mail.decrypt(JSON.parse(JSON.stringify(encrypted)))).toEqual({
      ...data,
      tokenId: 'id-1',
    });
    expect(() => mail.decrypt({ ...encrypted, tokenId: 'id-2' })).toThrow();
    expect(() => mail.decrypt({ ...encrypted, tag: '0'.repeat(32) })).toThrow();
    expect(JSON.stringify(encrypted)).not.toContain(data.token);
  });
  it('uses the Brevo HTTP API, text-only body and token in fragment', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const token = opaqueToken();
    await service().send('id', {
      to: 'recipient@test.invalid',
      token,
      purpose: 'VERIFY_EMAIL',
    });
    const [url, options] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options.headers).toMatchObject({ 'api-key': 'test-secret' });
    const payload = JSON.parse(options.body as string);
    expect(payload.textContent).toContain(`/verify-email#token=${token}`);
    expect(payload.htmlContent).toBeUndefined();
  });
  it('does not put a Brevo rejection body into exceptions', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('secret provider diagnostic', { status: 401 }),
        ),
    );
    await expect(
      service().send('id', {
        to: 'recipient@test.invalid',
        token: opaqueToken(),
        purpose: 'RESET_PASSWORD',
      }),
    ).rejects.toThrow('MAIL_PROVIDER_HTTP_401');
  });
});
