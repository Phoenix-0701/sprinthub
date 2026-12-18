import {
  Inject,
  Injectable,
  ForbiddenException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import { IdentityQuota } from '../common/http/identity-quota.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Tx } from '../auth/auth.database.js';
import { absent, hash } from '../registrations/transactions.js';
export type TimingRequest = AuthRequest & { stationId?: string };
@Injectable()
export class StationKeyGuard implements CanActivate {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(IdentityQuota) private quota: IdentityQuota,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<TimingRequest>(),
      key = req.headers['x-station-api-key'];
    if (typeof key !== 'string' || !key.length)
      throw new UnauthorizedException('Cần khóa của trạm RFID.');
    const credential = await this.db.stationCredential.findUnique({
      where: { keyHash: hash(key) },
    });
    if (!credential || credential.revokedAt)
      throw new UnauthorizedException('Khóa trạm không hợp lệ.');
    await this.quota.check(ctx, 'station', credential.checkpointId);
    req.stationId = credential.checkpointId;
    return true;
  }
}
@Injectable()
export class HeartbeatGuard implements CanActivate {
  constructor(
    @Inject(AccessTokenGuard) private jwt: AccessTokenGuard,
    @Inject(StationKeyGuard) private station: StationKeyGuard,
  ) {}
  canActivate(ctx: ExecutionContext) {
    return ctx.switchToHttp().getRequest<TimingRequest>().headers[
      'x-station-api-key'
    ] !== undefined
      ? this.station.canActivate(ctx)
      : this.jwt.canActivate(ctx);
  }
}
export function stationScope(bound: string | undefined, id: string) {
  if (bound !== id)
    throw new ForbiddenException({
      code: 'CHECKPOINT_SCOPE_MISMATCH',
      message: 'Khóa thiết bị thuộc trạm khác.',
    });
}
export function requireBridgeReader(
  configured: string | null,
  authenticatedReader: string | undefined,
) {
  if (configured !== null && configured !== authenticatedReader)
    throw new ForbiddenException({
      code: 'BRIDGE_READER_REQUIRED',
      message: 'Trạm cần khóa thiết bị và đúng mã hộp đã cấu hình.',
    });
}
export async function staffScope(
  tx: Tx,
  user: string,
  id: string,
  allowOwner: boolean,
) {
  const [race] = await tx.$queryRaw<{ id: string; organizer_id: string }[]>`
    SELECT r.id,r.organizer_id FROM races r JOIN race_distances d ON d.race_id=r.id
    JOIN checkpoints p ON p.distance_id=d.id WHERE p.id=${id} FOR SHARE OF r`;
  if (!race) return absent();
  if (allowOwner && race.organizer_id === user) return;
  const [assignment] = await tx.$queryRaw<{ staff_id: string }[]>`
    SELECT staff_id FROM staff_assignments WHERE staff_id=${user} AND race_id=${race.id}
      AND permission_status='ACTIVE' AND duty_type='CHECKPOINT_STATION' FOR SHARE`;
  const matches =
    assignment &&
    (await tx.$queryRaw<{ staff_id: string }[]>`
    SELECT c.staff_id FROM staff_checkpoint_assignments c
    JOIN checkpoints p ON p.id=c.checkpoint_id
    JOIN race_distances d ON d.id=p.distance_id AND d.race_id=c.race_id
    WHERE c.checkpoint_id=${id} AND c.staff_id=${user} AND c.race_id=${race.id} FOR SHARE OF c`);
  if (!matches?.length)
    throw new ForbiddenException({
      code: 'CHECKPOINT_SCOPE_MISMATCH',
      message: 'Cần phân công trực đúng trạm.',
    });
}
