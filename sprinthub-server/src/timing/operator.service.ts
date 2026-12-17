import {
  requestCancellationRefunds,
  closePendingSettlements,
} from '../registrations/settlement.js';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Tx } from '../auth/auth.database.js';
import { owner } from '../configuration/scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  absent,
  conflict,
  lockDistance,
  once,
  transact,
} from '../registrations/transactions.js';
import { heartbeatView, storedBridgeSequences } from './heartbeat.js';
import { recoverStarts } from './start-recovery.js';
import { editableBoard, recalculate } from './results.js';
import { queueAnnouncement } from '../reporting/notifications.service.js';
import type { AdjustInput, CloseInput, GunInput } from './timing.dto.js';
async function ownedDistance(tx: Tx, user: string, id: string) {
  const d = await tx.raceDistance.findUnique({
    where: { id },
    select: { raceId: true },
  });
  if (!d) return absent();
  await owner(tx, user, d.raceId);
  return lockDistance(tx, id);
}
async function ownedWave(tx: Tx, user: string, id: string) {
  const ref = await tx.startWave.findUnique({
    where: { id },
    select: { distanceId: true },
  });
  if (!ref) return absent();
  const distance = await ownedDistance(tx, user, ref.distanceId);
  const wave = await tx.startWave.findUniqueOrThrow({ where: { id } });
  return { wave, distance };
}
// ownedDistance holds the race row lock until the terminal transition commits.
async function finishRace(
  tx: Tx,
  d: Awaited<ReturnType<typeof ownedDistance>>,
  user: string,
) {
  if (
    await tx.raceDistance.count({
      where: {
        raceId: d.raceId,
        timingCanceledAt: null,
        OR: [
          { timingClosedAt: null },
          { startWaves: { none: { gunStartTime: { not: null } } } },
        ],
      },
    })
  )
    return;
  const held = await tx.raceDistance.count({
    where: {
      raceId: d.raceId,
      timingClosedAt: { not: null },
      startWaves: { some: { gunStartTime: { not: null } } },
    },
  });
  const status = held ? 'COMPLETED' : 'CANCELED';
  await tx.race.update({ where: { id: d.raceId }, data: { status } });
  await tx.auditLog.create({
    data: {
      entityType: 'RACE',
      entityId: d.raceId,
      actorUserId: user,
      action: held ? 'COMPLETE_RACE' : 'CANCEL_RACE_DISTANCES',
      beforeData: { status: d.race.status },
      afterData: { status },
    },
  });
}
@Injectable()
export class OperatorService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  async dashboard(user: string, id: string, maCuLy?: string) {
    const race = await this.db.race.findFirst({
      where: {
        id,
        OR: [
          { organizerId: user },
          {
            staffAssignments: {
              some: {
                staffId: user,
                permissionStatus: 'ACTIVE',
                grantedRights: { has: 'VIEW_PROVISIONAL_RESULTS' },
                raceStaff: { title: 'TECHNICAL_SPECIALIST' },
              },
            },
          },
        ],
      },
      include: {
        distances: {
          where: { id: maCuLy },
          orderBy: { id: 'asc' },
          include: {
            startWaves: { orderBy: { scheduledStartTime: 'asc' } },
            checkpoints: {
              orderBy: { sequenceOrder: 'asc' },
              include: {
                heartbeats: { where: { retiredAt: null } },
                _count: {
                  select: {
                    scans: { where: { passageStatus: { not: 'INVALID' } } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!race || (maCuLy && !race.distances.length)) return absent();
    const stored = await storedBridgeSequences(
      this.db,
      race.distances.flatMap((d) => (d.timingClosedAt ? d.checkpoints : [])),
    );
    const now = new Date();
    return {
      maGiai: id,
      serverTime: now,
      cuLy: race.distances.map((d) => ({
        maCuLy: d.id,
        tenCuLy: d.name,
        closedAt: d.timingClosedAt,
        canceledAt: d.timingCanceledAt,
        waves: d.startWaves.map((w) => ({
          maWave: w.id,
          tenWave: w.name,
          gioDuKien: w.scheduledStartTime,
          gunStartTime: w.gunStartTime,
          status: ['SCHEDULED', 'READY'].includes(w.status)
            ? 'WAITING'
            : w.status === 'COMPLETED'
              ? 'CLOSED'
              : w.status,
        })),
        tram: d.checkpoints.map((p) => {
          const readers = p.heartbeats.map((h) =>
            heartbeatView(
              h,
              now,
              d.timingClosedAt,
              p.bridgeReaderId,
              stored.get(p.id),
            ),
          );
          return {
            maTram: p.id,
            tenTram: p.name,
            batBuoc: p.isMandatory,
            soVDVQuaTram: p._count.scans,
            isReady:
              readers.length > 0 && readers.every((h) => h.isReadyEffective),
            allDataSynced:
              readers.length > 0 && readers.every((h) => h.allDataSynced),
            dauDoc: readers,
          };
        }),
      })),
    };
  }
  gun(user: string, id: string, key: string | undefined, body: GunInput) {
    return transact(this.db, async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${user} FOR UPDATE`;
      const { wave, distance } = await ownedWave(tx, user, id);
      let executed = false;
      const response = await once(
        tx,
        user,
        '/operator/waves/' + id + '/gun-start',
        key,
        body,
        async () => {
          executed = true;
          if (wave.gunStartTime)
            return {
              maWave: id,
              gunStartTime: wave.gunStartTime.toISOString(),
              alreadyStarted: true,
            };
          if (
            distance.timingClosedAt ||
            distance.timingCanceledAt ||
            ![
              'APPROVED',
              'OPEN_REGISTRATION',
              'CLOSED_REGISTRATION',
              'IN_PROGRESS',
            ].includes(distance.race.status) ||
            !['SCHEDULED', 'READY'].includes(wave.status)
          )
            conflict('WAVE_NOT_WAITING', 'Wave chưa thể xuất phát.');
          const required = await tx.checkpoint.findMany({
            where: {
              distanceId: distance.id,
              OR: [
                { isMandatory: true },
                { checkpointType: { in: ['START', 'FINISH'] } },
              ],
            },
            include: { heartbeats: { where: { retiredAt: null } } },
          });
          const now = new Date();
          if (
            !required.some((p) => p.checkpointType === 'START') ||
            !required.some((p) => p.checkpointType === 'FINISH') ||
            required.some(
              (p) =>
                !p.heartbeats.length ||
                p.heartbeats.some(
                  (h) => !heartbeatView(h, now, null, p.bridgeReaderId).isReady,
                ),
            )
          )
            conflict(
              'STATIONS_NOT_READY_FOR_START',
              'Cần START, FINISH và heartbeat sẵn sàng còn hạn tại các trạm bắt buộc.',
            );
          if (
            required.some((p) =>
              p.heartbeats.some(
                (h) =>
                  !heartbeatView(h, now, null, p.bridgeReaderId)
                    .isReadyEffective,
              ),
            )
          )
            conflict(
              'STATION_CLOCK_OUT_OF_SYNC',
              'Cần đủ bốn mốc giờ. Sai số tổng decoder so với máy chủ tối đa 500 ms, đường HTTP tối đa 2 giây.',
            );
          const changed = await tx.startWave.updateMany({
            where: {
              id,
              status: { in: ['SCHEDULED', 'READY'] },
              gunStartTime: null,
            },
            data: { gunStartTime: now, status: 'RUNNING' },
          });
          if (!changed.count)
            conflict('WAVE_NOT_WAITING', 'Wave vừa đổi trạng thái.');
          await tx.race.update({
            where: { id: distance.raceId },
            data: { status: 'IN_PROGRESS' },
          });
          if (distance.race.status !== 'IN_PROGRESS')
            await closePendingSettlements(tx, distance.raceId, user);
          await tx.auditLog.create({
            data: {
              entityType: 'START_WAVE',
              entityId: id,
              action: 'GUN_START',
              actorUserId: user,
              afterData: { gunStartTime: now.toISOString() },
            },
          });
          return {
            maWave: id,
            gunStartTime: now.toISOString(),
            alreadyStarted: false,
          };
        },
        200,
      );
      return executed
        ? response
        : { ...(response as object), alreadyStarted: true };
    });
  }
  adjust(user: string, id: string, d: AdjustInput) {
    return transact(this.db, async (tx) => {
      const { wave, distance } = await ownedWave(tx, user, id);
      await editableBoard(tx, distance.id);
      const next = new Date(d.gunStartTimeMoi);
      if (
        !wave.gunStartTime ||
        next > new Date() ||
        (distance.timingClosedAt && next > distance.timingClosedAt)
      )
        conflict(
          'INVALID_GUN_START',
          'Cần giờ xuất phát thực tế trong thời gian thi đấu.',
        );
      const doiChieuStart = await recoverStarts(
        tx,
        distance.id,
        id,
        wave.gunStartTime,
        next,
        user,
        d.lyDoHieuChinh,
        d.maLuotDocStartDaChon,
      );
      await tx.startWave.update({
        where: { id },
        data: { gunStartTime: next },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'START_WAVE',
          entityId: id,
          action: 'ADJUST_GUN_START',
          actorUserId: user,
          reason: d.lyDoHieuChinh,
          beforeData: { gunStartTime: wave.gunStartTime.toISOString() },
          afterData: { gunStartTime: next.toISOString(), doiChieuStart },
        },
      });
      return {
        maWave: id,
        gunStartTime: next,
        doiChieuStart,
        ...(await recalculate(tx, distance.id)),
      };
    });
  }
  close(user: string, id: string, input: CloseInput = {}) {
    return transact(this.db, async (tx) => {
      const d = await ownedDistance(tx, user, id);
      if (input.action === 'CANCEL_WAVE') {
        const reason = input.lyDoHuy?.trim(),
          waveId = input.maWave;
        if (!reason || !waveId)
          throw new BadRequestException('Cần maWave và lý do hủy wave.');
        const w = await tx.startWave.findFirst({
          where: { id: waveId, distanceId: id },
        });
        if (!w) return absent();
        if (w.status === 'CANCELED' && !w.gunStartTime)
          return { maCuLy: id, maWave: waveId, alreadyCanceled: true };
        if (
          d.timingClosedAt ||
          d.timingCanceledAt ||
          ![
            'APPROVED',
            'OPEN_REGISTRATION',
            'CLOSED_REGISTRATION',
            'IN_PROGRESS',
          ].includes(d.race.status) ||
          w.gunStartTime ||
          !['SCHEDULED', 'READY'].includes(w.status)
        )
          conflict(
            'WAVE_CANNOT_CANCEL',
            'Chỉ được hủy wave còn chờ của cự ly chưa đóng.',
          );
        const orders = await tx.registrationOrder.findMany({
          where: {
            waveId,
            approvalStatus: { notIn: ['REJECTED', 'CANCELED'] },
          },
          select: { id: true, bibNumber: true },
        });
        await tx.startWave.update({
          where: { id: waveId },
          data: { status: 'CANCELED' },
        });
        await tx.auditLog.create({
          data: {
            entityType: 'START_WAVE',
            entityId: waveId,
            actorUserId: user,
            action: 'CANCEL_WAVE',
            reason,
            beforeData: { status: w.status },
            afterData: {
              status: 'CANCELED',
              maCuLy: id,
              affectedRegistrations: orders.map((o) => ({
                maDangKy: o.id,
                soBIB: o.bibNumber,
              })),
            },
          },
        });
        await queueAnnouncement(tx, d.raceId, {
          phamVi: 'BY_WAVE',
          targetIds: [waveId],
          tieuDe: 'Hủy wave ' + w.name,
          noiDung: 'BTC đã hủy wave ' + w.name + '. Lý do: ' + reason,
        });
        if (
          orders.length &&
          (d.currentLeaderboardVersionId || d.race.status === 'IN_PROGRESS')
        )
          await recalculate(
            tx,
            id,
            orders.map((o) => o.id),
          );
        return {
          maCuLy: id,
          maWave: waveId,
          alreadyCanceled: false,
          soDonAnhHuong: orders.length,
        };
      }
      if (input.maWave !== undefined)
        throw new BadRequestException('maWave chỉ dùng với CANCEL_WAVE.');
      if (input.action === 'CANCEL') {
        const reason = input.lyDoHuy?.trim();
        if (!reason) throw new BadRequestException('Cần lý do hủy cự ly.');
        if (d.timingCanceledAt)
          return {
            maCuLy: id,
            canceledAt: d.timingCanceledAt,
            alreadyCanceled: true,
          };
        if (
          d.timingClosedAt ||
          ![
            'APPROVED',
            'OPEN_REGISTRATION',
            'CLOSED_REGISTRATION',
            'IN_PROGRESS',
          ].includes(d.race.status) ||
          (await tx.startWave.count({
            where: { distanceId: id, gunStartTime: { not: null } },
          }))
        )
          conflict(
            'DISTANCE_CANNOT_CANCEL',
            'Chỉ được hủy cự ly chưa xuất phát của giải đã duyệt.',
          );
        const now = new Date();
        await tx.raceDistance.update({
          where: { id },
          data: { timingCanceledAt: now },
        });
        await requestCancellationRefunds(tx, d.raceId, user, reason, id);
        await tx.startWave.updateMany({
          where: { distanceId: id },
          data: { status: 'CANCELED' },
        });
        await tx.auditLog.create({
          data: {
            entityType: 'RACE_DISTANCE',
            entityId: id,
            actorUserId: user,
            action: 'CANCEL_DISTANCE',
            reason,
            afterData: { canceledAt: now.toISOString() },
          },
        });
        await queueAnnouncement(tx, d.raceId, {
          phamVi: 'BY_DISTANCE',
          targetIds: [id],
          tieuDe: 'Hủy cự ly ' + d.name,
          noiDung: 'BTC đã hủy cự ly ' + d.name + '. Lý do: ' + reason,
        });
        await finishRace(tx, d, user);
        return { maCuLy: id, canceledAt: now, alreadyCanceled: false };
      }
      if (input.lyDoHuy)
        throw new BadRequestException('Để hủy cự ly, chọn action CANCEL.');
      if (d.timingCanceledAt) conflict('DISTANCE_CANCELED', 'Cự ly đã hủy.');
      if (d.timingClosedAt)
        return { maCuLy: id, closedAt: d.timingClosedAt, alreadyClosed: true };
      const pendingWaves = await tx.startWave.findMany({
        where: {
          distanceId: id,
          gunStartTime: null,
          status: { in: ['SCHEDULED', 'READY'] },
        },
        select: { id: true, name: true },
        orderBy: [{ scheduledStartTime: 'asc' }, { id: 'asc' }],
      });
      if (pendingWaves.length)
        throw new ConflictException({
          code: 'DISTANCE_HAS_WAITING_WAVES',
          message:
            'Cự ly còn wave chờ. Hãy cho xuất phát hoặc hủy từng wave kèm lý do.',
          pendingWaves: pendingWaves.map((w) => ({
            maWave: w.id,
            tenWave: w.name,
          })),
        });
      if (
        !(await tx.startWave.count({
          where: { distanceId: id, gunStartTime: { not: null } },
        }))
      )
        conflict('DISTANCE_NOT_STARTED', 'Chưa có wave xuất phát.');
      const now = new Date();
      await tx.raceDistance.update({
        where: { id },
        data: { timingClosedAt: now },
      });
      await tx.startWave.updateMany({
        where: { distanceId: id, status: 'RUNNING' },
        data: { status: 'COMPLETED' },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'RACE_DISTANCE',
          entityId: id,
          actorUserId: user,
          action: 'CLOSE_DISTANCE',
          afterData: { closedAt: now.toISOString() },
        },
      });
      await finishRace(tx, d, user);
      return {
        maCuLy: id,
        closedAt: now,
        alreadyClosed: false,
        ...(await recalculate(tx, id)),
      };
    });
  }
}
