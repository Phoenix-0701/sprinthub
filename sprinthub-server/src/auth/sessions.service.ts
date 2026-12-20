import { databaseClock, databaseNow } from '../prisma/database-time.js';
import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from './password.service.js';
import {
  TokenService,
  opaqueToken,
  tokenHash,
  accessResponse,
} from './token.service.js';
import type { AuthIdentity } from './token.service.js';
import {
  assertSession,
  authTransaction,
  findEmail,
  lockUser,
} from './auth.database.js';
import { authError, normalizeEmail } from './auth.errors.js';
import { profile, profileSelect } from '../users/profile.js';
import type { LoginDto, LogoutDto } from './auth.dto.js';
import type { Tx } from './auth.database.js';

export const permissionNames = {
  VIEW_PROVISIONAL_RESULTS: 'VIEW_PROVISIONAL',
  VERIFY_ANOMALIES: 'VERIFY_ANOMALY',
  CONFIRM_DNS_DNF_DSQ: 'CONFIRM_DNS_DNF_DSQ',
  HANDLE_COMPLAINTS: 'HANDLE_DISPUTE',
  VIEW_STATISTICS: 'VIEW_STATS',
};

// Dùng chung cho API-04 và GET /users/me/assignments (N6).
export async function assignedRaces(tx: Tx, userId: string) {
  const assignments = await tx.staffAssignment.findMany({
    where: { staffId: userId, permissionStatus: 'ACTIVE' },
    include: {
      raceStaff: { select: { title: true } },
      checkpointAssignments: { select: { checkpointId: true } },
    },
  });
  return assignments.map((a) => {
    const ptcm = a.raceStaff.title === 'TECHNICAL_SPECIALIST';
    return {
      maGiai: a.raceId,
      chucDanh: ptcm ? 'PTCM' : 'STAFF',
      quyenChuyenMon: a.grantedRights.map((right) => permissionNames[right]),
      loaiNhiemVu: a.dutyType,
      assignedCheckpointIds: a.checkpointAssignments.map(
        (cp) => cp.checkpointId,
      ),
      // Đường dẫn của front-end sprinthub-client (N5).
      redirectUrl: ptcm
        ? `/quan-ly/giai/${encodeURIComponent(a.raceId)}`
        : '/staff',
    };
  });
}
@Injectable()
export class SessionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {}
  async login(dto: LoginDto) {
    const id = await findEmail(this.prisma, normalizeEmail(dto.email));
    const initial = id
      ? await this.prisma.user.findUnique({
          where: { id },
          select: { id: true, passwordHash: true },
        })
      : null;
    const valid = await this.passwords.verify(
      dto.password,
      initial?.passwordHash ?? null,
    );
    if (!initial || !valid)
      return authError(
        401,
        'INVALID_CREDENTIALS',
        'Email hoặc mật khẩu không chính xác.',
      );
    return this.startSession(async (tx) => {
      const current = await lockUser(tx, initial.id);
      if (current.passwordHash !== initial.passwordHash)
        return authError(
          401,
          'INVALID_CREDENTIALS',
          'Thông tin đăng nhập đã thay đổi.',
        );
      return current;
    });
  }

  // Mật khẩu và Google cùng mở phiên sau khi xác minh danh tính trong transaction.
  async startSession(resolve: (tx: Tx) => ReturnType<typeof lockUser>) {
    const raw = opaqueToken();
    const result = await authTransaction(this.prisma, async (tx) => {
      const current = await resolve(tx);
      if (['LOCKED', 'INACTIVE'].includes(current.accountStatus))
        return authError(
          403,
          'ACCOUNT_UNAVAILABLE',
          'Tài khoản không được phép đăng nhập.',
        );
      if (current.accountStatus !== 'ACTIVE' || !current.emailVerifiedAt)
        return authError(
          403,
          'EMAIL_NOT_VERIFIED',
          'Bạn cần xác thực email trước khi đăng nhập.',
        );
      const now = await databaseNow(tx);
      const session = await tx.authSession.create({
        data: {
          userId: current.id,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60_000),
        },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          createdAt: now,
          tokenHash: tokenHash(raw),
          expiresAt: session.expiresAt,
        },
      });
      const row = await tx.user.findUniqueOrThrow({
        where: { id: current.id },
        select: profileSelect,
      });
      return {
        session,
        user: profile(row),
        assignedRaces: await assignedRaces(tx, current.id),
      };
    });
    const clock = await databaseClock(this.prisma);
    const signed = await this.tokens.sign(
      { userId: result.user.id, sessionId: result.session.id },
      result.session.expiresAt,
      clock(),
    );
    return {
      ...accessResponse(signed, clock()),
      refreshToken: raw,
      user: result.user,
      assignedRaces: result.assignedRaces,
    };
  }
  async refresh(raw: string) {
    const newRaw = opaqueToken();
    const result = await authTransaction(this.prisma, async (tx) => {
      const initial = await tx.refreshToken.findUnique({
        where: { tokenHash: tokenHash(raw) },
        include: { session: { select: { userId: true } } },
      });
      if (!initial) return { failure: 'INVALID_REFRESH_TOKEN' } as const;
      const user = await lockUser(tx, initial.session.userId);
      const session = await tx.authSession.findUniqueOrThrow({
        where: { id: initial.sessionId },
      });
      const token = await tx.refreshToken.findUniqueOrThrow({
        where: { id: initial.id },
      });
      const now = await databaseNow(tx);
      if (
        session.revokedAt ||
        session.expiresAt <= now ||
        user.accountStatus !== 'ACTIVE' ||
        !user.emailVerifiedAt
      )
        return { failure: 'SESSION_INVALID' } as const;
      if (token.consumedAt) {
        // Return the failure, don't throw inside the transaction: revocation must commit.
        await tx.authSession.update({
          where: { id: session.id },
          data: { revokedAt: now, revokeReason: 'REFRESH_TOKEN_REUSE' },
        });
        await tx.auditLog.create({
          data: {
            entityType: 'AUTH_SESSION',
            entityId: session.id,
            action: 'REFRESH_TOKEN_REUSE',
            actorUserId: user.id,
          },
        });
        return { failure: 'REFRESH_TOKEN_REUSED' } as const;
      }
      if (token.revokedAt || token.expiresAt <= now)
        return { failure: 'INVALID_REFRESH_TOKEN' } as const;
      // Check the time after the user lock and before consuming the old token.
      const signed = await this.tokens.sign(
        { userId: user.id, sessionId: session.id },
        session.expiresAt,
        now,
      );
      await tx.refreshToken.update({
        where: { id: token.id },
        data: { consumedAt: now },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          createdAt: now,
          tokenHash: tokenHash(newRaw),
          expiresAt: session.expiresAt,
        },
      });
      await tx.authSession.update({
        where: { id: session.id },
        data: { lastUsedAt: now },
      });
      // Delays during rotation must roll back both token writes before COMMIT.
      const clock = await databaseClock(tx);
      accessResponse(signed, clock());
      return { signed, clock };
    });
    if (!result.signed)
      return authError(
        401,
        result.failure,
        'Refresh token hoặc phiên đăng nhập không còn hiệu lực.',
      );
    return {
      ...accessResponse(result.signed, result.clock()),
      refreshToken: newRaw,
    };
  }
  async logout(identity: AuthIdentity, dto: LogoutDto) {
    await authTransaction(this.prisma, async (tx) => {
      await assertSession(tx, identity);
      const token = await tx.refreshToken.findUnique({
        where: { tokenHash: tokenHash(dto.refreshToken) },
      });
      if (!token || token.sessionId !== identity.sessionId)
        return authError(
          401,
          'INVALID_REFRESH_TOKEN',
          'Refresh token không thuộc phiên hiện tại.',
        );
      await tx.authSession.updateMany({
        where: {
          userId: identity.userId,
          ...(dto.allDevices ? {} : { id: identity.sessionId }),
          revokedAt: null,
        },
        data: {
          revokedAt: await databaseNow(tx),
          revokeReason: dto.allDevices ? 'LOGOUT_ALL' : 'LOGOUT',
        },
      });
    });
    return { message: 'Đã đăng xuất.' };
  }
}
