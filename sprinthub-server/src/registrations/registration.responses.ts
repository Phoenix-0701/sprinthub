import {
  Gender,
  OrderPaymentStatus,
  OrderApprovalStatus,
  RaceKitStatus,
  TransactionStatus,
  LeaderboardStatus,
  CompetitionStatus,
  CertificateStatus,
  ReservationStatus,
} from '@prisma/client';
import {
  textValue,
  integer,
  numeric,
  timestamp,
  decimalString,
  objectSchema,
  arrayOf,
  nullable,
  values,
  paginated,
} from '../common/http/response-schema.js';

const registrationFields = {
  maDangKy: textValue,
  maGiai: textValue,
  coAo: nullable(textValue),
  soTienPhaiThu: nullable(numeric),
  donViTienTe: textValue,
  ttThanhToan: values(...Object.values(OrderPaymentStatus)),
  ttDuyet: values(...Object.values(OrderApprovalStatus)),
  ttNhanRaceKit: values(...Object.values(RaceKitStatus)),
  soBib: nullable(textValue),
  giuCho: values(...Object.values(ReservationStatus)),
  paymentExpiresAt: nullable(timestamp),
  gioiTinhPhanHang: nullable(values(...Object.values(Gender))),
  tuoiNgayDua: nullable(integer),
  maNhomTuoi: nullable(textValue),
  tenNhomTuoi: nullable(textValue),
  phienBanDieuLe: nullable(textValue),
};

const registration = objectSchema(registrationFields);

const paymentFields = {
  maGiaoDich: textValue,
  maDangKy: textValue,
  soTien: numeric,
  tienTe: textValue,
};

export const registrationResponses = {
  registration: registration,
  group: objectSchema({ count: integer, items: arrayOf(registration) }),
  list: paginated(registration),
  detail: objectSchema(
    {
      ...registrationFields,
      chuyenKhoan: nullable(
        objectSchema({
          tenNganHang: textValue,
          soTaiKhoan: textValue,
          maQRThanhToan: nullable(textValue),
        }),
      ),
      maQR: nullable(textValue),
      wave: nullable(
        objectSchema({
          id: textValue,
          name: textValue,
          scheduledStartTime: nullable(timestamp),
        }),
      ),
      giaoDich: arrayOf(
        objectSchema({
          onlinePayment: nullable(
            objectSchema({ gatewayName: nullable(textValue) }),
          ),
          id: textValue,
          status: values(...Object.values(TransactionStatus)),
          currency: textValue,
          transactionTime: timestamp,
          amount: decimalString,
        }),
      ),
      ketQua: arrayOf(
        objectSchema({
          athleteResult: objectSchema({
            eCertificate: nullable(
              objectSchema({
                pdfFileUrl: textValue,
                id: textValue,
                validityStatus: values(...Object.values(CertificateStatus)),
              }),
            ),
            id: textValue,
            chipTimeSeconds: nullable(integer),
            gunTimeSeconds: nullable(integer),
            competitionStatus: values(...Object.values(CompetitionStatus)),
            genderRank: nullable(integer),
            ageGroupRank: nullable(integer),
          }),
          leaderboardVersion: objectSchema({
            versionNumber: integer,
            status: values(...Object.values(LeaderboardStatus)),
          }),
        }),
      ),
    },
    { maCuLy: textValue },
  ),
  onlinePayment: objectSchema({
    ...paymentFields,
    paymentUrl: { type: 'string', format: 'uri' },
  }),
  acknowledgement: objectSchema({
    RspCode: {
      ...textValue,
      pattern: '^[0-9]{2}$',
      example: '00',
      description:
        'Mã xác nhận nghiệp vụ VNPAY. 00 đã ghi nhận, 02 đã xử lý trước đó.',
    },
    Message: textValue,
  }),
  manualPayment: objectSchema({
    ...paymentFields,
    ttThanhToan: values('PAYMENT_PENDING'),
  }),
};
