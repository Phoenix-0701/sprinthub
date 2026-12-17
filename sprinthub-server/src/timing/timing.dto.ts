import { IsSupportedDate } from '../common/http/iso-date.js';
import { Type } from 'class-transformer';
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
  IsNumber,
  ValidateNested,
  IsObject,
  IsIn,
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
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
const date = () => IsSupportedDate('instant');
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
export class DecoderObservation {
  @ApiProperty() @IsBoolean() tcpConnected!: boolean;
  @instant() observedAt!: string;
  @ApiProperty({ enum: ['TEST', 'OPERATION', 'UNKNOWN'] })
  @IsIn(['TEST', 'OPERATION', 'UNKNOWN'])
  mode!: string;
  @ApiPropertyOptional({
    pattern: '^[01]{8}$',
    description:
      'Cổng ăng-ten UHF theo GETSTATUS. Bắt buộc để trạm bridge sẵn sàng.',
  })
  @optional()
  @IsString()
  @Matches(/^[01]{8}$/)
  antennas?: string;
  @ApiPropertyOptional({
    pattern: '^[01]{8}$',
    description: 'Các cổng bắt buộc. Với 00000000 vẫn cần ít nhất một ăng-ten.',
  })
  @optional()
  @IsString()
  @Matches(/^[01]{8}$/)
  requiredAntennas?: string;
  @ApiPropertyOptional({
    description: 'Đã có ánh xạ thẻ và khoảng tệp cho giải.',
  })
  @optional()
  @IsBoolean()
  mappingReady?: boolean;
  @ApiPropertyOptional({
    description: 'ID hộp đang cung cấp phép đo cho trạm dùng chung.',
  })
  @optional()
  @IsString()
  @MaxLength(180)
  sourceBox?: string;
  @ApiPropertyOptional({
    description: 'Số hộp hiện không đủ điều kiện trong nhóm.',
  })
  @optional()
  @counter()
  degradedSources?: number;
  @ApiProperty() @IsBoolean() readerHealthy!: boolean;
  @ApiProperty() @IsBoolean() clockRunning!: boolean;
  @ApiProperty({ enum: ['MANUAL', 'GPS', 'GPS_ESTIMATED', 'UNKNOWN'] })
  @IsIn(['MANUAL', 'GPS', 'GPS_ESTIMATED', 'UNKNOWN'])
  timeSource!: string;
  @ApiProperty({ enum: ['CALENDAR', 'RELATIVE', 'UNKNOWN'] })
  @IsIn(['CALENDAR', 'RELATIVE', 'UNKNOWN'])
  clockBasis!: string;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Đồng hồ GETTIME của decoder so với điểm giữa trên bridge (decoder − bridge), mili giây.',
  })
  @ValidateIf((_o, v) => v != null)
  @IsNumber()
  offsetMs?: number | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Độ bất định của phép đo TCP, mili giây.',
  })
  @ValidateIf((_o, v) => v != null)
  @IsNumber()
  @Min(0)
  uncertaintyMs?: number | null;
}
export class HeartbeatInput {
  @ApiPropertyOptional({
    type: () => DecoderObservation,
    description:
      'Phép đo tại đúng hộp của trạm bridge. Thiếu phép đo sẽ chặn xuất phát.',
  })
  @optional()
  @IsObject()
  @ValidateNested()
  @Type(() => DecoderObservation)
  decoder?: DecoderObservation;
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Mốc timingClosedAt đã đối soát qua đọc lại thiết bị và ACK của SprintHub.',
  })
  @ValidateIf((_o, v) => v != null)
  @date()
  reconciledForCloseAt?: string | null;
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
export const startSelections = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: [String],
      description:
        'Khi nhận 409 START_SELECTION_REQUIRED, đối chiếu candidates và chọn một mã lượt START cho mỗi VĐV có nhiều ứng viên.',
    }),
    optional(),
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(500),
    ArrayUnique(),
    IsString({ each: true }),
    Matches(/\S/, { each: true }),
    MaxLength(180, { each: true }),
  );
export class AdjustInput {
  @startSelections() maLuotDocStartDaChon?: string[];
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
  @ApiPropertyOptional({
    description:
      'Cùng chip qua cổng chung trong 2 giây nhưng rơi vào hai cửa sổ trạm khác nhau. Cần xác minh mốc.',
  })
  @optional()
  @IsBoolean()
  gateConflict?: boolean;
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
