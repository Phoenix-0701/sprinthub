import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { compileMapping } from '../../sprinthub-rfid/src/bridge/normalize.mjs';
import {
  fingerprint,
  versionedMapping,
} from '../../sprinthub-rfid/src/bridge/mapping-version.mjs';

// Local, authorized operator. No HTTP route, PII or station credentials.
export async function exportMapping(db, race, inventory) {
  const { assignments, courses = [], tags } = inventory;
  compileMapping({ assignments, tags, courses });
  if (
    !assignments.length ||
    [...assignments, ...courses, ...tags].some((x) => x.race !== race)
  )
    throw Error('WRONG_RACE');
  const catalog = new Map();
  for (const tag of tags) {
    if (catalog.has(tag.chip)) throw Error('DUPLICATE_CHIP');
    catalog.set(tag.chip, tag);
  }
  return db.$transaction(
    async (tx) => {
      const [{ stamp }] =
        await tx.$queryRaw`SELECT transaction_timestamp() AS stamp`;
      if (!(await tx.race.count({ where: { id: race } })))
        throw Error('WRONG_RACE');
      const active = await tx.chipAssignment.findMany({
        where: {
          unassignedAt: null,
          chip: { status: 'ASSIGNED' },
          registrationOrder: { raceId: race },
        },
        select: {
          chipId: true,
          registrationId: true,
          registrationOrder: {
            select: { registrationEntry: { select: { distanceId: true } } },
          },
        },
        orderBy: { chipId: 'asc' },
      });
      const selected = active.map((a) => {
        const t = catalog.get(a.chipId);
        if (!t) throw Error('MISSING_CHIP ' + a.chipId);
        if (
          !a.registrationOrder.registrationEntry ||
          (t.distanceId &&
            t.distanceId !== a.registrationOrder.registrationEntry.distanceId)
        )
          throw Error('WRONG_DISTANCE ' + a.chipId);
        if (t.course && !courses.some((c) => c.id === t.course))
          throw Error('UNKNOWN_COURSE ' + a.chipId);
        return {
          race,
          code: t.code,
          bibSet: t.bibSet,
          course: t.course,
          chip: a.chipId,
          holder: fingerprint(race, a.registrationId),
        };
      });
      const config = versionedMapping(
        { assignments, tags: selected, courses },
        race,
        stamp.toISOString(),
      );
      compileMapping(config);
      return config;
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = new PrismaClient();
  try {
    const {
      values: { race, inventory, out },
    } = parseArgs({
      options: {
        race: { type: 'string' },
        inventory: { type: 'string' },
        out: { type: 'string' },
      },
    });
    if (!race || !inventory || !out) throw Error('Usage');
    const input = JSON.parse(
      readFileSync(inventory, 'utf8').replace(/^\uFEFF/, ''),
    );
    const result = await exportMapping(db, race, input);
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    console.log(JSON.stringify(result.snapshot));
  } catch (error) {
    console.error(
      /^(MISSING_CHIP|DUPLICATE_CHIP|WRONG_RACE|WRONG_DISTANCE|UNKNOWN_COURSE|Trùng cấu hình thẻ)/.test(
        error.message,
      )
        ? error.message
        : error.code === 'EEXIST'
          ? 'Tệp đích đã tồn tại. Chọn tên phiên bản mới.'
          : 'Kiểm tra DB và danh mục. Cần --race ID --inventory inventory.json --out mapping.json',
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
