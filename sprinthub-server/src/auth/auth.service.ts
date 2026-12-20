import { databaseNow } from '../prisma/database-time.js';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthTokenPurpose } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { PasswordService } from './password.service.js';
import { opaqueToken, tokenHash } from './token.service.js';
import { authTransaction, findEmail, lockUser } from './auth.database.js';
import type { Tx } from './auth.database.js';
import { authError, normalizeEmail } from './auth.errors.js';
import type { RegisterDto, ResetPasswordDto } from './auth.dto.js';

const sentMessage = {
  message:
    'Nếu tài khoản phù hợp, email hướng dẫn sẽ được gửi. Vui lòng kiểm tra hộp thư.',
};
@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(MailService) private readonly mail: MailService,
  ) {}

  private async issue(
    tx: Tx,
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
  ) {
    const now = await databaseNow(tx);
    await tx.authToken.updateMany({
      where: { userId, purpose, consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    const raw = opaqueToken();
    const token = await tx.authToken.create({
      data: {
        userId,
        email,
        purpose,
        createdAt: now,
        tokenHash: tokenHash(raw),
        expiresAt: new Date(
          now.getTime() + (purpose === 'VERIFY_EMAIL' ? 24 * 60 : 30) * 60_000,
        ),
      },
    });
    await tx.outboxJob.create({
      data: {
        type: 'SEND_NOTIFICATION',
        deduplicationKey: `auth-mail:${token.id}`,
        payload: this.mail.encrypt(
          { to: email, token: raw, purpose },
          token.id,
        ),
        maxAttempts: 5,
      },
    });
  }
  async register(dto: RegisterDto) {
    if (dto.password !== dto.confirmPassword)
      return authError(
        400,
        'PASSWORD_MISMATCH',
        'Mật khẩu xác nhận không khớp.',
      );
    const email = normalizeEmail(dto.email);
    const passwordHash = await this.passwords.hash(dto.password);
    try {
      await authTransaction(this.prisma, async (tx) => {
        if (await findEmail(tx, email))
          return authError(
            409,
            'EMAIL_ALREADY_REGISTERED',
            'Email đã được đăng ký.',
          );
        const user = await tx.user.create({
          data: {
            email,
            passwordHash,
            passwordChangedAt: await databaseNow(tx),
            fullName: dto.hoTen.trim(),
            phone: dto.sdt,
            accountStatus: 'PENDING_VERIFICATION',
            runner: { create: {} },
            ...(dto.vaiTro === 'ORGANIZER' && { organizer: { create: {} } }),
          },
        });
        await this.issue(tx, user.id, email, 'VERIFY_EMAIL');
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return authError(
          409,
          'EMAIL_ALREADY_REGISTERED',
          'Email đã được đăng ký.',
        );
      throw error;
    }
    return {
      message:
        'Đăng ký thành công. Vui lòng kiểm tra email để xác thực tài khoản.',
    };
  }
  async verifyEmail(raw: string) {
    await authTransaction(this.prisma, async (tx) => {
      const initial = await tx.authToken.findUnique({
        where: { tokenHash: tokenHash(raw) },
      });
      if (!initial)
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không hợp lệ, đã dùng hoặc hết hạn.',
        );
      const user = await lockUser(tx, initial.userId);
      const now = await databaseNow(tx);
      if (
        ['LOCKED', 'INACTIVE'].includes(user.accountStatus) ||
        normalizeEmail(user.email) !== initial.email
      )
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không còn hiệu lực.',
        );
      const used = await tx.authToken.updateMany({
        where: {
          id: initial.id,
          purpose: 'VERIFY_EMAIL',
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (!used.count)
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không hợp lệ, đã dùng hoặc hết hạn.',
        );
      await tx.user.update({
        where: { id: user.id },
        data: { accountStatus: 'ACTIVE', emailVerifiedAt: now },
      });
    });
    return { message: 'Xác thực email thành công. Bạn có thể đăng nhập.' };
  }
  async requestEmail(emailInput: string, purpose: AuthTokenPurpose) {
    const email = normalizeEmail(emailInput);
    await authTransaction(
      this.prisma,
      async (tx) => {
        const id = await findEmail(tx, email);
        if (!id) return;
        const user = await lockUser(tx, id);
        if (normalizeEmail(user.email) !== email) return;
        if (
          purpose === 'RESET_PASSWORD'
            ? user.accountStatus !== 'ACTIVE' || !user.emailVerifiedAt
            : !['PENDING_VERIFICATION', 'ACTIVE'].includes(
                user.accountStatus,
              ) || !!user.emailVerifiedAt
        )
          return;
        const recent = await tx.authToken.count({
          where: {
            userId: id,
            purpose,
            createdAt: { gt: new Date(+(await databaseNow(tx)) - 15 * 60_000) },
          },
        });
        if (recent >= 3) return; // Neutral response also when this email has hit its budget.
        await this.issue(tx, id, email, purpose);
      },
      'ReadCommitted',
    );
    return sentMessage;
  }
  async resetPassword(dto: ResetPasswordDto) {
    if (dto.newPassword !== dto.confirmPassword)
      return authError(
        400,
        'PASSWORD_MISMATCH',
        'Mật khẩu xác nhận không khớp.',
      );
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await authTransaction(this.prisma, async (tx) => {
      const initial = await tx.authToken.findUnique({
        where: { tokenHash: tokenHash(dto.token) },
      });
      if (!initial)
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không hợp lệ, đã dùng hoặc hết hạn.',
        );
      const user = await lockUser(tx, initial.userId);
      if (
        user.accountStatus !== 'ACTIVE' ||
        !user.emailVerifiedAt ||
        normalizeEmail(user.email) !== initial.email
      )
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không còn hiệu lực.',
        );
      const now = await databaseNow(tx);
      const used = await tx.authToken.updateMany({
        where: {
          id: initial.id,
          purpose: 'RESET_PASSWORD',
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (!used.count)
        return authError(
          400,
          'TOKEN_EXPIRED_OR_USED',
          'Token không hợp lệ, đã dùng hoặc hết hạn.',
        );
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: now },
      });
      await tx.authSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'PASSWORD_RESET' },
      });
      await tx.authToken.updateMany({
        where: { userId: user.id, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'USER',
          entityId: user.id,
          action: 'PASSWORD_RESET',
          actorUserId: user.id,
          reason: 'Verified password reset token',
        },
      });
    });
    return { message: 'Mật khẩu đã được cập nhật. Vui lòng đăng nhập lại.' };
  }
}
