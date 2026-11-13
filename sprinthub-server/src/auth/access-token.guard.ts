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
    const identity = await this.tokens.verify(match[1]);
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
      session.expiresAt <= new Date() ||
      session.user.accountStatus !== 'ACTIVE' ||
      !session.user.emailVerifiedAt
    )
      return authError(
        401,
        'SESSION_INVALID',
        'Phiên đăng nhập không còn hiệu lực.',
      );
    request.auth = identity;
    return true;
  }
}
