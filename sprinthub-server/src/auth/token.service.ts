import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { Environment } from '../config/environment.js';
import { authError } from './auth.errors.js';

export interface AuthIdentity {
  userId: string;
  sessionId: string;
}
export const tokenHash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const opaqueToken = () => randomBytes(32).toString('base64url');
type SignedAccess = {
  accessToken: string;
  expiresAtSeconds: number;
  sessionExpiresAt: Date;
};
function requireLogin(): never {
  return authError(
    401,
    'SESSION_INVALID',
    'Phiên đã hết hạn hoặc sắp hết hạn. Vui lòng đăng nhập lại.',
  );
}

// JWT NumericDate values use whole seconds. Never round a short session up.
export function accessWindow(sessionExpiresAt: Date, now: Date) {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const ttl = Math.min(
    900,
    Math.floor((sessionExpiresAt.getTime() - now.getTime()) / 1000),
  );
  if (!Number.isFinite(ttl) || ttl < 1) return requireLogin();
  return { issuedAt, expiresAtSeconds: issuedAt + ttl };
}
export function accessResponse(signed: SignedAccess, now: Date) {
  const { issuedAt, expiresAtSeconds } = accessWindow(
    signed.sessionExpiresAt,
    now,
  );
  const expiresIn =
    Math.min(signed.expiresAtSeconds, expiresAtSeconds) - issuedAt;
  if (expiresIn < 1) return requireLogin();
  return { accessToken: signed.accessToken, tokenType: 'Bearer', expiresIn };
}
@Injectable()
export class TokenService {
  private readonly key: Uint8Array;
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    this.key = Buffer.from(
      config.get('AUTH_JWT_SECRET', { infer: true }),
      'hex',
    );
  }
  async sign(
    identity: AuthIdentity,
    sessionExpiresAt: Date,
    now: Date,
  ): Promise<SignedAccess> {
    const { issuedAt, expiresAtSeconds } = accessWindow(sessionExpiresAt, now);
    const accessToken = await new SignJWT({
      sid: identity.sessionId,
      tokenUse: 'access',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(identity.userId)
      .setIssuer('sprinthub-server')
      .setAudience('sprinthub-api')
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAtSeconds)
      .sign(this.key);
    return { accessToken, expiresAtSeconds, sessionExpiresAt };
  }
  async verify(token: string, currentDate: Date): Promise<AuthIdentity> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        currentDate,
        issuer: 'sprinthub-server',
        audience: 'sprinthub-api',
        requiredClaims: ['sub', 'sid', 'exp', 'iat'],
      });
      if (
        !Number.isSafeInteger(payload.iat) ||
        !Number.isSafeInteger(payload.exp) ||
        payload.exp! <= payload.iat! ||
        payload.tokenUse !== 'access' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string'
      )
        throw new Error('Invalid claims');
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return authError(
        401,
        'INVALID_ACCESS_TOKEN',
        'Access token không hợp lệ hoặc đã hết hạn.',
      );
    }
  }
}
