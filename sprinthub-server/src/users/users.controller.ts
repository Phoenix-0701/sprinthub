import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccessTokenGuard } from '../auth/access-token.guard.js';
import type { AuthRequest } from '../auth/access-token.guard.js';
import { UpdateProfileDto } from '../auth/auth.dto.js';
import { ProfileResponse } from '../auth/auth.responses.js';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';
import { UsersService } from './users.service.js';
@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@ApiBadRequestResponse({ type: ErrorResponseDto })
@Controller('users/me/profile')
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'API-09: Xem hồ sơ của chính mình' })
  @ApiOkResponse({ type: ProfileResponse })
  get(@Req() req: AuthRequest) {
    return this.users.get(req.auth);
  }
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'API-10: Cập nhật hồ sơ, giữ nguyên snapshot đăng ký/kết quả',
  })
  @ApiOkResponse({ type: ProfileResponse })
  update(@Req() req: AuthRequest, @Body() dto: UpdateProfileDto) {
    return this.users.update(req.auth, dto);
  }
}
