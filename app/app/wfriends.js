// The worker's friends (app/friends.js): what you share (your walked stretches, each once, as lines) and a
// friend's file on this map (worker.js's).

import { decodeLine, overlap } from "../core/geometry.js";
import { importFiles } from "../core/pipeline.js";
import { aggregate } from "../core/stats.js";
import { glueLines, simplifyXY } from "../core/groupcode.js";
import { movingTime, personalNorm } from "../core/pace.js";
import { matchOne } from "./worker.js";
import { W } from "./wstate.js";
// ---- friends (app/friends.js): what you share (your walked stretches, each once, as lines) and what a
// friend's file is on this map (their lines matched like an outing: the stretches, the summits)
function aggOf(results) {
  const travs = [], segs = new Map(), found = new Map();
  for (const r of results) {
    if (r.outside) continue;
    for (const [k, full, lo, hi, a, b] of r.trav) { travs.push({ k, activity: r.id, full: !!full, lo, hi, t0: a, t1: b }); if (!segs.has(k)) segs.set(k, r.segs[k]); }
    for (const [id, , c, n, e, x, y] of r.found) if (c === "peak" && !found.has(id)) found.set(id, [id, n, e, x, y]);
  }
  return { agg: aggregate(travs, "activities"), segs, found };
}
// the stretch [lo, hi] (fractions) of a line [[x, y]]
function stretch(pts, lo, hi) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[cum.length - 1] || 1, a = lo * L, b = hi * L, at = (s) => { let i = 1; while (i < pts.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])]; };
  const out = [at(a)]; for (let i = 1; i < pts.length - 1; i++) if (cum[i] > a && cum[i] < b) out.push(pts[i]); out.push(at(b));
  return out;
}
/** Results -> the lines to share: every walked stretch once, glued, simplified to ~10 m, in lon/lat. -> {lines, km} */
export function shareLinesOf(results) {
  const { agg, segs } = aggOf(results), sc = W.atlas.scale, whole = [], parts = [];
  let m = 0;
  for (const [k, a] of agg) {
    const [xs, ys] = decodeLine(segs.get(k)[4], sc);
    if (xs.length < 2) continue;
    const pts = Array.from(xs, (x, i) => [x, ys[i]]), len = segs.get(k)[0];
    if (a.intervals.length === 1 && a.intervals[0][0] <= 0.03 && a.intervals[0][1] >= 0.97) { whole.push(pts); m += len; continue; }
    for (const [lo, hi] of a.intervals) if ((hi - lo) * len > 25) { parts.push(stretch(pts, lo, hi)); m += (hi - lo) * len; }
  }
  const lines = glueLines(whole, parts).map((l) => simplifyXY(l, 10).map(([x, y]) => W.atlas.unproject(x, y).map((v) => Math.round(v * 1e5) / 1e5)));
  return { lines, km: m / 1000 };
}
/** A friend's lines on this map: matched as outings added by hand. -> {agg: [[k, intervals, geom]], found: [[id, n, e, x, y]], km} */
export async function friendOnMap(lines, settings, onProgress) {
  const results = [];
  let i = 0;
  for (const l of lines) {
    onProgress({ stage: "friend", n: ++i, of: lines.length });
    let t = 0;
    const part = l.map(([lon, lat], j) => { if (j) { const [a, b] = l[j - 1]; t += (Math.hypot((lon - a) * 70000, (lat - b) * 111000) / 1.2) * 1000; } return { t, lat, lon }; });
    if (part.length < 2) continue;
    const [x, y] = W.atlas.project(part[0].lon, part[0].lat);
    if (!W.atlas.tilesIn(x - 1, y - 1, x + 1, y + 1, 5000).length) continue; // (not on these maps)
    results.push(await matchOne({ id: `friend-${i}`, manual: true, parts: [part] }, settings, "friend"));
  }
  W.atlas.cache.clear();
  const { agg, segs, found } = aggOf(results);
  let km = 0;
  const out = [...agg].map(([k, a]) => { km += (segs.get(k)[0] * a.frac) / 1000; return [k, a.intervals, segs.get(k)[4]]; });
  const badges = [...new Set(results.flatMap((r) => (r.badges || []).map(([id]) => id)))];
  return { agg: out, found: [...found.values()], km, badges, cmp: withMine(agg, km) };
}
/** A friend's stretches against yours (the outings matched last): km only theirs, together, only yours. */
function withMine(theirs, km) {
  const { agg, segs } = aggOf(W.lastLive);
  let both = 0, me = 0;
  for (const [k, a] of agg) {
    const len = segs.get(k)[0], t = theirs.get(k), o = t ? len * overlap(a.intervals, t.intervals) : 0;
    both += o; me += len * a.frac - o;
  }
  return { them: Math.max(0, km - both / 1000), both: both / 1000, me: Math.max(0, me / 1000) };
}
/** A friend without the app: their exported outings (a Strava zip, GPX files) -> what their file would hold. */
export async function friendFromFiles(files, settings, onProgress) {
  const { activities } = await importFiles(files, {}, onProgress);
  const results = [], rows = [];
  let i = 0;
  for (const a of activities) {
    onProgress({ stage: "match", n: ++i, of: activities.length });
    results.push(await matchOne({ ...a, id: `ff-${i}` }, settings, "friend"));
    if (a.ele) rows.push({ km: a.km, up: a.asc || 0, down: a.desc || 0, moving: movingTime(a.parts) });
  }
  W.atlas.cache.clear();
  const { lines, km } = shareLinesOf(results);
  return { lines, km, pace: { norm: personalNorm(rows), curve: null, n: rows.length }, outings: activities.length };
}

