import { Gender, LeaderboardStatus } from '@prisma/client';
import {
  textValue,
  integer,
  numeric,
  timestamp,
  binaryFile,
  objectSchema,
  arrayOf,
  nullable,
  values,
  paginated,
} from '../common/http/response-schema.js';

const countFields = {
  completionPercent: nullable(numeric),
  registered: integer,
  approved: integer,
  pending: integer,
  canceled: integer,
  rejected: integer,
  paid: integer,
  paymentPending: integer,
  kitCollected: integer,
  kitPending: integer,
  started: integer,
  finished: integer,
  dns: integer,
  dnf: integer,
  dsq: integer,
  waveCanceled: integer,
  needsVerification: integer,
};

const activeCertificate = objectSchema({
  id: textValue,
  validityStatus: values('ACTIVE'),
  issuedAt: timestamp,
  issuedVersion: integer,
  currentVersion: integer,
  downloadUrl: textValue,
});

const replacedCertificate = objectSchema({
  validityStatus: values('INVALIDATED'),
  message: textValue,
  replacedByCertificateId: nullable(textValue),
  replacementUrl: textValue,
});

export const reportingResponses = {
  broadcast: {
    oneOf: [
      objectSchema({
        jobId: { type: 'string', nullable: true, enum: [null] },
        soNguoiNhan: { type: 'integer', enum: [0] },
        trangThai: values('NO_RECIPIENTS'),
      }),
      objectSchema({
        jobId: textValue,
        soNguoiNhan: integer,
        trangThai: values('QUEUED'),
      }),
    ],
  },
  inbox: paginated(
    objectSchema({
      id: textValue,
      createdAt: timestamp,
      raceId: textValue,
      title: nullable(textValue),
      message: textValue,
      readAt: nullable(timestamp),
    }),
    { unreadCount: integer },
  ),
  read: objectSchema({ id: textValue, readAt: nullable(timestamp) }),
  readAll: objectSchema({ updatedCount: integer }),
  statistics: objectSchema({
    raceName: textValue,
    asOf: timestamp,
    filters: objectSchema(
      {},
      {
        maCuLy: textValue,
        maWave: textValue,
        maNhomTuoi: textValue,
        gioiTinh: values(...Object.values(Gender)),
      },
    ),
    versions: arrayOf(
      objectSchema({
        id: textValue,
        name: textValue,
        currentLeaderboardVersion: nullable(
          objectSchema({
            versionNumber: integer,
            status: values(...Object.values(LeaderboardStatus)),
          }),
        ),
      }),
    ),
    totals: objectSchema(countFields),
    groups: arrayOf(
      objectSchema({
        ...countFields,
        distanceId: textValue,
        gender: nullable(textValue),
        ageGroupId: nullable(textValue),
        ageGroup: nullable(textValue),
      }),
    ),
  }),
  report: binaryFile,
  template: objectSchema({
    updatedAt: timestamp,
    raceId: textValue,
    layout: objectSchema({
      fields: arrayOf(
        objectSchema({
          key: values(
            'fullName',
            'bib',
            'raceName',
            'eventDate',
            'distance',
            'gunTime',
            'chipTime',
            'pace',
            'version',
            'genderRank',
            'ageGroupRank',
          ),
          x: numeric,
          y: numeric,
          fontSize: numeric,
        }),
      ),
    }),
  }),
  preview: binaryFile,
  certificateBatch: objectSchema({
    batchJobId: textValue,
    maPhienBan: textValue,
  }),
  batchStatus: objectSchema({
    batchJobId: nullable(textValue),
    maPhienBan: nullable(textValue),
    totalEligibleFinishers: integer,
    generatedActiveCount: integer,
    queuedCount: integer,
    failedCount: integer,
    failedResults: arrayOf(
      objectSchema({
        athleteResultId: nullable(textValue),
        lastError: nullable(textValue),
      }),
    ),
    status: values(
      'IN_PROGRESS',
      'FAILED',
      'COMPLETED',
      'NOT_STARTED',
      'PARTIAL',
      'TEMPLATE_REQUIRED',
    ),
  }),
  certificate: {
    'application/json': {
      schema: { oneOf: [activeCertificate, replacedCertificate] },
    },
    'application/pdf': { schema: binaryFile },
  },
  versions: objectSchema({
    items: arrayOf(
      objectSchema({
        id: textValue,
        versionNumber: integer,
        status: values(...Object.values(LeaderboardStatus)),
        publishedAt: nullable(timestamp),
      }),
    ),
    defaultVersion: nullable(integer),
  }),
};
