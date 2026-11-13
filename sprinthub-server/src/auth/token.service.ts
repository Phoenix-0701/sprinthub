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
@Injectable()
export class TokenService {
  private readonly key: Uint8Array;
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    this.key = Buffer.from(
      config.get('AUTH_JWT_SECRET', { infer: true }),
      'hex',
    );
  }
  async sign(identity: AuthIdentity, sessionExpiresAt: Date) {
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(
      now + 15 * 60,
      Math.floor(sessionExpiresAt.getTime() / 1000),
    );
    return new SignJWT({ sid: identity.sessionId, tokenUse: 'access' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(identity.userId)
      .setIssuer('sprinthub-server')
      .setAudience('sprinthub-api')
      .setIssuedAt(now)
      .setExpirationTime(expiresAt)
      .sign(this.key);
  }
  async verify(token: string): Promise<AuthIdentity> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: 'sprinthub-server',
        audience: 'sprinthub-api',
        requiredClaims: ['sub', 'sid', 'exp', 'iat'],
      });
      if (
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
