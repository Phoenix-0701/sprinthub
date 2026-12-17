import { validDeviceDate } from './device-date.mjs';
import { verifySnapshot } from './mapping-version.mjs';
import { routePassing } from './routes.mjs';
import { readFileSync } from 'node:fs';

export function loadMapping(
  path = new URL('./demo-mapping.json', import.meta.url),
) {
  return compileMapping(
    JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')),
  );
}

export function assignedRanges(mapping, box, race, station) {
  return (mapping.byBox.get(box) ?? []).filter(
    (r) => r.race === race && r.station === station,
  );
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
    if (
      ![rule.box, rule.race, rule.station].every(hasText) ||
      !isFile(rule.fromFile) ||
      !isFile(end) ||
      end < rule.fromFile ||
      (rule.offset != null && !offsetPattern.test(rule.offset))
    ) {
      throw new Error('Sai cấu hình trạm, khoảng tệp hoặc UTC offset.');
    }
    if (rule.relativeZeroUtc != null) {
      const t = Date.parse(rule.relativeZeroUtc);
      if (
        end !== rule.fromFile ||
        !Number.isFinite(t) ||
        new Date(t).toISOString() !== rule.relativeZeroUtc
      ) {
        throw new Error(
          'relativeZeroUtc cần một tệp cụ thể và mốc UTC dạng ISO có mili giây.',
        );
      }
    }
    if (
      rule.requiredAntennas !== undefined &&
      (!/^[01]{8}$/.test(rule.requiredAntennas) ||
        typeof rule.requiredAntennas !== 'string' ||
        !rule.requiredAntennas.includes('1'))
    ) {
      throw new Error(
        'requiredAntennas cần 8 bit và ít nhất một cổng bắt buộc.',
      );
    }
    if (
      rule.markerCodes !== undefined &&
      (!Array.isArray(rule.markerCodes) ||
        !rule.markerCodes.every(
          (v) => typeof v === 'string' && /^\d{1,6}$/.test(v),
        ))
    ) {
      throw new Error('markerCodes cần các mã số dạng chuỗi, tối đa 6 chữ số.');
    }
    const others = byBox.get(rule.box) ?? [];
    if (others.some((r) => rule.fromFile <= r.end && end >= r.fromFile)) {
      throw new Error('Khoảng tệp chồng nhau cho ' + rule.box);
    }
    others.push({ ...rule, end });
    byBox.set(rule.box, others);
  }
  const reserved = new Set(
    config.assignments.flatMap((r) =>
      (r.markerCodes ?? []).map((code) =>
        JSON.stringify([r.race, Number(code)]),
      ),
    ),
  );
  const chips = new Map();
  for (const tag of config.tags) {
    if (
      ![tag.race, tag.code, tag.chip].every(hasText) ||
      (tag.bibSet !== undefined &&
        (typeof tag.bibSet !== 'string' ||
          !/^\d+$/.test(tag.bibSet) ||
          tag.bibSet === '0'))
    ) {
      throw new Error(
        'Cấu hình thẻ không hợp lệ. Bỏ bibSet cho thẻ tái sử dụng.',
      );
    }
    if (
      /^\d+$/.test(tag.code) &&
      reserved.has(JSON.stringify([tag.race, Number(tag.code)]))
    ) {
      throw new Error('Mã marker trùng mã thẻ trong giải.');
    }
    const key = tagKey(tag.race, tag.bibSet ?? null, tag.code);
    if (chips.has(key)) throw new Error('Trùng cấu hình thẻ ' + key);
    chips.set(key, tag.chip);
  }
  if (config.courses !== undefined && !Array.isArray(config.courses))
    throw new Error('courses cần là danh sách.');
  return {
    snapshot: verifySnapshot(config),
    byBox,
    chips,
    tags: config.tags,
    courses: config.courses ?? [],
    tagRaces: new Set(config.tags.map((tag) => tag.race)),
  };
}

export function deviceInstant(date, time, rule) {
  if (!clockPattern.test(time)) return { issue: 'Giờ thiết bị không hợp lệ' };
  const relative = /^0000-00-(\d{2})$/.exec(date);
  if (relative) {
    if (!rule.relativeZeroUtc)
      return { issue: 'Giờ tương đối thiếu mốc tham chiếu' };
    const dayMs = Number(relative[1]) * 86_400_000;
    const timeMs = Date.parse('1970-01-01T' + time + 'Z');
    return {
      at: new Date(
        Date.parse(rule.relativeZeroUtc) + dayMs + timeMs,
      ).toISOString(),
      clockBasis: { relativeZeroUtc: rule.relativeZeroUtc },
    };
  }
  if (!validDeviceDate(date)) return { issue: 'Ngày thiết bị không hợp lệ' };
  if (!rule.offset) return { issue: 'Thiếu UTC offset của thiết bị' };
  return {
    at: new Date(date + 'T' + time + rule.offset).toISOString(),
    clockBasis: { offset: rule.offset },
  };
}

export function normalize(mapping, row, db) {
  const {
    box_id: box,
    file_number: file,
    passing_no: number,
    code,
    event_id: set,
  } = row;
  const id = 'rr:' + encodeURIComponent(box) + ':' + file + ':' + number;
  if (
    row.parse_issue === 'INVALID_PASSING' ||
    !validDeviceDate(row.device_date) ||
    !clockPattern.test(row.device_time)
  )
    return { id, issue: 'INVALID_PASSING' };
  const rule = mapping.byBox
    .get(box)
    ?.find((r) => file >= r.fromFile && file <= r.end);
  if (!rule) return { id, issue: 'Thiếu ánh xạ hộp/tệp sang giải và trạm' };
  const fields = row.raw_line?.split(';');
  // Reserve only the configured impulse numbers. A real transponder with a similar
  // looking number must not silently disappear.
  if (
    rule.markerCodes?.includes(code) &&
    fields?.[5] === '1' &&
    fields[6] === '0' &&
    fields[8] === '0' &&
    (set === '' || set === '0')
  ) {
    return { id, issue: 'IMPULSE_MARKER' };
  }
  const chip = mapping.chips.get(
    tagKey(rule.race, set === '' || set === '0' ? null : set, code),
  );
  const time = deviceInstant(row.device_date, row.device_time, rule);
  const issues = [!chip && 'Thiếu ánh xạ thẻ trong giải', time.issue].filter(
    Boolean,
  );
  if (issues.length) return { id, issue: issues.join('. ') };
  const route = routePassing(mapping, rule, chip, time.at, db);
  if (!route.station) return { id, issue: 'NO_VISIT_WINDOW' };
  return {
    id,
    payload: {
      id,
      race: rule.race,
      ...route,
      chip,
      passedAt: time.at,
      clockBasis: time.clockBasis,
      source: {
        box,
        file,
        number,
        bibSet: set,
        code,
        date: row.device_date,
        time: row.device_time,
      },
    },
  };
}
