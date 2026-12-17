// A physical gate may serve several distances and several laps. A logical
// checkpoint always keeps its own station credential, even at the same gate.
const present = (x) =>
  typeof x === 'string' &&
  x.trim() === x &&
  !!x &&
  !/[;/\x00-\x1f]/.test(x) &&
  !['.', '..'].includes(x);

export function routes(target) {
  const devices = target?.devices ?? [];
  const gates = target?.gates ?? [];
  if (!Array.isArray(devices) || !Array.isArray(gates))
    throw new Error('devices và gates phải là danh sách.');
  const result = [...devices];
  const ids = new Set(devices.map((d) => d?.box));
  const points = new Set(devices.map((d) => d?.checkpoint));
  for (const g of gates) {
    if (
      !present(g?.id) ||
      ids.has(g.id) ||
      points.has(g.id) ||
      !/^[\w-]{1,180}$/.test(g.id) ||
      !Array.isArray(g.sources) ||
      !g.sources.length ||
      !Array.isArray(g.stations) ||
      !g.stations.length
    )
      throw new Error('Kiểm tra id, sources và stations của thảm dùng chung.');
    ids.add(g.id);
    for (const source of g.sources) {
      if (
        !present(source?.box) ||
        ids.has(source.box) ||
        source.box.length > 180
      )
        throw new Error('Mỗi hộp vật lý chỉ được thuộc một thảm.');
      ids.add(source.box);
    }
    for (const s of g.stations) {
      if (
        !present(s?.checkpoint) ||
        ids.has(s.checkpoint) ||
        !present(s.key) ||
        points.has(s.checkpoint)
      )
        throw new Error('Trùng checkpoint hoặc thiếu khóa trạm của thảm.');
      points.add(s.checkpoint);
    }
    result.push({
      box: g.id,
      checkpoint: g.id,
      sources: g.sources,
      stations: g.stations,
    });
  }
  return result;
}

const key = (race, chip, gate) => JSON.stringify([race, chip, gate]);
const instant = (v) =>
  typeof v === 'string' &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;

export function configureCourses(mapping, target) {
  const gates = new Map((target.gates ?? []).map((g) => [g.id, g]));
  const indexed = new Map();
  for (const course of mapping.courses) {
    if (course.race !== target.raceId) continue;
    if (
      !present(course.id) ||
      indexed.has(course.id) ||
      !Array.isArray(course.visits) ||
      !course.visits.length
    )
      throw new Error('Mỗi lộ trình cần id riêng và danh sách visits.');
    const grouped = new Map();
    const points = new Set();
    for (const v of course.visits) {
      if (
        !present(v?.gate) ||
        !present(v.checkpoint) ||
        points.has(v.checkpoint)
      )
        throw new Error('Mỗi vòng cần một checkpoint riêng.');
      points.add(v.checkpoint);
      const group = grouped.get(v.gate) ?? [];
      group.push(v);
      grouped.set(v.gate, group);
    }
    for (const [gate, visits] of grouped) {
      const relative = visits.some(
        (v) =>
          v.minAfterSeconds !== undefined || v.maxAfterSeconds !== undefined,
      );
      let previousEnd = -Infinity;
      for (const v of visits) {
        if (
          gates.has(gate) &&
          !gates.get(gate).stations.some((s) => s.checkpoint === v.checkpoint)
        )
          throw new Error('Checkpoint nằm ngoài thảm ' + gate);
        if (relative) {
          if (v !== visits[0]) {
            if (
              v.fromUtc !== undefined ||
              v.untilUtc !== undefined ||
              !Number.isSafeInteger(v.minAfterSeconds) ||
              !Number.isSafeInteger(v.maxAfterSeconds) ||
              v.minAfterSeconds <= 2 ||
              v.maxAfterSeconds <= v.minAfterSeconds
            )
              throw new Error(
                'Vòng tiếp theo cần minAfterSeconds > 2 và maxAfterSeconds lớn hơn.',
              );
            continue;
          }
          if (
            visits.length < 2 ||
            v.minAfterSeconds !== undefined ||
            v.maxAfterSeconds !== undefined
          )
            throw new Error('Lần đầu qua thảm cần khoảng giờ UTC.');
        }
        if (
          visits.length === 1 &&
          v.fromUtc === undefined &&
          v.untilUtc === undefined
        )
          continue;
        if (
          !instant(v.fromUtc) ||
          !instant(v.untilUtc) ||
          v.fromUtc >= v.untilUtc ||
          Date.parse(v.fromUtc) < previousEnd
        )
          throw new Error(
            'Các vòng qua cùng thảm cần khoảng giờ UTC tăng dần, không chồng lấn.',
          );
        previousEnd = Date.parse(v.untilUtc);
      }
    }
    indexed.set(course.id, grouped);
  }
  mapping.plans = new Map();
  const used = new Set();
  for (const tag of mapping.tags) {
    if (tag.race !== target.raceId || !gates.size) continue;
    const grouped = indexed.get(tag.course);
    if (
      !grouped &&
      gates.size &&
      (tag.course !== undefined ||
        [...gates.values()].some((g) => g.stations.length > 1))
    )
      throw new Error('Thẻ cần course hợp lệ khi dùng chung thảm.');
    for (const [id, g] of gates) {
      const visits =
        grouped?.get(id) ??
        (!grouped && g.stations.length === 1
          ? [{ checkpoint: g.stations[0].checkpoint }]
          : []);
      const k = key(tag.race, tag.chip, id);
      if (
        mapping.plans.has(k) &&
        JSON.stringify(mapping.plans.get(k)) !== JSON.stringify(visits)
      )
        throw new Error('Một chip có hai lộ trình khác nhau.');
      mapping.plans.set(k, visits);
      for (const visit of visits) used.add(visit.checkpoint);
    }
  }
  for (const g of gates.values()) {
    if (g.stations.some((s) => !used.has(s.checkpoint)))
      throw new Error('Thiếu ánh xạ thẻ cho checkpoint của thảm ' + g.id);
  }
}

// Deduplicate by physical gate before treating adjacent UTC windows as two
// different visits. Retain the original candidate and both raw box events.
const gateWindowMs = 2000;
export function routePassing(mapping, rule, chip, at, db) {
  const plan = mapping.plans?.get(key(rule.race, chip, rule.station));
  const relative = plan?.[1]?.minAfterSeconds !== undefined;
  if (relative && mapping.deferLaps)
    return {
      station: rule.station,
      relativeGate: rule.station,
      // Keep just the validated visits, never credentials. Reopening a queue
      // with a replacement tag list must not change the original route.
      lapPlan: plan.map(
        ({
          checkpoint,
          fromUtc,
          untilUtc,
          minAfterSeconds,
          maxAfterSeconds,
        }) => ({
          checkpoint,
          fromUtc,
          untilUtc,
          minAfterSeconds,
          maxAfterSeconds,
        }),
      ),
    };
  const station = destination(mapping, rule, chip, at, db);
  if (!db || !station || relative || !(plan?.length > 1)) return { station };
  const args = [rule.race, rule.station, chip];
  const stamp = Date.parse(at);
  const anchor = db
    .prepare(
      `SELECT checkpoint FROM bridge_gate_hits
    WHERE race=? AND gate=? AND chip=? AND at BETWEEN ? AND ?
    ORDER BY abs(at-?),at LIMIT 1`,
    )
    .get(...args, stamp - gateWindowMs, stamp + gateWindowMs, stamp);
  if (anchor && anchor.checkpoint !== station)
    return {
      station: anchor.checkpoint,
      gateConflict: true,
      candidateStation: station,
    };
  if (!anchor)
    db.prepare('INSERT OR IGNORE INTO bridge_gate_hits VALUES(?,?,?,?,?)').run(
      ...args,
      stamp,
      station,
    );
  return { station };
}

// Time windows are half-open and use the original device time. Lost packets,
// duplicate antennas and a late backup file cannot increment a lap counter.
export function visitPlan(mapping, p) {
  const plan =
    p.lapPlan ?? mapping.plans?.get(key(p.race, p.chip, p.relativeGate));
  return plan?.[1]?.minAfterSeconds !== undefined ? plan : undefined;
}

export function relativeDestination(
  mapping,
  p,
  db,
  at = p.passedAt,
  commit = true,
) {
  const plan = visitPlan(mapping, p);
  if (!plan) return undefined;
  return destination(
    mapping,
    { race: p.race, station: p.relativeGate },
    p.chip,
    at,
    db,
    commit,
    plan,
  );
}

export function destination(
  mapping,
  rule,
  chip,
  at,
  db,
  commit = true,
  savedPlan,
) {
  const plan =
    savedPlan ?? mapping.plans?.get(key(rule.race, chip, rule.station));
  if (!plan) return rule.station;
  if (plan[1]?.minAfterSeconds !== undefined) {
    if (!db) return undefined;
    // Only allocate the next lap if the runner's own preceding split is known.
    // Replay from the second antenna must map back to the original lap.
    const args = [rule.race, rule.station, chip];
    const observed = db
      .prepare(
        `SELECT lap,at,checkpoint FROM bridge_lap_marks
        WHERE race=? AND gate=? AND chip=? ORDER BY lap`,
      )
      .all(...args);
    if (observed.some((m) => plan[m.lap]?.checkpoint !== m.checkpoint))
      return undefined;
    const stamp = Date.parse(at);
    const previous = observed.at(-1);
    const duplicate = observed.filter(
      (m) => Math.abs(stamp - m.at) <= gateWindowMs,
    );
    if (duplicate.length)
      return duplicate.length === 1 ? duplicate[0].checkpoint : undefined;
    // A delayed pre-gun read can only be evidence for the first visit.
    if (
      mapping.deferLaps &&
      observed.length &&
      stamp < observed[0].at &&
      at >= plan[0].fromUtc &&
      at < plan[0].untilUtc
    )
      return plan[0].checkpoint;
    const next = plan[observed.length];
    if (!next) return undefined;
    if (!previous) {
      if (at < next.fromUtc || at >= next.untilUtc) return undefined;
    } else {
      const gap = (stamp - previous.at) / 1000;
      if (gap < next.minAfterSeconds || gap >= next.maxAfterSeconds)
        return undefined;
    }
    if (commit)
      db.prepare('INSERT INTO bridge_lap_marks VALUES(?,?,?,?,?,?)').run(
        ...args,
        observed.length,
        stamp,
        next.checkpoint,
      );
    return next.checkpoint;
  }
  return plan.find((v) => !v.fromUtc || (v.fromUtc <= at && at < v.untilUtc))
    ?.checkpoint;
}
