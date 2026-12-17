import { createHash, randomBytes } from 'node:crypto';

export async function provisionStationKey(
  db,
  id,
  { rotate = false, bridge, revoke = false, retireReader, reason } = {},
) {
  const administrative = revoke || !!retireReader;
  if (
    (administrative && (!reason?.trim() || rotate || bridge)) ||
    (revoke && retireReader)
  )
    throw Error('REASON_REQUIRED');
  const key = randomBytes(32).toString('base64url');
  const keyHash = createHash('sha256').update(key).digest('hex');
  await db.$transaction(async (tx) => {
    const [station] =
      await tx.$queryRaw`SELECT p.bridge_reader_id,d.id AS distance FROM checkpoints p JOIN race_distances d ON p.distance_id=d.id WHERE p.id=${id} FOR UPDATE OF d,p`;
    if (!station) throw Error('STATION_UNKNOWN');
    const audit = (action, details) =>
      tx.auditLog.create({
        data: {
          entityType: 'CHECKPOINT',
          entityId: id,
          action,
          reason: reason?.trim() || null,
          afterData: details,
        },
      });
    if (revoke) {
      await tx.stationCredential.update({
        where: { checkpointId: id },
        data: { revokedAt: new Date() },
      });
      await tx.stationHeartbeat.updateMany({
        where: { checkpointId: id, retiredAt: null },
        data: { isReady: false },
      });
      await audit('REVOKE_STATION_KEY', { revoked: true });
      return;
    }
    const changing = bridge && station.bridge_reader_id !== bridge;
    if (changing || retireReader) {
      const beats = await tx.stationHeartbeat.findMany({
        where: { checkpointId: id, retiredAt: null },
      });
      if (
        changing &&
        (beats.length || station.bridge_reader_id) &&
        !reason?.trim()
      )
        throw Error('REASON_REQUIRED');
      if (
        changing &&
        (await tx.stationHeartbeat.count({
          where: {
            checkpointId: id,
            readerId: bridge,
            retiredAt: { not: null },
          },
        }))
      )
        throw Error('READER_RETIRED');
      const retiring = beats.filter((b) =>
        retireReader ? b.readerId === retireReader : b.readerId !== bridge,
      );
      if (retireReader && !retiring.length) throw Error('READER_UNKNOWN');
      if (
        retiring.some(
          (b) =>
            b.pendingBufferCount > 0 || b.lastAckedSeq !== b.lastCapturedSeq,
        )
      )
        throw Error('PENDING_READS');
      // A reader that participated in timing must remain part of the closure proof.
      if (
        (await tx.startWave.count({
          where: { distanceId: station.distance, gunStartTime: { not: null } },
        })) ||
        (await tx.rawChipRead.count({ where: { checkpointId: id } })) ||
        retiring.some((b) => b.lastCapturedSeq > 0 || b.reconciledForCloseAt)
      )
        throw Error('TIMING_HISTORY');
      const ids = retiring.map((b) => b.readerId);
      if (ids.length)
        await tx.stationHeartbeat.updateMany({
          where: { checkpointId: id, readerId: { in: ids } },
          data: { retiredAt: new Date() },
        });
      if (changing)
        await tx.checkpoint.update({
          where: { id },
          data: { bridgeReaderId: bridge },
        });
      await audit('STATION_READER_CHANGE', {
        previous: station.bridge_reader_id,
        current: bridge ?? station.bridge_reader_id,
        retired: ids,
      });
    }
    if (retireReader) return;
    if (rotate)
      await tx.stationCredential.update({
        where: { checkpointId: id },
        data: { keyHash, revokedAt: null },
      });
    else
      await tx.stationCredential.create({
        data: { checkpointId: id, keyHash },
      });
    await audit(rotate ? 'ROTATE_STATION_KEY' : 'CREATE_STATION_KEY', {
      checkpointId: id,
    });
  });
  return administrative ? null : key;
}
