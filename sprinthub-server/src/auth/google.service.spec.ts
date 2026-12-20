import { generateKeyPair, SignJWT } from 'jose';
import { verifyGoogleCredential } from './google.service.js';

describe('Google ID token with local test signer', () => {
  const audience = 'demo.apps.googleusercontent.com';
  const identity = {
    email: 'Runner@Gmail.com',
    email_verified: true,
    sub: 'user123',
    nonce: 'for-browser',
    iss: 'https://accounts.google.com',
    aud: audience,
  };
  const pair = generateKeyPair('RS256');
  async function token(fields: Record<string, unknown> = {}) {
    return new SignJWT({ ...identity, ...fields })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign((await pair).privateKey);
  }
  async function read(fields = {}) {
    return verifyGoogleCredential(
      await token(fields),
      audience,
      'for-browser',
      async () => (await pair).publicKey,
    );
  }
  it('recognizes Google-managed Gmail and Workspace addresses only', async () => {
    expect(await read()).toMatchObject({
      subject: 'user123',
      email: 'runner@gmail.com',
      managedEmail: true,
    });
    expect((await read({ email: 'a@example.org' })).managedEmail).toBe(false);
    expect(
      (await read({ email: 'a@example.org', hd: 'example.org' })).managedEmail,
    ).toBe(true);
  });
  it.each([
    { nonce: 'other' },
    { email_verified: false },
    { email_verified: 'true' },
    { aud: 'wrong' },
    { azp: 'other' },
    { iss: 'wrong' },
    { sub: '' },
  ])('rejects invalid claims %o', async (claims) => {
    await expect(read(claims)).rejects.toThrow();
  });
  it('does not accept a token signed with an unrelated test key', async () => {
    const other = await generateKeyPair('RS256');
    await expect(
      verifyGoogleCredential(
        await token(),
        audience,
        'for-browser',
        async () => other.publicKey,
      ),
    ).rejects.toThrow();
  });
});
