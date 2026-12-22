import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import { operationResponses } from './operations.responses.js';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import {
  OrganizerQuery,
  QueueQuery,
  ReconcileInput,
  ApproveInput,
  RejectInput,
  BibInput,
  LookupQuery,
  BindInput,
  ReplaceInput,
  HandoverInput,
  HandoverQuery,
} from './operations.dto.js';
import { OrderQueries } from './order-queries.service.js';
import { OrderManagement } from './order-management.service.js';
import { RaceKitService } from './race-kit.service.js';
@ApiTags('Đối soát, BIB & Race-kit')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller()
export class OperationsController {
  constructor(
    @Inject(OrderQueries) private read: OrderQueries,
    @Inject(OrderManagement) private manage: OrderManagement,
    @Inject(RaceKitService) private kits: RaceKitService,
  ) {}
  @Get('organizer/races/:maGiai/registrations')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trang danh sách đơn theo giải và trạng thái thanh toán, duyệt, nhận race kit.',
    schema: operationResponses.list,
  })
  @ApiOperation({ summary: 'API-45 · Danh sách đơn của giải' })
  registrations(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Query() data: OrganizerQuery,
  ) {
    return this.read.registrations(r.auth.userId, id, data);
  }
  @Get('organizer/registrations/:maDangKy')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Hồ sơ đơn dành cho BTC, gồm snapshot đăng ký, giám hộ, lịch sử BIB, giao dịch, hoàn tiền và nhật ký.',
    schema: operationResponses.detail,
  })
  @ApiOperation({ summary: 'API-46 · Hồ sơ và lịch sử đối soát' })
  detail(@Req() r: AuthRequest, @Param('maDangKy') id: string) {
    return this.read.detail(r.auth.userId, id);
  }
  @Get('organizer/races/:maGiai/payments/pending-reconciliation')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trang các khoản cần đối soát, kèm nguyên nhân vào hàng đợi và trạng thái giao dịch.',
    schema: operationResponses.reconciliationQueue,
  })
  @ApiOperation({
    summary: 'API-47 · Giao dịch cần xử lý',
    description:
      'Giữ ba nhóm cũ. AMOUNT_MISMATCH lọc sai số tiền/tiền tệ. REFUND_PENDING gồm các khoản cần hoàn, cả thu dư, trả trễ và đơn đã thu tiền còn chờ duyệt khi wave đầu tiên của giải xuất phát. Áp dụng toàn giải, không tự chuyển tiền. Mỗi giao dịch chỉ hiện một lần với loại gốc. conLai là số tiền giao dịch trừ các khoản hoàn thành công. lyDoHoan ưu tiên khoản đang yêu cầu hoặc xử lý, sau đó đến khoản thất bại. Khi đơn bị khóa duyệt và chỉ còn lịch sử hoàn thành công, lý do của số dư là LATE_PAYMENT_REGISTRATION_LOCKED. soTienCongBao và tienTeCongBao là số tiền và tiền tệ từ IPN sai số tiền gần nhất, có thể null.',
  })
  queue(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Query() data: QueueQuery,
  ) {
    return this.read.queue(r.auth.userId, id, data);
  }
  @Patch('organizer/payments/:maGiaoDich/reconcile')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Trạng thái giao dịch và thanh toán của đơn sau đối soát thủ công.',
    schema: operationResponses.reconciled,
  })
  @ApiOperation({
    summary: 'API-48 · Đối soát biên lai',
    description:
      'Khi từ chối biên lai giữ suất, nếu còn khoản đã thu chờ hoàn qua giao dịch khác, đơn chuyển sang PAID_WAITLIST_OR_REFUND và không được gia hạn giữ chỗ. Sau khi giải xuất phát, đơn chờ duyệt bị từ chối và giải phóng suất.',
  })
  reconcile(
    @Req() r: AuthRequest,
    @Param('maGiaoDich') id: string,
    @Body() data: ReconcileInput,
  ) {
    return this.manage.reconcile(r.auth.userId, id, data);
  }
  @Post('organizer/registrations/:maDangKy/approve')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Đơn đã duyệt, số BIB, mã QR và wave được gán.',
    schema: operationResponses.approved,
  })
  @ApiOperation({
    summary: 'API-49 · Duyệt và cấp BIB',
    description:
      'Dùng chung nguồn BIB toàn giải, ưu tiên giữ số cho cự ly có ít lựa chọn. Có thể duyệt trước và gán wave sau tại API-51.',
  })
  approve(
    @Req() r: AuthRequest,
    @Param('maDangKy') id: string,
    @Body() data: ApproveInput,
  ) {
    return this.manage.approve(r.auth.userId, id, data);
  }
  @Post('organizer/registrations/:maDangKy/reject')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @ApiOkResponse({
    description: 'Đơn đã từ chối và mã yêu cầu hoàn tiền nếu có.',
    schema: operationResponses.rejected,
  })
  @ApiOperation({ summary: 'API-50 · Từ chối hồ sơ' })
  reject(
    @Req() r: AuthRequest,
    @Param('maDangKy') id: string,
    @Body() data: RejectInput,
  ) {
    return this.manage.reject(r.auth.userId, id, data);
  }
  @Put('organizer/registrations/:maDangKy/change-bib')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Số BIB và wave của đơn sau khi thay đổi.',
    schema: operationResponses.changedBib,
  })
  @ApiOperation({
    summary: 'API-51 · Đổi BIB hoặc wave',
    description:
      'Dùng BIB trong dải cự ly, duy nhất trong giải. Khi đã có wave, chỉ chuyển sang wave muộn hơn cùng cự ly khi cả hai còn chờ và có lịch.',
  })
  changeBib(
    @Req() r: AuthRequest,
    @Param('maDangKy') id: string,
    @Body() data: BibInput,
  ) {
    return this.manage.changeBib(r.auth.userId, id, data);
  }
  @Get('staff/race-kit/lookup')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Thông tin tại quầy race kit, điều kiện gắn chip, bàn giao và lý do còn vướng.',
    schema: operationResponses.lookup,
  })
  @ApiOperation({
    summary: 'API-52 · Tra cứu tại quầy',
    description:
      'Cần wave đang chờ và cự ly chưa đóng. coTheGanSauKhiXacMinhGiamHo cho phép tiếp tục sau đối chiếu giám hộ ở API-53.',
  })
  lookup(@Req() r: AuthRequest, @Query() data: LookupQuery) {
    return this.kits.lookup(r.auth.userId, data);
  }
  @Post('staff/race-kit/bind-chip')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({
    description: 'Đơn đăng ký và chip RFID vừa gắn.',
    schema: operationResponses.boundChip,
  })
  @ApiOperation({ summary: 'API-53 · Gán chip RFID' })
  bind(@Req() r: AuthRequest, @Body() data: BindInput) {
    return this.kits.bind(r.auth.userId, data);
  }
  @Put('staff/race-kit/replace-chip')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Mã chip cũ và chip thay thế của đơn.',
    schema: operationResponses.replacedChip,
  })
  @ApiOperation({ summary: 'API-54 · Thay chip trước xuất phát' })
  replace(@Req() r: AuthRequest, @Body() data: ReplaceInput) {
    return this.kits.replace(r.auth.userId, data);
  }
  @Post('staff/race-kit/confirm-handover')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Trạng thái nhận race kit, người bàn giao và thời điểm bàn giao.',
    schema: operationResponses.handover,
  })
  @ApiOperation({ summary: 'API-55 · Bàn giao bộ race-kit' })
  handover(@Req() r: AuthRequest, @Body() data: HandoverInput) {
    return this.kits.handover(r.auth.userId, data);
  }
  @Get('staff/races/:maGiai/race-kit/handovers')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Tổng hợp race-kit đã phát của giải (tổng, đã phát, còn lại, hôm nay, của tôi, theo cự ly) và trang danh sách đã phát, mới nhất trước.',
    schema: operationResponses.handovers,
  })
  @ApiOperation({
    summary: 'API-101 · Danh sách race-kit đã phát',
    description:
      'Cùng phạm vi với API-52: Ban tổ chức của giải hoặc nhân viên quầy race-kit đang hoạt động. Tổng hợp chỉ tính đơn đã duyệt và đã thanh toán. phamVi=today tính theo ngày giờ Việt Nam (UTC+7); phamVi=pending liệt kê VĐV đủ điều kiện mà chưa nhận kit, xếp theo BIB. q tìm theo tên hoặc số BIB, không phân biệt hoa thường.',
  })
  handovers(
    @Req() r: AuthRequest,
    @Param('maGiai') id: string,
    @Query() data: HandoverQuery,
  ) {
    return this.kits.handovers(r.auth.userId, id, data);
  }
}
