import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type {
  AgeGroup,
  Checkpoint,
  RaceDistance,
  StartWave,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Tx } from '../auth/auth.database.js';
import { missing, owner, write } from './scope.js';
import type {
  AgeInput,
  DistanceInput,
  RouteStation,
  StationInput,
  WaveInput,
  WaveUpdate,
} from './dto.js';
import { cutoffMinutes } from './checkpoint.js';
import { queueAnnouncement } from '../reporting/notifications.service.js';
import { routeFile } from './gpx.js';

function invalid(message: string): never {
  throw new BadRequestException(message);
}
function conflict(message: string): never {
  throw new ConflictException(message);
}
const distanceData = (v: DistanceInput) => ({
  name: v.tenCuLy.trim(),
  shirtChangeDeadline:
    v.hanDoiCoAo == null ? v.hanDoiCoAo : new Date(v.hanDoiCoAo),
  distanceKm: v.chieuDaiKm,
  entryFee: v.lePhi,
  capacity: v.sucChua,
  minAge: v.tuoiToiThieu,
  bibPrefix: v.tienToBib,
  bibStart: v.bibTu,
  bibEnd: v.bibDen,
});
function distanceView(d: RaceDistance) {
  return {
    maCuLy: d.id,
    maGiai: d.raceId,
    tenCuLy: d.name,
    hanDoiCoAo: d.shirtChangeDeadline,
    chieuDaiKm: d.distanceKm,
    lePhi: d.entryFee,
    sucChua: d.capacity,
    tuoiToiThieu: d.minAge,
    tienToBib: d.bibPrefix,
    bibTu: d.bibStart,
    bibDen: d.bibEnd,
  };
}
async function distance(tx: Tx, user: string, id: string, locked = true) {
  const d = await tx.raceDistance.findUnique({ where: { id } });
  if (!d) return missing();
  await owner(tx, user, d.raceId, locked);
  if (locked && d.timingCanceledAt) conflict('Cự ly đã hủy.');
  return d;
}
const ageView = (a: AgeGroup) => ({
  maNhomTuoi: a.id,
  tenNhom: a.label,
  gioiTinhPhanHang: a.genderCategory,
  tuoiMin: a.minAge,
  tuoiMax: a.maxAge,
});
function ranges(
  rows: ReturnType<typeof ageView>[] | AgeInput[],
  min: number | null,
) {
  const fail = () => {
    throw new BadRequestException({
      code: 'AGE_GROUP_OVERLAP_OR_GAP',
      message: 'Khoảng tuổi phải hợp lệ và liên tục theo giới tính phân hạng.',
    });
  };
  for (const gender of new Set(rows.map((r) => r.gioiTinhPhanHang))) {
    const group = rows
      .filter(
        (r) => r.gioiTinhPhanHang === gender || r.gioiTinhPhanHang === null,
      )
      .sort((a, b) => a.tuoiMin - b.tuoiMin);
    if (min !== null && group[0].tuoiMin !== min) fail();
    group.forEach((a, i) => {
      if (
        a.tuoiMax < a.tuoiMin ||
        (i > 0 && a.tuoiMin !== group[i - 1].tuoiMax + 1)
      )
        fail();
    });
  }
}
function validIds(
  submitted: (string | undefined)[],
  existing: { id: string }[],
) {
  const ids = submitted.filter((x): x is string => x !== undefined);
  if (
    new Set(ids).size !== ids.length ||
    ids.some((id) => !existing.some((row) => row.id === id))
  )
    invalid('Mã lặp hoặc không thuộc cự ly này.');
  return ids;
}
const pointData = (p: StationInput) => ({
  name: p.tenTram.trim(),
  sequenceOrder: p.thuTuTram,
  checkpointType: p.loaiTram,
  cumulativeDistanceKm: p.khoangCachCongDonKm,
  cutoffDurationSeconds: p.gioiHanCotPhut * 60,
  latitude: p.viDo,
  longitude: p.kinhDo,
  debounceWindowSeconds: p.debounceWindowSeconds ?? 10,
});
function stationView(p: Checkpoint) {
  return {
    maTram: p.id,
    tenTram: p.name,
    thuTuTram: p.sequenceOrder,
    loaiTram: p.checkpointType,
    khoangCachCongDonKm: p.cumulativeDistanceKm.toNumber(),
    gioiHanCotPhut: cutoffMinutes(p.cutoffDurationSeconds),
    viDo: p.latitude,
    kinhDo: p.longitude,
    debounceWindowSeconds: p.debounceWindowSeconds,
  };
}
const geometry = (p: Checkpoint) => ({
  thuTuTram: p.sequenceOrder,
  loaiTram: p.checkpointType,
  khoangCachCongDonKm: p.cumulativeDistanceKm.toNumber(),
});
function route(
  rows: Pick<StationInput, 'thuTuTram' | 'loaiTram' | 'khoangCachCongDonKm'>[],
  km: number,
) {
  const sorted = [...rows].sort((a, b) => a.thuTuTram - b.thuTuTram);
  if (
    sorted.length < 2 ||
    sorted.some(
      (p, i) =>
        p.loaiTram !==
          (i === 0 ? 'START' : i === sorted.length - 1 ? 'FINISH' : 'CP') ||
        (i === 0 && p.khoangCachCongDonKm !== 0) ||
        (i === sorted.length - 1 && p.khoangCachCongDonKm !== km) ||
        (i > 0 &&
          (p.thuTuTram === sorted[i - 1].thuTuTram ||
            p.khoangCachCongDonKm <= sorted[i - 1].khoangCachCongDonKm)),
    )
  )
    invalid(
      'Tuyến cần START ở km 0, các trạm tăng dần và FINISH ở cuối cự ly.',
    );
}
async function removable(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  const where = { checkpointId: { in: ids } };
  if (
    (await tx.rawChipRead.count({ where })) ||
    (await tx.checkpointScan.count({ where })) ||
    (await tx.staffCheckpointAssignment.count({ where })) ||
    (await tx.staffInvitationCheckpoint.count({ where }))
  )
    conflict('Trạm đã có lượt đọc, phân công hoặc lời mời.');
}
async function checkWaveSchedule(
  tx: Tx,
  distanceId: string,
  at: Date,
  except?: string,
) {
  if (
    await tx.startWave.count({
      where: {
        distanceId,
        scheduledStartTime: at,
        id: except ? { not: except } : undefined,
      },
    })
  )
    conflict('Trùng lịch wave trong cự ly.');
}
function waveView(w: StartWave) {
  return {
    maWave: w.id,
    maCuLy: w.distanceId,
    tenWave: w.name,
    gioDuKien: w.scheduledStartTime,
    trangThaiWave:
      w.status === 'SCHEDULED'
        ? 'WAITING'
        : w.status === 'COMPLETED'
          ? 'CLOSED'
          : w.status,
  };
}
@Injectable()
export class CourseService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  createDistance(user: string, id: string, input: DistanceInput) {
    return write(this.db, async (tx) => {
      await owner(tx, user, id, true);
      if ((input.bibTu ?? 1) > (input.bibDen ?? 99999))
        invalid('Dải BIB không hợp lệ.');
      return distanceView(
        await tx.raceDistance.create({
          data: { raceId: id, ...distanceData(input) },
        }),
      );
    });
  }
  editDistance(user: string, id: string, input: DistanceInput) {
    return write(this.db, async (tx) => {
      const d = await distance(tx, user, id);
      const used = await tx.registrationEntry.count({
        where: {
          distanceId: id,
          registrationOrder: {
            OR: [
              { reservationStatus: { in: ['CONFIRMED', 'LEGACY_UNVERIFIED'] } },
              {
                reservationStatus: 'HELD',
                paymentExpiresAt: { gt: new Date() },
              },
            ],
          },
        },
      });
      if ((input.bibTu ?? d.bibStart) > (input.bibDen ?? d.bibEnd))
        invalid('Dải BIB không hợp lệ.');
      if (input.sucChua < used)
        conflict('Sức chứa nhỏ hơn số chỗ đang sử dụng.');
      if (input.tuoiToiThieu !== d.minAge)
        ranges(
          (await tx.ageGroup.findMany({ where: { distanceId: id } })).map(
            ageView,
          ),
          input.tuoiToiThieu,
        );
      if (d.distanceKm.toNumber() !== input.chieuDaiKm) {
        const points = await tx.checkpoint.findMany({
          where: { distanceId: id },
        });
        const finish = points.find((p) => p.checkpointType === 'FINISH');
        if (finish) {
          route(
            points.map((p) => ({
              ...geometry(p),
              khoangCachCongDonKm:
                p.id === finish.id
                  ? input.chieuDaiKm
                  : p.cumulativeDistanceKm.toNumber(),
            })),
            input.chieuDaiKm,
          );
          await tx.checkpoint.update({
            where: { id: finish.id },
            data: { cumulativeDistanceKm: input.chieuDaiKm },
          });
        }
      }
      return distanceView(
        await tx.raceDistance.update({
          where: { id },
          data: distanceData(input),
        }),
      );
    });
  }
  deleteDistance(user: string, id: string) {
    return write(this.db, async (tx) => {
      await distance(tx, user, id);
      if (await tx.registrationEntry.count({ where: { distanceId: id } }))
        conflict('Cự ly đã có đăng ký.');
      const points = await tx.checkpoint.findMany({
        where: { distanceId: id },
        select: { id: true },
      });
      await removable(
        tx,
        points.map((x) => x.id),
      );
      await tx.checkpoint.deleteMany({ where: { distanceId: id } });
      await tx.startWave.deleteMany({ where: { distanceId: id } });
      await tx.raceDistance.delete({ where: { id } });
      return { maCuLy: id };
    });
  }
  ages(user: string, id: string, rows: AgeInput[]) {
    return write(this.db, async (tx) => {
      const d = await distance(tx, user, id);
      ranges(rows, d.minAge);
      const old = await tx.ageGroup.findMany({ where: { distanceId: id } }),
        ids = validIds(
          rows.map((x) => x.maNhomTuoi),
          old,
        );
      await tx.ageGroup.deleteMany({
        where: { distanceId: id, id: { notIn: ids } },
      });
      // Move retained ranges out of the way of the immediate overlap trigger during swaps.
      const top = Math.max(
        ...rows.map((x) => x.tuoiMax),
        ...old.map((x) => x.maxAge),
      );
      if (ids.length && top + ids.length >= 2147483647)
        invalid('Khoảng tuổi vượt miền cho phép khi thay thế.');
      for (const [i, key] of ids.entries())
        await tx.ageGroup.update({
          where: { id: key },
          data: { minAge: top + i + 1, maxAge: top + i + 1 },
        });
      const result = [];
      for (const a of rows) {
        const data = {
          label: a.tenNhom.trim(),
          genderCategory: a.gioiTinhPhanHang,
          minAge: a.tuoiMin,
          maxAge: a.tuoiMax,
        };
        const changed = old.find((x) => x.id === a.maNhomTuoi);
        if (
          changed &&
          changed.genderCategory !== data.genderCategory &&
          ((await tx.registrationOrder.count({
            where: { ageGroupIdSnapshot: changed.id },
          })) ||
            (await tx.athleteResult.count({
              where: { ageGroupIdSnapshot: changed.id },
            })))
        )
          conflict('Nhóm đã được dùng để phân hạng.');
        result.push(
          ageView(
            a.maNhomTuoi
              ? await tx.ageGroup.update({ where: { id: a.maNhomTuoi }, data })
              : await tx.ageGroup.create({ data: { distanceId: id, ...data } }),
          ),
        );
      }
      return { ageGroups: result };
    });
  }
  deleteAge(user: string, id: string) {
    return write(this.db, async (tx) => {
      const a = await tx.ageGroup.findUnique({ where: { id } });
      if (!a) return missing();
      const d = await distance(tx, user, a.distanceId);
      ranges(
        (
          await tx.ageGroup.findMany({
            where: { distanceId: d.id, id: { not: id } },
          })
        ).map(ageView),
        d.minAge,
      );
      await tx.ageGroup.delete({ where: { id } });
      return { maNhomTuoi: id };
    });
  }
  stations(
    user: string,
    id: string,
    rows: RouteStation[],
    file?: { originalname: string; buffer: Buffer },
  ) {
    return write(this.db, async (tx) => {
      const d = await distance(tx, user, id);
      route(rows, d.distanceKm.toNumber());
      const gpxFileUrl = routeFile(file);
      const old = await tx.checkpoint.findMany({ where: { distanceId: id } }),
        ids = validIds(
          rows.map((p) => p.maTram),
          old,
        );
      const dropped = old.filter((p) => !ids.includes(p.id));
      if (dropped.some((p) => p.isMandatory && p.checkpointType !== 'CP'))
        conflict('Giữ maTram của START/FINISH hiện có.');
      await removable(
        tx,
        dropped.map((p) => p.id),
      );
      await tx.checkpoint.deleteMany({
        where: { distanceId: id, id: { notIn: ids } },
      });
      const top = Math.max(
        ...old.map((p) => p.sequenceOrder),
        ...rows.map((p) => p.thuTuTram),
      );
      if (top + ids.length > 2147483647) invalid('Thứ tự trạm vượt giới hạn.');
      for (const [i, key] of ids.entries())
        await tx.checkpoint.update({
          where: { id: key },
          data: { sequenceOrder: top + i + 1 },
        });
      const checkpoints = [];
      for (const p of rows) {
        const prior = old.find((x) => x.id === p.maTram);
        if (
          prior &&
          prior.checkpointType !== 'CP' &&
          prior.isMandatory &&
          prior.checkpointType !== p.loaiTram
        )
          conflict('Không đổi loại trạm đầu/cuối bắt buộc.');
        const data = pointData(p);
        const row = p.maTram
          ? await tx.checkpoint.update({ where: { id: p.maTram }, data })
          : await tx.checkpoint.create({ data: { distanceId: id, ...data } });
        checkpoints.push(stationView(row));
      }
      await tx.raceDistance.update({ where: { id }, data: { gpxFileUrl } });
      return { maCuLy: id, checkpoints };
    });
  }
  editStation(user: string, id: string, p: StationInput) {
    return write(this.db, async (tx) => {
      const c = await tx.checkpoint.findUnique({ where: { id } });
      if (!c) return missing();
      const d = await distance(tx, user, c.distanceId);
      const others = await tx.checkpoint.findMany({
        where: { distanceId: d.id, id: { not: id } },
      });
      route([...others.map(geometry), p], d.distanceKm.toNumber());
      return stationView(
        await tx.checkpoint.update({ where: { id }, data: pointData(p) }),
      );
    });
  }
  deleteStation(user: string, id: string) {
    return write(this.db, async (tx) => {
      const c = await tx.checkpoint.findUnique({ where: { id } });
      if (!c) return missing();
      await distance(tx, user, c.distanceId);
      if (c.isMandatory && c.checkpointType !== 'CP')
        conflict('Không xóa trạm START/FINISH bắt buộc.');
      await removable(tx, [id]);
      await tx.checkpoint.delete({ where: { id } });
      return { maTram: id };
    });
  }
  wave(user: string, id: string, input: WaveInput) {
    return write(this.db, async (tx) => {
      await distance(tx, user, id);
      const at = new Date(input.gioDuKien);
      await checkWaveSchedule(tx, id, at);
      return waveView(
        await tx.startWave.create({
          data: {
            distanceId: id,
            scheduledStartTime: at,
            name: input.tenWave.trim(),
          },
        }),
      );
    });
  }
  editWave(user: string, id: string, input: WaveUpdate) {
    return write(this.db, async (tx) => {
      const ref = await tx.startWave.findUnique({
        where: { id },
        select: { distance: { select: { raceId: true } } },
      });
      if (!ref) return missing();
      const race = await owner(tx, user, ref.distance.raceId);
      const w = await tx.startWave.findUniqueOrThrow({
        where: { id },
        include: {
          distance: {
            select: { timingCanceledAt: true, timingClosedAt: true },
          },
        },
      });
      const running = race.status === 'IN_PROGRESS';
      const name = input.tenWave?.trim() ?? w.name;
      if (
        ['COMPLETED', 'CANCELED'].includes(race.status) ||
        w.distance.timingCanceledAt ||
        w.distance.timingClosedAt ||
        w.gunStartTime ||
        !['SCHEDULED', 'READY'].includes(w.status) ||
        (running && name !== w.name)
      ) {
        throw new ConflictException({
          code: 'RACE_CONFIG_LOCKED',
          message: 'Chỉ được dời lịch dự kiến của wave đang chờ.',
        });
      }
      const at = new Date(input.gioDuKien);
      if (at.getTime() === w.scheduledStartTime?.getTime() && name === w.name)
        return waveView(w);
      const reason = input.lyDo?.trim();
      if (running && !reason)
        invalid('Cần lý do dời lịch khi giải đang diễn ra.');
      await checkWaveSchedule(tx, w.distanceId, at, id);
      const updated = await tx.startWave.update({
        where: { id },
        data: { name, scheduledStartTime: at },
      });
      if (running) {
        await tx.auditLog.create({
          data: {
            entityType: 'START_WAVE',
            entityId: id,
            action: 'RESCHEDULE_WAVE',
            actorUserId: user,
            reason,
            beforeData: {
              gioDuKien: w.scheduledStartTime?.toISOString() ?? null,
            },
            afterData: { gioDuKien: at.toISOString() },
          },
        });
        const local = at.toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour12: false,
        });
        await queueAnnouncement(tx, ref.distance.raceId, {
          phamVi: 'BY_WAVE',
          targetIds: [id],
          tieuDe: 'Thay đổi giờ xuất phát dự kiến',
          noiDung:
            'Wave ' +
            (name ?? id) +
            ' dự kiến xuất phát lúc ' +
            local +
            ' (giờ Việt Nam). Lý do: ' +
            reason,
        });
      }
      return waveView(updated);
    });
  }
  deleteWave(user: string, id: string) {
    return write(this.db, async (tx) => {
      const w = await tx.startWave.findUnique({ where: { id } });
      if (!w) return missing();
      await distance(tx, user, w.distanceId);
      const removed = await tx.startWave.deleteMany({
        where: {
          id,
          gunStartTime: null,
          status: { in: ['SCHEDULED', 'READY'] },
          registrationOrders: { none: {} },
        },
      });
      if (!removed.count)
        conflict('Không thể xóa wave đã hủy, đã xuất phát hoặc đang có VĐV.');
      return { maWave: id };
    });
  }
}
