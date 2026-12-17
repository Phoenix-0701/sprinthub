import { databaseClock } from '../prisma/database-time.js';
import { IdentityQuota } from '../common/http/identity-quota.js';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { TokenService } from './token.service.js';
import type { AuthIdentity } from './token.service.js';
import { authError } from './auth.errors.js';

export type AuthRequest = Request & { auth: AuthIdentity };
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    @Inject(IdentityQuota) private readonly quota: IdentityQuota,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const match = /^Bearer ([^\s]+)$/i.exec(
      request.headers.authorization ?? '',
    );
    if (!match)
      return authError(
        401,
        'AUTHENTICATION_REQUIRED',
        'Cần đăng nhập để thực hiện thao tác này.',
      );
    const now = await databaseClock(this.prisma);
    const identity = await this.tokens.verify(match[1], now());
    const session = await this.prisma.authSession.findUnique({
      where: { id: identity.sessionId },
      include: {
        user: {
          select: { id: true, accountStatus: true, emailVerifiedAt: true },
        },
      },
    });
    if (
      !session ||
      session.userId !== identity.userId ||
      session.revokedAt ||
      session.expiresAt <= now() ||
      session.user.accountStatus !== 'ACTIVE' ||
      !session.user.emailVerifiedAt
    )
      return authError(
        401,
        'SESSION_INVALID',
        'Phiên đăng nhập không còn hiệu lực.',
      );
    await this.quota.check(context, 'user', identity.userId);
    request.auth = identity;
    return true;
  }
}
