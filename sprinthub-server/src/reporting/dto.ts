import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsIn,
  IsInt,
  IsArray,
  ArrayUnique,
  ArrayMaxSize,
  IsEnum,
  Matches,
  MaxLength,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Gender } from '@prisma/client';
import { Page } from '../results/inputs.js';
const optional = () => ValidateIf((_o, v) => v !== undefined);
const textField = (max: number) =>
  applyDecorators(IsString(), Matches(/\S/), MaxLength(max));
const optionalId = () =>
  applyDecorators(
    ApiPropertyOptional({ type: String }),
    optional(),
    textField(180),
  );
const bool = () =>
  applyDecorators(
    ApiPropertyOptional({ enum: ['true', 'false'] }),
    optional(),
    IsIn(['true', 'false']),
  );
const audiences = [
  'ALL',
  'BY_DISTANCE',
  'BY_WAVE',
  'BY_AGE_GROUP',
  'PERSONNEL',
] as const;
export class Broadcast {
  @ApiProperty() @textField(180) tieuDe!: string;
  @ApiProperty() @textField(5000) noiDung!: string;
  @ApiProperty({ enum: audiences })
  @IsIn(audiences)
  phamVi!: (typeof audiences)[number];
  @ApiPropertyOptional({ type: [String] })
  @optional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @Matches(/\S/, { each: true })
  @MaxLength(180, { each: true })
  targetIds?: string[];
}
export class InboxQuery extends Page {
  @bool() unreadOnly?: string;
}
export class StatsQuery {
  @optionalId() maCuLy?: string;
  @optionalId() maWave?: string;
  @optionalId() maNhomTuoi?: string;
  @ApiPropertyOptional({ enum: Gender })
  @optional()
  @IsEnum(Gender)
  gioiTinh?: Gender;
}
export class ReportQuery extends StatsQuery {
  @ApiProperty({ enum: ['pdf', 'excel'] }) @IsIn(['pdf', 'excel']) format!:
    'pdf' | 'excel';
}
export class DownloadQuery {
  @bool() download?: string;
}
export class LayoutBody {
  @ApiProperty() @textField(12000) layoutConfigJson!: string;
}
export class RankingQuery extends Page {
  @ApiPropertyOptional({
    enum: ['OVERALL_GUN', 'AGE_GROUP_CHIP'],
    description: 'Bắt buộc cho bảng theo cự ly.',
  })
  @optional()
  @IsIn(['OVERALL_GUN', 'AGE_GROUP_CHIP'])
  rankingType?: 'OVERALL_GUN' | 'AGE_GROUP_CHIP';
  @ApiPropertyOptional({
    enum: Gender,
    description: 'Bắt buộc cho bảng theo cự ly nếu không tra một BIB.',
  })
  @optional()
  @IsEnum(Gender)
  gioiTinh?: Gender;
  @optionalId() maNhomTuoi?: string;
  @optionalId() soBIB?: string;
  @ApiPropertyOptional({ type: Number })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version?: number;
}
