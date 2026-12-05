import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MailModule } from '../mail/mail.module.js';
import { ConfigurationController } from './configuration.controller.js';
import { CourseService } from './course.service.js';
import { PersonnelService } from './personnel.service.js';
@Module({
  imports: [AuthModule, MailModule],
  controllers: [ConfigurationController],
  providers: [CourseService, PersonnelService],
})
export class ConfigurationModule {}
