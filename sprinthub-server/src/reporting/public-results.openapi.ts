import type { ApiResponseOptions } from '@nestjs/swagger';
import { CompetitionStatus, Gender } from '@prisma/client';

const str = { type: 'string' } as const;
const number = { type: 'number' } as const;
const integer = { type: 'integer' } as const;
const nullableInt = { type: 'integer', nullable: true } as const;
const nullableStr = { type: 'string', nullable: true } as const;
const time = { type: 'string', format: 'date-time' } as const;
const version = {
  type: 'object' as const,
  required: ['id', 'versionNumber', 'publishedAt'],
  properties: {
    id: str,
    versionNumber: integer,
    publishedAt: { ...time, nullable: true },
  },
};
const status = {
  type: 'string' as const,
  enum: Object.values(CompetitionStatus),
};
const times = {
  gunTimeRoundedSec: nullableInt,
  chipTimeRoundedSec: nullableInt,
};
const ranks = { hangGioiTinh: nullableInt, hangNhomTuoi: nullableInt };
const checkpoint = {
  type: 'object' as const,
  additionalProperties: false,
  required: ['maTram', 'tenTram', 'thuTu', 'loaiTram', 'km', 'quaLuc'],
  properties: {
    maTram: str,
    tenTram: nullableStr,
    thuTu: integer,
    loaiTram: str,
    km: number,
    quaLuc: time,
  },
};
const progress = {
  maGiai: str,
  maCuLy: str,
  cuLy: str,
  soBIB: str,
  hoTen: str,
  chieuDaiKm: number,
  daQuaKm: number,
  mocQuaTram: { type: 'array' as const, items: checkpoint },
  choXacMinh: { type: 'boolean' as const },
  ...times,
  pace: nullableStr,
};
const boardItem = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    soBIB: nullableStr,
    hoTen: str,
    cuLy: str,
    gioiTinh: { ...nullableStr, enum: Object.values(Gender) },
    maNhomTuoi: nullableStr,
    nhomTuoi: nullableStr,
    ttThiDau: status,
    ...times,
    ...ranks,
    hang: nullableInt,
    pace: nullableStr,
  },
};
export const publicLeaderboardResponse: ApiResponseOptions = {
  description:
    'Theo cự ly trả bảng phân trang. Theo giải trả trạng thái công khai và tiến trình cá nhân khi có quyền xem. Thành tích, pace và hạng chính thức chỉ có với FINISHED đủ mốc. Các trạng thái khác trả null và vẫn giữ tiến trình hợp lệ.',
  schema: {
    oneOf: [
      {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'total', 'page', 'limit', 'version'],
        properties: {
          items: { type: 'array', items: boardItem },
          total: integer,
          page: integer,
          limit: integer,
          version: { ...version, nullable: true },
        },
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['trangThai', 'message'],
        properties: { trangThai: { ...str, enum: ['CHUA_MO'] }, message: str },
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['trangThai', ...Object.keys(progress)],
        properties: {
          trangThai: { ...str, enum: ['TAM_THOI'] },
          ...progress,
        },
      },
      {
        type: 'object',
        additionalProperties: false,
        required: [
          'trangThai',
          ...Object.keys(progress),
          'ttThiDau',
          'version',
          'ketQuaChinhThucUrl',
          ...Object.keys(ranks),
        ],
        properties: {
          trangThai: { ...str, enum: ['CHINH_THUC', 'DA_CAP_NHAT'] },
          ...progress,
          ttThiDau: status,
          ...ranks,
          version,
          ketQuaChinhThucUrl: str,
        },
      },
    ],
  },
};
