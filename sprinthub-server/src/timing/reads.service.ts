import { restoredStartCode } from './start-recovery.js';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Checkpoint, RawChipRead, ScanSyncSource } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { parseString } from 'fast-csv';
import { extname } from 'node:path';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { owner } from '../configuration/scope.js';
import {
  absent,
  conflict,
  lockDistance,
  transact,
} from '../registrations/transactions.js';
import type { Upload } from '../registrations/files.js';
import {
  BufferedRead,
  ReadFields,
  type BackupInput,
  type ImportInput,
} from './timing.dto.js';
import { heartbeatView } from './decoder-health.js';
import {
  clockRisk,
  drift,
  logReview,
  markSharedGatePeer,
} from './timing-reviews.js';
import { gateConflict, lockedBoard, recalculate } from './results.js';
import { requireBridgeReader, staffScope } from './access.js';

type ReadCheckpoint = Pick<
  Checkpoint,
  | 'id'
  | 'distanceId'
  | 'bridgeReaderId'
  | 'debounceWindowSeconds'
  | 'checkpointType'
> & { sharedGate: boolean };
type ChunkChanges = { inserted: boolean; affected: Set<string> };
type Item = {
  maLuotDoc: string | null;
  status: 'ACCEPTED' | 'DUPLICATE' | 'REJECTED' | 'CONFLICT_PAYLOAD';
  code?: string;
  evidenceOnly?: boolean;
  retryable: boolean;
};
const reject = (id: string | null, code: string, retryable = false): Item => ({
  maLuotDoc: id,
  status: 'REJECTED',
  code,
  retryable,
});
async function sameEvent(
  tx: Tx,
  sealed: boolean,
  old: RawChipRead,
  row: ReadFields,
  station: string,
  reader: string,
): Promise<Item> {
  const same =
    old.checkpointId === station &&
    old.readerId === reader &&
    old.chipId === row.maChip &&
    (old.seqNo === null || old.seqNo === row.seqNo) &&
    +old.deviceTimestamp === Date.parse(row.timestampGoc);
  if (
    same &&
    sealed &&
    (await tx.auditLog.findFirst({
      where: {
        action: 'LATE_READ_REQUIRES_CORRECTION',
        afterData: { path: ['maLuotDoc'], equals: row.maLuotDoc },
      },
      select: { id: true },
    }))
  )
    return reject(row.maLuotDoc, lockedBoard);
  return {
    maLuotDoc: row.maLuotDoc,
    status: same ? 'DUPLICATE' : 'CONFLICT_PAYLOAD',
    ...(same && old.evidenceOnly ? { evidenceOnly: true } : {}),
    code: same ? 'ALREADY_RECORDED' : 'CONFLICT_PAYLOAD',
    retryable: false,
  };
}
async function accept(
  tx: Tx,
  p: ReadCheckpoint,
  reader: string,
  row: ReadFields & { gateConflict?: boolean },
  source: ScanSyncSource,
  closed: Date | null,
  sealed: boolean,
  changes: ChunkChanges,
): Promise<Item> {
  const code = row.maLuotDoc,
    where = { scanCode: code },
    at = new Date(row.timestampGoc);
  const old = await tx.rawChipRead.findUnique({ where });
  if (old) return sameEvent(tx, sealed, old, row, p.id, reader);
  const a = await tx.chipAssignment.findUnique({
    where: { chipId: row.maChip },
    include: {
      chip: true,
      registrationOrder: { include: { registrationEntry: true, wave: true } },
    },
  });
  if (!a || a.unassignedAt || a.chip.status !== 'ASSIGNED')
    return reject(code, 'CHIP_NOT_ASSIGNED');
  const o = a.registrationOrder;
  if (
    o.registrationEntry?.distanceId !== p.distanceId ||
    o.wave?.distanceId !== p.distanceId ||
    o.approvalStatus !== 'APPROVED' ||
    o.paymentStatus !== 'PAID'
  )
    return reject(code, 'RUNNER_NOT_ELIGIBLE');
  if (+at > Date.now() + 2000) return reject(code, 'READ_IN_FUTURE');
  const gun = o.wave.gunStartTime;
  const earlyStart =
    gun &&
    at < gun &&
    p.checkpointType === 'START' &&
    p.bridgeReaderId === reader &&
    source !== 'FILE_IMPORT';
  const evidenceOnly = !gun || !!earlyStart;
  if (!gun) {
    // A chip from a waiting or canceled wave was seen while another wave was on course.
    const active = await tx.startWave.findFirst({
      where: { distanceId: p.distanceId, gunStartTime: { lte: at } },
      select: { id: true },
    });
    if (!active) return reject(code, 'WAVE_NOT_RUNNING', !closed);
  } else if (!['COMPLETED', 'RUNNING'].includes(o.wave.status))
    return reject(code, 'WAVE_NOT_RUNNING', !closed);
  if ((closed && at > closed) || (gun && at < gun && !earlyStart))
    return reject(code, 'OUTSIDE_WAVE');
  const data = {
    evidenceOnly,
    scanCode: code,
    chipId: row.maChip,
    checkpointId: p.id,
    readerId: reader,
    deviceTimestamp: at,
    seqNo: row.seqNo,
    syncSource: source,
  };
  const inserted = await tx.rawChipRead.createMany({
    data: [data],
    skipDuplicates: true,
  });
  if (!inserted.count)
    return sameEvent(
      tx,
      sealed,
      await tx.rawChipRead.findUniqueOrThrow({ where }),
      row,
      p.id,
      reader,
    );
  // A newly persisted passing can be debounced or kept as evidence only.
  // A retry of the same scanCode has already returned above.
  changes.inserted = true;
  if (sealed) {
    await tx.auditLog.create({
      data: {
        entityType: 'REGISTRATION_ORDER',
        entityId: o.id,
        action: 'LATE_READ_REQUIRES_CORRECTION',
        afterData: {
          maTram: p.id,
          maLuotDoc: code,
          timestampGoc: at.toISOString(),
        },
      },
    });
    return reject(code, lockedBoard);
  }
  if (earlyStart && gun) {
    // Keep the device timestamp intact. Never manufacture a finish by clamping it to gun time.
    const near = +gun - +at <= 500;
    const reason = near ? 'START_CLOCK_REVIEW' : 'PRESTART_EVIDENCE';
    const beat = await tx.stationHeartbeat.findUnique({
      where: {
        checkpointId_readerId: { checkpointId: p.id, readerId: reader },
      },
    });
    const clock =
      beat && heartbeatView(beat, new Date(), closed, p.bridgeReaderId);
    await tx.auditLog.create({
      data: {
        entityType: 'REGISTRATION_ORDER',
        entityId: o.id,
        action: reason,
        afterData: {
          maLuotDoc: code,
          maTram: p.id,
          original: at.toISOString(),
          gun: gun.toISOString(),
          deltaMs: +at - +gun,
          gateConflict: row.gateConflict === true,
          measuredAt: beat?.receivedAt.toISOString() ?? null,
          offsetMs: clock?.decoderOffsetMs ?? null,
          uncertaintyMs: clock?.decoderUncertaintyMs ?? null,
        },
      },
    });
    if (near) {
      // A later valid passage replaces this provisional observation through the normal debounce path.
      const raw = await tx.rawChipRead.findUniqueOrThrow({ where });
      await tx.checkpointScan.createMany({
        skipDuplicates: true,
        data: [
          {
            chipId: row.maChip,
            checkpointId: p.id,
            rawTimestamp: at,
            scanCode: code,
            syncSource: source,
            selectedRawReadId: raw.id,
            isAbnormal: true,
            passageStatus: 'NEEDS_VERIFICATION',
          },
        ],
      });
      changes.affected.add(o.id);
    }
    return {
      maLuotDoc: code,
      status: 'ACCEPTED',
      evidenceOnly: true,
      code: reason,
      retryable: false,
    };
  }
  if (evidenceOnly) {
    changes.affected.add(o.id);
    return {
      maLuotDoc: code,
      status: 'ACCEPTED',
      evidenceOnly: true,
      code: 'RAW_EVIDENCE_ONLY',
      retryable: false,
    };
  }
  const pair = { chipId: row.maChip, checkpointId: p.id },
    key = { chipId_checkpointId: pair };
  const scan = await tx.checkpointScan.findUnique({ where: key });
  if (
    scan?.verifiedByUserId ||
    (scan &&
      ['MANUALLY_ADDED', 'OVERRIDDEN', 'INVALID'].includes(scan.passageStatus))
  ) {
    // A retry after a lost acknowledgement must carry the same lap semantics.
    await tx.rawChipRead.update({ where, data: { evidenceOnly: true } });
    return {
      maLuotDoc: code,
      status: 'ACCEPTED',
      evidenceOnly: true,
      code: 'RAW_EVIDENCE_ONLY',
      retryable: false,
    };
  }
  // An earlier offline read can replace the selected scan without resolving
  // its conflict with an audited START. The raw ACK must stay evidence-only.
  const startGun = p.checkpointType === 'START' ? gun : null;
  const restored =
    startGun && scan
      ? await restoredStartCode(tx, o.id, p.id, o.wave.id)
      : null;
  const eligible = {
    ...(startGun ? { deviceTimestamp: { gte: startGun } } : {}),
    OR: [
      { evidenceOnly: false },
      ...(restored ? [{ scanCode: restored }] : []),
    ],
  };
  const first = await tx.rawChipRead.findFirstOrThrow({
    where: { ...pair, ...eligible },
    orderBy: [{ deviceTimestamp: 'asc' }, { scanCode: 'asc' }],
  });
  const end = new Date(+first.deviceTimestamp + p.debounceWindowSeconds * 1000);
  const bridge = p.bridgeReaderId === reader && source !== 'FILE_IMPORT';
  const collision =
    bridge &&
    (row.gateConflict ||
      (p.sharedGate &&
        (await markSharedGatePeer(tx, row.maChip, p, reader, at, o.id))));
  const risk =
    gun &&
    first.readerId &&
    first.readerId === p.bridgeReaderId &&
    first.syncSource !== 'FILE_IMPORT'
      ? await clockRisk(tx, p.id, first.readerId, first.deviceTimestamp, gun)
      : null;
  const review =
    scan?.rfidReview ?? (collision ? gateConflict : risk ? drift : null);
  if (review && !scan?.rfidReview)
    await logReview(tx, o.id, p.id, code, review, risk);
  if (collision) changes.affected.add(o.id);
  const abnormal =
    !!review ||
    (await tx.rawChipRead.count({
      where: { ...pair, AND: [eligible, { deviceTimestamp: { gt: end } }] },
    })) > 0;
  await tx.rawChipRead.updateMany({
    where: {
      ...pair,
      evidenceOnly: false,
      id: { not: first.id },
      deviceTimestamp: { ...(startGun ? { gte: startGun } : {}), lte: end },
      isDuplicate: false,
    },
    data: { isDuplicate: true },
  });
  await tx.rawChipRead.updateMany({
    where: {
      ...pair,
      evidenceOnly: false,
      isDuplicate: true,
      OR: [{ id: first.id }, { deviceTimestamp: { gt: end } }],
    },
    data: { isDuplicate: false },
  });
  if (
    !scan ||
    scan.selectedRawReadId !== first.id ||
    scan.rfidReview !== review ||
    scan.isAbnormal !== abnormal
  ) {
    const selected = {
      rawTimestamp: first.deviceTimestamp,
      scanCode: first.scanCode,
      syncSource: first.syncSource,
      selectedRawReadId: first.id,
      rfidReview: review,
      isAbnormal: abnormal,
      passageStatus: abnormal
        ? ('NEEDS_VERIFICATION' as const)
        : ('VALID' as const),
    };
    await tx.checkpointScan.upsert({
      where: key,
      create: { ...pair, ...selected },
      update: selected,
    });
    changes.affected.add(o.id);
  }
  const bounced = code !== first.scanCode && at <= end;
  return {
    maLuotDoc: code,
    status: bounced ? 'DUPLICATE' : 'ACCEPTED',
    code: bounced
      ? 'DEBOUNCED'
      : (review ?? (abnormal ? 'MULTIPLE_PASSAGES' : undefined)),
    retryable: false,
  };
}
export async function parseBackup(f?: Upload): Promise<unknown[]> {
  if (!f) throw new BadRequestException('Thiếu fileLuotDoc.');
  const body = f.buffer.toString('utf8').replace(/^\uFEFF/, '');
  try {
    let rows: unknown[];
    switch (extname(f.originalname).toLowerCase()) {
      case '.json':
        rows = JSON.parse(body);
        break;
      case '.csv':
        rows = await new Promise<Record<string, unknown>[]>(
          (resolve, rejectFile) => {
            const rows: Record<string, unknown>[] = [];
            parseString(body, {
              headers: true,
              ignoreEmpty: true,
              trim: true,
              maxRows: 501,
            })
              .on('error', rejectFile)
              .on('data', (r: Record<string, string>) => {
                rows.push({
                  ...r,
                  seqNo: /^\d+$/.test(r.seqNo ?? '')
                    ? Number(r.seqNo)
                    : r.seqNo,
                });
              })
              .on('end', () => resolve(rows));
          },
        );
        break;
      default:
        throw Error();
    }
    if (!Array.isArray(rows) || !rows.length || rows.length > 500)
      throw Error();
    return rows;
  } catch {
    throw new BadRequestException(
      'Cần CSV có tiêu đề hoặc JSON dạng mảng gồm 1–500 lượt đọc.',
    );
  }
}
@Injectable()
export class ReadsService {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  async ingest(
    id: string,
    reader: string,
    rows: unknown[],
    source: ScanSyncSource,
    imported?: { user: string; reason: string },
  ) {
    const items: Item[] = [];
    // Bound the transactional lock duration on the distance during offline recovery.
    for (let offset = 0; offset < rows.length; offset += 20) {
      const chunk = rows.slice(offset, offset + 20);
      items.push(
        ...(await this.ingestChunk(id, reader, chunk, source, imported)),
      );
    }
    return { maTram: id, items };
  }
  private ingestChunk(
    id: string,
    reader: string,
    rows: unknown[],
    source: ScanSyncSource,
    imported?: { user: string; reason: string },
  ) {
    return transact(this.db, async (tx) => {
      const ref = await tx.checkpoint.findUnique({
        where: { id },
        select: { distanceId: true, distance: { select: { raceId: true } } },
      });
      if (!ref) return absent();
      if (imported) await owner(tx, imported.user, ref.distance.raceId);
      const distance = await lockDistance(tx, ref.distanceId);
      // Lock in the same order as heartbeat. A reader cannot be reassigned
      // between validation and persistence of this chunk.
      const [p] = await tx.$queryRaw<ReadCheckpoint[]>`
        SELECT id, distance_id AS "distanceId", checkpoint_type::text AS "checkpointType", bridge_reader_id AS "bridgeReaderId",
               debounce_window_seconds AS "debounceWindowSeconds",
               EXISTS (SELECT 1 FROM checkpoints other
                 WHERE other.distance_id=cp.distance_id AND other.id<>cp.id
                   AND other.bridge_reader_id=cp.bridge_reader_id) AS "sharedGate"
        FROM checkpoints cp WHERE id = ${id} AND distance_id = ${distance.id} FOR SHARE`;
      if (!p) return absent();
      if (!imported) {
        requireBridgeReader(p.bridgeReaderId, reader);
        if (
          await tx.stationHeartbeat.count({
            where: {
              checkpointId: id,
              readerId: reader,
              retiredAt: { not: null },
            },
          })
        )
          conflict('READER_RETIRED', 'Đầu đọc đã ngừng sử dụng.');
      }
      const board = await tx.leaderboardVersion.findFirst({
        where: { distanceId: distance.id },
        orderBy: { versionNumber: 'desc' },
        select: { status: true },
      });
      const sealed = board?.status === 'FINAL' || board?.status === 'PUBLISHED';
      const changes: ChunkChanges = { inserted: false, affected: new Set() };
      const items: Item[] = [];
      for (const raw of rows) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          items.push(reject(null, 'INVALID_READ'));
          continue;
        }
        const input =
          source === 'RFID_READER_OFFLINE_SYNC'
            ? plainToInstance(BufferedRead, raw)
            : plainToInstance(ReadFields, raw);
        if (
          validateSync(input, { whitelist: true, forbidNonWhitelisted: true })
            .length
        ) {
          items.push(
            reject(
              typeof input.maLuotDoc === 'string' ? input.maLuotDoc : null,
              'INVALID_READ',
            ),
          );
          continue;
        }
        items.push(
          await accept(
            tx,
            p,
            reader,
            input,
            source,
            distance.timingClosedAt,
            sealed,
            changes,
          ),
        );
      }
      if (
        changes.inserted &&
        !imported &&
        distance.timingClosedAt &&
        p.bridgeReaderId !== null
      ) {
        await tx.stationHeartbeat.updateMany({
          where: {
            checkpointId: id,
            readerId: reader,
            reconciledForCloseAt: { not: null },
          },
          data: { reconciledForCloseAt: null },
        });
      }
      if (changes.affected.size)
        await recalculate(tx, distance.id, [...changes.affected]);
      if (imported)
        await tx.auditLog.create({
          data: {
            entityType: 'CHECKPOINT',
            entityId: id,
            action: 'IMPORT_BACKUP_FILE',
            actorUserId: imported.user,
            reason: imported.reason,
            afterData: {
              reader,
              items: items.map((i) => ({
                maLuotDoc: i.maLuotDoc,
                status: i.status,
                code: i.code ?? null,
              })),
            },
          },
        });
      return items;
    });
  }
  async importFile(user: string, d: ImportInput, file?: Upload) {
    return this.ingest(
      d.maTram,
      d.maDauDoc,
      await parseBackup(file),
      'FILE_IMPORT',
      { user, reason: d.lyDoImport },
    );
  }
  note(user: string, d: BackupInput) {
    return transact(this.db, async (tx) => {
      await staffScope(tx, user, d.maTram, true);
      const note = await tx.auditLog.create({
        data: {
          actorUserId: user,
          entityType: 'CHECKPOINT',
          entityId: d.maTram,
          action: 'STATION_BACKUP_NOTE',
          reason: d.ghiChu,
          afterData: {
            soBibQuanSat: d.soBibQuanSat,
            thoiDiemQuanSat: new Date(d.thoiDiemQuanSat).toISOString(),
            loaiGhiChu: d.loaiGhiChu,
          },
        },
      });
      return {
        maBienBan: note.id,
        maTram: d.maTram,
        createdAt: note.createdAt,
      };
    });
  }
}
