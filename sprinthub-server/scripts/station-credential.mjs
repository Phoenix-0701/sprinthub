import { createHash, randomBytes } from 'node:crypto';

export async function provisionStationKey(
  db,
  id,
  { rotate = false, bridge } = {},
) {
  const key = randomBytes(32).toString('base64url');
  const keyHash = createHash('sha256').update(key).digest('hex');
  await db.$transaction(async (tx) => {
    const [station] =
      await tx.$queryRaw`SELECT bridge_reader_id FROM checkpoints WHERE id=${id} FOR UPDATE`;
    if (!station) throw new Error('Không tìm thấy trạm');
    if (rotate)
      await tx.stationCredential.update({
        where: { checkpointId: id },
        data: { keyHash },
      });
    else
      await tx.stationCredential.create({
        data: { checkpointId: id, keyHash },
      });
    if (bridge && station.bridge_reader_id !== bridge) {
      await tx.checkpoint.update({
        where: { id },
        data: { bridgeReaderId: bridge },
      });
      await tx.stationHeartbeat.deleteMany({ where: { checkpointId: id } });
    }
  });
  return key;
}
