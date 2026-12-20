import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { GoogleAuthService, GoogleIdentityService } from './google.service.js';
import { LoginResponse, MessageResponse } from './auth.responses.js';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';
import { AccessTokenGuard, type AuthRequest } from './access-token.guard.js';
import { opaqueToken, tokenHash } from './token.service.js';

class GoogleCredentialInput {
  @ApiProperty({
    type: String,
    description: 'ID token do Google Identity Services trả về trong callback.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  credential!: string;
}
class GoogleConfigResponse {
  @ApiProperty({ type: String, nullable: true }) clientId!: string | null;
  @ApiProperty({ type: String, nullable: true }) nonce!: string | null;
}
const cookie = 'sprinthub_google';
const path = '/api/v1/auth/google';

@ApiTags('Auth')
@Controller('auth/google')
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@ApiConflictResponse({ type: ErrorResponseDto })
@ApiForbiddenResponse({ type: ErrorResponseDto })
@ApiServiceUnavailableResponse({ type: ErrorResponseDto })
export class GoogleController {
  constructor(
    @Inject(GoogleIdentityService)
    private readonly google: GoogleIdentityService,
    @Inject(GoogleAuthService) private readonly accounts: GoogleAuthService,
  ) {}

  @Get('config')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'API-105 · Cấu hình đăng nhập Google',
    description:
      'Trả về null cho cả hai trường khi chưa bật. Khi bật, giữ cookie HttpOnly cùng trình duyệt và truyền nonce cho Google Identity Services.',
  })
  @ApiOkResponse({ type: GoogleConfigResponse })
  config(@Res({ passthrough: true }) response: Response) {
    const clientId = this.google.clientId;
    if (!clientId) return { clientId: null, nonce: null };
    const secret = opaqueToken();
    response.cookie(cookie, secret, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.google.secure,
      maxAge: 600000,
      path,
    });
    return { clientId, nonce: tokenHash(secret) };
  }
  private check(req: Request, dto: GoogleCredentialInput) {
    const secret = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1);
    return this.google.verify(dto.credential, secret);
  }

  private clear(res: Response) {
    res.clearCookie(cookie, {
      path,
      httpOnly: true,
      sameSite: 'strict',
      secure: this.google.secure,
    });
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({
    summary: 'API-106 · Đăng nhập Google hoặc tạo VĐV mới',
    description:
      'Chỉ tạo VĐV mới cho Gmail hoặc Workspace đã xác minh. Email đã có mà chưa liên kết trả 409 GOOGLE_LINK_REQUIRED. Không tự gộp tài khoản.',
  })
  @ApiOkResponse({ type: LoginResponse })
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: GoogleCredentialInput,
  ) {
    const result = await this.accounts.login(await this.check(req, dto));
    this.clear(res);
    return result;
  }

  @Post('link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AccessTokenGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({
    summary: 'API-107 · Liên kết Google trong hồ sơ',
    description:
      'Cần đăng nhập tài khoản SprintHub hiện tại và chọn Google có cùng email đã xác minh. Không thay thế liên kết đã có.',
  })
  @ApiOkResponse({ type: MessageResponse })
  async link(
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: GoogleCredentialInput,
  ) {
    const result = await this.accounts.link(req.auth, await this.check(req, dto));
    this.clear(res);
    return result;
  }
}
