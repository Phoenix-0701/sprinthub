import {
  textValue,
  integer,
  numeric,
  booleanValue,
  timestamp,
  objectSchema,
  arrayOf,
  nullable,
  values,
} from '../common/http/response-schema.js';

const readerFields = {
  decoder: nullable(
    objectSchema(
      {
        tcpConnected: booleanValue,
        observedAt: timestamp,
        mode: values('TEST', 'OPERATION', 'UNKNOWN'),
        readerHealthy: booleanValue,
        clockRunning: booleanValue,
        timeSource: values('MANUAL', 'GPS', 'GPS_ESTIMATED', 'UNKNOWN'),
        clockBasis: values('CALENDAR', 'RELATIVE', 'UNKNOWN'),
      },
      {
        offsetMs: nullable(numeric),
        uncertaintyMs: nullable(numeric),
        antennas: textValue,
        requiredAntennas: textValue,
        mappingReady: booleanValue,
        sourceBox: textValue,
        degradedSources: integer,
      },
    ),
  ),
  decoderOffsetMs: nullable(numeric),
  decoderUncertaintyMs: nullable(numeric),
  decoderSyncStatus: nullable(
    values('CLOCK_OUT_OF_SYNC', 'CLOCK_DRIFT_WARNING', 'SYNC_OK'),
  ),
  readinessReason: nullable(textValue),
  reconciledForCloseAt: nullable(timestamp),
  maDauDoc: textValue,
  clockOffsetMs: nullable(numeric),
  absClockOffsetMs: nullable(numeric),
  roundTripDelayMs: nullable(numeric),
  syncStatus: values('CLOCK_OUT_OF_SYNC', 'CLOCK_DRIFT_WARNING', 'SYNC_OK'),
  isReady: booleanValue,
  isReadyEffective: booleanValue,
  heartbeatExpiresAt: timestamp,
  pendingBufferCount: integer,
  lastCapturedSeq: integer,
  lastAckedSeq: integer,
  bufferDrained: booleanValue,
  allDataSynced: booleanValue,
};

const readItem = objectSchema(
  {
    maLuotDoc: nullable(textValue),
    status: values('REJECTED', 'ACCEPTED', 'DUPLICATE', 'CONFLICT_PAYLOAD'),
    retryable: booleanValue,
  },
  { code: textValue, evidenceOnly: booleanValue },
);

const classificationCounts = { type: 'object', additionalProperties: integer };

export const timingResponses = {
  dashboard: objectSchema({
    maGiai: textValue,
    serverTime: timestamp,
    cuLy: arrayOf(
      objectSchema({
        maCuLy: textValue,
        tenCuLy: textValue,
        closedAt: nullable(timestamp),
        canceledAt: nullable(timestamp),
        waves: arrayOf(
          objectSchema({
            maWave: textValue,
            tenWave: textValue,
            gioDuKien: nullable(timestamp),
            gunStartTime: nullable(timestamp),
            status: values('WAITING', 'CLOSED', 'CANCELED', 'RUNNING'),
          }),
        ),
        tram: arrayOf(
          objectSchema({
            maTram: textValue,
            tenTram: nullable(textValue),
            batBuoc: booleanValue,
            soVDVQuaTram: integer,
            isReady: booleanValue,
            allDataSynced: booleanValue,
            dauDoc: arrayOf(objectSchema(readerFields)),
          }),
        ),
      }),
    ),
  }),
  heartbeat: objectSchema({
    ...readerFields,
    timingClosedAt: nullable(timestamp),
    heartbeatTtlSeconds: integer,
    maTram: textValue,
    t2ServerReceiveTime: timestamp,
    t3ServerTransmitTime: timestamp,
  }),
  gunStart: objectSchema({
    maWave: textValue,
    gunStartTime: timestamp,
    alreadyStarted: booleanValue,
  }),
  adjustedGunStart: objectSchema({
    doiChieuStart: objectSchema({
      khoiPhuc: arrayOf(textValue),
      canXacMinh: arrayOf(textValue),
    }),
    maPhienBan: textValue,
    phanLoai: classificationCounts,
    maWave: textValue,
    gunStartTime: timestamp,
  }),
  close: {
    oneOf: [
      objectSchema({
        maCuLy: textValue,
        closedAt: timestamp,
        alreadyClosed: { type: 'boolean', enum: [false] },
        maPhienBan: textValue,
        phanLoai: classificationCounts,
      }),
      objectSchema({
        maCuLy: textValue,
        closedAt: timestamp,
        alreadyClosed: { type: 'boolean', enum: [true] },
      }),
      objectSchema({
        maCuLy: textValue,
        canceledAt: timestamp,
        alreadyCanceled: booleanValue,
      }),
      objectSchema({
        maCuLy: textValue,
        maWave: textValue,
        alreadyCanceled: { type: 'boolean', enum: [false] },
        soDonAnhHuong: integer,
      }),
      objectSchema({
        maCuLy: textValue,
        maWave: textValue,
        alreadyCanceled: { type: 'boolean', enum: [true] },
      }),
    ],
  },
  liveRead: objectSchema(
    {
      maLuotDoc: textValue,
      status: values('ACCEPTED', 'DUPLICATE'),
      retryable: booleanValue,
    },
    { code: textValue, evidenceOnly: booleanValue },
  ),
  readBatch: objectSchema({ maTram: textValue, items: arrayOf(readItem) }),
  backupNote: objectSchema({
    maBienBan: textValue,
    maTram: textValue,
    createdAt: timestamp,
  }),
};
