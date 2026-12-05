import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StationKeyGuard, HeartbeatGuard } from './access.js';
import { TimingController } from './timing.controller.js';
import { OperatorService } from './operator.service.js';
import { ReadsService } from './reads.service.js';
@Module({
  imports: [AuthModule],
  controllers: [TimingController],
  providers: [StationKeyGuard, HeartbeatGuard, OperatorService, ReadsService],
})
export class TimingModule {}
