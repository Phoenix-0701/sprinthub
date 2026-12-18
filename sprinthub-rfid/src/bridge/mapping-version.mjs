import { createHash } from 'node:crypto';

const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fingerprint = (race, registration) => digest([race, registration]);

export function versionedMapping(config, race, syncedAt) {
  const { assignments, tags, courses = [] } = config;
  const source = { assignments, tags, courses };
  const version = digest([race, syncedAt, source]);
  return {
    ...source,
    snapshot: { race, syncedAt, version, count: tags.length },
  };
}
export function verifySnapshot(config) {
  if (config.snapshot === undefined) return null;
  const { race, syncedAt, version, count } = config.snapshot ?? {};
  if (
    !race ||
    !Number.isFinite(Date.parse(syncedAt)) ||
    new Date(syncedAt).toISOString() !== syncedAt ||
    config.assignments.some((a) => a.race !== race) ||
    config.courses?.some((a) => a.race !== race) ||
    !config.assignments.length ||
    count !== config.tags.length ||
    config.tags.some(
      (t) => t.race !== race || !/^[a-f0-9]{64}$/.test(t.holder),
    ) ||
    new Set(config.tags.map((t) => t.chip)).size !== count ||
    new Set(config.tags.map((t) => t.holder)).size !== count ||
    versionedMapping(config, race, syncedAt).snapshot.version !== version
  )
    throw Error('Phiên bản hoặc nội dung ánh xạ thẻ không hợp lệ.');
  return { race, syncedAt, version, count };
}

// Called in the same IMMEDIATE transaction as route and file pins.
// Preserve old physical tags permanently, even after replacement or exclusion.
export function rememberMapping(db, mapping, race) {
  db.exec(`CREATE TABLE IF NOT EXISTS sprinthub_tag_history (
    race TEXT NOT NULL, bib_set TEXT NOT NULL, code TEXT NOT NULL, chip TEXT NOT NULL,
    holder TEXT, PRIMARY KEY(race,bib_set,code));
    CREATE INDEX IF NOT EXISTS sprinthub_prior_holder ON sprinthub_tag_history(race,chip);
    CREATE TABLE IF NOT EXISTS sprinthub_mapping_versions (
    race TEXT NOT NULL, version TEXT NOT NULL, synced_at TEXT NOT NULL,
    loaded_at TEXT NOT NULL, tag_count INTEGER NOT NULL, tags TEXT NOT NULL,
    PRIMARY KEY(race,version));`);
  const last = db
    .prepare(
      'SELECT * FROM sprinthub_mapping_versions WHERE race=? ORDER BY synced_at DESC LIMIT 1',
    )
    .get(race);
  const current = mapping.snapshot;
  if (current && current.race !== race)
    throw Error('Danh sách thẻ thuộc giải khác.');
  if (
    last &&
    (!current ||
      current.syncedAt < last.synced_at ||
      (current.syncedAt === last.synced_at && current.version !== last.version))
  )
    throw Error('Không thể quay về danh sách thẻ cũ hoặc không có phiên bản.');
  // Fail closed on existing collisions, including a chip no longer in the
  // active snapshot. Never rewrite an older receipt to repair a collision.
  if (
    db
      .prepare(
        `SELECT chip FROM sprinthub_tag_history WHERE race=? GROUP BY chip
    HAVING count(*)>1 LIMIT 1`,
      )
      .get(race)
  )
    throw Error(
      'Lịch sử đang gán nhiều mã cho cùng chip. Cần đối soát trước khi nạp.',
    );
  const byChip = db.prepare(
    'SELECT bib_set,code,holder FROM sprinthub_tag_history WHERE race=? AND chip=?',
  );
  const save = db.prepare(`INSERT INTO sprinthub_tag_history VALUES (?,?,?,?,?)
    ON CONFLICT(race,bib_set,code) DO NOTHING`);
  function pin({ bibSet, code, chip, holder = null }) {
    if (!code || !chip) throw Error('Thiếu mã thẻ trong lịch sử.');
    const set = bibSet === '0' ? '' : (bibSet ?? '');
    // Treat a replay as a read. Neither an unknown holder nor an old file
    // can assign or replace the identity attached to an existing tag.
    const prior = byChip.get(race, chip);
    if (prior) {
      if (
        prior.bib_set === set &&
        prior.code === code &&
        (holder === null || prior.holder === holder)
      )
        return;
    } else if (save.run(race, set, code, chip, holder).changes) return;
    throw Error('Không thể đổi chủ hoặc đổi mã của thẻ đã dùng trong giải.');
  }
  // Old databases contain the original tag and chip in their saved payloads.
  if (
    !db
      .prepare('SELECT 1 FROM sprinthub_tag_history WHERE race=? LIMIT 1')
      .get(race)
  ) {
    for (const row of db
      .prepare(
        `SELECT DISTINCT json_extract(payload,'$.source.bibSet') AS bibSet,
      json_extract(payload,'$.source.code') AS code,json_extract(payload,'$.chip') AS chip FROM bridge_outbox
      WHERE payload IS NOT NULL AND json_extract(payload,'$.race')=?`,
      )
      .iterate(race))
      pin(row);
  }
  const tags = mapping.tags.filter((t) => t.race === race);
  for (const tag of tags) pin(tag);
  if (current)
    db.prepare(
      'INSERT OR IGNORE INTO sprinthub_mapping_versions VALUES (?,?,?,?,?,?)',
    ).run(
      race,
      current.version,
      current.syncedAt,
      new Date().toISOString(),
      tags.length,
      JSON.stringify(tags),
    );
}
