import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  ValidateIf,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsBoolean,
} from 'class-validator';
import {
  OrderApprovalStatus,
  OrderPaymentStatus,
  RaceKitStatus,
} from '@prisma/client';
const optional = () => ValidateIf((_o, v) => v !== undefined);
const payment = [...Object.values(OrderPaymentStatus), 'OVERPAID' as const],
  approval = Object.values(OrderApprovalStatus),
  kit = Object.values(RaceKitStatus);
const queues = [
  'MANUAL_PENDING',
  'OVERPAID',
  'LATE_PAID_HOLD',
  'REFUND_PENDING',
  'AMOUNT_MISMATCH',
] as const;
export class PageQuery {
  @ApiPropertyOptional({ type: Number })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page?: number;
  @ApiPropertyOptional({ type: Number })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maCuLy?: string;
}
export class OrganizerQuery extends PageQuery {
  @ApiPropertyOptional({ enum: payment })
  @optional()
  @IsIn(payment)
  ttThanhToan?: (typeof payment)[number];
  @ApiPropertyOptional({ enum: approval })
  @optional()
  @IsIn(approval)
  ttDuyet?: (typeof approval)[number];
  @ApiPropertyOptional({ enum: kit })
  @optional()
  @IsIn(kit)
  ttNhanRaceKit?: (typeof kit)[number];
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  keyword?: string;
}
export class QueueQuery extends PageQuery {
  @ApiPropertyOptional({ enum: queues })
  @optional()
  @IsIn(queues)
  type?: (typeof queues)[number];
}
export class ReconcileInput {
  @ApiProperty({ type: Boolean }) @IsBoolean() isValid!: boolean;
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDo?: string;
}
export class ApproveInput {
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maWave?: string;
}
export class RejectInput {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDoTuChoi!: string;
}
export class BibInput {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  soBibMoi!: string;
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maWaveMoi?: string;
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDoThayDoi!: string;
}
export class LookupQuery {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maGiai!: string;
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maQR?: string;
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  soBIB?: string;
}
export class KitOrder {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maDangKy!: string;
}
export class BindInput extends KitOrder {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maChip!: string;
  @ApiPropertyOptional({ type: Boolean })
  @optional()
  @IsBoolean()
  daKiemTraGiamHo?: boolean;
}
export class ReplaceInput extends KitOrder {
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  maChipMoi!: string;
  @ApiProperty({ type: String })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  lyDoThayChip!: string;
}
export class HandoverInput extends KitOrder {
  @ApiPropertyOptional({ type: String })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  ghiChuBanGiao?: string;
}
const ranges = ['today', 'all', 'pending'] as const;
export class HandoverQuery extends PageQuery {
  @ApiPropertyOptional({
    enum: ranges,
    description:
      'Mặc định today. pending: đơn đã duyệt, đã thanh toán, chưa nhận kit.',
  })
  @optional()
  @IsIn(ranges)
  phamVi?: (typeof ranges)[number];
  @ApiPropertyOptional({ type: String, description: 'Tên hoặc số BIB.' })
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  q?: string;
}
