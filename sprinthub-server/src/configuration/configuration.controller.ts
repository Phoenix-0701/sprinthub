import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { configurationResponses } from './configuration.responses.js';
import { IsString } from 'class-validator';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import { CourseService } from './course.service.js';
import { PersonnelService } from './personnel.service.js';
import {
  DistanceInput,
  AgesInput,
  RouteInput,
  StationInput,
  WaveInput,
  WaveUpdate,
  PersonnelQuery,
  SpecialistInput,
  StaffInput,
  ChangeStaff,
} from './dto.js';
class MultipartRoute {
  @IsString() checkpoints!: string;
}
@ApiTags('Cấu hình cự ly và nhân sự')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('organizer')
export class ConfigurationController {
  constructor(
    @Inject(CourseService) private course: CourseService,
    @Inject(PersonnelService) private personnel: PersonnelService,
  ) {}
  @Post('races/:maGiai/distances')
  @ApiCreatedResponse({
    description: 'Cấu hình cự ly vừa tạo, gồm cự ly, phí, sức chứa và dải BIB.',
    schema: configurationResponses.distance,
  })
  @ApiOperation({ summary: 'API-22 · Tạo cự ly' })
  createDistance(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Body() d: DistanceInput,
  ) {
    return this.course.createDistance(r.auth.userId, maGiai, d);
  }
  @Put('distances/:maCuLy')
  @ApiOkResponse({
    description: 'Cấu hình cự ly sau cập nhật.',
    schema: configurationResponses.distance,
  })
  @ApiOperation({ summary: 'API-23 · Sửa cự ly' })
  editDistance(
    @Req() r: AuthRequest,
    @Param('maCuLy') maCuLy: string,
    @Body() d: DistanceInput,
  ) {
    return this.course.editDistance(r.auth.userId, maCuLy, d);
  }
  @Delete('distances/:maCuLy')
  @ApiOkResponse({
    description: 'Mã cự ly đã xóa.',
    schema: configurationResponses.deletedDistance,
  })
  @ApiOperation({ summary: 'API-24 · Xóa cự ly' })
  deleteDistance(@Req() r: AuthRequest, @Param('maCuLy') maCuLy: string) {
    return this.course.deleteDistance(r.auth.userId, maCuLy);
  }
  @Put('distances/:maCuLy/age-groups')
  @ApiOkResponse({
    description:
      'Danh sách nhóm tuổi sau khi lưu, kèm giới tính phân hạng và khoảng tuổi.',
    schema: configurationResponses.ageGroups,
  })
  @ApiOperation({ summary: 'API-25 · Thiết lập nhóm tuổi' })
  ages(
    @Req() r: AuthRequest,
    @Param('maCuLy') maCuLy: string,
    @Body() d: AgesInput,
  ) {
    return this.course.ages(r.auth.userId, maCuLy, d.ageGroups);
  }
  @Delete('age-groups/:maNhomTuoi')
  @ApiOkResponse({
    description: 'Mã nhóm tuổi đã xóa.',
    schema: configurationResponses.deletedAgeGroup,
  })
  @ApiOperation({ summary: 'API-26 · Xóa nhóm tuổi' })
  deleteAge(@Req() r: AuthRequest, @Param('maNhomTuoi') maNhomTuoi: string) {
    return this.course.deleteAge(r.auth.userId, maNhomTuoi);
  }
  @Put('distances/:maCuLy/route-checkpoints')
  @ApiOkResponse({
    description: 'Mã cự ly và danh sách trạm sau khi lưu lộ trình GPX.',
    schema: configurationResponses.route,
  })
  @ApiOperation({ summary: 'API-27 · Lưu GPX và danh sách trạm' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['tepGPX', 'checkpoints'],
      properties: {
        tepGPX: { type: 'string', format: 'binary' },
        checkpoints: {
          type: 'string',
          description: 'Mảng JSON các trạm theo tài liệu UC04',
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('tepGPX', {
      limits: {
        fileSize: 2 * 1024 * 1024,
        files: 1,
        fields: 1,
        fieldSize: 512 * 1024,
      },
    }),
  )
  async saveRoute(
    @Req() r: AuthRequest,
    @Param('maCuLy') id: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer },
    @Body() form: MultipartRoute,
  ) {
    let checkpoints: unknown;
    try {
      checkpoints = JSON.parse(form.checkpoints);
    } catch {
      throw new BadRequestException('checkpoints cần là một mảng JSON.');
    }
    const input: RouteInput = await new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }).transform({ checkpoints }, { type: 'body', metatype: RouteInput });
    return this.course.stations(r.auth.userId, id, input.checkpoints, file);
  }
  @Put('checkpoints/:maTram')
  @ApiOkResponse({
    description: 'Thông tin trạm sau cập nhật. Giới hạn COT tính bằng phút.',
    schema: configurationResponses.checkpoint,
  })
  @ApiOperation({ summary: 'API-28 · Sửa trạm' })
  editStation(
    @Req() r: AuthRequest,
    @Param('maTram') maTram: string,
    @Body() d: StationInput,
  ) {
    return this.course.editStation(r.auth.userId, maTram, d);
  }
  @Delete('checkpoints/:maTram')
  @ApiOkResponse({
    description: 'Mã trạm đã xóa.',
    schema: configurationResponses.deletedCheckpoint,
  })
  @ApiOperation({ summary: 'API-29 · Xóa trạm' })
  deleteStation(@Req() r: AuthRequest, @Param('maTram') maTram: string) {
    return this.course.deleteStation(r.auth.userId, maTram);
  }
  @Post('distances/:maCuLy/waves')
  @ApiCreatedResponse({
    description: 'Wave vừa tạo, gồm lịch dự kiến và trạng thái.',
    schema: configurationResponses.wave,
  })
  @ApiOperation({ summary: 'API-30 · Tạo wave' })
  wave(
    @Req() r: AuthRequest,
    @Param('maCuLy') maCuLy: string,
    @Body() d: WaveInput,
  ) {
    return this.course.wave(r.auth.userId, maCuLy, d);
  }
  @Put('waves/:maWave')
  @ApiOkResponse({
    description: 'Lịch và trạng thái của wave sau cập nhật.',
    schema: configurationResponses.wave,
  })
  @ApiOperation({ summary: 'API-31 · Dời lịch wave' })
  waveUpdate(
    @Req() r: AuthRequest,
    @Param('maWave') maWave: string,
    @Body() d: WaveUpdate,
  ) {
    return this.course.editWave(r.auth.userId, maWave, d);
  }
  @Delete('waves/:maWave')
  @ApiOkResponse({
    description: 'Mã wave đã xóa.',
    schema: configurationResponses.deletedWave,
  })
  @ApiOperation({ summary: 'API-32 · Xóa wave' })
  deleteWave(@Req() r: AuthRequest, @Param('maWave') maWave: string) {
    return this.course.deleteWave(r.auth.userId, maWave);
  }
  @Get('races/:maGiai/personnel')
  @ApiOkResponse({
    description:
      'Danh sách nhân sự và lời mời, kèm nhiệm vụ, quyền và trạm được phân công.',
    schema: configurationResponses.personnel,
  })
  @ApiOperation({ summary: 'API-33 · Danh sách nhân sự' })
  list(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Query() d: PersonnelQuery,
  ) {
    return this.personnel.list(r.auth.userId, maGiai, d);
  }
  @Post('races/:maGiai/personnel/ptcm')
  @ApiCreatedResponse({
    description: 'Lời mời phụ trách chuyên môn và các quyền được cấp.',
    schema: configurationResponses.specialistInvitation,
  })
  @ApiOperation({ summary: 'API-34 · Mời PTCM' })
  invite(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Body() d: SpecialistInput,
  ) {
    return this.personnel.invite(r.auth.userId, maGiai, d);
  }
  @Post('races/:maGiai/personnel/staff')
  @ApiCreatedResponse({
    description: 'Lời mời nhân sự hiện trường và danh sách trạm phân công.',
    schema: configurationResponses.staffInvitation,
  })
  @ApiOperation({ summary: 'API-35 · Mời staff' })
  inviteStaff(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Body() d: StaffInput,
  ) {
    return this.personnel.invite(r.auth.userId, maGiai, d);
  }
  @Put('races/:maGiai/personnel/:maNhanSu')
  @ApiOkResponse({
    description:
      'Mã phân công hoặc lời mời đã cập nhật và trạng thái hiện tại.',
    schema: configurationResponses.changedAssignment,
  })
  @ApiOperation({ summary: 'API-36 · Sửa phân công' })
  change(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Param('maNhanSu') maNhanSu: string,
    @Body() d: ChangeStaff,
  ) {
    return this.personnel.change(r.auth.userId, maGiai, maNhanSu, d);
  }
  @Delete('races/:maGiai/personnel/:maNhanSu')
  @ApiOkResponse({
    description: 'Mã nhân sự, mã giải và trạng thái thu hồi phân công.',
    schema: configurationResponses.revokedAssignment,
  })
  @ApiOperation({ summary: 'API-37 · Thu hồi phân công' })
  changeRevoke(
    @Req() r: AuthRequest,
    @Param('maGiai') maGiai: string,
    @Param('maNhanSu') maNhanSu: string,
  ) {
    return this.personnel.change(r.auth.userId, maGiai, maNhanSu);
  }
}
