import { randomBytes, createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const [id, option, ...extra] = process.argv.slice(2);
if (!id || (option && option !== '--rotate') || extra.length) {
  console.error('Cách dùng: npm run station:key -- <maTram> [--rotate]');
  process.exitCode = 1;
} else {
  const db = new PrismaClient();
  try {
    const key = randomBytes(32).toString('base64url');
    const keyHash = createHash('sha256').update(key).digest('hex');
    if (option === '--rotate')
      await db.stationCredential.update({
        where: { checkpointId: id },
        data: { keyHash },
      });
    else
      await db.stationCredential.create({
        data: { checkpointId: id, keyHash },
      });
    console.log('X-Station-Api-Key (chỉ hiển thị lần này): ' + key);
  } catch (e) {
    console.error(
      e.code === 'P2002'
        ? 'Trạm đã có khóa. Dùng --rotate để thay khóa hiện tại.'
        : 'Kiểm tra mã trạm, kết nối và migration trong database được chọn.',
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
