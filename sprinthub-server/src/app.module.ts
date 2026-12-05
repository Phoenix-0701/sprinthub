import { ReportingModule } from './reporting/reporting.module.js';
import { ResultsModule } from './results/results.module.js';
import { TimingModule } from './timing/timing.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { RegistrationModule } from './registrations/registration.module.js';
import { ConfigurationModule } from './configuration/configuration.module.js';
import { RacesModule } from './races/races.module.js';
import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { validateEnvironment } from './config/environment.js';
import type { Environment } from './config/environment.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env.local', '.env'],
      validate: validateEnvironment,
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RacesModule,
    ConfigurationModule,
    RegistrationModule,
    OperationsModule,
    TimingModule,
    ResultsModule,
    ReportingModule,
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => [
        { ttl: 60_000, limit: config.get('RATE_LIMIT_MAX', { infer: true }) },
      ],
    }),
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
