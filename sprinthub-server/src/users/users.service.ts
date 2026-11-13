import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSession, authTransaction } from '../auth/auth.database.js';
import type { AuthIdentity } from '../auth/token.service.js';
import type { UpdateProfileDto } from '../auth/auth.dto.js';
import { authError } from '../auth/auth.errors.js';
import { profile, profileSelect } from './profile.js';

@Injectable()
export class UsersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async get(identity: AuthIdentity) {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: identity.userId },
      select: profileSelect,
    });
    return profile(row);
  }
  async update(identity: AuthIdentity, dto: UpdateProfileDto) {
    // Calendar date in the domain timezone, not the OS timezone or the user's browser.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (dto.ngaySinh && dto.ngaySinh >= today)
      return authError(
        400,
        'INVALID_DATE_OF_BIRTH',
        'Ngày sinh phải trước ngày hiện tại.',
      );
    return authTransaction(this.prisma, async (tx) => {
      await assertSession(tx, identity);
      const before = await tx.user.findUniqueOrThrow({
        where: { id: identity.userId },
        select: profileSelect,
      });
      if (
        (dto.quocTich !== undefined || dto.cauLacBo !== undefined) &&
        !before.runner
      )
        return authError(
          409,
          'RUNNER_PROFILE_REQUIRED',
          'Tài khoản chưa có hồ sơ vận động viên.',
        );
      const after = await tx.user.update({
        where: { id: identity.userId },
        data: {
          fullName: dto.hoTen?.trim(),
          gender: dto.gioiTinh,
          dateOfBirth:
            dto.ngaySinh === undefined
              ? undefined
              : dto.ngaySinh === null
                ? null
                : new Date(`${dto.ngaySinh}T00:00:00Z`),
          phone: dto.sdt,
          emergencyContactName: dto.tenLHKC,
          emergencyContactPhone: dto.sdtLHKC,
          emergencyContactRelation: dto.quanHeLHKC,
          ...(before.runner &&
          (dto.quocTich !== undefined || dto.cauLacBo !== undefined)
            ? {
                runner: {
                  update: { nationality: dto.quocTich, club: dto.cauLacBo },
                },
              }
            : {}),
        },
        select: profileSelect,
      });
      // Audit profile snapshots. Never include credential/token data.
      await tx.auditLog.create({
        data: {
          entityType: 'USER',
          entityId: identity.userId,
          action: 'UPDATE_PROFILE',
          actorUserId: identity.userId,
          beforeData: JSON.parse(JSON.stringify(profile(before))),
          afterData: JSON.parse(JSON.stringify(profile(after))),
        },
      });
      // Registration and result snapshots are deliberately not updated here.
      return profile(after);
    });
  }
}
