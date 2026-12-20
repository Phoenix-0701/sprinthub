import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  HttpCode,
  Inject,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiExtraModels,
  getSchemaPath,
  ApiBody,
  ApiConsumes,
  ApiConflictResponse,
  ApiOperation,
  ApiProduces,
  ApiOkResponse,
  ApiTags,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import { raceResponses } from './races.responses.js';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import { RacesService } from './races.service.js';
import {
  PublicQuery,
  ManageQuery,
  RaceInput,
  CreateRaceInput,
  TrackingInput,
  RaceUpdatePipe,
  CloneInput,
  PaymentAccountInput,
  CancelInput,
  ProofInput,
} from './race.dto.js';
import { wordType, type Upload } from './dossier.js';
@ApiTags('Khám phá giải')
@Controller('public/races')
export class PublicRacesController {
  constructor(@Inject(RacesService) private readonly races: RacesService) {}
  @Get()
  @ApiOkResponse({
    description:
      'Danh sách giải công khai theo bộ lọc, kèm cự ly và thông tin phân trang.',
    schema: raceResponses.publicList,
  })
  @ApiOperation({
    summary: 'API-12 · Tìm giải công khai',
    description:
      'fromDate và toDate nhận ngày YYYY-MM-DD theo UTC hoặc thời điểm có múi giờ. Ngày kết thúc bao gồm cả ngày. Dữ liệu không hợp lệ trả HTTP 400.',
  })
  list(@Query() q: PublicQuery) {
    return this.races.list(q);
  }
  @Get(':maGiai')
  @ApiOkResponse({
    description:
      'Thông tin giải công khai, cự ly, nhóm tuổi, trạm và các wave.',
    schema: raceResponses.publicDetail,
  })
  @ApiOperation({
    summary: 'API-13 · Xem giải công khai',
    description:
      'gioiHanCotPhut là số phút từ giờ súng thực tế của wave mà VĐV tham gia. Qua trạm đúng hạn vẫn đạt COT.',
  })
  detail(@Param('maGiai') id: string) {
    return this.races.detail(id);
  }
}
@ApiTags('Quản lý giải và hồ sơ')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('organizer/races')
export class OrganizerRacesController {
  constructor(@Inject(RacesService) private readonly races: RacesService) {}
  @Get()
  @ApiOkResponse({
    description:
      'Danh sách giải người dùng được quản lý hoặc được phân công, có phân trang.',
    schema: raceResponses.organizerList,
  })
  @ApiOperation({ summary: 'API-14 · Giải của tôi' })
  list(@Req() r: AuthRequest, @Query() q: ManageQuery) {
    return this.races.list(q, r.auth.userId);
  }
  @Get(':maGiai')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Chi tiết cấu hình giải, nguồn sao chép và trạng thái hồ sơ phê duyệt.',
    schema: raceResponses.organizerDetail,
  })
  @ApiOperation({
    summary: 'API-15 · Chi tiết cấu hình',
    description:
      'canhBaoCauHinh nêu cự ly thiếu cấu hình, COT đích sớm hơn CP bắt buộc hoặc thiếu BIB khi đạt sức chứa. ' +
      'gioiHanCotPhut là số phút từ giờ súng thực tế của wave mà VĐV tham gia. Qua trạm đúng hạn vẫn đạt COT.',
  })
  detail(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return this.races.detail(id, r.auth.userId);
  }
  @Post()
  @ApiCreatedResponse({
    description: 'Giải mới tạo cùng mã giải và trạng thái hiện tại.',
    schema: raceResponses.draft,
  })
  @ApiOperation({ summary: 'API-16 · Tạo giải nháp' })
  create(@Req() r: AuthRequest, @Body() d: CreateRaceInput) {
    return this.races.create(r.auth.userId, d);
  }
  @Post(':maGiai/clone')
  @ApiCreatedResponse({
    description: 'Giải vừa sao chép cùng mã giải gốc.',
    schema: raceResponses.clone,
  })
  @ApiOperation({
    summary: 'API-17 · Sao chép cấu hình',
    description:
      'BTC phải đồng ý điều khoản cho giải mới. Không sao chép QR nhận tiền, wave, VĐV, kết quả hoặc hồ sơ phê duyệt.',
  })
  clone(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body() d: CloneInput,
  ) {
    return this.races.clone(r.auth.userId, id, d);
  }
  @Put(':maGiai')
  @ApiExtraModels(RaceInput, TrackingInput)
  @ApiBody({
    schema: {
      anyOf: [
        { $ref: getSchemaPath(RaceInput) },
        { $ref: getSchemaPath(TrackingInput) },
      ],
    },
  })
  @ApiOkResponse({
    description:
      'Thông tin giải sau cập nhật, gồm lựa chọn theo dõi trực tiếp.',
    schema: raceResponses.save,
  })
  @ApiOperation({
    summary: 'API-18 · Lưu thông tin chung',
    description:
      'Chủ giải có thể chỉ gửi {"choPhepTheoDoiTrucTiep":true} hoặc false để đổi chế độ theo dõi.',
  })
  update(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body(new RaceUpdatePipe()) d: RaceInput | TrackingInput,
  ) {
    return this.races.update(r.auth.userId, id, d);
  }
  @Patch(':maGiai/cancel')
  @ApiOkResponse({
    description: 'Giải đã hủy và số VĐV nhận thông báo.',
    schema: raceResponses.cancel,
  })
  @ApiOperation({ summary: 'API-19 · Hủy giải' })
  cancel(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body() d: CancelInput,
  ) {
    return this.races.cancel(r.auth.userId, id, d.lyDoHuy);
  }
  @Put(':maGiai/payment-account')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'API-104 · Lưu tài khoản nhận chuyển khoản của BTC',
    description:
      'Chỉ chủ giải. Cần tên ngân hàng và số tài khoản để nhận đăng ký có phí. Lưu số tài khoản dưới dạng chuỗi để giữ số 0 đầu. Đổi thông tin sẽ gỡ QR cũ.',
  })
  @ApiOkResponse({
    description: 'Tài khoản nhận tiền của giải.',
    schema: raceResponses.paymentAccount,
  })
  @ApiConflictResponse({ description: 'Giải đã kết thúc hoặc hủy.' })
  paymentAccount(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body() d: PaymentAccountInput,
  ) {
    return this.races.paymentAccount(r.auth.userId, id, d);
  }

  @Put(':maGiai/payment-qr')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Ảnh QR nhận tiền của BTC, hiện cho VĐV ở bước chuyển khoản.',
    schema: raceResponses.paymentQr,
  })
  @ApiOperation({
    summary: 'API-102 · Tải ảnh QR thanh toán của BTC',
    description:
      'Cần cấu hình tài khoản trước. Ảnh tĩnh PNG, JPEG hoặc WebP đọc được, tối đa 1 MiB và 12 triệu điểm ảnh. BTC tự kiểm tra người nhận.',
  })
  @ApiConflictResponse({
    description: 'Giải đã kết thúc, đã hủy hoặc chưa cấu hình tài khoản.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['anhQR'],
      properties: { anhQR: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('anhQR', {
      limits: { files: 1, fields: 0, fileSize: 1024 * 1024 },
    }),
  )
  paymentQr(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @UploadedFile() f: Upload,
  ) {
    return this.races.paymentQr(r.auth.userId, id, f);
  }
  @Delete(':maGiai/payment-qr')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Đã gỡ QR, maQRThanhToan là null.',
    schema: raceResponses.paymentQr,
  })
  @ApiConflictResponse({ description: 'Giải đã kết thúc hoặc hủy.' })
  @ApiOperation({ summary: 'API-103 · Gỡ ảnh QR thanh toán' })
  removePaymentQr(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return this.races.paymentQr(r.auth.userId, id, null);
  }
  @Post(':maGiai/dossier/pending-word')
  @HttpCode(200)
  @ApiProduces(wordType)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'API-20 · Tải hồ sơ Word' })
  async word(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return new StreamableFile(await this.races.word(r.auth.userId, id), {
      type: wordType,
      disposition: 'attachment; filename="ho-so-giai.docx"',
    });
  }
  @Post(':maGiai/dossier/submit-proof')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Trạng thái phê duyệt giải sau khi nộp hồ sơ có dấu mộc.',
    schema: raceResponses.dossier,
  })
  @ApiOperation({ summary: 'API-21 · Nộp hồ sơ có dấu mộc' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['fileDauMoc', 'camKet100'],
      properties: {
        fileDauMoc: { type: 'string', format: 'binary' },
        camKet100: { type: 'boolean' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('fileDauMoc', {
      limits: {
        files: 1,
        fields: 1,
        fieldSize: 100,
        fileSize: 15 * 1024 * 1024,
      },
    }),
  )
  submit(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @UploadedFile() f: Upload,
    @Body() _d: ProofInput,
  ) {
    return this.races.submit(r.auth.userId, id, f);
  }
}
