import {
  Gender,
  ApprovalDossierStatus,
  WaveStatus,
  CheckpointType,
} from '@prisma/client';
import {
  textValue,
  integer,
  numeric,
  booleanValue,
  timestamp,
  decimalString,
  objectSchema,
  arrayOf,
  nullable,
  values,
  paginated,
} from '../common/http/response-schema.js';

import { allStates, publicStates } from './race.dto.js';

const publicStatus = values(
  ...publicStates,
  'OPEN_REGISTRATION',
  'CLOSED_REGISTRATION',
);
const raceFields = {
  maGiai: textValue,
  choPhepTheoDoiTrucTiep: booleanValue,
  tenGiai: textValue,
  moTa: nullable(textValue),
  dieuLeUrl: nullable(textValue),
  phienBanDieuLe: nullable(textValue),
  diaDiem: nullable(textValue),
  thoiGianToChuc: nullable(timestamp),
  hanMoDangKy: nullable(timestamp),
  hanDongDangKy: nullable(timestamp),
  donViToChuc: nullable(textValue),
  quyMoDuKien: nullable(integer),
  thongTinLienHe: nullable(textValue),
  hanKhieuNai: integer,
  status: values(...allStates),
};

const distanceDetails = objectSchema({
  maCuLy: textValue,
  tenCuLy: textValue,
  chieuDaiKm: decimalString,
  lePhi: decimalString,
  sucChua: nullable(integer),
  tuoiToiThieu: nullable(integer),
  tepGPX: nullable(textValue),
  tienToBib: nullable(textValue),
  bibTu: integer,
  bibDen: integer,
  nhomTuoi: arrayOf(
    objectSchema({
      id: textValue,
      distanceId: textValue,
      minAge: integer,
      label: textValue,
      maxAge: integer,
      genderCategory: nullable(values(...Object.values(Gender))),
    }),
  ),
  huyLuc: nullable(timestamp),
  hanDoiCoAo: nullable(timestamp),
  tram: arrayOf(
    objectSchema({
      gioiHanCotPhut: nullable(numeric),
      id: textValue,
      distanceId: textValue,
      name: nullable(textValue),
      latitude: nullable(numeric),
      longitude: nullable(numeric),
      debounceWindowSeconds: integer,
      sequenceOrder: integer,
      cumulativeDistanceKm: decimalString,
      checkpointType: values(...Object.values(CheckpointType)),
      isMandatory: booleanValue,
    }),
  ),
  wave: arrayOf(
    objectSchema({
      id: textValue,
      status: values(...Object.values(WaveStatus)),
      distanceId: textValue,
      name: textValue,
      scheduledStartTime: nullable(timestamp),
      gunStartTime: nullable(timestamp),
    }),
  ),
});

const listedFields = {
  ...raceFields,
  cuLy: arrayOf(
    objectSchema({
      maCuLy: textValue,
      tenCuLy: textValue,
      lePhi: decimalString,
      huyLuc: nullable(timestamp),
    }),
  ),
};

const dossier = objectSchema({
  dossierCode: textValue,
  status: values(...Object.values(ApprovalDossierStatus)),
  isCommitted100: booleanValue,
  confirmedAt: nullable(timestamp),
});

const detailFields = {
  ...raceFields,
  coTaiKhoanNhanTien: booleanValue,
  maQRThanhToan: nullable(textValue),
  cuLy: arrayOf(distanceDetails),
};

export const raceResponses = {
  paymentAccount: objectSchema({
    maGiai: textValue,
    tenNganHang: textValue,
    soTaiKhoan: textValue,
  }),
  paymentQr: objectSchema({
    maGiai: textValue,
    maQRThanhToan: nullable(textValue),
  }),
  publicList: paginated(
    objectSchema({ ...listedFields, status: publicStatus }),
  ),
  organizerList: paginated(objectSchema(listedFields)),
  publicDetail: objectSchema({ ...detailFields, status: publicStatus }),
  organizerDetail: objectSchema({
    ...detailFields,
    taiKhoanNhanTien: nullable(
      objectSchema({ tenNganHang: textValue, soTaiKhoan: textValue }),
    ),
    maGiaiGoc: nullable(textValue),
    hoSo: nullable(dossier),
    canhBaoCauHinh: arrayOf(
      objectSchema({
        code: textValue,
        message: textValue,
        maCuLy: nullable(textValue),
      }),
    ),
  }),
  draft: objectSchema({ ...raceFields, status: values('DRAFT') }),
  save: objectSchema(raceFields),
  clone: objectSchema({
    ...raceFields,
    status: values('DRAFT'),
    maGiaiGoc: textValue,
  }),
  cancel: objectSchema({
    maGiai: textValue,
    status: values('CANCELLED'),
    soNguoiNhan: integer,
  }),
  dossier: objectSchema({
    maGiai: textValue,
    status: values('APPROVED'),
    camKet100: { type: 'boolean', enum: [true] },
  }),
};
