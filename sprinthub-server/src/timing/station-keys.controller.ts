import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { randomBytes } from 'node:crypto';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Tx } from '../auth/auth.database.js';
import {
  absent,
  conflict,
  hash,
  transact,
} from '../registrations/transactions.js';
import { staffScope } from './access.js';
import { ForbiddenException } from '@nestjs/common';

export class StationKeyInput {
  @ApiPropertyOptional({
    description:
      'Lý do. Bắt buộc khi thay khóa đang dùng hoặc thu hồi khóa, để ghi nhật ký.',
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  lyDo?: string;
}

async function ownStation(tx: Tx, user: string, id: string) {
  const [station] = await tx.$queryRaw<
    { organizer_id: string; bridge_reader_id: string | null }[]
  >`SELECT r.organizer_id, p.bridge_reader_id FROM checkpoints p JOIN race_distances d ON d.id=p.distance_id JOIN races r ON r.id=d.race_id WHERE p.id=${id} FOR UPDATE OF p`;
  if (!station) return absent();
  if (station.organizer_id !== user)
    throw new ForbiddenException(
      'Chỉ Ban tổ chức của giải được quản lý khóa trạm.',
    );
  return station;
}

// N1 và N2 trong danh sách API còn thiếu: cấp khóa trạm RFID từ giao diện,
// và màn tóm tắt cho nhân viên trực trạm.
@ApiTags('Điều hành & RFID')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller()
export class StationKeysController {
  constructor(@Inject(PrismaService) private db: PrismaService) {}

  @Get('organizer/stations/:maTram/credential')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Trạng thái khóa của trạm.',
    schema: {
      type: 'object',
      properties: {
        maTram: { type: 'string' },
        coKhoa: { type: 'boolean' },
        daThuHoi: { type: 'boolean' },
        thuHoiLuc: { type: 'string', nullable: true },
        capNhatLuc: { type: 'string', nullable: true },
        maBridge: { type: 'string', nullable: true },
      },
    },
  })
  @ApiOperation({
    summary: 'API-92 · Trạng thái khóa trạm RFID',
    description:
      'Cho biết trạm đã có khóa, đã bị thu hồi chưa và mã hộp bridge.',
  })
  status(@Req() r: AuthRequest, @Param('maTram') id: string) {
    return transact(this.db, async (tx) => {
      const station = await ownStation(tx, r.auth.userId, id);
      const credential = await tx.stationCredential.findUnique({
        where: { checkpointId: id },
      });
      const last = await tx.auditLog.findFirst({
        where: {
          entityType: 'CHECKPOINT',
          entityId: id,
          action: {
            in: [
              'CREATE_STATION_KEY',
              'ROTATE_STATION_KEY',
              'REVOKE_STATION_KEY',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { action: true, createdAt: true },
      });
      return {
        maTram: id,
        coKhoa: !!credential && !credential.revokedAt,
        daThuHoi: !!credential?.revokedAt,
        thuHoiLuc: credential?.revokedAt ?? null,
        capNhatLuc: last?.createdAt ?? null,
        maBridge: station.bridge_reader_id,
      };
    });
  }

  @Post('organizer/stations/:maTram/credential')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({
    description: 'Khóa mới, chỉ trả một lần.',
    schema: {
      type: 'object',
      properties: {
        maTram: { type: 'string' },
        khoaTram: { type: 'string' },
        thayKhoaCu: { type: 'boolean' },
      },
    },
  })
  @HttpCode(201)
  @ApiOperation({
    summary: 'API-93 · Cấp hoặc thay khóa trạm RFID',
    description:
      'Trả X-Station-Api-Key một lần duy nhất. Nếu trạm đã có khóa đang dùng, khóa cũ hết hiệu lực ngay và cần lyDo.',
  })
  issue(
    @Req() r: AuthRequest,
    @Param('maTram') id: string,
    @Body() d: StationKeyInput,
  ) {
    const key = randomBytes(32).toString('base64url');
    return transact(this.db, async (tx) => {
      await ownStation(tx, r.auth.userId, id);
      const old = await tx.stationCredential.findUnique({
        where: { checkpointId: id },
      });
      if (old && !old.revokedAt && !d.lyDo?.trim())
        throw new BadRequestException({
          code: 'REASON_REQUIRED',
          message: 'Trạm đang có khóa. Nhập lý do để thay khóa.',
        });
      if (old)
        await tx.stationCredential.update({
          where: { checkpointId: id },
          data: { keyHash: hash(key), revokedAt: null },
        });
      else
        await tx.stationCredential.create({
          data: { checkpointId: id, keyHash: hash(key) },
        });
      await tx.auditLog.create({
        data: {
          entityType: 'CHECKPOINT',
          entityId: id,
          actorUserId: r.auth.userId,
          action: old ? 'ROTATE_STATION_KEY' : 'CREATE_STATION_KEY',
          reason: d.lyDo?.trim() || null,
          afterData: { checkpointId: id },
        },
      });
      return { maTram: id, khoaTram: key, thayKhoaCu: !!old };
    });
  }

  @Delete('organizer/stations/:maTram/credential')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Khóa đã thu hồi.',
    schema: {
      type: 'object',
      properties: { maTram: { type: 'string' }, daThuHoi: { type: 'boolean' } },
    },
  })
  @HttpCode(200)
  @ApiOperation({
    summary: 'API-94 · Thu hồi khóa trạm RFID',
    description: 'Khóa hết hiệu lực ngay, trạm báo chưa sẵn sàng. Cần lyDo.',
  })
  revoke(
    @Req() r: AuthRequest,
    @Param('maTram') id: string,
    @Body() d: StationKeyInput,
  ) {
    if (!d.lyDo?.trim())
      throw new BadRequestException({
        code: 'REASON_REQUIRED',
        message: 'Cần lý do thu hồi khóa.',
      });
    return transact(this.db, async (tx) => {
      await ownStation(tx, r.auth.userId, id);
      const old = await tx.stationCredential.findUnique({
        where: { checkpointId: id },
      });
      if (!old || old.revokedAt)
        conflict('STATION_KEY_NOT_ACTIVE', 'Trạm không có khóa đang dùng.');
      await tx.stationCredential.update({
        where: { checkpointId: id },
        data: { revokedAt: new Date() },
      });
      await tx.stationHeartbeat.updateMany({
        where: { checkpointId: id, retiredAt: null },
        data: { isReady: false },
      });
      await tx.auditLog.create({
        data: {
          entityType: 'CHECKPOINT',
          entityId: id,
          actorUserId: r.auth.userId,
          action: 'REVOKE_STATION_KEY',
          reason: d.lyDo!.trim(),
          afterData: { revoked: true },
        },
      });
      return { maTram: id, daThuHoi: true };
    });
  }

  @Get('staff/stations/:maTram/summary')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Tóm tắt trạm.',
    schema: {
      type: 'object',
      properties: {
        maTram: { type: 'string' },
        tenTram: { type: 'string', nullable: true },
        soDaQua: { type: 'integer' },
        tongVDV: { type: 'integer' },
        luotDocChipLa: { type: 'integer' },
        luotDocGanNhat: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              maChip: { type: 'string' },
              soBIB: { type: 'string', nullable: true },
              thoiDiem: { type: 'string' },
            },
          },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'API-95 · Tóm tắt trạm cho nhân viên trực',
    description:
      'Số VĐV đã qua trạm trên tổng số đơn đã duyệt của cự ly, 20 lượt đọc gần nhất kèm BIB, và số lượt đọc chip chưa gán. Nhân viên được phân công trạm hoặc BTC.',
  })
  summary(@Req() r: AuthRequest, @Param('maTram') id: string) {
    return transact(this.db, async (tx) => {
      await staffScope(tx, r.auth.userId, id, true);
      const p = await tx.checkpoint.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          name: true,
          checkpointType: true,
          sequenceOrder: true,
          distanceId: true,
          distance: { select: { name: true } },
        },
      });
      const [passed, total, unknown, reads] = await Promise.all([
        tx.checkpointScan.count({
          where: { checkpointId: id, passageStatus: { not: 'INVALID' } },
        }),
        tx.registrationEntry.count({
          where: {
            distanceId: p.distanceId,
            registrationOrder: { approvalStatus: 'APPROVED' },
          },
        }),
        tx.rawChipRead.count({
          where: { checkpointId: id, chip: { chipAssignment: null } },
        }),
        tx.rawChipRead.findMany({
          where: { checkpointId: id },
          orderBy: { deviceTimestamp: 'desc' },
          take: 20,
          select: {
            id: true,
            chipId: true,
            deviceTimestamp: true,
            syncSource: true,
            isDuplicate: true,
            chip: {
              select: {
                chipAssignment: {
                  select: {
                    registrationOrder: { select: { bibNumber: true } },
                  },
                },
              },
            },
          },
        }),
      ]);
      return {
        maTram: p.id,
        tenTram: p.name,
        loaiTram: p.checkpointType,
        thuTu: p.sequenceOrder,
        tenCuLy: p.distance.name,
        soDaQua: passed,
        tongVDV: total,
        luotDocChipLa: unknown,
        luotDocGanNhat: reads.map((x) => ({
          maLuotDoc: x.id,
          maChip: x.chipId,
          soBIB: x.chip.chipAssignment?.registrationOrder.bibNumber ?? null,
          thoiDiem: x.deviceTimestamp,
          nguon: x.syncSource,
          trungLap: x.isDuplicate,
        })),
      };
    });
  }
}
