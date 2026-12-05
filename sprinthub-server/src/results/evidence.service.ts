import { Inject, Injectable, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Environment } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent } from '../registrations/transactions.js';
@Injectable()
export class EvidenceService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(ConfigService) private config: ConfigService<Environment, true>,
  ) {}
  private signature(id: string, key: string, expires: string) {
    return createHmac(
      'sha256',
      this.config.get('AUTH_JWT_SECRET', { infer: true }),
    )
      .update(JSON.stringify(['dispute-evidence', id, key, expires]))
      .digest('base64url');
  }
  link(id: string, key: string) {
    const expires = String(Math.floor(Date.now() / 1000) + 300);
    return (
      '/api/v1/dispute-evidence/' +
      encodeURIComponent(id) +
      '/' +
      encodeURIComponent(key) +
      '?expires=' +
      expires +
      '&signature=' +
      this.signature(id, key, expires)
    );
  }
  async download(id: string, key: string, expires: string, signature: string) {
    const now = Math.floor(Date.now() / 1000),
      expected = Buffer.from(this.signature(id, key, expires));
    if (
      !/^\d{10}$/.test(expires) ||
      +expires < now ||
      +expires > now + 300 ||
      typeof signature !== 'string' ||
      Buffer.byteLength(signature) !== expected.length ||
      !timingSafeEqual(Buffer.from(signature), expected)
    )
      throw new ForbiddenException(
        'Liên kết minh chứng đã hết hạn hoặc sai chữ ký.',
      );
    const row = await this.db.complaintEvidence.findUnique({
      where: {
        complaintId_evidenceFileUrl: { complaintId: id, evidenceFileUrl: key },
      },
    });
    if (!row?.fileContent) return absent();
    return Buffer.from(row.fileContent);
  }
}
