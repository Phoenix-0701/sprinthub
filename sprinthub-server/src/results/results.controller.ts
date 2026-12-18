import {
  Controller,
  Get,
  Post,
  Put,
  Req,
  Param,
  Body,
  Query,
  Headers,
  Header,
  HttpCode,
  Inject,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  StreamableFile,
  applyDecorators,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiExcludeController,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiConflictResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';
import { resultResponses } from './results.responses.js';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import type { Upload } from '../registrations/files.js';
import { BoardsService } from './boards.service.js';
import { DisputesService } from './disputes.service.js';
import { CorrectionsService } from './corrections.service.js';
import { EvidenceService } from './evidence.service.js';
import {
  AnomalyQuery,
  ResolveAnomaly,
  Finalize,
  ComplaintInput,
  Supplement,
  ComplaintQuery,
  Decision,
  Correction,
} from './inputs.js';
function multipart(fields: string[], required = fields) {
  const fileField = 'tepMinhChungs[]';
  return applyDecorators(
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required,
        properties: {
          ...Object.fromEntries(fields.map((k) => [k, { type: 'string' }])),
          [fileField]: {
            type: 'array',
            maxItems: 5,
            items: { type: 'string', format: 'binary' },
          },
        },
      },
    }),
    UseInterceptors(
      FileFieldsInterceptor(
        [
          { name: fileField, maxCount: 5 },
          { name: 'tepMinhChungs', maxCount: 5 },
        ],
        {
          limits: {
            files: 5,
            fileSize: 25 * 1024 * 1024,
            fields: fields.length,
            fieldSize: 16000,
          },
        },
      ),
    ),
  );
}
@ApiTags('Thành tích, khiếu nại & hiệu chỉnh')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller()
export class ResultsController {
  constructor(
    @Inject(BoardsService) private boards: BoardsService,
    @Inject(DisputesService) private disputes: DisputesService,
    @Inject(CorrectionsService) private corrections: CorrectionsService,
  ) {}
  @Post('operator/distances/:maCuLy/recalculate')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Phiên bản hiện hành, số VĐV theo trạng thái và hai bảng hạng giới tính, nhóm tuổi.',
    schema: resultResponses.calculation,
  })
  @ApiOperation({
    summary: 'API-65 · Tính lại thành tích',
    description:
      'Wave đã hủy không có thành tích hoặc thứ hạng. Nếu dữ liệu đã xác nhận hủy mâu thuẫn với wave hoặc còn thời gian thi đấu, hệ thống mở lại yêu cầu xác minh và giữ bằng chứng gốc.',
  })
  @HttpCode(200)
  calculate(@Req() r: AuthRequest, @Param('maCuLy') id: string) {
    return this.boards.calculate(r.auth.userId, id);
  }
  @Get('operator/distances/:maCuLy/anomalies')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trang kết quả cần xác minh cùng bằng chứng tính giờ và các trạm chưa đồng bộ.',
    schema: resultResponses.anomalies,
  })
  @ApiOperation({
    summary: 'API-66 · Danh sách bất thường',
    description:
      'tramChuaDongBo gồm cả trạm bridge thiếu xác nhận cho đúng mốc đóng cự ly hoặc vừa nhận thêm lượt gốc và cần đối soát lại. Dùng flagType=SHARED_GATE_CONFLICT hoặc DECODER_CLOCK_DRIFT để tìm kết quả cần xác minh RFID.',
  })
  anomalies(
    @Req() r: AuthRequest,
    @Param('maCuLy') id: string,
    @Query() d: AnomalyQuery,
  ) {
    return this.boards.anomalies(r.auth.userId, id, d);
  }
  @Get('operator/distances/:maCuLy/results')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Phiên bản đang xem, các phiên bản của cự ly và toàn bộ VĐV.',
    schema: {
      type: 'object',
      properties: {
        maCuLy: { type: 'string' },
        tenCuLy: { type: 'string' },
        phienBan: { type: 'object', nullable: true },
        cacPhienBan: { type: 'array', items: { type: 'object' } },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              maKQ_VDV: { type: 'string' },
              maDangKy: { type: 'string' },
              soBIB: { type: 'string', nullable: true },
              hoTen: { type: 'string', nullable: true },
              ttThiDau: { type: 'string' },
              chipTimeSeconds: { type: 'integer', nullable: true },
              gunTimeSeconds: { type: 'integer', nullable: true },
              hangGioiTinh: { type: 'integer', nullable: true },
              hangNhomTuoi: { type: 'integer', nullable: true },
            },
          },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'API-91 · Bảng kết quả đầy đủ cho BTC và PTCM',
    description:
      'Trả toàn bộ VĐV của phiên bản hiện hành (hoặc ?phienBan=), kể cả khi bảng còn PROVISIONAL, VERIFIED hay FINAL. Kèm danh sách các phiên bản của cự ly.',
  })
  fullResults(
    @Req() r: AuthRequest,
    @Param('maCuLy') id: string,
    @Query('phienBan') version?: string,
  ) {
    const v =
      version === undefined || version === '' ? undefined : Number(version);
    if (v !== undefined && (!Number.isInteger(v) || v < 1))
      throw new BadRequestException('phienBan phải là số nguyên dương.');
    return this.boards.results(r.auth.userId, id, v);
  }
  @Get('operator/registrations/:maDangKy/read-logs')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Lượt RFID thô, mốc qua trạm, phiếu dự phòng và lịch sử xử lý của đơn.',
    schema: resultResponses.readLogs,
  })
  @ApiOperation({
    summary: 'API-67 · Lượt đọc và lịch sử trạm',
    description:
      'mocQuaTram[].rfidReview cho biết lý do mốc cần xác minh. auditLog lưu sự kiện phát hiện và phép đo đồng hồ liên quan nếu có. REPLACE_INVALID_PASSAGE ghi chi tiết trước và sau khi thay mốc không hợp lệ, gắn với đúng đăng ký và trạm.',
  })
  logs(@Req() r: AuthRequest, @Param('maDangKy') id: string) {
    return this.boards.logs(r.auth.userId, id);
  }
  @Put('operator/results/:maKQ_VDV/resolve-anomaly')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Kết luận thi đấu sau khi xử lý bất thường và trạng thái của bảng kết quả.',
    schema: resultResponses.decision,
  })
  @ApiOperation({
    summary: 'API-68 · Xử lý bất thường',
    description:
      'Dùng UPDATE_STATION_TIME với maTram, timestampBoSung và lyDo khi có biên bản xác minh. SUPPLEMENT_STATION_TIME thay mốc INVALID bằng mốc thủ công, giữ lượt đọc gốc trong lịch sử. CONFIRM_FINISHED sẽ kiểm tra lại toàn bộ mốc. CONFIRM_WAVE_CANCELED chỉ dùng cho wave hủy trước giờ súng.',
  })
  resolve(
    @Req() r: AuthRequest,
    @Param('maKQ_VDV') id: string,
    @Body() d: ResolveAnomaly,
  ) {
    return this.boards.resolve(r.auth.userId, id, d);
  }
  @Post('operator/result-boards/:maPhienBan/verify')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Mã phiên bản và trạng thái VERIFIED sau xác minh.',
    schema: resultResponses.verified,
  })
  @ApiOperation({
    summary: 'API-69 · Xác minh bảng',
    description:
      'Trả 409 khi còn kết quả chờ xác minh. CANCELED_WAVE_SNAPSHOT_MISMATCH chỉ ra đơn của wave đã hủy còn thứ hạng, thời gian hoặc thông tin wave không khớp.',
  })
  @HttpCode(200)
  verify(@Req() r: AuthRequest, @Param('maPhienBan') id: string) {
    return this.boards.verify(r.auth.userId, id);
  }
  @Post('organizer/result-boards/:maPhienBan/finalize')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Mã phiên bản và trạng thái FINAL sau khi BTC chốt bảng.',
    schema: resultResponses.finalized,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'INCOMPLETE_STATION_SYNC nếu còn trạm thiếu xác nhận đồng bộ khi chốt thường. Bảng cần được xác minh và cự ly đã đóng.',
  })
  @ApiOperation({
    summary: 'API-70 · Chốt bảng',
    description:
      'Chốt thường yêu cầu trạm bridge đối soát đúng lần đóng, kể cả lượt gốc đến sau lần xác nhận trước. Chốt bất chấp cần lý do và chỉ bỏ qua thiếu xác nhận đồng bộ. Kết quả còn chờ xác minh RFID vẫn chặn chốt. Danh sách không khớp đơn đã duyệt trả 409 RESULT_ROSTER_MISMATCH. Dữ liệu wave hủy không khớp trả 409 CANCELED_WAVE_SNAPSHOT_MISMATCH.',
  })
  @HttpCode(200)
  finalize(
    @Req() r: AuthRequest,
    @Param('maPhienBan') id: string,
    @Body() d: Finalize,
  ) {
    return this.boards.finalize(r.auth.userId, id, d);
  }
  @Post('organizer/result-boards/:maPhienBan/publish')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Phiên bản đã công bố cùng thời điểm công bố bản này và lần công bố đầu của cự ly.',
    schema: resultResponses.published,
  })
  @ApiOperation({ summary: 'API-71 · Công bố bảng' })
  @HttpCode(200)
  publish(@Req() r: AuthRequest, @Param('maPhienBan') id: string) {
    return this.boards.publish(r.auth.userId, id);
  }
  @Post('runner/disputes')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({
    description: 'Mã khiếu nại mới và trạng thái mở đơn.',
    schema: resultResponses.openDispute,
  })
  @ApiOperation({ summary: 'API-72 · Gửi khiếu nại' })
  @multipart(['maKQ_VDV', 'loaiKhieuNai', 'moTa'])
  create(
    @Req() r: AuthRequest,
    @Body() d: ComplaintInput,
    @UploadedFiles() files: Record<string, Upload[]>,
  ) {
    return this.disputes.create(
      r.auth.userId,
      d,
      Object.values(files ?? {}).flat(),
    );
  }
  @Post('runner/disputes/:maKhieuNai/supplement')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Mã khiếu nại và trạng thái sau khi bổ sung minh chứng.',
    schema: resultResponses.openDispute,
  })
  @ApiOperation({ summary: 'API-73 · Bổ sung minh chứng' })
  @HttpCode(200)
  @multipart(['moTaBoSung'], [])
  supplement(
    @Req() r: AuthRequest,
    @Param('maKhieuNai') id: string,
    @Body() d: Supplement,
    @UploadedFiles() files: Record<string, Upload[]>,
  ) {
    return this.disputes.supplement(
      r.auth.userId,
      id,
      d,
      Object.values(files ?? {}).flat(),
    );
  }
  @Get('disputes')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trang danh sách khiếu nại trong phạm vi người dùng được truy cập.',
    schema: resultResponses.disputes,
  })
  @ApiOperation({ summary: 'API-74 · Danh sách khiếu nại' })
  list(@Req() r: AuthRequest, @Query() d: ComplaintQuery) {
    return this.disputes.list(r.auth.userId, d);
  }
  @Get('disputes/:maKhieuNai')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trả phiên bản gốc, hiện hành và đã đối chiếu. VĐV chỉ thấy loại thay đổi và lịch sử gồm hành động, thời điểm. BTC hoặc PTCM có quyền xử lý xem chi tiết nội bộ.',
    schema: resultResponses.disputeDetail,
  })
  @ApiOperation({ summary: 'API-75 · Chi tiết khiếu nại' })
  detail(@Req() r: AuthRequest, @Param('maKhieuNai') id: string) {
    return this.disputes.detail(r.auth.userId, id);
  }
  @Post('operator/disputes/:maKhieuNai/resolve')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trạng thái sau quyết định khiếu nại và hạn bổ sung nếu cần thêm thông tin.',
    schema: resultResponses.disputeDecision,
  })
  @ApiOperation({
    summary: 'API-76 · Quyết định khiếu nại',
    description:
      'Khi đổi phiên bản, đọc lại API-75 rồi gửi phienBanDaDoiChieu đúng bản hiện hành. Đề xuất cũ cần xét lại trước API-77. Nếu có nhiều mốc START, gửi maLuotDocStartDaChon trong duLieuDeXuatSua theo candidates của lỗi 409.',
  })
  @HttpCode(200)
  decideDispute(
    @Req() r: AuthRequest,
    @Param('maKhieuNai') id: string,
    @Body() d: Decision,
  ) {
    return this.disputes.resolve(r.auth.userId, id, d);
  }
  @Post('organizer/distances/:maCuLy/corrections')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({
    description:
      'Phiên bản mới, chứng nhận bị thu hồi và số job cấp lại. UPDATE_GUN_START có thêm doiChieuStart. Nếu cần chọn START, đối chiếu candidates trong lỗi 409 rồi gửi maLuotDocStartDaChon trong thayDoi.',
    schema: resultResponses.correction,
  })
  @ApiOperation({
    summary: 'API-77 · Tạo phiên bản hiệu chỉnh',
    description:
      'Không được thay đổi tập đơn khi hiệu chỉnh. Nếu danh sách không khớp, trả 409 RESULT_ROSTER_MISMATCH và giữ nguyên bảng cũ. Giữ chứng nhận khi nội dung không đổi. Nếu certificateTemplateRequired là true, BTC tải mẫu ở API-84 rồi yêu cầu cấp ở API-86 hoặc VĐV yêu cầu qua API-88.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID v4',
  })
  correct(
    @Req() r: AuthRequest,
    @Param('maCuLy') id: string,
    @Body() d: Correction,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.corrections.correct(r.auth.userId, id, key, d);
  }
}
@ApiExcludeController()
@Controller('dispute-evidence')
export class EvidenceDownloadController {
  constructor(@Inject(EvidenceService) private evidence: EvidenceService) {}
  @Get(':complaint/:file')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async download(
    @Param('complaint') id: string,
    @Param('file') file: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
  ) {
    return new StreamableFile(
      await this.evidence.download(id, file, expires, signature),
      {
        type: 'application/octet-stream',
        disposition: 'attachment; filename="evidence"',
      },
    );
  }
}
