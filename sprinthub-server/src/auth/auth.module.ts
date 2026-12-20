import { IdentityQuota } from '../common/http/identity-quota.js';
import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { GoogleController } from './google.controller.js';
import { GoogleIdentityService, GoogleAuthService } from './google.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AccessTokenGuard } from './access-token.guard.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import { SessionsService } from './sessions.service.js';
import { InvitationsService } from './invitations.service.js';
@Module({
  imports: [MailModule],
  controllers: [AuthController, GoogleController],
  providers: [
    AuthService,
    GoogleIdentityService,
    GoogleAuthService,
    PasswordService,
    TokenService,
    SessionsService,
    InvitationsService,
    AccessTokenGuard,
    IdentityQuota,
  ],
  exports: [AccessTokenGuard, TokenService, IdentityQuota],
})
export class AuthModule {}
