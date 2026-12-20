import { ApiProperty } from '@nestjs/swagger';

export class MessageResponse {
  @ApiProperty() message: string;
}
export class ProfileResponse {
  @ApiProperty() id: string;
  @ApiProperty() email: string;
  @ApiProperty() hoTen: string;
  @ApiProperty() googleLinked: boolean;
  @ApiProperty() hasPassword: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['MALE', 'FEMALE', 'OTHER'],
  })
  gioiTinh: string | null;
  @ApiProperty({ type: String, nullable: true, example: '1998-05-20' })
  ngaySinh: string | null;
  @ApiProperty({ type: String, nullable: true }) sdt: string | null;
  @ApiProperty() trangThaiTK: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  emailVerifiedAt: string | null;
  @ApiProperty({ type: String, nullable: true }) quocTich: string | null;
  @ApiProperty({ type: String, nullable: true }) cauLacBo: string | null;
  @ApiProperty({ type: String, nullable: true }) tenLHKC: string | null;
  @ApiProperty({ type: String, nullable: true }) sdtLHKC: string | null;
  @ApiProperty({ type: String, nullable: true }) quanHeLHKC: string | null;
  @ApiProperty({ type: [String] }) roles: string[];
}
export class TokenResponse {
  @ApiProperty() accessToken: string;
  @ApiProperty() refreshToken: string;
  @ApiProperty({ example: 'Bearer' }) tokenType: string;
  @ApiProperty({
    example: 900,
    minimum: 1,
    maximum: 900,
    description: 'Số giây còn hiệu lực của access token.',
  })
  expiresIn: number;
}
class AssignedRaceResponse {
  @ApiProperty() maGiai: string;
  @ApiProperty({ enum: ['PTCM', 'STAFF'] }) chucDanh: string;
  @ApiProperty({ type: [String] }) quyenChuyenMon: string[];
  @ApiProperty({ type: String, nullable: true }) loaiNhiemVu: string | null;
  @ApiProperty({ type: [String] }) assignedCheckpointIds: string[];
  @ApiProperty() redirectUrl: string;
}
export class LoginResponse extends TokenResponse {
  @ApiProperty({ type: ProfileResponse }) user: ProfileResponse;
  @ApiProperty({ type: [AssignedRaceResponse] })
  assignedRaces: AssignedRaceResponse[];
}
export class InvitationResponse extends MessageResponse {
  @ApiProperty() maGiai: string;
  @ApiProperty({ enum: ['PTCM', 'STAFF'] }) chucDanh: string;
}
