import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';
import { MailWorker } from './mail.worker.js';
@Module({ providers: [MailService, MailWorker], exports: [MailService] })
export class MailModule {}
