import {
  Gender,
  OrderPaymentStatus,
  OrderApprovalStatus,
  RaceKitStatus,
  TransactionStatus,
  RfidChipStatus,
  SnapshotState,
  WebhookProcessingStatus,
  RefundStatus,
  RefundReason,
} from '@prisma/client';
import {
  textValue,
  integer,
  booleanValue,
  timestamp,
  decimalString,
  objectSchema,
  arrayOf,
  nullable,
  values,
  paginated,
  auditEntry,
} from '../common/http/response-schema.js';

const webhookEvent = objectSchema({
  id: textValue,
  status: values(...Object.values(WebhookProcessingStatus)),
  receivedAt: timestamp,
  payload: {
    description: 'Dữ liệu JSON của sự kiện tại thời điểm tiếp nhận IPN.',
  },
  transactionId: textValue,
  provider: textValue,
  eventId: textValue,
  payloadHash: textValue,
  signatureVerified: booleanValue,
  processedAt: nullable(timestamp),
  errorCode: nullable(textValue),
});

const onlinePayment = objectSchema({
  webhookEvents: arrayOf(webhookEvent),
  transactionId: textValue,
  idempotencyKey: nullable(textValue),
  gatewayName: nullable(textValue),
  providerTransactionId: nullable(textValue),
});

const refund = objectSchema({
  id: textValue,
  status: values(...Object.values(RefundStatus)),
  createdAt: timestamp,
  updatedAt: timestamp,
  currency: textValue,
  reason: values(...Object.values(RefundReason)),
  deduplicationKey: textValue,
  completedAt: nullable(timestamp),
  amount: decimalString,
  transactionId: textValue,
  reasonDetail: nullable(textValue),
  externalReference: nullable(textValue),
  evidenceUrl: nullable(textValue),
  requestedByUserId: nullable(textValue),
  processedByUserId: nullable(textValue),
});

const paymentTransaction = objectSchema({
  manualBankTransfer: nullable(
    objectSchema({
      ghiChu: nullable(textValue),
      nguoiDoiSoat: nullable(textValue),
      doiSoatLuc: nullable(timestamp),
      anhBienLai: textValue,
    }),
  ),
  onlinePayment: nullable(onlinePayment),
  refunds: arrayOf(refund),
  id: textValue,
  status: values(...Object.values(TransactionStatus)),
  registrationId: textValue,
  currency: textValue,
  transactionTime: timestamp,
  holdExpiresAtSnapshot: nullable(timestamp),
  amount: decimalString,
});

const listedRegistration = objectSchema(
  {
    maDangKy: textValue,
    soBib: nullable(textValue),
    ttThanhToan: values(...Object.values(OrderPaymentStatus)),
    ttDuyet: values(...Object.values(OrderApprovalStatus)),
    ttNhanRaceKit: values(...Object.values(RaceKitStatus)),
    createdAt: timestamp,
  },
  { maCuLy: textValue, hoTen: textValue },
);

const queueItem = objectSchema({
  maGiaoDich: textValue,
  maDangKy: textValue,
  maCuLy: textValue,
  type: values(
    'MANUAL_PENDING',
    'OVERPAID',
    'LATE_PAID_HOLD',
    'REFUND_PENDING',
    'AMOUNT_MISMATCH',
  ),
  lyDoHoan: nullable(values(...Object.values(RefundReason))),
  soTienCongBao: nullable(decimalString),
  tienTeCongBao: nullable(textValue),
  daHoan: decimalString,
  conLai: decimalString,
  soTien: decimalString,
  ttGiaoDich: values(...Object.values(TransactionStatus)),
  ttThanhToan: values(...Object.values(OrderPaymentStatus)),
});

export const operationResponses = {
  list: paginated(listedRegistration),
  detail: objectSchema(
    {
      maDangKy: textValue,
      maGiai: textValue,
      snapshot: objectSchema({
        trangThai: values(...Object.values(SnapshotState)),
        soTien: nullable(decimalString),
        tienTe: textValue,
        gioiTinh: nullable(values(...Object.values(Gender))),
        tuoiNgayDua: nullable(integer),
        maNhomTuoi: nullable(textValue),
        tenNhom: nullable(textValue),
        tuoiMin: nullable(integer),
        tuoiMax: nullable(integer),
      }),
      giamHo: objectSchema({
        hoTen: nullable(textValue),
        sdt: nullable(textValue),
        quanHe: nullable(textValue),
        kiemTraLuc: nullable(timestamp),
      }),
      coAo: nullable(textValue),
      soBib: nullable(textValue),
      maQR: nullable(textValue),
      maWave: nullable(textValue),
      chip: nullable(
        objectSchema({
          chip: objectSchema({
            status: values(...Object.values(RfidChipStatus)),
            chipId: textValue,
            assignedAt: nullable(timestamp),
          }),
          registrationId: textValue,
          chipId: textValue,
          assignedAt: timestamp,
          assignedByStaffId: textValue,
          unassignedAt: nullable(timestamp),
        }),
      ),
      lichSuBib: arrayOf(
        objectSchema({
          id: textValue,
          registrationId: textValue,
          reason: textValue,
          changedAt: timestamp,
          oldBibNumber: nullable(textValue),
          newBibNumber: textValue,
          changedByUserId: textValue,
        }),
      ),
      ttThanhToan: values(...Object.values(OrderPaymentStatus)),
      ttDuyet: values(...Object.values(OrderApprovalStatus)),
      ttNhanRaceKit: values(...Object.values(RaceKitStatus)),
      banGiaoLuc: nullable(timestamp),
      nguoiBanGiao: nullable(textValue),
      maGiaoDichTatToan: nullable(textValue),
      giaoDich: arrayOf(paymentTransaction),
      auditLog: arrayOf(auditEntry),
    },
    {
      maCuLy: textValue,
      tenCuLy: textValue,
      vanDongVien: objectSchema({
        user: objectSchema({
          id: textValue,
          fullName: textValue,
          email: textValue,
          gender: nullable(values(...Object.values(Gender))),
          dateOfBirth: nullable(timestamp),
          phone: nullable(textValue),
        }),
        nationality: nullable(textValue),
        club: nullable(textValue),
      }),
    },
  ),
  reconciliationQueue: paginated(queueItem),
  reconciled: objectSchema({
    maGiaoDich: textValue,
    maDangKy: textValue,
    ttGiaoDich: values(...Object.values(TransactionStatus)),
    ttThanhToan: values(...Object.values(OrderPaymentStatus)),
  }),
  approved: objectSchema({
    maDangKy: textValue,
    ttDuyet: values('APPROVED'),
    soBib: textValue,
    maQR: textValue,
    maWave: nullable(textValue),
  }),
  rejected: objectSchema({
    maDangKy: textValue,
    ttDuyet: values('REJECTED'),
    maYeuCauHoanTien: nullable(textValue),
  }),
  changedBib: objectSchema({
    maDangKy: textValue,
    soBib: textValue,
    maWave: nullable(textValue),
  }),
  lookup: objectSchema(
    {
      maDangKy: textValue,
      soBib: nullable(textValue),
      coAo: nullable(textValue),
      maWave: nullable(textValue),
      giamHo: objectSchema({
        batBuoc: nullable(booleanValue),
        hoTen: nullable(textValue),
        sdt: nullable(textValue),
        quanHe: nullable(textValue),
        kiemTraLuc: nullable(timestamp),
      }),
      chip: nullable(
        objectSchema({
          maChip: textValue,
          trangThai: values(...Object.values(RfidChipStatus)),
        }),
      ),
      duDieuKienGanChip: booleanValue,
      coTheGanSauKhiXacMinhGiamHo: booleanValue,
      lyDoChuaTheGanChip: arrayOf(textValue),
      duDieuKienBanGiao: booleanValue,
      lyDoChuaTheBanGiao: arrayOf(textValue),
      ttNhanRaceKit: values(...Object.values(RaceKitStatus)),
      banGiaoLuc: nullable(timestamp),
    },
    { maCuLy: textValue, hoTen: textValue },
  ),
  boundChip: objectSchema({
    maDangKy: textValue,
    maChip: textValue,
    trangThai: values('ASSIGNED'),
  }),
  replacedChip: objectSchema({
    maDangKy: textValue,
    maChipCu: textValue,
    maChip: textValue,
  }),
  handover: objectSchema({
    maDangKy: textValue,
    ttNhanRaceKit: values('RACE_KIT_COLLECTED'),
    nguoiBanGiao: textValue,
    banGiaoLuc: timestamp,
  }),
  handovers: paginated(
    objectSchema({
      maDangKy: textValue,
      soBib: nullable(textValue),
      hoTen: nullable(textValue),
      maCuLy: nullable(textValue),
      tenCuLy: nullable(textValue),
      coAo: nullable(textValue),
      maChip: nullable(textValue),
      banGiaoLuc: nullable(timestamp),
      cuaToi: booleanValue,
      nguoiBanGiao: nullable(textValue),
    }),
    {
      tongHop: objectSchema({
        tong: integer,
        daPhat: integer,
        conLai: integer,
        homNay: integer,
        cuaToi: integer,
        theoCuLy: arrayOf(
          objectSchema({
            maCuLy: textValue,
            tenCuLy: textValue,
            tong: integer,
            daPhat: integer,
          }),
        ),
      }),
    },
  ),
};
