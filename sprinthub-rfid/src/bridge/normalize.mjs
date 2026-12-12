import { readFileSync } from 'node:fs';

export function loadMapping(path = new URL('./demo-mapping.json', import.meta.url)) {
  return compileMapping(JSON.parse(readFileSync(path, 'utf8')));
}

const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}$/;
const offsetPattern = /^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/;
const hasText = (v) => typeof v === 'string' && v.trim().length > 0;
const isFile = (v) => Number.isSafeInteger(v) && v > 0;
const tagKey = (race, set, code) => JSON.stringify([race, set, code]);

export function compileMapping(config) {
  if (!Array.isArray(config?.assignments) || !Array.isArray(config.tags)) {
    throw new Error('Cấu hình cần hai danh sách assignments và tags.');
  }
  const byBox = new Map();
  for (const rule of config.assignments) {
    const end = rule.toFile ?? Number.MAX_SAFE_INTEGER;
    if (![rule.box, rule.race, rule.station].every(hasText) || !isFile(rule.fromFile) ||
        !isFile(end) || end < rule.fromFile || (rule.offset != null && !offsetPattern.test(rule.offset))) {
      throw new Error('Sai cấu hình trạm, khoảng tệp hoặc UTC offset.');
    }
    if (rule.relativeZeroUtc != null) {
      const t = Date.parse(rule.relativeZeroUtc);
      if (end !== rule.fromFile || !Number.isFinite(t) || new Date(t).toISOString() !== rule.relativeZeroUtc) {
        throw new Error('relativeZeroUtc cần một tệp cụ thể và mốc UTC dạng ISO có mili giây.');
      }
    }
    const others = byBox.get(rule.box) ?? [];
    if (others.some((r) => rule.fromFile <= r.end && end >= r.fromFile)) {
      throw new Error('Khoảng tệp chồng nhau cho ' + rule.box);
    }
    others.push({ ...rule, end });
    byBox.set(rule.box, others);
  }
  const chips = new Map();
  for (const tag of config.tags) {
    if (![tag.race, tag.code, tag.chip].every(hasText) ||
        (tag.bibSet !== undefined && (typeof tag.bibSet !== 'string' || !/^\d+$/.test(tag.bibSet) || tag.bibSet === '0'))) {
      throw new Error('Cấu hình thẻ không hợp lệ. Bỏ bibSet cho thẻ tái sử dụng.');
    }
    const key = tagKey(tag.race, tag.bibSet ?? null, tag.code);
    if (chips.has(key)) throw new Error('Trùng cấu hình thẻ ' + key);
    chips.set(key, tag.chip);
  }
  return { byBox, chips };
}

export function deviceInstant(date, time, rule) {
  if (!clockPattern.test(time)) return { issue: 'Giờ thiết bị không hợp lệ' };
  const relative = /^0000-00-(\d{2})$/.exec(date);
  if (relative) {
    if (!rule.relativeZeroUtc) return { issue: 'Giờ tương đối thiếu mốc tham chiếu' };
    const dayMs = Number(relative[1]) * 86_400_000;
    const timeMs = Date.parse('1970-01-01T' + time + 'Z');
    return { at: new Date(Date.parse(rule.relativeZeroUtc) + dayMs + timeMs).toISOString(),
      clockBasis: { relativeZeroUtc: rule.relativeZeroUtc } };
  }
  const calendar = Date.parse(date + 'T00:00:00.000Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date.startsWith('0000') || !Number.isFinite(calendar) ||
      new Date(calendar).toISOString().slice(0, 10) !== date) return { issue: 'Ngày thiết bị không hợp lệ' };
  if (!rule.offset) return { issue: 'Thiếu UTC offset của thiết bị' };
  return { at: new Date(date + 'T' + time + rule.offset).toISOString(), clockBasis: { offset: rule.offset } };
}

export function normalize(mapping, row) {
  const { box_id: box, file_number: file, passing_no: number, code, event_id: set } = row;
  const id = 'rr:' + encodeURIComponent(box) + ':' + file + ':' + number;
  const rule = mapping.byBox.get(box)?.find((r) => file >= r.fromFile && file <= r.end);
  if (!rule) return { id, issue: 'Thiếu ánh xạ hộp/tệp sang giải và trạm' };
  const chip = mapping.chips.get(tagKey(rule.race, set === '' || set === '0' ? null : set, code));
  const time = deviceInstant(row.device_date, row.device_time, rule);
  const issues = [!chip && 'Thiếu ánh xạ thẻ trong giải', time.issue].filter(Boolean);
  if (issues.length) return { id, issue: issues.join('. ') };
  return { id, payload: {
    id, race: rule.race, station: rule.station, chip, passedAt: time.at, clockBasis: time.clockBasis,
    source: { box, file, number, bibSet: set, code, date: row.device_date, time: row.device_time },
  } };
}
