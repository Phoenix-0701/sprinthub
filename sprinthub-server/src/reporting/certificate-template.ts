import type { Prisma } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
export const activeForRegistration = {
  leaderboardEntries: {
    some: {
      athleteResult: { eCertificate: { validityStatus: 'VALID' as const } },
    },
  },
};
// All writers hold the distance lock. The first issuance freezes the layout
// and the image together, even when the request came from an individual.
export async function pinTemplate(tx: Tx, versionId: string, raceId: string) {
  const select = { id: true };
  const frozen = await tx.certificateBatch.findUnique({
    where: { versionId },
    select,
  });
  if (frozen) return frozen;
  const template = await tx.certificateTemplate.findUnique({
    where: { raceId },
    select: { layout: true, background: true },
  });
  if (!template) return null;
  return tx.certificateBatch.create({
    data: {
      versionId,
      layout: template.layout as Prisma.InputJsonObject,
      background: template.background,
    },
    select,
  });
}
