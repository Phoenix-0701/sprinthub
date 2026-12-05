import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { AuthTokenPurpose, Prisma } from '@prisma/client';
import type { Environment } from '../config/environment.js';

export interface AuthMail {
  to: string;
  token: string;
  purpose: AuthTokenPurpose | 'STAFF_INVITE';
}
@Injectable()
export class MailService {
  private readonly key: Buffer;
  constructor(
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
  ) {
    this.key = Buffer.from(config.get('AUTH_MAIL_KEY', { infer: true }), 'hex');
  }
  encrypt(mail: AuthMail, tokenId: string): Prisma.InputJsonObject {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(`AUTH_EMAIL:${tokenId}`));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(mail), 'utf8'),
      cipher.final(),
    ]);
    return {
      channel: 'AUTH_EMAIL',
      version: 1,
      tokenId,
      iv: iv.toString('hex'),
      tag: cipher.getAuthTag().toString('hex'),
      ciphertext: encrypted.toString('hex'),
    };
  }
  decrypt(payload: Prisma.JsonValue): AuthMail & { tokenId: string } {
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      payload.channel !== 'AUTH_EMAIL' ||
      payload.version !== 1
    )
      throw new Error('Invalid mail payload');
    const { iv, tag, ciphertext, tokenId } = payload;
    if (
      typeof iv !== 'string' ||
      typeof tag !== 'string' ||
      typeof ciphertext !== 'string' ||
      typeof tokenId !== 'string'
    )
      throw new Error('Invalid mail payload');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(iv, 'hex'),
    );
    decipher.setAAD(Buffer.from(`AUTH_EMAIL:${tokenId}`));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    const mail = JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'hex')),
        decipher.final(),
      ]).toString('utf8'),
    ) as AuthMail;
    if (
      typeof mail.to !== 'string' ||
      typeof mail.token !== 'string' ||
      !['VERIFY_EMAIL', 'RESET_PASSWORD', 'STAFF_INVITE'].includes(mail.purpose)
    )
      throw new Error('Invalid mail payload');
    return { ...mail, tokenId };
  }
  async send(id: string, mail: AuthMail) {
    if (mail.purpose === 'STAFF_INVITE') {
      const link = new URL(
        '/accept-invitation',
        this.config.get('FRONTEND_URL', { infer: true }),
      );
      link.hash = new URLSearchParams({ token: mail.token }).toString();
      return this.deliver(
        id,
        mail.to,
        'Sprinthub – Lời mời nhân sự giải',
        'Bạn được mời tham gia nhân sự giải. Đăng nhập bằng email nhận lời mời rồi xác nhận: ' +
          link.href,
        link.href,
      );
    }
    const verify = mail.purpose === 'VERIFY_EMAIL';
    const link = new URL(
      verify ? '/verify-email' : '/reset-password',
      this.config.get('FRONTEND_URL', { infer: true }),
    );
    // Fragment avoids token exposure in ordinary HTTP access logs/referrer headers.
    link.hash = new URLSearchParams({ token: mail.token }).toString();
    const subject = verify
      ? 'Xác thực tài khoản Sprinthub'
      : 'Đặt lại mật khẩu Sprinthub';
    const text = `${subject}\n\nMở liên kết sau và xác nhận thao tác trên giao diện:\n${link.href}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này. Không chia sẻ liên kết cho người khác.`;
    return this.deliver(id, mail.to, subject, text, link.href);
  }
  async deliver(
    id: string,
    to: string,
    subject: string,
    text: string,
    link?: string,
  ) {
    if (this.config.get('MAIL_MODE', { infer: true }) === 'local') {
      const directory = resolve('.local-mail');
      await mkdir(directory, { recursive: true });
      await writeFile(
        resolve(directory, `${id}.json`),
        JSON.stringify({ to, subject, text, link }, null, 2),
        { mode: 0o600 },
      );
      return;
    }
    const result = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'api-key': this.config.get('BREVO_API_KEY', { infer: true }),
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: this.config.get('MAIL_FROM_NAME', { infer: true }),
          email: this.config.get('MAIL_FROM_EMAIL', { infer: true }),
        },
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
    });
    if (!result.ok) throw new Error(`MAIL_PROVIDER_HTTP_${result.status}`);
  }
}
