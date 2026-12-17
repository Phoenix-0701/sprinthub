import {
  Gender,
  ScanSyncSource,
  PassageStatus,
  CompetitionStatus,
  CorrectionAction,
} from '@prisma/client';
import {
  textValue,
  integer,
  booleanValue,
  timestamp,
  objectSchema,
  arrayOf,
  nullable,
  values,
  paginated,
  auditEntry,
} from '../common/http/response-schema.js';

import { finalStates } from './inputs.js';

const rankedRunner = objectSchema({
  chipTimeSeconds: nullable(integer),
  gunTimeSeconds: nullable(integer),
  genderRank: nullable(integer),
  ageGroupRank: nullable(integer),
  genderCategorySnapshot: nullable(values(...Object.values(Gender))),
  ageGroupIdSnapshot: nullable(textValue),
  maDangKy: textValue,
  soBIB: nullable(textValue),
});

const anomaly = objectSchema({
  maKQ_VDV: textValue,
  maDangKy: textValue,
  soBIB: nullable(textValue),
  ttThiDau: values(
    'STARTED',
    'NEEDS_VERIFICATION',
    'PROPOSED_DNS',
    'PROPOSED_DNF',
  ),
  timingEvidence: nullable(
    objectSchema(
      {},
      {
        chipId: nullable(textValue),
        flags: arrayOf(textValue),
        temporaryStart: nullable(timestamp),
        passages: arrayOf(
          objectSchema(
            {
              checkpointId: textValue,
              selectedRawReadId: nullable(textValue),
              timestamp: timestamp,
              cutoffSeconds: nullable(integer),
            },
            { validForProgress: booleanValue },
          ),
        ),
        isManualDecisionLocked: booleanValue,
        manualActionBy: textValue,
        manualReason: textValue,
      },
    ),
  ),
});

const disputeStatus = values(
  'DISPUTE_OPEN',
  'IN_REVIEW',
  'NEED_INFO',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED_CLOSED',
  'PENDING_CORRECTION',
);

const listedDispute = objectSchema({
  maKhieuNai: textValue,
  ttXuLy: disputeStatus,
  loaiKhieuNai: textValue,
  createdAt: timestamp,
});

export const resultResponses = {
  calculation: objectSchema({
    bangGioiTinh: arrayOf(rankedRunner),
    bangNhomTuoi: arrayOf(rankedRunner),
    maPhienBan: textValue,
    phanLoai: { type: 'object', additionalProperties: integer },
  }),
  anomalies: paginated(anomaly, { tramChuaDongBo: arrayOf(textValue) }),
  readLogs: objectSchema({
    maDangKy: textValue,
    luotDocGoc: arrayOf(
      objectSchema({
        id: textValue,
        checkpointId: textValue,
        readerId: nullable(textValue),
        evidenceOnly: booleanValue,
        seqNo: nullable(integer),
        scanCode: textValue,
        chipId: textValue,
        deviceTimestamp: timestamp,
        serverReceivedAt: timestamp,
        syncSource: values(...Object.values(ScanSyncSource)),
        isDuplicate: booleanValue,
      }),
    ),
    mocQuaTram: arrayOf(
      objectSchema({
        checkpointId: textValue,
        scanCode: textValue,
        chipId: textValue,
        serverReceivedAt: timestamp,
        syncSource: values(...Object.values(ScanSyncSource)),
        rawTimestamp: timestamp,
        isAbnormal: booleanValue,
        rfidReview: nullable(textValue),
        passageStatus: values(...Object.values(PassageStatus)),
        selectedRawReadId: nullable(textValue),
        verifiedByUserId: nullable(textValue),
        verificationNote: nullable(textValue),
      }),
    ),
    phieuDuPhong: arrayOf(auditEntry),
    auditLog: arrayOf(auditEntry),
  }),
  decision: objectSchema({
    maKQ_VDV: textValue,
    ttThiDau: values(...Object.values(CompetitionStatus)),
    ttBang: values('PROVISIONAL'),
  }),
  verified: objectSchema({ maPhienBan: textValue, ttBang: values('VERIFIED') }),
  finalized: objectSchema({ maPhienBan: textValue, ttBang: values('FINAL') }),
  published: objectSchema({
    maPhienBan: textValue,
    ttBang: values('PUBLISHED'),
    thoiDiemCongBo: nullable(timestamp),
    firstPublishedAt: nullable(timestamp),
  }),
  openDispute: objectSchema({
    maKhieuNai: textValue,
    ttXuLy: values('DISPUTE_OPEN'),
  }),
  disputes: paginated(listedDispute),
  disputeDetail: objectSchema(
    {
      maKhieuNai: textValue,
      ttXuLy: disputeStatus,
      moTa: nullable(textValue),
      loaiKhieuNai: textValue,
      lyDoQuyetDinh: nullable(textValue),
      hanBoSung: nullable(timestamp),
      phienBanKhieuNai: integer,
      phienBanHienHanh: nullable(integer),
      phienBanDaDoiChieu: nullable(integer),
      duLieuDeXuatSua: nullable(
        objectSchema(
          { action: values(...Object.values(CorrectionAction)) },
          {
            maDangKy: textValue,
            maTram: textValue,
            timestampMoi: timestamp,
            maWave: textValue,
            gunStartTimeMoi: timestamp,
            maLuotDocStartDaChon: arrayOf(textValue),
            ttThiDauMoi: values(...finalStates),
            gioiTinhPhanHangMoi: values('MALE', 'FEMALE'),
            maNhomTuoiMoi: textValue,
            maDangKyA: textValue,
            maChipMoiA: textValue,
            maDangKyB: textValue,
            maChipMoiB: textValue,
          },
        ),
      ),
      lichSu: arrayOf({
        anyOf: [
          auditEntry,
          objectSchema({ action: textValue, createdAt: timestamp }),
        ],
      }),
      tepMinhChungs: arrayOf(
        objectSchema(
          {
            tenTep: nullable(textValue),
            uploadedAt: timestamp,
            signedUrl: nullable(textValue),
          },
          { legacyReference: textValue },
        ),
      ),
    },
    { maKQ_VDV: textValue, maPTCM: nullable(textValue) },
  ),
  disputeDecision: objectSchema({
    maKhieuNai: textValue,
    ttXuLy: values('ACCEPTED', 'PENDING_CORRECTION', 'NEED_INFO', 'REJECTED'),
    hanBoSung: nullable(timestamp),
  }),
  correction: objectSchema(
    {
      maCuLy: textValue,
      previousVersion: integer,
      newVersion: integer,
      maPhienBanMoi: textValue,
      ttBang: values('FINAL', 'PUBLISHED'),
      firstPublishedAt: nullable(timestamp),
      disputeWindowReopened: { type: 'boolean', enum: [false] },
      affectedRunnersCount: integer,
      invalidatedCertificateIds: arrayOf(textValue),
      postProcessStatus: values('QUEUED_IN_OUTBOX'),
      certificateJobCount: integer,
      certificateTemplateRequired: booleanValue,
    },
    {
      doiChieuStart: objectSchema({
        khoiPhuc: arrayOf(textValue),
        canXacMinh: arrayOf(textValue),
      }),
    },
  ),
};
