import { Module } from '@nestjs/common';
import { ResultsModule } from '../results/results.module.js';
import { AuthModule } from '../auth/auth.module.js';
import {
  ReportingController,
  PublicResultsController,
} from './reporting.controller.js';
import { CertificatesService } from './certificates.service.js';
import { StatisticsService } from './statistics.service.js';
import { NotificationsService } from './notifications.service.js';
import {
  PublicResultsService,
  OptionalAccess,
} from './public-results.service.js';
@Module({
  imports: [AuthModule, ResultsModule],
  controllers: [ReportingController, PublicResultsController],
  providers: [
    CertificatesService,
    StatisticsService,
    NotificationsService,
    PublicResultsService,
    OptionalAccess,
  ],
})
export class ReportingModule {}
