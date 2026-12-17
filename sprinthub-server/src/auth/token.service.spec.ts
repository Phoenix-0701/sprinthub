import { ConfigService } from '@nestjs/config';
import { decodeJwt } from 'jose';
import type { Environment } from '../config/environment.js';
import { accessResponse, accessWindow, TokenService } from './token.service.js';

describe('P2-20 · timestamps from PostgreSQL', () => {
  const tokens = new TokenService(
    new ConfigService({ AUTH_JWT_SECRET: 'a'.repeat(64) }) as ConfigService<
      Environment,
      true
    >,
  );
  const id = { sessionId: 'session', userId: 'user' };
  // Sub-second start to test offsets that straddle a JWT second boundary.
  const now = Date.parse('2026-12-16T09:00:00.850Z');
  afterEach(() => vi.useRealTimers());
  it.each([-1, 0, 1, 149, 200, 999])(
    'refuses rotation with %i ms left',
    (ms) => {
      expect(() => accessWindow(new Date(now + ms), new Date(now))).toThrow(
        'đăng nhập lại',
      );
    },
  );
  it.each([-120000, 120000])(
    'uses DB time even with %i ms clock skew',
    async (offset) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(now + offset);
      const at = new Date(now);
      const signed = await tokens.sign(id, new Date(now + 60000), at);
      const claims = decodeJwt(signed.accessToken);
      expect(claims.iat).toBe(Math.floor(now / 1000));
      expect(claims.exp! - claims.iat!).toBe(60);
      await expect(tokens.verify(signed.accessToken, at)).resolves.toEqual(id);
      await expect(
        tokens.verify(signed.accessToken, new Date(claims.exp! * 1000)),
      ).rejects.toThrow();
      expect(accessResponse(signed, new Date(now + 2600)).expiresIn).toBe(57);
    },
  );
  it('rechecks time at return and rejects a token that aged out during commit', async () => {
    const at = new Date(now);
    const signed = await tokens.sign(id, new Date(now + 1000), at);
    expect(accessResponse(signed, at).expiresIn).toBe(1);
    expect(() => accessResponse(signed, new Date(now + 200))).toThrow(
      'đăng nhập lại',
    );
    const full = await tokens.sign(id, new Date(now + 7 * 86400000), at);
    expect(accessResponse(full, at).expiresIn).toBe(900);
    expect(() => accessResponse(full, new Date(now + 900000))).toThrow(
      'đăng nhập lại',
    );
  });
});
