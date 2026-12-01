// The worker's places and outings near a point: a town's built-up area, the outings through it, an outing's
// track, thumbnail, profile and heights, the contours and slopes of the map (worker.js's).

import { finishProfile, sampleProfile } from "../core/profile.js";
import { contourLines, heightAt } from "../core/contour-elev.js";
import { contourIndex, slopeRuns } from "../core/slope.js";
import { decodeLine } from "../core/geometry.js";
import { builtUp } from "../core/builtup.js";
import { allMeta, getActivity } from "./store.js";
import { simplify } from "./woutings.js";
import { W } from "./wstate.js";
const PLAN_SMOOTH = { smooth: 40, slope: 50 }; // a plan's heights from the map: steep short bits stay steep
// ---- a town's or a village's built-up area (core/builtup.js): for "the outings that went through the place"
function inRing(R, x, y) {
  const { xs, ys } = R;
  let c = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) if (ys[i] > y !== ys[j] > y && x < ((xs[j] - xs[i]) * (y - ys[i])) / (ys[j] - ys[i]) + xs[i]) c = !c;
  return c;
}
/** Distance from (x, y) to a ring (0 inside). */
function ringDist(R, x, y) {
  if (inRing(R, x, y)) return 0;
  const { xs, ys } = R;
  let best = Infinity;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const ax = xs[j], ay = ys[j], dx = xs[i] - ax, dy = ys[i] - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (d < best) best = d;
  }
  return best;
}
const boxGap = (a, b) => Math.max(0, a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]);
// how far a place may reach from its name, and the gaps between its patches that still join them
const BUILT = { city: { reach: 5000, close: 120 }, town: { reach: 3000, close: 90 }, village: { reach: 1500, close: 60 } };
export async function placeArea(x, y, kind) {
  const o = BUILT[kind] || BUILT.village, towns = [];
  for (const t of W.atlas.tilesIn(x - o.reach, y - o.reach, x + o.reach, y + o.reach)) {
    const lm = await W.atlas.lm(t);
    for (const [cat, rs] of lm.areas || []) if (cat === "residential" && rs.length) { const [xs, ys] = decodeLine(rs[0], W.atlas.scale); towns.push({ xs, ys }); }
  }
  const A = builtUp(towns, x, y, o);
  return A ? [A] : null;
}

export async function outingsNear(x, y, R = 0, area = null) {
  if (area) {
    // a place's built-up area: an outing whose band touches it
    const meta = new Map((await allMeta()).map((m) => [m.id, m])), out = [];
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const A of area) { bx0 = Math.min(bx0, A.b[0]); by0 = Math.min(by0, A.b[1]); bx1 = Math.max(bx1, A.b[2]); by1 = Math.max(by1, A.b[3]); }
    for (const r of W.lastLive) {
      const v = r.reveal || [];
      let hit = false;
      for (let i = 0; i < v.length && !hit; i += 4) {
        const cx = v[i], cy = v[i + 1], rr = v[i + 2] * 0.9;
        if (cx < bx0 - rr || cx > bx1 + rr || cy < by0 - rr || cy > by1 + rr) continue;
        for (const A of area) if (boxGap(A.b, [cx - rr, cy - rr, cx + rr, cy + rr]) === 0 && ringDist(A, cx, cy) <= rr) { hit = true; break; }
      }
      if (hit) out.push(r.id);
    }
    return out.sort((a, b) => (meta.get(b)?.start || 0) - (meta.get(a)?.start || 0));
  }
  return outingsNearPoint(x, y, R);
}
async function outingsNearPoint(x, y, R = 0) {
  // R > 0: a place (a town, a village) of about that radius - an outing that only touched it counts
  const meta = new Map((await allMeta()).map((m) => [m.id, m])), out = [];
  for (const r of W.lastLive) {
    const v = r.reveal || [];
    for (let i = 0; i < v.length; i += 4) {
      const dx = v[i] - x, dy = v[i + 1] - y, rr = v[i + 2] * 0.9 + R;
      if (dx * dx + dy * dy <= rr * rr) { out.push(r.id); break; }
    }
  }
  return out.sort((a, b) => (meta.get(b)?.start || 0) - (meta.get(a)?.start || 0));
}

/** A track for drawing: pack metres, simplified (~4 m), as flat [x0, y0, x1, y1, ...] per part. */
export async function trackOf(id) {
  const act = await getActivity(id);
  if (!act) return null;
  const parts = act.parts.map((p) => {
    const xy = p.map((q) => W.atlas.project(q.lon, q.lat));
    return simplify(xy, 4);
  });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of parts) for (let i = 0; i < f.length; i += 2) { x0 = Math.min(x0, f[i]); x1 = Math.max(x1, f[i]); y0 = Math.min(y0, f[i + 1]); y1 = Math.max(y1, f[i + 1]); }
  return { parts, box: [x0, y0, x1, y1] };
}

/** A small picture of an outing's shape (only its line, as on Strava): an SVG path in a 40x40 box. */
export async function thumbOf(id) {
  const act = await getActivity(id);
  if (!act?.parts?.length) return null;
  const parts = act.parts.map((p) => p.map((q) => W.atlas.project(q.lon, q.lat))).filter((p) => p.length > 1);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const span = Math.max(x1 - x0, y1 - y0);
  if (!(span > 0)) return null;
  const k = 34 / span, ox = 20 - ((x1 - x0) * k) / 2, oy = 20 - ((y1 - y0) * k) / 2, f = (v) => Math.round(v * 10) / 10;
  return parts.map((p) => {
    const q = simplify(p, span / 90);
    let d = "";
    for (let i = 0; i < q.length; i += 2) d += (i ? " " : "M") + f(ox + (q[i] - x0) * k) + " " + f(oy + (q[i + 1] - y0) * k);
    return d;
  }).join("");
}

/** Elevation profile: samples with height, slope and marked trails (core/profile.js);
 * heights the track lacks come from the map's contours. */
export async function profileOf(id) {
  const act = await getActivity(id);
  if (!act) return null;
  const parts = act.parts, r = W.lastLive.find((q) => q.id === id);
  const travs = (r?.trav || []).map(([key, , , , t0, t1]) => [t0, t1, r.segs?.[key]?.[2] || ""]).filter((q) => q[2]);
  const p = sampleProfile(parts, travs, W.atlas.project);
  if (!p) return null;
  await mapHeights(p);
  return finishProfile(p);
}

/**
 * How well the map's heights (from the contours) match the watch's along your outings: per sample
 * the difference, per outing the climb both ways (the map's smoothed as a plan's). For the report.
 * -> {n, samples, medAbs, bias, p90, climbRatio} or null
 */
export async function elevCheck(ids) {
  const diffs = [], ratios = [];
  let n = 0;
  for (const id of ids) {
    const act = await getActivity(id);
    if (!act) continue;
    const g = sampleProfile(act.parts, [], W.atlas.project);
    if (!g || g.h.filter(Number.isFinite).length < g.h.length * 0.8) continue; // no watch heights
    const m = { ...g, h: new Float32Array(g.h.length).fill(NaN) };
    for (let i = 0; i < g.h.length; i++) {
      const x = g.x[i], y = g.y[i], sets = await Promise.all(W.atlas.tilesIn(x - 700, y - 700, x + 700, y + 700).map(contoursOf));
      const e = heightAt(sets, x, y);
      if (e) m.h[i] = e.h;
      if (e && Number.isFinite(g.h[i]) && i % 3 === 0) diffs.push(e.h - g.h[i]);
    }
    if (m.h.filter(Number.isFinite).length < m.h.length * 0.8) continue; // off the map
    const climb = (P) => { let u = 0; for (let i = 1; i < P.h.length; i++) { const d = P.h[i] - P.h[i - 1]; if (d > 0) u += d; } return u; };
    m.fromMap = true;
    const watch = climb(finishProfile(g)), map = climb(finishProfile(m, PLAN_SMOOTH));
    if (watch > 100) ratios.push(map / watch);
    n++;
  }
  if (!diffs.length) return null;
  const med = (a) => { const b = [...a].sort((p, q) => p - q); return b[Math.floor(b.length / 2)]; };
  const abs = diffs.map(Math.abs).sort((p, q) => p - q);
  return { n, samples: diffs.length, medAbs: Math.round(med(abs)), bias: Math.round(med(diffs)), p90: Math.round(abs[Math.floor(abs.length * 0.9)]), climbRatio: ratios.length ? +med(ratios).toFixed(2) : null };
}

/** Contour lines of a tile, decoded once (a few kept). */
const contourCache = new Map();
export function contoursOf(t) {
  if (!contourCache.has(t.no)) {
    contourCache.set(t.no, W.atlas.load(W.atlas.path(t, "terrain.json")).then((tr) => contourLines(tr, decodeLine, W.atlas.scale)).catch(() => []));
    while (contourCache.size > 12) contourCache.delete(contourCache.keys().next().value);
  }
  return contourCache.get(t.no);
}
/** The contour lines (10 m) of the tiles round a box, the parts within it (+ a step): for the camera's
 * near ground (core/horizon.js nearGround). [{e, xs, ys}] in the pack's metres. */
export async function contoursIn(x0, y0, x1, y1) {
  const out = [];
  for (const lines of await Promise.all(W.atlas.tilesIn(x0, y0, x1, y1).map(contoursOf))) {
    for (const L of lines) {
      const b = L.b;
      if (b[0] > x1 || b[2] < x0 || b[1] > y1 || b[3] < y0) continue;
      out.push({ e: L.e, xs: Float32Array.from(L.xs), ys: Float32Array.from(L.ys) });
    }
  }
  return out;
}
/** The "Nachylenie" layer: per tile around the box (but those the map has), the steep stretches of its ways. */
const slopeCache = new Map();
export async function slopeTiles(x0, y0, x1, y1, have) {
  const out = [];
  for (const t of W.atlas.tilesIn(x0, y0, x1, y1)) {
    if (have.includes(t.no)) continue;
    if (!slopeCache.has(t.no)) {
      slopeCache.set(t.no, (async () => {
        const [net, sets] = await Promise.all([W.atlas.net(t), Promise.all(W.atlas.tilesIn(...t.ext, 100).map(contoursOf))]);
        return slopeRuns(net, contourIndex(sets)).map((r) => ({ b: r.b, c: r.c, line: r.line.map(Math.round) }));
      })().catch(() => []));
      while (slopeCache.size > 6) slopeCache.delete(slopeCache.keys().next().value);
    }
    out.push({ no: t.no, runs: await slopeCache.get(t.no) });
  }
  return out;
}
/** Heights a profile lacks (no GPS heights), from the contours. */
export async function mapHeights(p) {
  let miss = 0;
  for (const v of p.h) if (!Number.isFinite(v)) miss++;
  if (!miss) return;
  for (let i = 0; i < p.h.length; i++) {
    if (Number.isFinite(p.h[i])) continue;
    const x = p.x[i], y = p.y[i], sets = await Promise.all(W.atlas.tilesIn(x - 700, y - 700, x + 700, y + 700).map(contoursOf));
    const e = heightAt(sets, x, y);
    if (e) p.h[i] = e.h;
  }
  p.fromMap = miss > p.h.length / 2;
}

