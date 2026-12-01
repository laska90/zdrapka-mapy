// The worker's figures of the outings: paces, coverage up to a day, a year's ranges, what was new on an outing
// (worker.js's).

import { paceOf } from "../core/pace.js";
import { freshOf } from "../core/fresh.js";
import { aggregate } from "../core/stats.js";
import { allMeta, getActivity } from "./store.js";
import { emptyCov } from "./worker.js";
import { profileOf } from "./wplaces.js";
import { W } from "./wstate.js";
export async function pacesOf(ids, progress) {
  const out = {};
  let n = 0;
  for (const id of ids) {
    progress({ stage: "pace", n: ++n, of: ids.length });
    try {
      const act = await getActivity(id);
      if (!act) continue;
      out[id] = paceOf({ parts: act.parts }, await profileOf(id));
    } catch (e) { console.warn("pace", id, e); }
  }
  return out;
}

/** Each outing's highest point by the watch's heights (no heights: its middle point) with its time:
 * {id: {lat, lon, h (m | null), t (ms)}}, for the snow there that day (app/winter.js). */
export async function topsOf(ids) {
  const out = {};
  for (const id of ids) {
    try {
      const act = await getActivity(id);
      const all = act?.parts?.flat() || [];
      let top = null;
      for (const q of all) if (q.ele != null && q.t != null && (!top || q.ele > top.ele)) top = q;
      const timed = top ? null : all.filter((p) => p.t != null), q = top || timed[Math.floor(timed.length / 2)] || null;
      if (q?.lat != null) out[id] = { lat: q.lat, lon: q.lon, h: top ? Math.round(top.ele) : null, t: q.t };
    } catch (e) { console.warn("top", id, e); }
  }
  return out;
}

/** Douglas-Peucker (iterative) -> Float32Array [x, y, ...]. */
export function simplify(pts, tol) {
  const n = pts.length;
  if (n < 3) return Float32Array.from(pts.flat());
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i][0], pts[i][1]);
  return Float32Array.from(out);
}

/** Coverage per range (+ the whole region: only trails inside ranges make the headline %). */
export function coverageOf(agg, segs) {
  const R = W.index.ranges, cov = R.map(emptyCov), total = emptyCov();
  R.forEach((r, i) => { cov[i].trails.totalKm = r.trailKm; for (const [c, km] of Object.entries(r.byColor)) cov[i].trails.byColor[c] = { totalKm: km, walkedKm: 0 }; });
  for (const [k, a] of agg) {
    const [len, cat, cols, rg] = segs.get(k), km = (len / 1000) * a.frac;
    for (const c of rg >= 0 ? [cov[rg], total] : [total]) {
      if (cat === 0) {
        if (c === total && rg < 0) continue;
        c.trails.walkedKm += km;
        for (const col of cols ? cols.split(",") : []) if (c.trails.byColor[col]) c.trails.byColor[col].walkedKm += km;
        for (const lim of [2, 5, 10]) if (a.count >= lim) c.trails.atLeast[lim] += len / 1000;
      } else if (cat === 1) c.pathsKm += km; else c.roadsKm += km;
    }
  }
  total.trails.totalKm = R.reduce((s, r) => s + (r.na ? 0 : r.trailKm), 0); // (parts not on the phone: not counted)
  for (const c of [...cov, total]) c.trails.pct = c.trails.totalKm ? (100 * c.trails.walkedKm) / c.trails.totalKm : 0;
  return { cov, total };
}

/** Coverage from the outings that started before t (the year's "before" and "after"). */
async function coverageUntil(t) {
  const meta = new Map((await allMeta()).map((m) => [m.id, m])), travs = [], segs = new Map();
  for (const r of W.lastLive) {
    if (r.outside || !((meta.get(r.id)?.start ?? Infinity) < t)) continue;
    for (const [k, full, lo, hi, a, b] of r.trav) { travs.push({ k, activity: r.id, full: !!full, lo, hi, t0: a, t1: b }); if (!segs.has(k)) segs.set(k, r.segs[k]); }
  }
  return coverageOf(aggregate(travs, "activities"), segs);
}
/** The ranges a year moved on: [{id, label, before, after (% of trails), km (new trail km)}], most first. */
export async function yearRanges(year) {
  const a = await coverageUntil(new Date(year, 0, 1).getTime()), b = await coverageUntil(new Date(year + 1, 0, 1).getTime());
  const out = W.index.ranges.map((r, i) => ({ id: r.id, label: r.label, short: r.short, before: a.cov[i].trails.pct, after: b.cov[i].trails.pct, km: b.cov[i].trails.walkedKm - a.cov[i].trails.walkedKm }))
    .filter((r) => r.km > 0.05).sort((x, y) => y.km - x.km);
  return { ranges: out, before: a.total.trails.pct, after: b.total.trails.pct, km: b.total.trails.walkedKm - a.total.trails.walkedKm };
}

/** What an outing walked for the first time (core/fresh.js), as lines to draw and km. */
export async function freshFor(id) {
  const me = W.lastLive.find((r) => r.id === id);
  if (!me || me.outside) return null;
  const meta = new Map((await allMeta()).map((m) => [m.id, m])), t = meta.get(id)?.start ?? 0, before = [];
  for (const r of W.lastLive) if (r.id !== id && !r.outside && (meta.get(r.id)?.start ?? Infinity) < t) before.push(...r.trav);
  const f = freshOf(me.trav, before, me.segs, W.index.scale || 10);
  const list = (o) => Object.entries(o).map(([rg, km]) => ({ id: W.index.ranges[rg]?.id, label: W.index.ranges[rg]?.label, short: W.index.ranges[rg]?.short, km })).filter((r) => r.id).sort((a, b) => b.km - a.km);
  return { ...f, ranges: list(f.ranges), walked: list(f.walked) };
}

