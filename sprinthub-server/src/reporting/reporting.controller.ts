import {
  Controller,
  NotFoundException,
  Inject,
  UseGuards,
  UseInterceptors,
  Req,
  Param,
  Body,
  Query,
  UploadedFile,
  StreamableFile,
  Header,
  HttpCode,
  Get,
  Post,
  Patch,
  Put,
} from '@nestjs/common';
import {
  ApiTags,
  ApiParam,
  ApiOkResponse,
  ApiConflictResponse,
  ApiServiceUnavailableResponse,
  ApiOperation,
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
  ApiProduces,
  ApiAcceptedResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import { reportingResponses } from './reporting.responses.js';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import type { Upload } from '../registrations/files.js';
import { CertificatesService } from './certificates.service.js';
import { NotificationsService } from './notifications.service.js';
import { StatisticsService } from './statistics.service.js';
import {
  PublicResultsService,
  OptionalAccess,
} from './public-results.service.js';
import {
  Broadcast,
  InboxQuery,
  StatsQuery,
  ReportQuery,
  LayoutBody,
  DownloadQuery,
  RankingQuery,
} from './dto.js';
import { publicLeaderboardResponse } from './public-results.openapi.js';

const pdfType = 'application/pdf',
  excelType =
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function file(bytes: Buffer, type: string, disposition: string) {
  return new StreamableFile(bytes, { type, disposition, length: bytes.length });
}
@ApiTags('Thông báo, thống kê và chứng nhận')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller()
export class ReportingController {
  constructor(
    @Inject(NotificationsService) private notes: NotificationsService,
    @Inject(StatisticsService) private stats: StatisticsService,
    @Inject(CertificatesService) private cert: CertificatesService,
  ) {}
  @Post('organizer/races/:maGiai/notifications')
  @ApiCreatedResponse({
    description:
      'Số người nhận, trạng thái gửi và mã công việc khi có người nhận.',
    schema: reportingResponses.broadcast,
  })
  @ApiOperation({ summary: 'API-78 · Gửi thông báo theo phạm vi' })
  send(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body() body: Broadcast,
  ) {
    return this.notes.send(r.auth.userId, id, body);
  }
  @Get('organizer/races/:maGiai/notifications')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Các lần gửi thông báo gần nhất.',
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              maThongBao: { type: 'string' },
              tieuDe: { type: 'string', nullable: true },
              noiDung: { type: 'string' },
              guiLuc: { type: 'string' },
              soNguoiNhan: { type: 'integer' },
              soDaDoc: { type: 'integer' },
            },
          },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'API-100 · Lịch sử thông báo đã gửi',
    description:
      'Mỗi lần gửi: tiêu đề, nội dung, thời điểm, số người nhận và số người đã đọc. Tối đa 100 lần gần nhất.',
  })
  history(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return this.notes.history(r.auth.userId, id);
  }
  @Get('users/me/notifications')
  @ApiOkResponse({
    description: 'Trang thông báo cá nhân, tổng số và số thông báo chưa đọc.',
    schema: reportingResponses.inbox,
  })
  @ApiOperation({ summary: 'API-79 · Hộp thông báo cá nhân' })
  inbox(@Req() r: AuthRequest, @Query() q: InboxQuery) {
    return this.notes.inbox(r.auth.userId, q);
  }
  @Patch('users/me/notifications/:maThongBao/read')
  @ApiOkResponse({
    description: 'Mã thông báo và thời điểm đã đọc.',
    schema: reportingResponses.read,
  })
  @ApiOperation({ summary: 'API-80 · Đánh dấu đã đọc' })
  read(@Req() r: AuthRequest, @Param('maThongBao') id: string) {
    return this.notes.read(r.auth.userId, id);
  }
  @Patch('users/me/notifications/read-all')
  @ApiOkResponse({
    description: 'Số thông báo vừa được đánh dấu đã đọc.',
    schema: reportingResponses.readAll,
  })
  @ApiOperation({ summary: 'API-81 · Đọc tất cả thông báo' })
  readAll(@Req() r: AuthRequest) {
    return this.notes.readAll(r.auth.userId);
  }
  @Get('operator/races/:maGiai/statistics')
  @ApiOkResponse({
    description:
      'Thống kê tổng hợp, từng nhóm phân hạng, bộ lọc và phiên bản kết quả đã dùng.',
    schema: reportingResponses.statistics,
  })
  @ApiOperation({
    summary: 'API-82 · Thống kê của giải',
    description:
      'Nhóm theo cự ly, giới tính và ID nhóm tuổi. kitPending chỉ tính đơn đủ điều kiện bàn giao kit, gồm chip đang gán và wave chưa chạy. started cần START hợp lệ từ giờ súng, loại DNS và wave hủy. completionPercent bằng FINISHED / started × 100, trả null khi chưa có người xuất phát.',
  })
  statistics(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Query() q: StatsQuery,
  ) {
    return this.stats.summary(r.auth.userId, id, q);
  }
  @Get('organizer/races/:maGiai/reports/export')
  @ApiProduces(pdfType, excelType)
  @ApiOkResponse({
    description: 'Tệp báo cáo PDF hoặc Excel (.xlsx) theo tham số format.',
    schema: reportingResponses.report,
  })
  @ApiOperation({
    summary: 'API-83 · Xuất báo cáo',
    description: 'Dùng cùng bộ lọc, cách nhóm và quy tắc đếm với API-82.',
  })
  async report(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Query() q: ReportQuery,
  ) {
    const pdf = q.format === 'pdf';
    return file(
      await this.stats.export(r.auth.userId, id, q),
      pdf ? pdfType : excelType,
      'attachment; filename="race-report.' + (pdf ? 'pdf' : 'xlsx') + '"',
    );
  }
  @Put('organizer/races/:maGiai/certificate-template')
  @ApiOkResponse({
    description: 'Bố cục chứng nhận đã lưu, mã giải và thời điểm cập nhật.',
    schema: reportingResponses.template,
  })
  @ApiOperation({ summary: 'API-84 · Lưu mẫu chứng nhận' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['backgroundImage', 'layoutConfigJson'],
      properties: {
        backgroundImage: { type: 'string', format: 'binary' },
        layoutConfigJson: {
          type: 'string',
          description:
            'JSON {fields:[{key,x,y,fontSize?}]} dùng tọa độ point trên A4 ngang. Các key bắt buộc: fullName, bib, raceName, eventDate, distance, gunTime, chipTime, pace, version. Có thể thêm genderRank, ageGroupRank.',
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('backgroundImage', {
      limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
        fields: 1,
        fieldSize: 12000,
      },
    }),
  )
  save(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Body() d: LayoutBody,
    @UploadedFile() image?: Upload,
  ) {
    return this.cert.save(r.auth.userId, id, d.layoutConfigJson, image);
  }
  @Get('organizer/races/:maGiai/certificate-template')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Bố cục đã lưu, null nếu chưa có mẫu.',
    schema: {
      type: 'object',
      properties: {
        raceId: { type: 'string' },
        layout: { type: 'object', nullable: true },
        updatedAt: { type: 'string', nullable: true },
      },
    },
  })
  @ApiOperation({
    summary: 'API-98 · Đọc mẫu chứng nhận đã lưu',
    description:
      'Trả layout đã lưu (null nếu chưa có). Ảnh nền lấy ở .../certificate-template/background.',
  })
  readTemplate(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return this.cert.template(r.auth.userId, id);
  }
  @Get('organizer/races/:maGiai/certificate-template/background')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('image/png', 'image/jpeg')
  @ApiOkResponse({
    description: 'Ảnh nền PNG hoặc JPEG.',
    content: {
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'API-99 · Ảnh nền của mẫu chứng nhận đã lưu' })
  async templateBackground(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    const bg = await this.cert.templateBackground(r.auth.userId, id);
    return file(bg.data, bg.type, 'inline; filename="certificate-background"');
  }
  @Get('organizer/races/:maGiai/certificate-template/preview')
  @ApiProduces(pdfType)
  @ApiOkResponse({
    description: 'Tệp PDF xem trước mẫu chứng nhận.',
    schema: reportingResponses.preview,
  })
  @ApiOperation({ summary: 'API-85 · Xem trước PDF' })
  async preview(@Req() r: AuthRequest, @Param('maGiai') id: string) {
    return file(
      await this.cert.preview(r.auth.userId, id),
      pdfType,
      'inline; filename="preview.pdf"',
    );
  }
  @Post('organizer/distances/:maCuLy/certificates/generate-batch')
  @HttpCode(202)
  @ApiAcceptedResponse({
    description:
      'Đã ghi nhận lô tạo chứng nhận. Dùng mã lô và phiên bản để theo dõi tiến độ.',
    schema: reportingResponses.certificateBatch,
  })
  @ApiOperation({
    summary: 'API-86 · Tạo chứng nhận hàng loạt',
    description:
      'Tạo hoặc xếp lại tác vụ đã hủy hay hết lượt thử nếu VĐV vẫn FINISHED trên phiên bản hiện hành, có mẫu và chưa được cấp chứng nhận hợp lệ.',
  })
  batch(@Req() r: AuthRequest, @Param('maCuLy') id: string) {
    return this.cert.generate(r.auth.userId, id);
  }
  @Get('organizer/distances/:maCuLy/certificates/batch-status')
  @ApiOkResponse({
    description:
      'Tiến độ cấp chứng nhận, số thành công, đang chờ, thất bại và các kết quả lỗi.',
    schema: reportingResponses.batchStatus,
  })
  @ApiOperation({
    summary: 'API-87 · Tiến độ cấp chứng nhận',
    description:
      'TEMPLATE_REQUIRED khi thiếu mẫu chính thức. PARTIAL khi còn VĐV chưa nhận và không còn tác vụ chạy hoặc lỗi. Đếm cả chứng nhận còn hiệu lực từ phiên bản trước.',
  })
  status(@Req() r: AuthRequest, @Param('maCuLy') id: string) {
    return this.cert.status(r.auth.userId, id);
  }
  @Get('runner/results/:maKQ_VDV/certificate')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('application/json', pdfType)
  @ApiOkResponse({
    description:
      'Mặc định trả thông tin chứng nhận hiện tại hoặc chứng nhận thay thế. Với download=true, chứng nhận hợp lệ được trả dưới dạng PDF.',
    content: reportingResponses.certificate,
  })
  @ApiConflictResponse({
    description:
      'CERT_TEMPLATE_REQUIRED khi chưa có mẫu hoặc CERT_ADMIN_REQUIRED khi BTC phải khởi động lại lô.',
  })
  @ApiServiceUnavailableResponse({
    description:
      'CERT_PENDING đang chờ, CERT_PROCESSING đang tạo, CERT_RETRY_WAIT đang chờ tới lịch thử lại.',
  })
  @ApiOperation({
    summary: 'API-88 · Chứng nhận của tôi',
    description:
      'issuedVersion là phiên bản cấp chứng nhận, currentVersion là phiên bản đã công bố mới nhất. Giữ chứng nhận cũ nếu thành tích không đổi.',
  })
  async certificate(
    @Req() r: AuthRequest,
    @Param('maKQ_VDV') id: string,
    @Query() q: DownloadQuery,
  ) {
    const result = await this.cert.runner(
      r.auth.userId,
      id,
      q.download === 'true',
    );
    return Buffer.isBuffer(result)
      ? file(result, pdfType, 'attachment; filename="certificate.pdf"')
      : result;
  }
}
@ApiTags('Tra cứu thành tích')
@Controller('public')
export class PublicResultsController {
  constructor(
    @Inject(PublicResultsService) private service: PublicResultsService,
  ) {}
  @Get('distances/:maCuLy/result-versions')
  @UseGuards(OptionalAccess)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({
    description:
      'Danh sách phiên bản theo quyền truy cập và số phiên bản được chọn mặc định.',
    schema: reportingResponses.versions,
  })
  @ApiOperation({
    summary: 'API-89 · Lịch sử phiên bản (Bearer tùy chọn)',
    description:
      'Khách có thể bấm Try it out ngay để xem các phiên bản PUBLISHED của giải hiển thị công khai. Để xem cả phiên bản nội bộ, dùng Authorize với token của chủ giải hoặc nhân sự chuyên môn đang được phân công quyền VIEW_PROVISIONAL_RESULTS tại giải đó. Gửi token không hợp lệ sẽ nhận HTTP 401.',
    security: [{ bearer: [] }, {}],
  })
  versions(@Req() r: Partial<AuthRequest>, @Param('maCuLy') id: string) {
    return this.service.versions(id, r.auth?.userId);
  }
  @Get(':scope/:id/leaderboard')
  @Header('Cache-Control', 'no-store')
  @ApiParam({ name: 'scope', enum: ['distances', 'races'] })
  @ApiParam({
    name: 'id',
    description: 'Mã cự ly với distances, mã giải với races.',
  })
  @ApiOperation({
    summary: 'API-90 · Bảng xếp hạng công khai và tra cứu BIB',
    description:
      'distances giữ bảng đã công bố. races cần soBIB và cho tra tiến trình tạm thời nếu BTC mở theo dõi. Mốc công khai dừng tại chỗ đứt chuỗi trạm bắt buộc.',
  })
  @ApiOkResponse(publicLeaderboardResponse)
  board(
    @Param('scope') scope: string,
    @Param('id') id: string,
    @Query() q: RankingQuery,
  ) {
    if (scope === 'races') return this.service.progress(id, q);
    if (scope === 'distances') return this.service.board(id, q);
    throw new NotFoundException();
  }
}
