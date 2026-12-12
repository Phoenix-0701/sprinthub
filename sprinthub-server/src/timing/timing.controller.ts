import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiSecurity,
  ApiConsumes,
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/http/error-response.dto.js';
import { timingResponses } from './timing.responses.js';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { transact, conflict } from '../registrations/transactions.js';
import type { Upload } from '../registrations/files.js';
import {
  HeartbeatGuard,
  StationKeyGuard,
  stationScope,
  staffScope,
  type TimingRequest,
} from './access.js';
import { recordHeartbeat } from './heartbeat.js';
import { OperatorService } from './operator.service.js';
import { ReadsService } from './reads.service.js';
import {
  DashboardQuery,
  HeartbeatInput,
  GunInput,
  AdjustInput,
  CloseInput,
  LiveRead,
  BatchInput,
  BackupInput,
  ImportInput,
} from './timing.dto.js';
const member = () =>
  applyDecorators(UseGuards(AccessTokenGuard), ApiBearerAuth());
const readerForbidden = () =>
  ApiForbiddenResponse({
    type: ErrorResponseDto,
    description:
      'CHECKPOINT_SCOPE_MISMATCH khi khóa thuộc trạm khác. BRIDGE_READER_REQUIRED khi maDauDoc khác mã hộp đã gán cho trạm bridge.',
  });
const bridge = () =>
  applyDecorators(
    UseGuards(StationKeyGuard),
    ApiSecurity('stationKey'),
    readerForbidden(),
  );
@ApiTags('Điều hành & RFID')
@Controller()
export class TimingController {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(OperatorService) private ops: OperatorService,
    @Inject(ReadsService) private reads: ReadsService,
  ) {}
  @Get('operator/races/:maGiai/dashboard')
  @member()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Tình hình cự ly, wave, trạm và trạng thái đồng bộ của từng đầu đọc.',
    schema: timingResponses.dashboard,
  })
  @ApiOperation({
    summary: 'API-56 · Dashboard điều hành',
    description:
      'dauDoc trả tình trạng decoder, hai phép đo đồng hồ và lý do chưa sẵn sàng. Sau khi đóng cự ly, allDataSynced của trạm bridge trở lại false khi có lượt mới và chờ đối soát lại.',
  })
  dashboard(
    @Req() req: AuthRequest,
    @Param('maGiai') id: string,
    @Query() q: DashboardQuery,
  ) {
    return this.ops.dashboard(req.auth.userId, id, q.maCuLy);
  }
  @Post('rfid/stations/:maTram/heartbeat')
  @HttpCode(200)
  @UseGuards(HeartbeatGuard)
  @ApiBearerAuth()
  @ApiSecurity('stationKey')
  @readerForbidden()
  @ApiOkResponse({
    description:
      'Thời gian máy chủ và kết quả đánh giá heartbeat, độ lệch đồng hồ và bộ đệm.',
    schema: timingResponses.heartbeat,
  })
  @ApiOperation({
    summary: 'API-57 · Nhịp trạm và độ lệch đồng hồ',
    description:
      'Trạm bridge dùng khóa trạm và đúng mã hộp. Dùng JWT của nhân sự trực trạm thay khóa ở trạm bridge sẽ nhận 403 BRIDGE_READER_REQUIRED. Bridge đọc lại hộp sau khi nhận timingClosedAt rồi gửi reconciledForCloseAt. Server chỉ xác nhận khi ACK liên tiếp đã bao phủ các lượt RFID đã lưu của hộp tại trạm. Trạm chưa gán hộp hỗ trợ JWT theo phân công.',
  })
  heartbeat(
    @Req() req: TimingRequest,
    @Param('maTram') id: string,
    @Body() d: HeartbeatInput,
  ) {
    const received =
      (req.res?.locals.receivedAt as Date | undefined) ?? new Date();
    return transact(this.db, async (tx) => {
      if (req.stationId) stationScope(req.stationId, id);
      else await staffScope(tx, req.auth.userId, id, false);
      return recordHeartbeat(tx, id, d, received, !!req.stationId);
    });
  }
  @Post('operator/waves/:maWave/gun-start')
  @HttpCode(200)
  @member()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID v4 cho một lệnh xuất phát',
  })
  @ApiOkResponse({
    description:
      'Giờ súng của wave. alreadyStarted cho biết wave đã xuất phát trước yêu cầu này.',
    schema: timingResponses.gunStart,
  })
  @ApiOperation({
    summary: 'API-58 · Xuất phát wave',
    description:
      'Trạm bridge cần heartbeat mới, decoder hoạt động và đồng hồ đạt ngưỡng cả hai đường truyền. Lỗi 409 STATIONS_NOT_READY_FOR_START hoặc STATION_CLOCK_OUT_OF_SYNC.',
  })
  gun(
    @Req() req: AuthRequest,
    @Param('maWave') id: string,
    @Body() d: GunInput,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.ops.gun(req.auth.userId, id, key, d);
  }
  @Put('operator/waves/:maWave/adjust-gun-start')
  @member()
  @ApiOkResponse({
    description:
      'Giờ súng sau hiệu chỉnh, phiên bản kết quả và số lượng VĐV theo phân loại.',
    schema: timingResponses.adjustedGunStart,
  })
  @ApiOperation({ summary: 'API-59 · Hiệu chỉnh giờ súng' })
  adjust(
    @Req() req: AuthRequest,
    @Param('maWave') id: string,
    @Body() d: AdjustInput,
  ) {
    return this.ops.adjust(req.auth.userId, id, d);
  }
  @Post('operator/distances/:maCuLy/close')
  @HttpCode(200)
  @member()
  @ApiOkResponse({
    description:
      'Kết quả đóng cự ly, hủy toàn cự ly hoặc hủy một wave. Các cờ alreadyClosed và alreadyCanceled nhận diện thao tác đã thực hiện.',
    schema: timingResponses.close,
  })
  @ApiOperation({
    summary: 'API-60 · Đóng thi đấu hoặc hủy cự ly chưa xuất phát',
    description:
      'CLOSE yêu cầu đã xử lý mọi wave chờ. HTTP 409 DISTANCE_HAS_WAITING_WAVES trả pendingWaves. BTC dùng CANCEL_WAVE kèm maWave, lyDoHuy để hủy một wave đang chờ, hoặc CANCEL kèm lyDoHuy để hủy toàn cự ly chưa xuất phát.',
  })
  @ApiBody({ type: CloseInput, required: false })
  close(
    @Req() req: AuthRequest,
    @Param('maCuLy') id: string,
    @Body() d: CloseInput,
  ) {
    return this.ops.close(req.auth.userId, id, d);
  }
  @Post('rfid/reads')
  @HttpCode(200)
  @bridge()
  @ApiOkResponse({
    description:
      'Kết quả tiếp nhận một lượt đọc. Lượt đọc trùng được trả về với trạng thái DUPLICATE.',
    schema: timingResponses.liveRead,
  })
  @ApiOperation({
    summary: 'API-61 · Lượt đọc trực tiếp',
    description:
      'Trạm bridge yêu cầu đúng maDauDoc. Ghi thêm lượt gốc sau khi đã đối soát sẽ hủy xác nhận của trạm, kể cả khi lọc dội. Gửi lại cùng lượt đã ghi giữ nguyên xác nhận.',
  })
  async live(@Req() req: TimingRequest, @Body() d: LiveRead) {
    stationScope(req.stationId, d.maTram);
    const row = {
      maLuotDoc: d.maLuotDoc,
      maChip: d.maChip,
      timestampGoc: d.timestampGoc,
      seqNo: d.seqNo,
    };
    const {
      items: [item],
    } = await this.reads.ingest(
      d.maTram,
      d.maDauDoc,
      [row],
      'RFID_READER_LIVE',
    );
    if (item.status === 'CONFLICT_PAYLOAD' || item.status === 'REJECTED')
      conflict(item.code ?? item.status, 'Lượt đọc chưa được chấp nhận.');
    return item;
  }
  @Post('rfid/reads/batch-sync')
  @HttpCode(200)
  @bridge()
  @ApiOkResponse({
    description: 'Kết quả xử lý riêng từng lượt đọc trong lô đồng bộ của trạm.',
    schema: timingResponses.readBatch,
  })
  @ApiOperation({
    summary: 'API-62 · Đồng bộ bộ đệm trạm',
    description:
      'Trạm bridge từ chối cả lô nếu maDauDoc sai. Lượt gốc mới yêu cầu đối soát lại sau đóng. Gửi lại cùng mã và nội dung giữ nguyên xác nhận.',
  })
  batch(@Req() req: TimingRequest, @Body() d: BatchInput) {
    stationScope(req.stationId, d.maTram);
    return this.reads.ingest(
      d.maTram,
      d.maDauDoc,
      d.reads,
      'RFID_READER_OFFLINE_SYNC',
    );
  }
  @Post('rfid/station-backup-note')
  @member()
  @ApiCreatedResponse({
    description:
      'Mã biên bản dự phòng, trạm liên quan và thời điểm lập biên bản.',
    schema: timingResponses.backupNote,
  })
  @ApiOperation({ summary: 'API-63 · Lập phiếu dự phòng tại trạm' })
  note(@Req() req: AuthRequest, @Body() d: BackupInput) {
    return this.reads.note(req.auth.userId, d);
  }
  @Post('operator/rfid/import-backup-file')
  @HttpCode(200)
  @member()
  @ApiOkResponse({
    description: 'Kết quả từng lượt đọc sau khi nhập tệp dự phòng.',
    schema: timingResponses.readBatch,
  })
  @ApiOperation({ summary: 'API-64 · Nhập tệp lượt đọc dự phòng' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['fileLuotDoc', 'maTram', 'maDauDoc', 'lyDoImport'],
      properties: {
        fileLuotDoc: { type: 'string', format: 'binary' },
        maTram: { type: 'string' },
        maDauDoc: { type: 'string' },
        lyDoImport: { type: 'string' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('fileLuotDoc', {
      limits: { fileSize: 1024 * 1024, files: 1, fields: 3, fieldSize: 4096 },
    }),
  )
  importFile(
    @Req() req: AuthRequest,
    @Body() d: ImportInput,
    @UploadedFile() f?: Upload,
  ) {
    return this.reads.importFile(req.auth.userId, d, f);
  }
}
