import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BoardsService } from './boards.service.js';
import { DisputesService } from './disputes.service.js';
import { CorrectionsService } from './corrections.service.js';
import { EvidenceService } from './evidence.service.js';
import { ResultWorker } from './result-worker.js';
import {
  ResultsController,
  EvidenceDownloadController,
} from './results.controller.js';
@Module({
  imports: [AuthModule],
  exports: [ResultWorker],
  controllers: [ResultsController, EvidenceDownloadController],
  providers: [
    BoardsService,
    DisputesService,
    CorrectionsService,
    EvidenceService,
    ResultWorker,
  ],
})
export class ResultsModule {}
