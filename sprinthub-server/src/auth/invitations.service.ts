import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSession, authTransaction } from './auth.database.js';
import { authError, normalizeEmail } from './auth.errors.js';
import { tokenHash } from './token.service.js';
import type { AuthIdentity } from './token.service.js';

@Injectable()
export class InvitationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async accept(identity: AuthIdentity, raw: string) {
    return authTransaction(this.prisma, async (tx) => {
      const user = await assertSession(tx, identity);
      const digest = tokenHash(raw);
      await tx.$queryRaw`SELECT id FROM staff_invitations WHERE token_hash=${digest} FOR UPDATE`;
      const invite = await tx.staffInvitation.findUnique({
        where: { tokenHash: digest },
        include: { checkpoints: true, race: true },
      });
      if (
        !invite ||
        invite.status !== 'PENDING' ||
        invite.expiresAt <= new Date()
      )
        return authError(
          400,
          'INVITATION_EXPIRED_OR_USED',
          'Lời mời không hợp lệ, đã dùng hoặc hết hạn.',
        );
      if (invite.email !== normalizeEmail(user.email))
        return authError(
          403,
          'INVITATION_EMAIL_MISMATCH',
          'Lời mời không dành cho email của bạn.',
        );
      await tx.$queryRaw`SELECT id FROM races WHERE id=${invite.raceId} FOR SHARE`;
      if (
        invite.race.organizerId !== invite.invitedByOrganizerId ||
        invite.race.status === 'CANCELED'
      )
        return authError(
          409,
          'INVITATION_NO_LONGER_VALID',
          'Lời mời không còn phù hợp với giải.',
        );
      const existing = await tx.raceStaff.findUnique({
        where: { id: user.id },
      });
      if (existing && existing.title !== invite.role)
        return authError(
          409,
          'STAFF_SUBTYPE_CONFLICT',
          'Tài khoản đang thuộc loại nhân sự khác.',
        );
      const assignment = await tx.staffAssignment.findUnique({
        where: { staffId_raceId: { staffId: user.id, raceId: invite.raceId } },
      });
      if (assignment?.permissionStatus === 'ACTIVE')
        return authError(
          409,
          'ALREADY_ASSIGNED',
          'Bạn đã được phân công tại giải này.',
        );
      if (invite.role === 'TECHNICAL_SPECIALIST') {
        if (
          await tx.registrationEntry.count({
            where: { runnerId: user.id, distance: { raceId: invite.raceId } },
          })
        )
          return authError(
            409,
            'CONFLICT_OF_INTEREST_PTCM',
            'PTCM không được thi đấu trong cùng giải.',
          );
        if (invite.checkpoints.length || invite.dutyType)
          return authError(
            409,
            'INVALID_INVITATION_SCOPE',
            'Phạm vi lời mời không hợp lệ.',
          );
      } else {
        if (
          !invite.dutyType ||
          invite.grantedRights.length ||
          (invite.dutyType === 'KIT_COUNTER' && invite.checkpoints.length) ||
          (invite.dutyType === 'CHECKPOINT_STATION' &&
            !invite.checkpoints.length)
        )
          return authError(
            409,
            'INVALID_INVITATION_SCOPE',
            'Phạm vi lời mời không hợp lệ.',
          );
        const ids = invite.checkpoints.map((cp) => cp.checkpointId);
        if (ids.length) {
          // Lock both checkpoints and their distances against moving to another race during acceptance.
          const valid = await tx.$queryRaw<
            { id: string }[]
          >`SELECT c.id FROM checkpoints c JOIN race_distances d ON c.distance_id=d.id WHERE c.id=ANY(${ids}::text[]) AND d.race_id=${invite.raceId} FOR SHARE OF c,d`;
          if (valid.length !== ids.length)
            return authError(
              409,
              'INVALID_INVITATION_SCOPE',
              'Trạm được mời không thuộc giải.',
            );
        }
      }
      if (!existing)
        await tx.raceStaff.create({
          data: {
            id: user.id,
            title: invite.role,
            ...(invite.role === 'TECHNICAL_SPECIALIST'
              ? { technicalSpecialist: { create: {} } }
              : { fieldStaff: { create: {} } }),
          },
        });
      const grantedRights = [...new Set(invite.grantedRights)];
      const values = {
        permissionStatus: 'ACTIVE' as const,
        grantedRights,
        invitedEmail: invite.email,
        dutyType: invite.dutyType,
        assignedZone: invite.assignedZone,
        assignedAt: new Date(),
        revokedAt: null,
      };
      await tx.staffAssignment.upsert({
        where: { staffId_raceId: { staffId: user.id, raceId: invite.raceId } },
        create: { staffId: user.id, raceId: invite.raceId, ...values },
        update: values,
      });
      await tx.staffCheckpointAssignment.deleteMany({
        where: { staffId: user.id, raceId: invite.raceId },
      });
      if (invite.checkpoints.length)
        await tx.staffCheckpointAssignment.createMany({
          data: invite.checkpoints.map((cp) => ({
            staffId: user.id,
            raceId: invite.raceId,
            checkpointId: cp.checkpointId,
          })),
        });
      await tx.staffInvitation.update({
        where: { id: invite.id },
        data: {
          status: 'ACCEPTED',
          acceptedAt: new Date(),
          acceptedByUserId: user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'STAFF_ASSIGNMENT',
          entityId: `${user.id}:${invite.raceId}`,
          action: 'ACCEPT_INVITATION',
          actorUserId: user.id,
          afterData: {
            raceId: invite.raceId,
            role: invite.role,
            grantedRights,
            checkpointIds: invite.checkpoints.map((cp) => cp.checkpointId),
          },
        },
      });
      return {
        message: 'Đã chấp nhận lời mời.',
        maGiai: invite.raceId,
        chucDanh: invite.role === 'TECHNICAL_SPECIALIST' ? 'PTCM' : 'STAFF',
      };
    });
  }
}
