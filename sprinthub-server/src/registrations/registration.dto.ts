import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsInt,
  Min,
  Max,
  IsIn,
  Equals,
  MaxLength,
  Matches,
  ValidateIf,
  IsEmail,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { OrderPaymentStatus } from '@prisma/client';
const optional = () => ValidateIf((_o, v) => v !== undefined);
export class RunnerFields {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(24) coAo!: string;
  @ApiPropertyOptional({ enum: ['MALE', 'FEMALE'] })
  @optional()
  @IsIn(['MALE', 'FEMALE'])
  nhomThiDau?: 'MALE' | 'FEMALE';
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(150)
  tenGiamHo?: string;
  @ApiPropertyOptional()
  @optional()
  @Matches(/^\+?[0-9 ()-]{7,22}$/)
  sdtGiamHo?: string;
  @ApiPropertyOptional()
  @optional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  quanHeGiamHo?: string;
}
export class RegisterInput extends RunnerFields {
  @ApiProperty() @IsString() @Matches(/\S/) maCuLy!: string;
  @ApiProperty() @Equals(true) dongYDieuLe!: boolean;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  phienBanDieuLe!: string;
}
export class ExcelInput {
  @IsString() @Matches(/\S/) maCuLy!: string;
  @Transform(({ value }) => (value === 'true' ? true : value))
  @Equals(true)
  dongYDieuLe!: boolean;
  @IsString() @Matches(/\S/) @MaxLength(100) phienBanDieuLe!: string;
}
export class ExcelRow extends RunnerFields {
  @IsEmail() email!: string;
}
export class OnlineInput {
  @ApiProperty() @IsString() @Matches(/\S/) maDangKy!: string;
  @ApiProperty() @IsString() @MaxLength(1024) returnUrl!: string;
}
export class ManualInput {
  @IsString() @Matches(/\S/) maDangKy!: string;
  @optional() @IsString() @MaxLength(500) ghiChuChuyenKhoan?: string;
}
export class OrderQuery {
  @ApiPropertyOptional({ enum: OrderPaymentStatus })
  @optional()
  @IsIn(Object.values(OrderPaymentStatus))
  status?: OrderPaymentStatus;
  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
