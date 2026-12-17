import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { provisionStationKey } from './station-credential.mjs';

const db = new PrismaClient();
try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      rotate: { type: 'boolean' },
      revoke: { type: 'boolean' },
      'retire-reader': { type: 'string' },
      reason: { type: 'string' },
      bridge: { type: 'string' },
    },
  });
  if (
    positionals.length !== 1 ||
    (values['retire-reader'] !== undefined &&
      !values['retire-reader'].trim()) ||
    (values.bridge !== undefined && !/^[\w-]{1,180}$/.test(values.bridge))
  )
    throw new Error('Usage');
  const key = await provisionStationKey(db, positionals[0], {
    ...values,
    retireReader: values['retire-reader'],
  });
  console.log(
    key
      ? 'X-Station-Api-Key (chỉ hiển thị lần này): ' + key
      : 'Đã ghi nhận thay đổi của trạm.',
  );
} catch (error) {
  console.error(
    [
      'REASON_REQUIRED',
      'READER_RETIRED',
      'READER_UNKNOWN',
      'PENDING_READS',
      'TIMING_HISTORY',
    ].includes(error.message)
      ? error.message + ' — Kiểm tra lý do, lượt chờ và lịch sử đo giờ.'
      : error.code === 'P2002'
        ? 'Trạm đã có khóa. Dùng --rotate để thay khóa hiện tại.'
        : 'Kiểm tra mã trạm và DB. Cách dùng: npm run station:key -- <maTram> [--rotate] [--bridge D-7001] [--reason ...] hoặc (--revoke | --retire-reader ID) --reason ...',
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
