import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  Matches,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsBoolean,
  IsIn,
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  IsISO8601,
  ValidateIf,
} from 'class-validator';
const optional = () => ValidateIf((_o, v) => v !== undefined);
const text = (length = 180) =>
  applyDecorators(
    ApiProperty({ type: String }),
    IsString(),
    Matches(/\S/),
    MaxLength(length),
  );
const date = () =>
  applyDecorators(
    IsISO8601({ strict: true }),
    Matches(/T.*(Z|[+-]\d{2}:\d{2})$/i),
  );
const instant = () =>
  applyDecorators(ApiProperty({ type: String, format: 'date-time' }), date());
const prev = () =>
  applyDecorators(
    ApiPropertyOptional({ type: String, format: 'date-time' }),
    optional(),
    date(),
  );
const counter = () =>
  applyDecorators(
    ApiProperty({ type: Number, minimum: 0 }),
    IsInt(),
    Min(0),
    Max(2147483647),
  );
export class DashboardQuery {
  @ApiPropertyOptional() @optional() @IsString() @Matches(/\S/) maCuLy?: string;
}
export class HeartbeatInput {
  @text() maDauDoc!: string;
  @instant() t1ClientSendTime!: string;
  @prev() prevT1?: string;
  @prev() prevT2?: string;
  @prev() prevT3?: string;
  @prev() prevT4ClientReceiveTime?: string;
  @ApiProperty() @IsBoolean() isReady!: boolean;
  @counter() pendingBufferCount!: number;
  @counter() lastCapturedSeq!: number;
  @counter() lastAckedSeq!: number;
}
export class GunInput {
  @ApiProperty({ enum: ['WAITING'] })
  @IsIn(['WAITING'])
  expectedWaveStatus!: 'WAITING';
}
export class CloseInput {
  @ApiPropertyOptional({
    enum: ['CLOSE', 'CANCEL', 'CANCEL_WAVE'],
    default: 'CLOSE',
  })
  @optional()
  @IsIn(['CLOSE', 'CANCEL', 'CANCEL_WAVE'])
  action?: 'CLOSE' | 'CANCEL' | 'CANCEL_WAVE';
  @ApiPropertyOptional({
    description: 'Wave đang chờ thuộc cự ly, dùng với CANCEL_WAVE.',
  })
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maWave?: string;
  @ApiPropertyOptional({
    description: 'Bắt buộc khi hủy cự ly hoặc wave chưa xuất phát.',
  })
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDoHuy?: string;
}
export class AdjustInput {
  @instant() gunStartTimeMoi!: string;
  @text(1000) lyDoHieuChinh!: string;
}
export class ReadFields {
  @text() maLuotDoc!: string;
  @text() maChip!: string;
  @instant() timestampGoc!: string;
  @counter() seqNo!: number;
}
export class LiveRead extends ReadFields {
  @text() maTram!: string;
  @text() maDauDoc!: string;
  @ApiProperty({ enum: ['ONLINE_READER'] })
  @IsIn(['ONLINE_READER'])
  nguonDongBo!: 'ONLINE_READER';
}
export class BufferedRead extends ReadFields {
  @ApiProperty({ enum: ['OFFLINE_BUFFER'] })
  @IsIn(['OFFLINE_BUFFER'])
  nguonDongBo!: 'OFFLINE_BUFFER';
}
export class ReaderInput {
  @text() maTram!: string;
  @text() maDauDoc!: string;
}
export class BatchInput extends ReaderInput {
  @ApiProperty({ type: [BufferedRead], maxItems: 500 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  reads!: unknown[];
}
export class ImportInput extends ReaderInput {
  @text(1000) lyDoImport!: string;
}
export class BackupInput {
  @text() maTram!: string;
  @text() soBibQuanSat!: string;
  @instant() thoiDiemQuanSat!: string;
  @ApiProperty({ enum: ['CHIP_FAILURE', 'INCIDENT'] })
  @IsIn(['CHIP_FAILURE', 'INCIDENT'])
  loaiGhiChu!: 'CHIP_FAILURE' | 'INCIDENT';
  @text(2000) ghiChu!: string;
}
