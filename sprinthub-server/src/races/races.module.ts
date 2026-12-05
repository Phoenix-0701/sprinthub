import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import {
  PublicRacesController,
  OrganizerRacesController,
} from './races.controller.js';
import { RacesService } from './races.service.js';
@Module({
  imports: [AuthModule],
  controllers: [PublicRacesController, OrganizerRacesController],
  providers: [RacesService],
})
export class RacesModule {}
