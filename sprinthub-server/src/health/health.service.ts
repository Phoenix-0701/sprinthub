import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthCheckService, HealthIndicatorService } from '@nestjs/terminus';
import type { Environment } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(HealthCheckService) private readonly health: HealthCheckService,
    @Inject(HealthIndicatorService)
    private readonly indicator: HealthIndicatorService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}

  live() {
    return this.health.check([() => this.indicator.check('application').up()]);
  }

  ready() {
    return this.health.check([
      () =>
        this.indicator
          .check('database')
          .attempt(async () => {
            try {
              await this.prisma.$queryRaw`SELECT 1`;
            } catch {
              throw new Error('Database unavailable');
            }
          })
          .withTimeout(
            this.config.get('HEALTH_DATABASE_TIMEOUT_MS', { infer: true }),
          )
          .cacheFor(1000),
    ]);
  }
}
