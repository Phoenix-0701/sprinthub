import { IsSupportedDate } from '../common/http/iso-date.js';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  ValidateIf,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  applyDecorators,
  ValidationPipe,
  type ArgumentMetadata,
} from '@nestjs/common';

function TextField(max: number) {
  return applyDecorators(
    ApiProperty({ type: String, maxLength: max }),
    IsString(),
    Matches(/\S/),
    MaxLength(max),
  );
}
function Instant() {
  return applyDecorators(
    ApiProperty({ type: String, format: 'date-time' }),
    IsSupportedDate('instant'),
  );
}
export class TrackingInput {
  @ApiProperty({
    type: Boolean,
    description: 'Cho phép khách theo dõi tiến trình tạm thời bằng BIB.',
  })
  @IsBoolean()
  choPhepTheoDoiTrucTiep!: boolean;
}
export class RaceInput {
  @ApiPropertyOptional({ type: Boolean, default: false })
  @ValidateIf((_o, v) => v !== undefined)
  @IsBoolean()
  choPhepTheoDoiTrucTiep?: boolean;
  @TextField(200) tenGiai!: string;
  @TextField(8000) moTa!: string;
  @ApiProperty()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(2048)
  dieuLeUrl!: string;
  @TextField(100) phienBanDieuLe!: string;
  @TextField(500) diaDiem!: string;
  @Instant() thoiGianToChuc!: string;
  @Instant() hanMoDangKy!: string;
  @Instant() hanDongDangKy!: string;
  @TextField(300) donViToChuc!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(2147483647) quyMoDuKien!: number;
  @TextField(500) thongTinLienHe!: string;
  @ApiPropertyOptional({ default: 48 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  hanKhieuNai?: number;
}
export class CreateRaceInput extends RaceInput {
  @ApiProperty({
    type: Boolean,
    enum: [true],
    description:
      'BTC xác nhận điều khoản: proof đúng sự thật, Sprinthub không chịu trách nhiệm pháp lý thay BTC.',
  })
  @IsIn([true])
  dongYDieuKhoan!: boolean;
}
// API-18 accepts a full race form or just the visibility switch on race day.
export class RaceUpdatePipe extends ValidationPipe {
  constructor() {
    super({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      validationError: { target: false, value: false },
    });
  }
  override transform(value: unknown, metadata: ArgumentMetadata) {
    const trackingOnly =
      value !== null &&
      typeof value === 'object' &&
      Object.keys(value).length === 1 &&
      Object.hasOwn(value, 'choPhepTheoDoiTrucTiep');
    return super.transform(value, {
      ...metadata,
      metatype: trackingOnly ? TrackingInput : RaceInput,
    });
  }
}
export class PaymentAccountInput {
  @ApiProperty({ type: String, maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(/\S/)
  @Matches(/^[^\r\n]+$/)
  tenNganHang!: string;

  @ApiProperty({
    type: String,
    example: '00123456789',
    pattern: '^[0-9]{1,34}$',
  })
  @IsString()
  @Matches(/^[0-9]{1,34}$/)
  soTaiKhoan!: string;

  @ApiProperty({ type: Boolean, enum: [true] })
  @IsIn([true])
  daXacNhan!: boolean;
}

export class CloneInput extends PickType(CreateRaceInput, [
  'dongYDieuKhoan',
] as const) {
  @TextField(200) tenGiaiMoi!: string;
  @Instant() thoiGianToChucMoi!: string;
  @Instant() hanMoDangKyMoi!: string;
  @Instant() hanDongDangKyMoi!: string;
}
export class CancelInput {
  @TextField(2000) lyDoHuy!: string;
}
export class ProofInput {
  @Transform(({ value }) => (value === 'true' ? true : value))
  @IsIn([true])
  camKet100!: boolean;
}
export const publicStates = [
  'APPROVED',
  'RUNNING',
  'FINISHED',
  'CANCELLED',
] as const;
export const allStates = [
  ...publicStates,
  'DRAFT',
  'PENDING',
  'OPEN_REGISTRATION',
  'CLOSED_REGISTRATION',
] as const;
class PageQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  keyword?: string;
  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
export class PublicQuery extends PageQuery {
  @ApiPropertyOptional({ enum: publicStates })
  @IsOptional()
  @IsIn(publicStates)
  status?: (typeof publicStates)[number];
  @ApiPropertyOptional({
    type: String,
    example: '2026-05-01',
    description:
      'Ngày YYYY-MM-DD theo UTC hoặc thời điểm ISO có Z hay độ lệch múi giờ.',
  })
  @IsOptional()
  @IsSupportedDate('filter')
  fromDate?: string;
  @ApiPropertyOptional({
    type: String,
    example: '2026-05-01',
    description:
      'Ngày YYYY-MM-DD theo UTC hoặc thời điểm ISO có Z hay độ lệch múi giờ.',
  })
  @IsOptional()
  @IsSupportedDate('filter')
  toDate?: string;
}
export class ManageQuery extends PageQuery {
  @ApiPropertyOptional({ enum: allStates })
  @IsOptional()
  @IsIn(allStates)
  status?: (typeof allStates)[number];
}
