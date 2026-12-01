// The worker's trip planner: where to start, loops from a start, the parkings for a line, a place's name
// (worker.js's).

import { Polyline } from "../core/geometry.js";
import { heightAt } from "../core/contour-elev.js";
import { contoursOf } from "./wplaces.js";
import { hardened, legFigures, optsOf, planRoute, routerFor, usedOf } from "./wroute.js";
import { W } from "./wstate.js";
// ---- the trip planner: walks worth a day out (new trails, peaks and places), from a start
// (a car park, a station, a point on the map). Loops through one or two places of interest, or from a
// station to another one. Everything worked out here from the map and your outings.
const TRIP_V = { peak: 1, hut: 1, tower: 0.9, viewpoint: 0.7, waterfall: 0.8, ruins: 0.55, ferrata: 1, cave: 0.4, shelter: 0.25, rock: 0.12, spring: 0.08 };
/** Every place of interest and every car park of the map (light copies, kept): {pois, parks}. */
async function tripIndex() {
  if (W.tripPois) return W.tripPois;
  const pois = [], parks = [], seen = new Set();
  for (const t of W.atlas.tiles) {
    const lm = await W.atlas.lm(t).catch(() => null);
    for (const p of lm?.pois || []) {
      if (seen.has(p.id) || TRIP_V[p.c] == null) continue;
      seen.add(p.id);
      const bk = p.c === "peak" ? W.badgeFull.filter((k) => Math.hypot(k.x - p.x, k.y - p.y) < 250) : [];
      let v = TRIP_V[p.c] * (p.n ? 1 : 0.3);
      if (p.c === "peak") v *= p.e > 1100 ? 1.5 : p.e > 800 ? 1.2 : p.e > 500 ? 0.9 : 0.5;
      const badge = bk.length > 0, gotBadge = bk.some((k) => W.tripKnown.badges.has(k.id)), got = W.tripKnown.found.has(p.id) || gotBadge;
      if (badge && !gotBadge) v += 1.6;
      if (got) v *= 0.3; // been there: still nice, not new
      pois.push({ id: p.id, c: p.c, n: p.n, e: p.e, x: p.x, y: p.y, rg: p.rg, v, got, badge });
    }
    for (const a of lm?.anchors || []) if (a.k === "parking") parks.push({ x: a.x, y: a.y, n: a.n || null });
  }
  W.atlas.cache.clear();
  return (W.tripPois = { pois, parks });
}
const near2 = (list, x, y, R) => list.filter((p) => Math.abs(p.x - x) < R && Math.abs(p.y - y) < R && Math.hypot(p.x - x, p.y - y) < R);
/** What a start promises: the value of what is new around it (within R), and its range. */
export async function tripStarts(pts, R = 6000) {
  const { pois, parks } = await tripIndex();
  const list = pts || parks.map((p) => [p.x, p.y, p.n]);
  return list.map(([x, y, n]) => {
    const around = near2(pois, x, y, R);
    let v = 0, rg = -1, best = -1;
    const vs = around.map((p) => p.v * (1 - Math.hypot(p.x - x, p.y - y) / (R * 1.6))).sort((a, b) => b - a);
    vs.forEach((w, i) => (v += w * 0.88 ** i)); // (a crowd of rocks is not twenty peaks)
    for (const p of around) if (p.v > best && p.rg >= 0) { best = p.v; rg = p.rg; }
    return { x, y, n: n || null, v: Math.round(v * 10) / 10, rg };
  });
}
/** The metres of a route walked twice (pieces over the same way overlapping). */
function twiceOf(pieces) {
  const by = new Map(); let tw = 0;
  for (const [k, s0, s1] of pieces) {
    const a = Math.min(s0, s1), b = Math.max(s0, s1), L = by.get(k) || [];
    for (const [c, d] of L) tw += Math.max(0, Math.min(b, d) - Math.max(a, c));
    L.push([a, b]); by.set(k, L);
  }
  return tw;
}
/**
 * Trips from a start: o {start: {x, y, n}, km: [min, max], up: [min, max], ends: [[x, y, n]] (stations a walk
 * may end at instead of the start), n (how many), avoid: [poi ids] (shown already)} -> [trip], best first;
 * trip {pts: [{x, y, n}], km, up, down, std, line, h, places, freshKm, newPlaces, twice}.
 */
export async function tripsFrom(o) {
  const { pois } = await tripIndex(), S = o.start, [k0, k1] = o.km, T = (k0 + k1) / 2 * 1000;
  const M = o.must ? { ...o.must, id: "must", v: 3 } : null; // (a place the walk must reach: a peak from the booklet)
  const reach = Math.max(T * 0.45, M ? Math.hypot(M.x - S.x, M.y - S.y) * 1.35 : 0), avoid = new Set(o.avoid || []);
  const cand = near2(pois, S.x, S.y, reach).filter((p) => p.n && p.v >= 0.25 && Math.hypot(p.x - S.x, p.y - S.y) > 600).sort((a, b) => b.v - a.v).slice(0, 26);
  const ends = (o.ends || []).map(([x, y, n]) => ({ x, y, n }));
  // pairs (and singles) whose straight way round is about the length (the way on the ground ~1.3x)
  const opts = [], d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const close = (B) => { const out = [S]; for (const E of ends) if (d(B, E) < reach * 0.8 && d(E, S) > 1500) out.push(E); return out; };
  for (let i = 0; i < cand.length; i++) {
    const A = cand[i];
    for (const E of close(A)) { const L = (d(S, A) + d(A, E)) * 1.3; if (L >= k0 * 900 && L <= k1 * 1050 && E !== S) opts.push({ via: [A], E, L, pv: A.v * 1.2 }); }
    for (let j = i + 1; j < cand.length; j++) {
      const B = cand[j];
      if (d(A, B) < 700) continue;
      for (const [P, Q] of [[A, B], [B, A]]) for (const E of close(Q)) {
        const L = (d(S, P) + d(P, Q) + d(Q, E)) * 1.3;
        if (L < k0 * 900 || L > k1 * 1050) continue;
        if (E === S) { // a loop: the two not on the same side in a line (that is there and back)
          const a1 = Math.atan2(P.y - S.y, P.x - S.x), a2 = Math.atan2(Q.y - S.y, Q.x - S.x); let da = Math.abs(a1 - a2); if (da > Math.PI) da = 2 * Math.PI - da;
          if (da < 0.45) continue;
          if (P === B) continue; // (a loop either way round: one of them)
        }
        opts.push({ via: [P, Q], E, L, pv: P.v + Q.v - (avoid.has(P.id) ? 1 : 0) - (avoid.has(Q.id) ? 1 : 0) });
      }
    }
  }
  if (M) { // only walks through it: there and on to one more place, or there and back another way
    opts.length = 0;
    const lo = k0 * 650, hi = k1 * 1250;
    for (const E of close(M)) { const L = (d(S, M) + d(M, E)) * 1.3; if (L >= lo && L <= hi) opts.push({ via: [M], E, L, pv: 1.5 }); }
    for (const Q of cand) {
      if (d(M, Q) < 700) continue;
      for (const [P, Z] of [[M, Q], [Q, M]]) for (const E of close(Z)) {
        if (E === S && P === Q) continue; // (a loop either way round: one of them)
        const L = (d(S, P) + d(P, Z) + d(Z, E)) * 1.3;
        if (L >= lo && L <= hi) opts.push({ via: [P, Z], E, L, pv: 3 + Q.v - (avoid.has(Q.id) ? 1 : 0) });
      }
    }
  }
  if (!opts.length) return [];
  opts.sort((a, b) => b.pv - a.pv);
  const pick = [];
  for (const q of opts) { if (pick.length >= (o.tries || 7)) break; if (pick.some((p) => p.via.every((v) => q.via.includes(v)) && p.E === q.E)) continue; pick.push(q); }
  // each one on the ground: new trails, the places on the way, not twice the same way
  const R = await routerFor(S.x - reach, S.y - reach, S.x + reach, S.y + reach, false);
  const out = [];
  for (const q of pick) {
    const pts = [S, ...q.via, q.E], pieces = [], mode = { ...optsOf({ mode: "nieznana" }), used: new Set() }; // (each leg rather not on the ways before it)
    let ok = true, a = R.snap(S.x, S.y, 800);
    if (!a) return [];
    for (let i = 1; i < pts.length && ok; i++) { const b = R.snap(pts[i].x, pts[i].y, 500, R.comp[a.k]); const r = b ? R.leg(a, b, mode) : null; if (!r) ok = false; else { pieces.push(...r.pieces); usedOf(R, r.pieces, mode.used); a = b; } }
    if (!ok) continue;
    const st = R.stats(pieces), km = st.m / 1000, tw = twiceOf(pieces);
    if (km < k0 * (M ? 0.6 : 0.85) || km > k1 * (M ? 1.3 : 1.12)) continue;
    const line = R.line(pieces), xs = [], ys = [];
    for (let i = 0; i < line.length; i += 2) { xs.push(line[i]); ys.push(line[i + 1]); }
    const PL = new Polyline(Float64Array.from(xs), Float64Array.from(ys));
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const on = pois.filter((p) => p.x > x0 - 200 && p.x < x1 + 200 && p.y > y0 - 200 && p.y < y1 + 200).filter((p) => { for (let e = 0; e < xs.length - 1; e++) if (PL.projectEdge(e, p.x, p.y)[0] < (p.c === "hut" ? 160 : 90)) return true; return false; });
    const val = on.map((p) => p.v).sort((a, b) => b - a).reduce((s, v, i) => s + v * 0.85 ** i, 0), fresh = st.fresh / 1000, newP = on.filter((p) => !p.got && p.n && p.v >= 0.5).length;
    const score = val + 2.2 * (fresh / Math.max(1, km)) * Math.min(1, km / 10) * 3 - 9 * (tw / st.m) - 0.6 * (st.road / st.m) * 3 - (on.some((p) => avoid.has(p.id)) ? 1.5 : 0);
    out.push({ q, pts, pieces, line, km, st, tw, on, fresh, newP, score });
  }
  out.sort((a, b) => b.score - a.score);
  // the figures (heights, time) for the best ones; climbs out of range dropped
  const res = [];
  for (const c of out) {
    if (res.length >= (o.n || 3)) break;
    const away = c.on.filter((p) => Math.hypot(p.x - S.x, p.y - S.y) > 1200 && p.v >= 0.3); // (what is round the start is on every loop)
    if (res.some((r) => r.places.filter((p) => !p.home && away.some((q) => q.id === p.id)).length >= Math.max(2, Math.min(3, away.length * 0.6)))) continue; // (another way to the same places)
    const f = hardened(await legFigures(c.line), c.st);
    if (o.up && (f.up < o.up[0] * 0.95 || f.up > o.up[1] * 1.05)) continue;
    const h = [], N = Math.min(120, c.line.length / 2);
    { const hs = await heightsAlong(c.line, N); for (const v of hs) h.push(v); }
    const lite = [];
    for (let i = 0; i < c.line.length; i += 2) if (i % 6 === 0 || i === c.line.length - 2) lite.push(Math.round(c.line[i]), Math.round(c.line[i + 1]));
    res.push({ pts: c.pts.map((p) => ({ x: p.x, y: p.y, n: p.n || null })), km: Math.round(c.km * 10) / 10, up: f.up, down: f.down, std: f.std, bins: f.bins, line: lite, h,
      places: c.on.filter((p) => p.n).sort((a, b) => b.v - a.v).map((p) => ({ id: p.id, c: p.c, n: p.n, e: p.e, x: p.x, y: p.y, got: p.got, badge: p.badge, home: Math.hypot(p.x - S.x, p.y - S.y) <= 1200 })),
      freshKm: Math.round(c.fresh * 10) / 10, newPlaces: c.newP, twice: Math.round(c.tw / 100) / 10, road: Math.round(c.st.road / 100) / 10, score: Math.round(c.score * 100) / 100, loop: c.q.E === S });
  }
  return res;
}
/** Heights along a line (pack metres, flat) at n even steps (from the contours). */
async function heightsAlong(line, n) {
  const xs = [], ys = []; for (let i = 0; i < line.length; i += 2) { xs.push(line[i]); ys.push(line[i + 1]); }
  const tiles = W.atlas.tilesIn(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 500), sets = await Promise.all(tiles.map(contoursOf));
  const PL = new Polyline(Float64Array.from(xs), Float64Array.from(ys)), L = PL.length, out = [];
  for (let i = 0; i < n; i++) { const [x, y] = PL.pointAt((L * i) / Math.max(1, n - 1)); const h = heightAt(sets, x, y, { R: 400 })?.h; out.push(h == null ? null : Math.round(h)); }
  return out;
}

/** Where to start a walk to a spot: the nearest car park or station 400 m - 8 km away (a station counts a little nearer). */
export async function startNear(x, y, R = 8000) {
  let best = null;
  for (const t of W.atlas.tilesIn(x - R, y - R, x + R, y + R)) {
    const lm = await W.atlas.lm(t);
    for (const p of lm.anchors || []) {
      if (p.k !== "parking" && p.k !== "station") continue;
      const d = Math.hypot(p.x - x, p.y - y), w = d * (p.k === "station" ? 0.85 : 1) * (p.n ? 1 : 1.1);
      if (d >= 400 && d <= R && (!best || w < best.w)) best = { x: p.x, y: p.y, n: p.n || (p.k === "station" ? "Stacja" : "Parking"), k: p.k, d: Math.round(d), w };
    }
  }
  return best;
}

/**
 * Car parks for a loop (line: [x, y, ...] pack metres): those within 2 km of it, each with the way from it to the
 * nearest place of the loop (jx, jy; s: metres along the line there) and that way's figures, the best few.
 */
export async function parkingsFor(line, o, R = 2000) {
  if (!line || line.length < 4) return [];
  // the loop every ~25 m, with the distance along it
  const S = []; let d = 0;
  for (let i = 0; i < line.length; i += 2) {
    if (i) d += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    if (!S.length || d - S[S.length - 1][2] >= 25 || i === line.length - 2) S.push([line[i], line[i + 1], d]);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of S) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const found = [];
  for (const t of W.atlas.tilesIn(x0 - R, y0 - R, x1 + R, y1 + R)) {
    const lm = await W.atlas.lm(t);
    for (const p of lm.anchors || []) {
      if (p.k !== "parking" || p.x < x0 - R || p.x > x1 + R || p.y < y0 - R || p.y > y1 + R) continue;
      let best = null;
      for (const q of S) { const dd = Math.hypot(q[0] - p.x, q[1] - p.y); if (!best || dd < best.d) best = { d: dd, q }; }
      if (best && best.d <= R && !found.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < 700)) found.push({ x: p.x, y: p.y, n: p.n || null, jx: best.q[0], jy: best.q[1], s: best.q[2], d: best.d });
    }
  }
  found.sort((a, b) => a.d - b.d);
  const out = [];
  for (const f of found.slice(0, 8)) {
    let r = null;
    if (f.d < 30) r = { km: 0, up: 0, down: 0, std: 0 };
    else { try { const w = await planRoute([[f.x, f.y], [f.jx, f.jy]], { ...o, legs: [] }); if (!(w.legs || []).some((L) => L.none)) r = { km: w.km, up: w.up, down: w.down, std: w.std, bins: w.bins, line: Array.from(w.line, Math.round) }; } catch { r = null; } }
    if (!r) continue;
    const town = f.n ? null : await nameAt(f.x, f.y, 1500, true).catch(() => null);
    out.push({ ...f, n: f.n || null, town: town?.n || null, ...r });
  }
  return out;
}

/** A name for a spot (a planned point): the nearest named place, hut, peak or anchor within 600 m. */
export async function nameAt(x, y, R = 600, townsOnly = false) {
  let best = null;
  for (const t of W.atlas.tilesIn(x - R, y - R, x + R, y + R)) {
    const lm = await W.atlas.lm(t);
    const consider = (p, n, w = 1) => { if (!n) return; const d = Math.hypot(p.x - x, p.y - y) * w; if (d <= R && (!best || d < best.d)) best = { n, d, raw: Math.hypot(p.x - x, p.y - y), x: p.x, y: p.y }; };
    if (!townsOnly) for (const p of lm.pois || []) consider(p, p.n, p.c === "peak" || p.c === "hut" ? 0.8 : 1);
    if (!townsOnly) for (const p of lm.anchors || []) if (p.k !== "parking") consider(p, p.n, p.k === "pass" ? 0.7 : 1);
    for (const p of lm.places || []) consider(p, p.n, 1.3);
  }
  return best ? { n: best.n, d: Math.round(best.raw), x: best.x, y: best.y } : null;
}

