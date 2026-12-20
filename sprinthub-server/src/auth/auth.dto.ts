import { IsSupportedDate } from '../common/http/iso-date.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Gender } from '@prisma/client';

const emailTransform = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value,
);

export class EmailDto {
  @ApiProperty({ example: 'runner@example.com' })
  @emailTransform
  @IsEmail()
  @MaxLength(254)
  email: string;
}
export class RegisterDto extends EmailDto {
  @ApiProperty({ minLength: 12, maxLength: 128, example: 'ChayBoMoiNgay!2026' })
  @IsString()
  @Length(12, 128)
  password: string;
  @ApiProperty({ example: 'ChayBoMoiNgay!2026' })
  @IsString()
  @Length(12, 128)
  confirmPassword: string;
  @ApiProperty({ example: 'Nguyễn Văn An' })
  @IsString()
  @Length(1, 120)
  @Matches(/\S/)
  hoTen: string;
  @ApiProperty({ example: '0901234567' })
  @IsString()
  @Matches(/^\+?[0-9]{9,15}$/)
  sdt: string;
  @ApiPropertyOptional({
    enum: ['RUNNER', 'ORGANIZER'],
    default: 'RUNNER',
    description:
      'ORGANIZER cấp thêm quyền Ban tổ chức. Mọi tài khoản đều có vai VĐV.',
  })
  @IsOptional()
  @IsIn(['RUNNER', 'ORGANIZER'])
  vaiTro?: 'RUNNER' | 'ORGANIZER';
}
export class LoginDto extends EmailDto {
  @ApiProperty() @IsString() @Length(1, 128) password: string;
}
export class TokenDto {
  @ApiProperty({
    description:
      'Token ngẫu nhiên 32 byte được gửi trong email, không phải token hash',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;
}
export class RefreshDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  refreshToken: string;
}
export class LogoutDto extends RefreshDto {
  @ApiPropertyOptional({ default: false })
  @ValidateIf((_o, value) => value !== undefined)
  @IsBoolean()
  allDevices?: boolean;
}
export class ResetPasswordDto extends TokenDto {
  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  newPassword: string;
  @ApiProperty() @IsString() @Length(12, 128) confirmPassword: string;
}
export class AcceptInvitationDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  invitationToken: string;
}
export class UpdateProfileDto {
  @ApiPropertyOptional()
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(1, 120)
  @Matches(/\S/)
  hoTen?: string;
  @ApiPropertyOptional({ enum: Gender, nullable: true })
  @IsOptional()
  @IsEnum(Gender)
  gioiTinh?: Gender | null;
  @ApiPropertyOptional({ example: '1998-05-20', nullable: true })
  @IsOptional()
  @IsSupportedDate('day')
  ngaySinh?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9]{9,15}$/)
  sdt?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  quocTich?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  cauLacBo?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  tenLHKC?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9]{9,15}$/)
  sdtLHKC?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  quanHeLHKC?: string | null;
}
