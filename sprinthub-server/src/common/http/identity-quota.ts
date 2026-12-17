import { Inject, Injectable, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerException, ThrottlerStorage } from '@nestjs/throttler';
import type { Request } from 'express';
import type { Environment } from '../../config/environment.js';

@Injectable()
export class IdentityQuota {
  constructor(
    @Inject(ThrottlerStorage) private limits: ThrottlerStorage,
    @Inject(ConfigService) private config: ConfigService<Environment, true>,
  ) {}

  async check(ctx: ExecutionContext, kind: 'station' | 'user', id: string) {
    const op = ctx.getClass().name + '.' + ctx.getHandler().name;
    const limit =
      kind === 'station'
        ? 120
        : op === 'AuthController.accept'
          ? 10
          : this.config.get('RATE_LIMIT_MAX', { infer: true });
    const q = await this.limits.increment(
      JSON.stringify([kind, id, op]),
      60000,
      limit,
      60000,
      kind,
    );
    const res = ctx.switchToHttp().getRequest<Request>().res;
    res?.setHeader('X-RateLimit-Limit', String(limit));
    res?.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, limit - q.totalHits)),
    );
    res?.setHeader('X-RateLimit-Reset', String(q.timeToExpire));
    if (q.isBlocked) {
      res?.setHeader('Retry-After', String(Math.max(1, q.timeToBlockExpire)));
      throw new ThrottlerException();
    }
  }
}
