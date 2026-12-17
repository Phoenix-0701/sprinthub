import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { SessionsService } from './sessions.service.js';
import { InvitationsService } from './invitations.service.js';
import {
  AcceptInvitationDto,
  EmailDto,
  LoginDto,
  LogoutDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  TokenDto,
} from './auth.dto.js';
import { AccessTokenGuard } from './access-token.guard.js';
import type { AuthRequest } from './access-token.guard.js';
import {
  InvitationResponse,
  LoginResponse,
  MessageResponse,
  TokenResponse,
} from './auth.responses.js';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';

@ApiTags('Auth')
@ApiBadRequestResponse({ type: ErrorResponseDto })
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@ApiForbiddenResponse({ type: ErrorResponseDto })
@ApiConflictResponse({ type: ErrorResponseDto })
@ApiTooManyRequestsResponse({ type: ErrorResponseDto })
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(InvitationsService)
    private readonly invitations: InvitationsService,
  ) {}
  @Post('register')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'API-01: Đăng ký tài khoản VĐV và xếp hàng email xác thực',
  })
  @ApiCreatedResponse({ type: MessageResponse })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post('verify-email')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'API-02: Xác thực email bằng token một lần' })
  @ApiOkResponse({ type: MessageResponse })
  verify(@Body() dto: TokenDto) {
    return this.auth.verifyEmail(dto.token);
  }

  @Post('resend-verification')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 3, ttl: 900_000 } })
  @ApiOperation({
    summary: 'API-03: Gửi lại email xác thực (giới hạn 3/15 phút)',
  })
  @ApiOkResponse({ type: MessageResponse })
  resend(@Body() dto: EmailDto) {
    return this.auth.requestEmail(dto.email, 'VERIFY_EMAIL');
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'API-04: Đăng nhập, tạo phiên 7 ngày và access token tối đa 15 phút',
  })
  @ApiOkResponse({ type: LoginResponse })
  login(@Body() dto: LoginDto) {
    return this.sessions.login(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'API-05 · Đổi refresh token',
    description:
      'Dùng lại token cũ sẽ thu hồi cả phiên. Khi phiên còn dưới một giây, API trả 401 SESSION_INVALID và yêu cầu đăng nhập lại.',
  })
  @ApiOkResponse({ type: TokenResponse })
  refresh(@Body() dto: RefreshDto) {
    return this.sessions.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'API-06: Đăng xuất phiên hiện tại hoặc tất cả thiết bị',
  })
  @ApiOkResponse({ type: MessageResponse })
  logout(@Req() req: AuthRequest, @Body() dto: LogoutDto) {
    return this.sessions.logout(req.auth, dto);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 3, ttl: 900_000 } })
  @ApiOperation({
    summary: 'API-07: Yêu cầu email đặt lại mật khẩu, trả thông báo trung tính',
  })
  @ApiOkResponse({ type: MessageResponse })
  forgot(@Body() dto: EmailDto) {
    return this.auth.requestEmail(dto.email, 'RESET_PASSWORD');
  }

  @Post('reset-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'API-08: Đặt mật khẩu mới và thu hồi mọi phiên' })
  @ApiOkResponse({ type: MessageResponse })
  reset(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Post('accept-invitation')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'API-11: Nhận lời mời nhân sự bằng tài khoản đã xác thực đúng email',
  })
  @ApiOkResponse({ type: InvitationResponse })
  accept(@Req() req: AuthRequest, @Body() dto: AcceptInvitationDto) {
    return this.invitations.accept(req.auth, dto.invitationToken);
  }
}
