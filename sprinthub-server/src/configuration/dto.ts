import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsObject,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
export const rights = {
  VIEW_PROVISIONAL: 'VIEW_PROVISIONAL_RESULTS',
  VERIFY_ANOMALY: 'VERIFY_ANOMALIES',
  CONFIRM_DNS_DNF_DSQ: 'CONFIRM_DNS_DNF_DSQ',
  HANDLE_DISPUTE: 'HANDLE_COMPLAINTS',
  VIEW_STATS: 'VIEW_STATISTICS',
} as const;
export type Right = keyof typeof rights;
function optional() {
  return ValidateIf((_o, v) => v !== undefined);
}
function text() {
  return applyDecorators(
    ApiProperty({ type: String }),
    IsString(),
    Matches(/\S/),
    MaxLength(200),
  );
}
function integer(lo: number, hi = 2147483647) {
  return applyDecorators(
    ApiProperty({ type: Number, minimum: lo, maximum: hi }),
    IsInt(),
    Min(lo),
    Max(hi),
  );
}
function km(min: number) {
  return applyDecorators(
    ApiProperty({ type: Number }),
    IsNumber({ maxDecimalPlaces: 4 }),
    Min(min),
    Max(999.9999),
  );
}
export class DistanceInput {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @optional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  bibTu?: number;
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 99999 })
  @optional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  bibDen?: number;
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Hạn đổi cỡ áo khi nhận lại suất. null để bỏ hạn.',
  })
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsDateString({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  hanDoiCoAo?: string | null;
  @text() tenCuLy!: string;
  @km(0.0001) chieuDaiKm!: number;
  @integer(0, 9999999999) lePhi!: number;
  @integer(1) sucChua!: number;
  @integer(0, 2147483646) tuoiToiThieu!: number;
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @MaxLength(32)
  tienToBib?: string;
}
export class AgeInput {
  @ApiPropertyOptional() @optional() @IsString() maNhomTuoi?: string;
  @text() tenNhom!: string;
  @ApiProperty({ enum: ['MALE', 'FEMALE'] })
  @IsIn(['MALE', 'FEMALE'])
  gioiTinhPhanHang!: 'MALE' | 'FEMALE';
  @integer(0, 2147483646) tuoiMin!: number;
  @integer(0, 2147483646) tuoiMax!: number;
}
export class AgesInput {
  @ApiProperty({ type: [AgeInput] })
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @IsObject({ each: true })
  @Type(() => AgeInput)
  ageGroups!: AgeInput[];
}
export class StationInput {
  @text() tenTram!: string;
  @integer(0, 1000000) thuTuTram!: number;
  @ApiProperty({ enum: ['START', 'CP', 'FINISH'] })
  @IsIn(['START', 'CP', 'FINISH'])
  loaiTram!: 'START' | 'CP' | 'FINISH';
  @km(0) khoangCachCongDonKm!: number;
  @integer(1, 35791394) gioiHanCotPhut!: number;
  @ApiProperty() @IsNumber() @Min(-90) @Max(90) viDo!: number;
  @ApiProperty() @IsNumber() @Min(-180) @Max(180) kinhDo!: number;
  @ApiPropertyOptional({ default: 10 })
  @optional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  debounceWindowSeconds?: number;
}
export class RouteStation extends StationInput {
  @ApiPropertyOptional() @optional() @IsString() maTram?: string;
}
export class RouteInput {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @IsObject({ each: true })
  @Type(() => RouteStation)
  checkpoints!: RouteStation[];
}
class WaveSchedule {
  @ApiProperty({ format: 'date-time' })
  @IsDateString({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  gioDuKien!: string;
}
export class WaveInput extends WaveSchedule {
  @text() tenWave!: string;
}
export class WaveUpdate extends WaveSchedule {
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  tenWave?: string;
  @ApiPropertyOptional({
    description: 'Bắt buộc khi dời lịch trong lúc giải diễn ra.',
  })
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDo?: string;
}
export class PersonnelQuery {
  @ApiPropertyOptional({ enum: ['PTCM', 'STAFF'] })
  @optional()
  @IsIn(['PTCM', 'STAFF'])
  chucDanh?: 'PTCM' | 'STAFF';
  @ApiPropertyOptional({ enum: ['INVITED', 'ACTIVE', 'REVOKED'] })
  @optional()
  @IsIn(['INVITED', 'ACTIVE', 'REVOKED'])
  status?: 'INVITED' | 'ACTIVE' | 'REVOKED';
}
class EmailInput {
  @ApiProperty()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
}
function perms() {
  return applyDecorators(
    IsArray(),
    ArrayUnique(),
    IsIn(Object.keys(rights), { each: true }),
  );
}
function ids() {
  return applyDecorators(
    IsArray(),
    ArrayUnique(),
    ArrayMaxSize(500),
    IsString({ each: true }),
  );
}
export class SpecialistInput extends EmailInput {
  @ApiProperty({ enum: Object.keys(rights), isArray: true })
  @perms()
  quyenChuyenMon!: Right[];
}
export class StaffInput extends EmailInput {
  @ApiProperty({ enum: ['KIT_COUNTER', 'CHECKPOINT_STATION'] })
  @IsIn(['KIT_COUNTER', 'CHECKPOINT_STATION'])
  loaiNhiemVu!: 'KIT_COUNTER' | 'CHECKPOINT_STATION';
  @ApiPropertyOptional({ type: [String] })
  @optional()
  @ids()
  assignedCheckpointIds?: string[];
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @MaxLength(200)
  khuVucTruc?: string;
}
export class ChangeStaff {
  @ApiPropertyOptional({ enum: Object.keys(rights), isArray: true })
  @optional()
  @perms()
  quyenChuyenMon?: Right[];
  @ApiPropertyOptional({ type: [String] })
  @optional()
  @ids()
  assignedCheckpointIds?: string[];
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @MaxLength(200)
  khuVucTruc?: string;
}
