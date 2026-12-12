import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { provisionStationKey } from './station-credential.mjs';

const db = new PrismaClient();
try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      rotate: { type: 'boolean' },
      bridge: { type: 'string' },
    },
  });
  if (
    positionals.length !== 1 ||
    (values.bridge !== undefined && !/^[\w-]{1,180}$/.test(values.bridge))
  )
    throw new Error('Usage');
  const key = await provisionStationKey(db, positionals[0], values);
  console.log('X-Station-Api-Key (chỉ hiển thị lần này): ' + key);
} catch (error) {
  console.error(
    error.code === 'P2002'
      ? 'Trạm đã có khóa. Dùng --rotate để thay khóa hiện tại.'
      : 'Kiểm tra mã trạm và DB. Cách dùng: npm run station:key -- <maTram> [--rotate] [--bridge D-7001]',
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
