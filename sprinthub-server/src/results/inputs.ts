import { IsSupportedDate } from '../common/http/iso-date.js';
import { applyDecorators, BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, plainToInstance } from 'class-transformer';
import {
  IsString,
  Matches,
  MaxLength,
  IsIn,
  IsInt,
  Min,
  Max,
  IsBoolean,
  IsObject,
  ValidateIf,
  validateSync,
} from 'class-validator';
import { startSelections } from '../timing/timing.dto.js';
import { CorrectionAction } from '@prisma/client';
const optional = () => ValidateIf((_o, v) => v !== undefined);
const text = (n = 180) =>
  applyDecorators(
    ApiProperty({ type: String }),
    IsString(),
    Matches(/\S/),
    MaxLength(n),
  );
const opt = () =>
  applyDecorators(
    ApiPropertyOptional({ type: String }),
    optional(),
    IsString(),
    Matches(/\S/),
    MaxLength(180),
  );
const date = () => IsSupportedDate('instant');
export const finalStates = [
  'FINISHED',
  'DNS',
  'DNF',
  'DSQ',
  'WAVE_CANCELED',
] as const;
const decisions = ['ACCEPTED', 'REJECTED', 'NEED_INFO'] as const;
const reviewActions = [
  'CONFIRM_FINISHED',
  'CONFIRM_WAVE_CANCELED',
  'CONFIRM_DNS',
  'CONFIRM_DNF',
  'SET_DSQ',
  'SUPPLEMENT_STATION_TIME',
  'UPDATE_STATION_TIME',
] as const;
export class Change {
  @ApiProperty({ enum: CorrectionAction })
  @IsIn(Object.values(CorrectionAction))
  action!: CorrectionAction;
  @opt() maDangKy?: string;
  @opt() maTram?: string;
  @opt() maWave?: string;
  @startSelections() maLuotDocStartDaChon?: string[];
  @ApiPropertyOptional() @optional() @date() timestampMoi?: string;
  @ApiPropertyOptional() @optional() @date() gunStartTimeMoi?: string;
  @ApiPropertyOptional({ enum: finalStates })
  @optional()
  @IsIn(finalStates)
  ttThiDauMoi?: (typeof finalStates)[number];
  @ApiPropertyOptional({ enum: ['MALE', 'FEMALE'] })
  @optional()
  @IsIn(['MALE', 'FEMALE'])
  gioiTinhPhanHangMoi?: 'MALE' | 'FEMALE';
  @opt() maNhomTuoiMoi?: string;
  @opt() maDangKyA?: string;
  @opt() maDangKyB?: string;
  @opt() maChipMoiA?: string;
  @opt() maChipMoiB?: string;
}
const fields: Record<CorrectionAction, string[]> = {
  SUPPLEMENT_STATION_TIME: ['maDangKy', 'maTram', 'timestampMoi'],
  UPDATE_STATION_TIME: ['maDangKy', 'maTram', 'timestampMoi'],
  UPDATE_GUN_START: ['maWave', 'gunStartTimeMoi'],
  UPDATE_CLASSIFICATION: ['maDangKy', 'gioiTinhPhanHangMoi', 'maNhomTuoiMoi'],
  UPDATE_COMPETITION_STATUS: ['maDangKy', 'ttThiDauMoi'],
  SWAP_OR_REBIND_CHIP_BIB: ['maDangKyA', 'maChipMoiA'],
};
export function parseChange(raw: unknown): Change {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new BadRequestException('Cần nội dung thay đổi.');
  const c = plainToInstance(Change, raw);
  if (validateSync(c, { whitelist: true, forbidNonWhitelisted: true }).length)
    throw new BadRequestException('Thông tin thay đổi không hợp lệ.');
  const required = fields[c.action],
    allowed = ['action', ...required];
  if (c.action === 'UPDATE_GUN_START') allowed.push('maLuotDocStartDaChon');
  if (c.action === 'SWAP_OR_REBIND_CHIP_BIB') {
    allowed.push('maDangKyB', 'maChipMoiB');
    if (
      !!c.maDangKyB !== !!c.maChipMoiB ||
      c.maDangKyA === c.maDangKyB ||
      c.maChipMoiA === c.maChipMoiB
    )
      throw new BadRequestException(
        'Đổi hai chip cần hai đơn và hai mã chip khác nhau.',
      );
  }
  if (
    required.some((k) => !(raw as Record<string, unknown>)[k]) ||
    Object.keys(raw).some((k) => !allowed.includes(k))
  )
    throw new BadRequestException('Các trường phải khớp với action đã chọn.');
  return c;
}
export class ResolveAnomaly {
  @ApiProperty({ enum: reviewActions })
  @IsIn(reviewActions)
  action!: (typeof reviewActions)[number];
  @opt() maTram?: string;
  @ApiPropertyOptional() @optional() @date() timestampBoSung?: string;
  @text(1500) lyDo!: string;
}
export class Finalize {
  @ApiPropertyOptional() @optional() @IsBoolean() chotBatChap?: boolean;
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(1500)
  lyDoChotBatChap?: string;
}
export class Page {
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit =
    20;
}
const anomalies = [
  'STARTED',
  'NEEDS_VERIFICATION',
  'PROPOSED_DNS',
  'PROPOSED_DNF',
] as const;
export class AnomalyQuery extends Page {
  @opt() flagType?: string;
  @ApiPropertyOptional({ enum: anomalies })
  @optional()
  @IsIn(anomalies)
  ttThiDau?: (typeof anomalies)[number];
}
export class ComplaintInput {
  @text() maKQ_VDV!: string;
  @text() loaiKhieuNai!: string;
  @text(3000) moTa!: string;
}
export class Supplement {
  @ApiPropertyOptional({ type: String, maxLength: 3000 })
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(3000)
  moTaBoSung?: string;
}
export const complaintStates = [
  'DISPUTE_OPEN',
  'OPEN',
  'IN_REVIEW',
  'NEED_INFO',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED_CLOSED',
  'PENDING_CORRECTION',
] as const;
export class ComplaintQuery extends Page {
  @opt() maGiai?: string;
  @opt() maCuLy?: string;
  @ApiPropertyOptional({ enum: complaintStates })
  @optional()
  @IsIn(complaintStates)
  ttXuLy?: (typeof complaintStates)[number];
}
export class Decision {
  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    description:
      'Số phiên bản hiện hành đã đối chiếu lại khi bảng thay đổi từ lúc gửi đơn hoặc duyệt đề xuất.',
  })
  @optional()
  @IsInt()
  @Min(1)
  phienBanDaDoiChieu?: number;
  @ApiProperty({ enum: decisions })
  @IsIn(decisions)
  quyetDinh!: (typeof decisions)[number];
  @text(1500) lyDoQuyetDinh!: string;
  @ApiPropertyOptional({ type: Change })
  @optional()
  @IsObject()
  duLieuDeXuatSua?: Record<string, unknown>;
}
export class Correction {
  @ApiProperty() @IsInt() @Min(1) expectedVersion!: number;
  @opt() maKhieuNai?: string;
  @ApiProperty({ type: Change }) @IsObject() thayDoi!: Record<string, unknown>;
  @text(1500) lyDoHieuChinh!: string;
}
