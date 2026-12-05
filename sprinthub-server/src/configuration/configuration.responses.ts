import {
  StaffDutyType,
  Gender,
  AssignmentStatus,
  CheckpointType,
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
} from '../common/http/response-schema.js';

import { rights } from './dto.js';

const checkpoint = objectSchema({
  maTram: textValue,
  tenTram: nullable(textValue),
  thuTuTram: integer,
  loaiTram: values(...Object.values(CheckpointType)),
  khoangCachCongDonKm: numeric,
  gioiHanCotPhut: nullable(numeric),
  viDo: nullable(numeric),
  kinhDo: nullable(numeric),
  debounceWindowSeconds: integer,
});

const specialistRight = values(...Object.keys(rights));

const invitationFields = {
  maNhanSu: textValue,
  maGiai: textValue,
  email: { type: 'string', format: 'email' },
  status: values('INVITED'),
  quyenChuyenMon: arrayOf(specialistRight),
  assignedCheckpointIds: arrayOf(textValue),
};

export const configurationResponses = {
  distance: objectSchema({
    maCuLy: textValue,
    maGiai: textValue,
    tenCuLy: textValue,
    hanDoiCoAo: nullable(timestamp),
    chieuDaiKm: decimalString,
    lePhi: decimalString,
    sucChua: nullable(integer),
    tuoiToiThieu: nullable(integer),
    tienToBib: nullable(textValue),
    bibTu: integer,
    bibDen: integer,
  }),
  deletedDistance: objectSchema({ maCuLy: textValue }),
  ageGroups: objectSchema({
    ageGroups: arrayOf(
      objectSchema({
        maNhomTuoi: textValue,
        tenNhom: textValue,
        gioiTinhPhanHang: nullable(values(...Object.values(Gender))),
        tuoiMin: integer,
        tuoiMax: integer,
      }),
    ),
  }),
  deletedAgeGroup: objectSchema({ maNhomTuoi: textValue }),
  route: objectSchema({ maCuLy: textValue, checkpoints: arrayOf(checkpoint) }),
  checkpoint: checkpoint,
  deletedCheckpoint: objectSchema({ maTram: textValue }),
  wave: objectSchema({
    maWave: textValue,
    maCuLy: textValue,
    tenWave: textValue,
    gioDuKien: nullable(timestamp),
    trangThaiWave: values('WAITING', 'READY', 'RUNNING', 'CLOSED', 'CANCELED'),
  }),
  deletedWave: objectSchema({ maWave: textValue }),
  personnel: objectSchema({
    items: arrayOf(
      objectSchema({
        maNhanSu: textValue,
        email: { type: 'string', format: 'email' },
        chucDanh: values('PTCM', 'STAFF'),
        status: values(...Object.values(AssignmentStatus)),
        quyenChuyenMon: arrayOf(specialistRight),
        assignedCheckpointIds: arrayOf(textValue),
        loaiNhiemVu: nullable(values(...Object.values(StaffDutyType))),
        khuVucTruc: nullable(textValue),
      }),
    ),
  }),
  specialistInvitation: objectSchema({
    ...invitationFields,
    chucDanh: values('PTCM'),
  }),
  staffInvitation: objectSchema({
    ...invitationFields,
    chucDanh: values('STAFF'),
  }),
  changedAssignment: objectSchema({
    maNhanSu: textValue,
    maGiai: textValue,
    status: values('ACTIVE', 'INVITED'),
  }),
  revokedAssignment: objectSchema({
    maNhanSu: textValue,
    maGiai: textValue,
    status: values('REVOKED'),
  }),
};
