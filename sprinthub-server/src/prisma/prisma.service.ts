import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { Environment } from '../config/environment.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ConfigService) config: ConfigService<Environment, true>) {
    super({
      datasources: { db: { url: config.get('DATABASE_URL', { infer: true }) } },
    });
  }
  // Lazy connection lets liveness/Swagger work while the DB is temporarily down.
  // Readiness performs a real SELECT 1. No migration or data writes at startup.
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
