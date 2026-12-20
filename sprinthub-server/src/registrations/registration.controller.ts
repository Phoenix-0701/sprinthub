import {
  Body,
  Controller,
  Get,
  Headers,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { registrationResponses } from './registration.responses.js';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AccessTokenGuard,
  type AuthRequest,
} from '../auth/access-token.guard.js';
import {
  RegisterInput,
  ExcelInput,
  ManualInput,
  OnlineInput,
  OrderQuery,
} from './registration.dto.js';
import { RegistrationService } from './registration.service.js';
import { PaymentService } from './payment.service.js';
import { roster, type Upload } from './files.js';
const keyHeader = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID v4 dùng lại khi thử lại cùng yêu cầu',
  });
@ApiTags('Đăng ký & thanh toán')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller()
export class RegistrationController {
  constructor(
    @Inject(RegistrationService) private reg: RegistrationService,
    @Inject(PaymentService) private pay: PaymentService,
  ) {}
  @Post('registrations')
  @keyHeader()
  @ApiCreatedResponse({
    description:
      'Đơn đăng ký, hạn giữ chỗ, số tiền phải thu và thông tin phân hạng đã chốt khi đăng ký.',
    schema: registrationResponses.registration,
  })
  @ApiOperation({
    summary: 'API-38 · Đăng ký một cự ly',
    description:
      'Cự ly có phí cần BTC lưu ngân hàng và số tài khoản trước. Thiếu thông tin trả 409 PAYMENT_ACCOUNT_REQUIRED.',
  })
  create(
    @Req() r: AuthRequest,
    @Body() d: RegisterInput,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.reg.create(r.auth.userId, d, key);
  }
  @Post('registrations/group-excel')
  @ApiCreatedResponse({
    description: 'Số lượng và danh sách đơn của nhóm đăng ký từ tệp Excel.',
    schema: registrationResponses.group,
  })
  @ApiOperation({
    summary: 'API-39 · Đăng ký nhóm từ Excel',
    description:
      'Tệp .xlsx một sheet, 1–50 VĐV. Cột văn bản bắt buộc email, coAo. Có thể thêm nhomThiDau, tenGiamHo, sdtGiamHo, quanHeGiamHo. Đăng ký thay cần quyền đại diện của giải. Mỗi VĐV có đơn riêng. Nếu có lỗi, cả danh sách không được lưu. Tối đa 2 MiB nén, 500 mục và 12 MiB giải nén, thời gian đọc 8 giây.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['maCuLy', 'dongYDieuLe', 'phienBanDieuLe', 'fileExcel'],
      properties: {
        maCuLy: { type: 'string' },
        dongYDieuLe: { type: 'boolean' },
        phienBanDieuLe: { type: 'string' },
        fileExcel: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('fileExcel', {
      limits: {
        fileSize: 2 * 1024 * 1024,
        files: 1,
        fields: 3,
        fieldSize: 1024,
      },
    }),
  )
  async group(
    @Req() r: AuthRequest,
    @Body() d: ExcelInput,
    @UploadedFile() f: Upload,
  ) {
    const ownEmail = await this.reg.rosterScope(r.auth.userId, d);
    return this.reg.group(r.auth.userId, d, await roster(f, ownEmail));
  }
  @Get('runner/registrations')
  @ApiOkResponse({
    description: 'Trang danh sách đơn đăng ký của VĐV.',
    schema: registrationResponses.list,
  })
  @ApiOperation({ summary: 'API-40 · Danh sách đơn của tôi' })
  list(@Req() r: AuthRequest, @Query() q: OrderQuery) {
    return this.reg.list(r.auth.userId, q);
  }
  @Get('runner/registrations/:maDangKy')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Đơn đăng ký với wave, giao dịch và thành tích theo từng phiên bản kết quả.',
    schema: registrationResponses.detail,
  })
  @ApiOperation({
    summary: 'API-41 · Chi tiết đơn của tôi',
    description:
      'Đơn có phí đang giữ chỗ trả chuyenKhoan gồm tên ngân hàng, số tài khoản và QR tùy chọn lấy từ đúng giải của đơn.',
  })
  detail(@Req() r: AuthRequest, @Param('maDangKy') id: string) {
    return this.reg.detail(r.auth.userId, id);
  }
  @Post('payments/online/create')
  @keyHeader()
  @ApiCreatedResponse({
    description:
      'Mã giao dịch, số tiền theo đơn và URL chuyển đến VNPAY Sandbox.',
    schema: registrationResponses.onlinePayment,
  })
  @ApiOperation({
    summary: 'API-42 · Tạo URL VNPay Sandbox (đang phát triển trên web)',
    description:
      'Chỉ dành cho tích hợp Sandbox đã cấu hình. Web hiển thị VNPay đang phát triển. Web hiện dùng chuyển khoản vào tài khoản BTC và nộp biên lai qua API-44.',
  })
  online(
    @Req() r: AuthRequest,
    @Body() d: OnlineInput,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.pay.online(r.auth.userId, key, d, r.ip ?? '127.0.0.1');
  }
  @Post('payments/manual-transfer')
  @keyHeader()
  @ApiCreatedResponse({
    description:
      'Giao dịch chuyển khoản đã nhận biên lai và đang chờ đối soát.',
    schema: registrationResponses.manualPayment,
  })
  @ApiOperation({ summary: 'API-44 · Gửi biên lai chuyển khoản' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['maDangKy', 'fileAnhBienLai'],
      properties: {
        maDangKy: { type: 'string' },
        fileAnhBienLai: { type: 'string', format: 'binary' },
        ghiChuChuyenKhoan: { type: 'string' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('fileAnhBienLai', {
      limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
        fields: 2,
        fieldSize: 2048,
      },
    }),
  )
  manual(
    @Req() r: AuthRequest,
    @Body() d: ManualInput,
    @UploadedFile() f: Upload,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.pay.manual(r.auth.userId, key, d, f);
  }
}
@ApiTags('VNPay Sandbox')
@Controller('payments/online/webhook')
export class IpnController {
  constructor(@Inject(PaymentService) private pay: PaymentService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Phản hồi IPN gửi cho VNPAY. Đọc RspCode để biết kết quả xử lý giao dịch kể cả khi HTTP trả 200.',
    schema: registrationResponses.acknowledgement,
  })
  @ApiOperation({
    summary: 'API-43 · IPN GET từ VNPay (đang phát triển trên web)',
    description:
      'Nhận IPN từ VNPay Sandbox. Không dùng để xác nhận chuyển khoản QR của BTC.',
  })
  ipn(@Query() query: Record<string, string>) {
    return this.pay.callback(query);
  }
  @Post()
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Phản hồi IPN gửi cho VNPAY. Đọc RspCode để biết kết quả xử lý giao dịch kể cả khi HTTP trả 200.',
    schema: registrationResponses.acknowledgement,
  })
  @ApiOperation({
    summary:
      'API-43 · IPN với tham số VNPay qua JSON (đang phát triển trên web)',
    description:
      'Nhận IPN từ VNPay Sandbox. Không dùng để xác nhận chuyển khoản QR của BTC.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: { type: 'string' },
      example: {
        vnp_TmnCode: 'YOURCODE',
        vnp_TxnRef: 'maGiaoDich',
        vnp_TransactionNo: '12345678',
        vnp_Amount: '10000000',
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_SecureHash: 'HMAC-SHA512',
      },
    },
  })
  post(@Body() body: Record<string, string>) {
    return this.pay.callback(body);
  }
}
