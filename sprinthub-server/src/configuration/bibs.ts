import type { RaceDistance } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';

type Pool = Pick<
  RaceDistance,
  'id' | 'bibStart' | 'bibEnd' | 'bibPrefix' | 'capacity' | 'timingCanceledAt'
>;
type Used = {
  bibNumber: string | null;
  registrationEntry: { distanceId: string } | null;
};
export function inRange(d: Pool, bib: string) {
  const prefix = d.bibPrefix ?? '';
  const suffix = bib.slice(prefix.length);
  return (
    bib.startsWith(prefix) &&
    /^[1-9]\d{0,9}$/.test(suffix) &&
    Number(suffix) >= d.bibStart &&
    Number(suffix) <= d.bibEnd
  );
}
type Band = { lo: bigint; hi: bigint; id: string };
type Edge = { to: number; left: number; back: number };
// Compress printed strings into disjoint intervals. A1 + 2 and A + 12
// are the same printed bib. A + 12 and B + 12 are distinct.
export function bibPlan(pools: Pool[], issued: Used[], priority?: string) {
  const buckets = new Map<
    string,
    { stem: string; length: number; bands: Band[]; used: bigint[] }
  >();
  function bucket(bib: string) {
    const digits = bib.match(/\d+$/)?.[0];
    if (!digits) return;
    const stem = bib.slice(0, -digits.length),
      key = JSON.stringify([stem, digits.length]);
    if (!buckets.has(key))
      buckets.set(key, { stem, length: digits.length, bands: [], used: [] });
    return { group: buckets.get(key)!, n: BigInt(digits) };
  }
  const counts = new Map<string, number>();
  for (const o of issued)
    if (o.bibNumber) {
      const value = bucket(o.bibNumber);
      if (value) value.group.used.push(value.n);
      const id = o.registrationEntry?.distanceId;
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  const graph: Edge[][] = [[], []];
  function connect(from: number, to: number, left: number) {
    const forward = { to, left, back: graph[to].length };
    graph[from].push(forward);
    graph[to].push({ to: from, left: 0, back: graph[from].length - 1 });
    return forward;
  }
  const demand = new Map<string, { index: number; edge: Edge }>();
  const active = pools
    .filter((d) => !d.timingCanceledAt)
    .sort(
      (a, b) =>
        Number(b.id === priority) - Number(a.id === priority) ||
        a.id.localeCompare(b.id),
    );
  for (const d of active) {
    const index = graph.push([]) - 1,
      need = Math.max(
        d.id === priority ? 1 : 0,
        (d.capacity ?? 0) - (counts.get(d.id) ?? 0),
      );
    demand.set(d.id, { index, edge: connect(0, index, need) });
    const prefix = d.bibPrefix ?? '';
    for (let from = d.bibStart; from <= d.bibEnd;) {
      const last = Math.min(d.bibEnd, 10 ** String(from).length - 1);
      const { group, n } = bucket(prefix + from)!;
      group.bands.push({ id: d.id, lo: n, hi: n + BigInt(last - from + 1) });
      from = last + 1;
    }
  }
  const choices: { edge: Edge; bib: string }[] = [];
  for (const { bands, used, stem, length } of buckets.values()) {
    const cuts = [...new Set(bands.flatMap((r) => [r.lo, r.hi]))].sort((a, b) =>
      Number(a - b),
    );
    const occupied = new Set(used);
    for (let i = 1; i < cuts.length; i++) {
      const lo = cuts[i - 1],
        hi = cuts[i];
      const members = bands.filter((r) => r.lo <= lo && r.hi >= hi);
      if (!members.length) continue;
      let first = lo;
      while (first < hi && occupied.has(first)) first++;
      if (first === hi) continue;
      const free =
        Number(hi - lo) - used.filter((n) => lo <= n && n < hi).length;
      const index = graph.push([]) - 1;
      connect(index, 1, free);
      for (const r of members) {
        const edge = connect(demand.get(r.id)!.index, index, free);
        if (r.id === priority)
          choices.push({
            edge,
            bib: stem + String(first).padStart(length, '0'),
          });
      }
    }
  }
  // Max flow across ranges and distances prevents a wide range consuming
  // the only number available to a narrower range.
  for (;;) {
    const path = new Map<number, { from: number; edge: Edge }>();
    const queue = [0];
    for (let i = 0; i < queue.length && !path.has(1); i++) {
      const from = queue[i];
      for (const edge of graph[from])
        if (edge.left > 0 && edge.to !== 0 && !path.has(edge.to)) {
          path.set(edge.to, { from, edge });
          queue.push(edge.to);
        }
    }
    if (!path.has(1)) break;
    let delta = Infinity;
    for (let v = 1; v;) {
      const { from, edge } = path.get(v)!;
      delta = Math.min(delta, edge.left);
      v = from;
    }
    for (let v = 1; v;) {
      const { from, edge } = path.get(v)!;
      edge.left -= delta;
      graph[v][edge.back].left += delta;
      v = from;
    }
  }
  const missing = [...demand.values()].reduce((sum, k) => sum + k.edge.left, 0);
  const selected = choices
    .filter((x) => graph[x.edge.to][x.edge.back].left > 0)
    .sort(
      (a, b) => a.bib.length - b.bib.length || a.bib.localeCompare(b.bib),
    )[0];
  return { missing, bib: selected?.bib };
}
export async function bibSource(
  tx: Pick<Tx, 'registrationOrder'>,
  raceId: string,
) {
  return tx.registrationOrder.findMany({
    where: { raceId, bibNumber: { not: null } },
    select: {
      bibNumber: true,
      registrationEntry: { select: { distanceId: true } },
    },
  });
}
