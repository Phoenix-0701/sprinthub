import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, Length } from 'class-validator';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import {
  assertSession,
  authTransaction,
  lockUser,
} from '../auth/auth.database.js';
import { authError } from '../auth/auth.errors.js';
import { PasswordService } from '../auth/password.service.js';
import { assignedRaces } from '../auth/sessions.service.js';
import { databaseNow } from '../prisma/database-time.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class ChangePasswordDto {
  @ApiProperty() @IsString() @Length(1, 128) currentPassword: string;
  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  newPassword: string;
  @ApiProperty() @IsString() @Length(12, 128) confirmPassword: string;
}

// N6 và C5 trong danh sách API còn thiếu.
@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('users/me')
export class MeController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
  ) {}

  @Get('assignments')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Danh sách phân công đang hiệu lực.',
    schema: {
      type: 'object',
      properties: {
        assignedRaces: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              maGiai: { type: 'string' },
              chucDanh: { type: 'string' },
              redirectUrl: { type: 'string' },
            },
          },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'API-96 · Phân công hiện tại (PTCM, Staff)',
    description:
      'Cùng định dạng assignedRaces của API-04, đọc lại sau khi nhận lời mời mà không cần đăng nhập lại.',
  })
  assignments(@Req() req: AuthRequest) {
    return authTransaction(this.prisma, async (tx) => {
      await assertSession(tx, req.auth);
      return { assignedRaces: await assignedRaces(tx, req.auth.userId) };
    });
  }

  @Put('password')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Đã đổi mật khẩu.',
    schema: { type: 'object', properties: { message: { type: 'string' } } },
  })
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'API-97 · Đổi mật khẩu khi đã đăng nhập',
    description:
      'Kiểm tra mật khẩu hiện tại. Các phiên đăng nhập khác bị thu hồi, phiên đang dùng được giữ.',
  })
  async changePassword(
    @Req() req: AuthRequest,
    @Body() dto: ChangePasswordDto,
  ) {
    if (dto.newPassword !== dto.confirmPassword)
      return authError(
        400,
        'PASSWORD_MISMATCH',
        'Mật khẩu xác nhận không khớp.',
      );
    if (dto.newPassword === dto.currentPassword)
      return authError(
        400,
        'PASSWORD_UNCHANGED',
        'Mật khẩu mới phải khác mật khẩu hiện tại.',
      );
    const current = await this.prisma.user.findUniqueOrThrow({
      where: { id: req.auth.userId },
      select: { passwordHash: true },
    });
    if (
      !(await this.passwords.verify(dto.currentPassword, current.passwordHash))
    )
      return authError(
        400,
        'INVALID_CURRENT_PASSWORD',
        'Mật khẩu hiện tại không đúng.',
      );
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await authTransaction(this.prisma, async (tx) => {
      await assertSession(tx, req.auth);
      const user = await lockUser(tx, req.auth.userId);
      if (user.passwordHash !== current.passwordHash)
        return authError(
          409,
          'PASSWORD_CHANGED_CONCURRENTLY',
          'Mật khẩu vừa được đổi ở nơi khác. Vui lòng thử lại.',
        );
      const now = await databaseNow(tx);
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: now },
      });
      await tx.authSession.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
          id: { not: req.auth.sessionId },
        },
        data: { revokedAt: now, revokeReason: 'PASSWORD_CHANGED' },
      });
      await tx.authToken.updateMany({
        where: {
          userId: user.id,
          purpose: 'RESET_PASSWORD',
          consumedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'USER',
          entityId: user.id,
          action: 'CHANGE_PASSWORD',
          actorUserId: user.id,
        },
      });
    });
    return { message: 'Đã đổi mật khẩu. Các thiết bị khác cần đăng nhập lại.' };
  }
}
