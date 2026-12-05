import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import {
  RegistrationController,
  IpnController,
} from './registration.controller.js';
import { RegistrationService } from './registration.service.js';
import { PaymentService } from './payment.service.js';
import { VnpayGateway } from './vnpay.js';
@Module({
  imports: [AuthModule],
  controllers: [RegistrationController, IpnController],
  providers: [RegistrationService, PaymentService, VnpayGateway],
})
export class RegistrationModule {}
