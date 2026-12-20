import { HttpException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { isEmail } from 'class-validator';
import {
  createRemoteJWKSet,
  jwtVerify,
  errors,
  type JWTVerifyGetKey,
} from 'jose';
import type { Environment } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { databaseNow } from '../prisma/database-time.js';
import { authError, normalizeEmail } from './auth.errors.js';
import {
  assertSession,
  authTransaction,
  findEmail,
  lockUser,
  type Tx,
} from './auth.database.js';
import { SessionsService } from './sessions.service.js';
import { tokenHash, type AuthIdentity } from './token.service.js';

export type GoogleIdentity = {
  subject: string;
  email: string;
  fullName: string;
  managedEmail: boolean;
};

function invalidGoogle(): never {
  return authError(
    401,
    'INVALID_GOOGLE_CREDENTIAL',
    'Phiên xác thực Google không hợp lệ hoặc đã hết hạn. Hãy tải lại trang.',
  );
}

// Dùng khóa công khai cố định của Google. Không lấy URL khóa hay Client ID từ token.
export async function verifyGoogleCredential(
  credential: string,
  clientId: string,
  nonce: string,
  keys: JWTVerifyGetKey,
): Promise<GoogleIdentity> {
  const { payload: p } = await jwtVerify(credential, keys, {
    issuer: ['accounts.google.com', 'https://accounts.google.com'],
    audience: clientId,
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'iat', 'exp', 'nonce'],
    maxTokenAge: '5m',
  });
  if (
    !nonce ||
    p.nonce !== nonce ||
    typeof p.sub !== 'string' ||
    !p.sub.trim() ||
    p.sub.length > 255 ||
    typeof p.email !== 'string' ||
    !isEmail(p.email) ||
    p.email_verified !== true ||
    (p.azp !== undefined && p.azp !== clientId)
  )
    return invalidGoogle();

  const email = normalizeEmail(p.email);
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  return {
    subject: p.sub,
    email,
    fullName: (name || email.split('@')[0]).slice(0, 150),
    managedEmail:
      email.endsWith('@gmail.com') ||
      (typeof p.hd === 'string' && !!p.hd.trim()),
  };
}

@Injectable()
export class GoogleIdentityService {
  private readonly keys = createRemoteJWKSet(
    new URL('https://www.googleapis.com/oauth2/v3/certs'),
    { timeoutDuration: 5000 },
  );
  constructor(
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {}
  get clientId() {
    return this.config.get('GOOGLE_CLIENT_ID', { infer: true });
  }
  get secure() {
    return this.config
      .get('FRONTEND_URL', { infer: true })
      .startsWith('https://');
  }

  async verify(credential: string, browserSecret?: string) {
    if (!this.clientId)
      return authError(
        503,
        'GOOGLE_DISABLED',
        'Đăng nhập Google chưa được bật.',
      );
    if (!browserSecret || !/^[A-Za-z0-9_-]{43}$/.test(browserSecret))
      return invalidGoogle();
    try {
      return await verifyGoogleCredential(
        credential,
        this.clientId,
        tokenHash(browserSecret),
        this.keys,
      );
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (e instanceof errors.JWKSTimeout || !(e instanceof errors.JOSEError))
        return authError(
          503,
          'GOOGLE_UNAVAILABLE',
          'Tạm thời không kết nối được Google. Vui lòng thử lại.',
        );
      return invalidGoogle();
    }
  }
}

function linkRequired(): never {
  return authError(
    409,
    'GOOGLE_LINK_REQUIRED',
    'Email đã có tài khoản. Hãy đăng nhập bằng mật khẩu và liên kết Google trong Hồ sơ và tài khoản.',
  );
}

async function recordLink(tx: Tx, userId: string) {
  await tx.auditLog.create({
    data: {
      entityType: 'USER',
      entityId: userId,
      actorUserId: userId,
      action: 'LINK_GOOGLE',
      afterData: { googleLinked: true },
    },
  });
}

async function uniqueGoogle<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      return authError(
        409,
        'GOOGLE_ACCOUNT_CONFLICT',
        'Liên kết tài khoản đã thay đổi. Hãy đăng nhập lại.',
      );
    throw error;
  }
}

@Injectable()
export class GoogleAuthService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  login(google: GoogleIdentity) {
    return uniqueGoogle(() =>
      this.sessions.startSession(async (tx) => {
        const linked = await tx.user.findUnique({
          where: { googleSubject: google.subject },
          select: { id: true },
        });
        if (linked) {
          const current = await lockUser(tx, linked.id);
          if (
            current.googleSubject !== google.subject ||
            normalizeEmail(current.email) !== google.email
          )
            return authError(
              403,
              'GOOGLE_EMAIL_MISMATCH',
              'Địa chỉ Google không khớp với tài khoản đã liên kết.',
            );
          return current;
        }
        if (await findEmail(tx, google.email)) return linkRequired();
        // Với địa chỉ ngoài Gmail / Workspace, cần xác minh hộp thư qua SprintHub trước.
        if (!google.managedEmail)
          return authError(
            403,
            'VERIFY_EMAIL_FIRST',
            'Hãy đăng ký bằng email, xác minh hộp thư rồi liên kết Google trong hồ sơ.',
          );
        const user = await tx.user.create({
          data: {
            email: google.email,
            fullName: google.fullName,
            googleSubject: google.subject,
            emailVerifiedAt: await databaseNow(tx),
            accountStatus: 'ACTIVE',
            runner: { create: {} },
          },
        });
        await recordLink(tx, user.id);
        return user;
      }),
    );
  }

  link(identity: AuthIdentity, google: GoogleIdentity) {
    return uniqueGoogle(() =>
      authTransaction(this.db, async (tx) => {
        const current = await assertSession(tx, identity);
        if (normalizeEmail(current.email) !== google.email)
          return authError(
            403,
            'GOOGLE_EMAIL_MISMATCH',
            'Hãy chọn tài khoản Google có cùng email với hồ sơ SprintHub.',
          );
        if (current.googleSubject && current.googleSubject !== google.subject)
          return authError(
            409,
            'GOOGLE_ALREADY_LINKED',
            'Tài khoản này đã liên kết với Google khác.',
          );
        if (!current.googleSubject) {
          await tx.user.update({
            where: { id: current.id },
            data: { googleSubject: google.subject },
          });
          await recordLink(tx, current.id);
        }
        return { message: 'Đã liên kết Google.' };
      }),
    );
  }
}
