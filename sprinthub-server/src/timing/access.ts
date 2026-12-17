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
  const station = await tx.checkpoint.findUnique({
    where: { id },
    select: {
      distance: { select: { race: { select: { organizerId: true } } } },
    },
  });
  if (!station) return absent();
  if (allowOwner && station.distance.race.organizerId === user) return;
  const matches = await tx.$queryRaw<
    { staff_id: string }[]
  >`SELECT a.staff_id FROM staff_checkpoint_assignments c JOIN staff_assignments a USING(staff_id,race_id) JOIN checkpoints p ON p.id=c.checkpoint_id JOIN race_distances d ON d.id=p.distance_id AND d.race_id=a.race_id WHERE c.checkpoint_id=${id} AND a.staff_id=${user} AND a.permission_status='ACTIVE' AND a.duty_type='CHECKPOINT_STATION' FOR SHARE OF a,c`;
  if (!matches.length)
    throw new ForbiddenException({
      code: 'CHECKPOINT_SCOPE_MISMATCH',
      message: 'Cần phân công trực đúng trạm.',
    });
}
