import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OperationsController } from './operations.controller.js';
import { OrderQueries } from './order-queries.service.js';
import { OrderManagement } from './order-management.service.js';
import { RaceKitService } from './race-kit.service.js';
@Module({
  imports: [AuthModule],
  controllers: [OperationsController],
  providers: [OrderQueries, OrderManagement, RaceKitService],
})
export class OperationsModule {}
