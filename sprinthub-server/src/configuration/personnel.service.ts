import { databaseNow } from '../prisma/database-time.js';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type {
  StaffDutyType,
  StaffRoleTitle,
  SpecialistPermissionCode,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { opaqueToken, tokenHash } from '../auth/token.service.js';
import { findEmail, type Tx } from '../auth/auth.database.js';
import {
  rights,
  type ChangeStaff,
  type PersonnelQuery,
  type SpecialistInput,
  type StaffInput,
} from './dto.js';
import { owner, missing, write } from './scope.js';

const roleName = (v: StaffRoleTitle) =>
  v === 'TECHNICAL_SPECIALIST' ? 'PTCM' : 'STAFF';
const display = (list: SpecialistPermissionCode[]) =>
  Object.entries(rights)
    .filter(([, v]) => list.includes(v))
    .map(([k]) => k);
const inputError = (s: string): never => {
  throw new BadRequestException(s);
};
async function stationScope(
  tx: Tx,
  raceId: string,
  duty: StaffDutyType | null,
  ids: string[],
) {
  if (duty === 'CHECKPOINT_STATION' ? !ids.length : ids.length > 0)
    inputError(
      'Nhân sự trực trạm cần ít nhất một trạm. Quầy kit không nhận trạm.',
    );
  if (
    ids.length !==
    (await tx.checkpoint.count({
      where: { id: { in: ids }, distance: { raceId } },
    }))
  )
    inputError('Trạm phân công phải thuộc đúng giải.');
}
async function audit(
  tx: Tx,
  user: string,
  id: string,
  action: string,
  before: Prisma.InputJsonObject,
  after: Prisma.InputJsonObject,
) {
  await tx.auditLog.create({
    data: {
      actorUserId: user,
      entityType: 'STAFF_ASSIGNMENT',
      entityId: id,
      action,
      beforeData: before,
      afterData: after,
    },
  });
}
@Injectable()
export class PersonnelService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(MailService) private mail: MailService,
  ) {}
  list(user: string, raceId: string, q: PersonnelQuery) {
    return this.db.$transaction(
      async (tx) => {
        const race = await tx.race.findFirst({
          where: { id: raceId, organizerId: user },
          select: { id: true },
        });
        if (!race) return missing();
        const invites = await tx.staffInvitation.findMany({
          where: {
            raceId,
            OR: [
              { status: 'PENDING', expiresAt: { gt: await databaseNow(tx) } },
              { status: 'REVOKED' },
            ],
          },
          include: { checkpoints: true },
          orderBy: { createdAt: 'desc' },
        });
        const members = await tx.staffAssignment.findMany({
          where: { raceId },
          include: {
            raceStaff: {
              include: {
                user: { select: { email: true, fullName: true, phone: true } },
              },
            },
            checkpointAssignments: true,
          },
          orderBy: { assignedAt: 'desc' },
        });
        const rows = [
          ...members.map((a) => ({
            maNhanSu: a.staffId,
            email: a.invitedEmail ?? a.raceStaff.user.email,
            hoTen: a.raceStaff.user.fullName,
            sdt: a.raceStaff.user.phone,
            chucDanh: roleName(a.raceStaff.title),
            status: a.permissionStatus,
            quyenChuyenMon: display(a.grantedRights),
            assignedCheckpointIds: a.checkpointAssignments.map(
              (c) => c.checkpointId,
            ),
            loaiNhiemVu: a.dutyType,
            khuVucTruc: a.assignedZone,
          })),
          ...invites.map((i) => ({
            maNhanSu: i.id,
            email: i.email,
            hoTen: null,
            sdt: null,
            chucDanh: roleName(i.role),
            status: i.status === 'REVOKED' ? 'REVOKED' : 'INVITED',
            quyenChuyenMon: display(i.grantedRights),
            assignedCheckpointIds: i.checkpoints.map((c) => c.checkpointId),
            loaiNhiemVu: i.dutyType,
            khuVucTruc: i.assignedZone,
          })),
        ];
        return {
          items: rows.filter(
            (x) =>
              (!q.chucDanh || x.chucDanh === q.chucDanh) &&
              (!q.status || x.status === q.status),
          ),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  invite(user: string, raceId: string, d: SpecialistInput | StaffInput) {
    return write(this.db, async (tx) => {
      const race = await owner(tx, user, raceId);
      if (race.status === 'CANCELED')
        throw new ConflictException('Giải đã hủy.');
      const specialist = 'quyenChuyenMon' in d;
      const role = specialist ? 'TECHNICAL_SPECIALIST' : 'FIELD_STAFF';
      const userId = await findEmail(tx, d.email);
      if (userId) {
        const account = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: { raceStaff: true },
        });
        if (['LOCKED', 'INACTIVE'].includes(account.accountStatus))
          throw new ConflictException('Tài khoản không hoạt động.');
        if (
          specialist &&
          (await tx.registrationEntry.count({
            where: {
              runnerId: userId,
              distance: { raceId },
              registrationOrder: {
                approvalStatus: { notIn: ['CANCELED', 'REJECTED'] },
              },
            },
          }))
        )
          throw new ConflictException({
            code: 'CONFLICT_OF_INTEREST_PTCM',
            message: 'VĐV đã đăng ký giải này.',
          });
        if (account.raceStaff && account.raceStaff.title !== role)
          throw new ConflictException('Tài khoản đã thuộc loại nhân sự khác.');
        if (
          await tx.staffAssignment.count({
            where: { raceId, staffId: userId, permissionStatus: 'ACTIVE' },
          })
        )
          throw new ConflictException('Nhân sự đã được phân công.');
      }
      const ids = specialist ? [] : (d.assignedCheckpointIds ?? []);
      const dutyType = specialist ? null : d.loaiNhiemVu;
      await stationScope(tx, raceId, dutyType, ids);
      const now = await databaseNow(tx);
      await tx.staffInvitation.updateMany({
        where: {
          raceId,
          email: d.email,
          status: 'PENDING',
          expiresAt: { lte: now },
        },
        data: { status: 'EXPIRED' },
      });
      const token = opaqueToken(),
        grantedRights = specialist
          ? d.quyenChuyenMon.map((k) => rights[k])
          : [];
      const inv = await tx.staffInvitation.create({
        data: {
          raceId,
          email: d.email,
          role,
          dutyType,
          grantedRights,
          assignedZone: specialist ? null : d.khuVucTruc,
          invitedByOrganizerId: user,
          tokenHash: tokenHash(token),
          createdAt: now,
          expiresAt: new Date(now.getTime() + 7 * 86400000),
          checkpoints: {
            create: ids.map((checkpointId) => ({ checkpointId })),
          },
        },
      });
      const result = {
        maNhanSu: inv.id,
        maGiai: raceId,
        email: d.email,
        chucDanh: roleName(role),
        status: 'INVITED',
        quyenChuyenMon: display(grantedRights),
        assignedCheckpointIds: ids,
      };
      await audit(tx, user, inv.id, 'INVITE_STAFF', {}, result);
      await tx.outboxJob.create({
        data: {
          type: 'SEND_NOTIFICATION',
          deduplicationKey: 'invite:' + inv.id,
          payload: this.mail.encrypt(
            { to: d.email, purpose: 'STAFF_INVITE', token },
            inv.id,
          ),
        },
      });
      return result;
    });
  }
  change(user: string, raceId: string, id: string, d?: ChangeStaff) {
    return write(this.db, async (tx) => {
      const race = await owner(tx, user, raceId);
      if (d && race.status === 'CANCELED')
        throw new ConflictException({
          code: 'RACE_CONFIG_LOCKED',
          message: 'Giải đã hủy chỉ cho phép thu hồi phân công.',
        });
      const member = await tx.staffAssignment.findUnique({
        where: { staffId_raceId: { staffId: id, raceId } },
        include: { raceStaff: true, checkpointAssignments: true },
      });
      const invite = member
        ? null
        : await tx.staffInvitation.findFirst({
            where: { id, raceId },
            include: { checkpoints: true },
          });
      if (!member && !invite) return missing();
      const now = await databaseNow(tx);
      if (
        member
          ? member.permissionStatus !== 'ACTIVE'
          : invite!.status !== 'PENDING' || invite!.expiresAt <= now
      )
        throw new ConflictException(
          'Chỉ thay đổi phân công đang hoạt động hoặc lời mời còn hiệu lực.',
        );
      const record = member ?? invite!,
        role = member?.raceStaff.title ?? invite!.role;
      const oldIds = (member?.checkpointAssignments ?? invite!.checkpoints).map(
        (c) => c.checkpointId,
      );
      const before = {
        raceId,
        status: member ? 'ACTIVE' : 'INVITED',
        rights: record.grantedRights,
        stations: oldIds,
        zone: record.assignedZone,
      };
      let after: Prisma.InputJsonObject;
      if (!d) {
        if (member) {
          await tx.staffAssignment.update({
            where: { staffId_raceId: { staffId: id, raceId } },
            data: {
              permissionStatus: 'REVOKED',
              revokedAt: now,
              grantedRights: [],
            },
          });
          await tx.staffCheckpointAssignment.deleteMany({
            where: { staffId: id, raceId },
          });
        } else
          await tx.staffInvitation.update({
            where: { id },
            data: { status: 'REVOKED', revokedAt: now },
          });
        after = { raceId, status: 'REVOKED' };
      } else {
        if (!Object.values(d).some((v) => v !== undefined))
          inputError('Cần ít nhất một trường thay đổi.');
        if (
          role === 'TECHNICAL_SPECIALIST'
            ? d.assignedCheckpointIds !== undefined ||
              d.khuVucTruc !== undefined
            : d.quyenChuyenMon !== undefined
        )
          inputError('Trường cập nhật không phù hợp chức danh.');
        const ids = d.assignedCheckpointIds ?? oldIds;
        if (d.assignedCheckpointIds)
          await stationScope(tx, raceId, record.dutyType, ids);
        const data = {
          grantedRights: d.quyenChuyenMon?.map((k) => rights[k]),
          assignedZone: d.khuVucTruc,
        };
        if (member) {
          await tx.staffAssignment.update({
            where: { staffId_raceId: { staffId: id, raceId } },
            data,
          });
          if (d.assignedCheckpointIds) {
            await tx.staffCheckpointAssignment.deleteMany({
              where: { staffId: id, raceId },
            });
            await tx.staffCheckpointAssignment.createMany({
              data: ids.map((checkpointId) => ({
                raceId,
                staffId: id,
                checkpointId,
              })),
            });
          }
        } else {
          await tx.staffInvitation.update({
            where: { id },
            data: {
              ...data,
              ...(d.assignedCheckpointIds
                ? {
                    checkpoints: {
                      deleteMany: {},
                      create: ids.map((checkpointId) => ({ checkpointId })),
                    },
                  }
                : {}),
            },
          });
        }
        after = {
          ...before,
          rights: data.grantedRights ?? record.grantedRights,
          stations: ids,
          zone: data.assignedZone ?? record.assignedZone,
        };
      }
      await audit(
        tx,
        user,
        id,
        d ? 'UPDATE_STAFF' : 'REVOKE_STAFF',
        before,
        after,
      );
      return { maNhanSu: id, maGiai: raceId, status: after.status };
    });
  }
}
