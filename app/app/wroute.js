// The worker's route planning: routers over the tiles, legs on foot and by lift, the long routes, variants
// of a leg, the places along a line (worker.js's).

import { accessOf, withAccess } from "../core/access.js";
import { GBINS, gbin, stdMs } from "../core/pace.js";
import { MODES, Router, describeRuns } from "../core/route.js";
import { Polyline, decodeLine } from "../core/geometry.js";
import { finishProfile, sampleProfile } from "../core/profile.js";
import { heightAt } from "../core/contour-elev.js";
import { contourIndex, wallCost } from "../core/slope.js";
import { contoursOf, mapHeights } from "./wplaces.js";
import { nameAt } from "./wtrips.js";
import { W } from "./wstate.js";
const PLAN_SMOOTH = { smooth: 40, slope: 50 }; // a plan's heights from the map: steep short bits stay steep
// ---- route planning: waypoints -> legs along the network, with the profile and the time
const routers = new Map();
const LEG_STEP = 20; // m: one grid for every leg, whatever the route's length
const legMemo = new Map();
/** A leg's standard time, climb and descent (whole metres) from its own profile; the same line always
 * gives the same figures. */
/** A leg's figures on hard ground: its time (and the time per gradient) longer by its share of it. */
export function hardened(f, st) {
  const k = st?.m > 0 && st.dfx ? 1 + st.dfx / st.m : 1;
  if (st) st.k = k;
  return k === 1 ? f : { ...f, std: f.std * k, bins: f.bins?.map((b) => Math.round(b * k)) };
}
export async function legFigures(ln) {
  const key = ln.join(",");
  if (legMemo.has(key)) return legMemo.get(key);
  let D = 0;
  const part = [];
  for (let i = 0; i < ln.length; i += 2) { if (i) D += Math.hypot(ln[i] - ln[i - 2], ln[i + 1] - ln[i - 1]); const [lon, lat] = W.atlas.unproject(ln[i], ln[i + 1]); part.push({ lat, lon, t: D }); }
  const bins = GBINS.map(() => 0).concat([0]);
  let f = { std: D > 0 ? stdMs(D, 0) : 0, up: 0, down: 0, bins };
  if (D > 0) bins[gbin(0)] = f.std;
  let P = D > 60 ? sampleProfile([part], [], W.atlas.project, { max: Infinity, minStep: LEG_STEP }) : null;
  if (P) {
    await mapHeights(P);
    P = finishProfile(P, PLAN_SMOOTH);
    let std = 0, up = 0, down = 0, steep = 0;
    bins.fill(0);
    for (let i = 1; i < P.d.length; i++) {
      const dx = P.d[i] - P.d[i - 1], g = (P.slope[i - 1] + P.slope[i]) / 200, dh = P.h[i] - P.h[i - 1], t = stdMs(dx, g);
      std += t; bins[gbin(g)] += t;
      if (Number.isFinite(g) && -g > steep) steep = -g;
      if (Number.isFinite(dh)) { if (dh > 0) up += dh; else down -= dh; }
    }
    // the last bit of the line past the grid's last sample: flat
    const tail = stdMs(D - P.d.at(-1), 0);
    std += tail; bins[gbin(0)] += tail;
    f = { std, up: Math.round(up), down: Math.round(down), bins: bins.map(Math.round), steep: Math.round(steep * 100) };
  }
  legMemo.set(key, f);
  while (legMemo.size > 200) legMemo.delete(legMemo.keys().next().value);
  return f;
}
let walkedSet = null, walkedOf = null;
function walkedKeys() {
  if (walkedOf !== W.lastLive) { walkedSet = new Set(); for (const r of W.lastLive) for (const t of r.trav || []) walkedSet.add(t[0]); walkedOf = W.lastLive; }
  return walkedSet;
}
/** A router over the tiles around a box (kept for the next call). */
export async function routerFor(x0, y0, x1, y1, heights) {
  const m = Math.max(2500, 0.3 * Math.hypot(x1 - x0, y1 - y0)), tiles = W.atlas.tilesIn(x0, y0, x1, y1, m);
  const key = tiles.map((t) => t.no).join(",") + (heights ? "|h" : "");
  // one already made (or being made) over these tiles or more, with heights if they are needed: that one
  for (const [k, r] of routers) {
    const [nos, h] = k.split("|"), have = new Set(nos.split(","));
    if ((h || !heights) && tiles.every((t) => have.has(String(t.no)))) { const R = await r; R.walked = walkedKeys(); return R; }
  }
  const job = buildRouter(tiles, heights);
  routers.set(key, job);
  while (routers.size > 3) routers.delete(routers.keys().next().value);
  try { return await job; } catch (e) { routers.delete(key); throw e; }
}
/** A plan's start set: the router around it made now, while the next point is looked for (the first leg was slow). */
export function warmRouter(x, y) {
  (async () => {
    await routerFor(x - 4000, y - 4000, x + 4000, y + 4000, true);
    // and what the first route reads after it: the places along (lm) and the heights (the contours' index, made on first use)
    for (const t of W.atlas.tilesIn(x - 2500, y - 2500, x + 2500, y + 2500)) { await W.atlas.lm(t).catch(() => null); const sets = [await contoursOf(t)]; heightAt(sets, x, y); }
  })().catch(() => {});
}
async function buildRouter(tiles, heights) {
  const net = await W.atlas.merged(tiles);
  let height = null;
  if (heights) { const sets = await Promise.all(tiles.map(contoursOf)); height = (x, y) => heightAt(sets, x, y, { R: 400 })?.h ?? null; }
  const wall = wallCost(net, contourIndex(await Promise.all(tiles.map(contoursOf)))); // (steep unmarked shortcuts cost more)
  return new Router(net, { walked: walkedKeys(), height, wall });
}
/**
 * pts: [[x, y]] (pack metres), o: {mode, steep, roads, fresh}
 * -> {pts (snapped), legs: [{line, m, trail, path, road, fresh, std}], line, km, up, down, std, P, places}
 */
/** Cable cars and chair lifts near a box (from the tiles' lm.json: [kind, name, line]): {c, n, xs, ys, m}. */
async function liftsNear(x0, y0, x1, y1) {
  const out = [], seen = new Set();
  for (const t of W.atlas.tilesIn(x0, y0, x1, y1, 1500)) {
    const lm = await W.atlas.lm(t).catch(() => null);
    for (const [c, n, flat] of lm?.lifts || []) {
      if (seen.has(flat)) continue;
      seen.add(flat);
      const [xs, ys] = decodeLine(flat, W.atlas.scale);
      let m = 0; for (let i = 1; i < xs.length; i++) m += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
      if (m > 200) out.push({ c, n, xs: Array.from(xs), ys: Array.from(ys), m });
    }
  }
  return out;
}
/** The navigation radar's world (app/navradar.js): the marked trails in a box, each way between two nodes with its
 * colours ({cols: "red,blue", xs, ys}, pack metres, rounded), and the named places in it ({n, c, x, y}: huts,
 * peaks, passes, places) for naming where each trail leads. A way seen in two tiles (a pack's seam): once. */
export async function trailsNear(x0, y0, x1, y1) {
  const ways = [], places = [], seen = new Set(), seenP = new Set();
  for (const t of W.atlas.tilesIn(x0, y0, x1, y1)) {
    const [net, lm] = await Promise.all([W.atlas.net(t), W.atlas.lm(t).catch(() => null)]);
    for (let i = 0; i < net.n; i++) {
      if (!net.cols[i].length) continue;
      const { xs, ys } = net.lines[i], n = xs.length;
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (let k = 0; k < n; k++) { if (xs[k] < bx0) bx0 = xs[k]; if (xs[k] > bx1) bx1 = xs[k]; if (ys[k] < by0) by0 = ys[k]; if (ys[k] > by1) by1 = ys[k]; }
      if (bx0 > x1 || bx1 < x0 || by0 > y1 || by1 < y0) continue;
      const key = `${Math.round(xs[0])},${Math.round(ys[0])},${Math.round(xs[n - 1])},${Math.round(ys[n - 1])},${n}`;
      if (seen.has(key)) continue; seen.add(key);
      ways.push({ cols: net.cols[i].join(","), xs: Array.from(xs, Math.round), ys: Array.from(ys, Math.round) });
    }
    // (huts and peaks, the named passes and hamlets, the villages)
    const named = [...(lm?.pois || []).filter((p) => p.c === "hut" || p.c === "peak" || p.c === "tower").map((p) => ({ n: p.n, c: p.c, x: p.x, y: p.y })),
      ...(lm?.anchors || []).map((p) => ({ n: p.n, c: p.k, x: p.x, y: p.y })), ...(lm?.places || []).map((p) => ({ n: p.n, c: p.p, x: p.x, y: p.y }))];
    for (const p of named) {
      const k = `${p.n}|${Math.round(p.x / 50)}|${Math.round(p.y / 50)}`;
      if (!p.n || seenP.has(k) || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
      seenP.add(k); places.push({ n: p.n, c: p.c, x: Math.round(p.x), y: Math.round(p.y) });
    }
  }
  return { ways, places };
}

/** The stations of the cable cars and chair lifts in a box (drag lifts not: no ride for walkers): each lift's
 * ends, the lower one first (by the contours), its ride time. */
export async function liftStations(x0, y0, x1, y1) {
  const out = [];
  for (const L of await liftsNear(x0, y0, x1, y1)) {
    if (L.c !== "lift_main" && L.c !== "lift_chair") continue;
    const n = L.xs.length, ends = [[L.xs[0], L.ys[0]], [L.xs[n - 1], L.ys[n - 1]]];
    const hs = [];
    for (const [x, y] of ends) { const sets = await Promise.all(W.atlas.tilesIn(x - 500, y - 500, x + 500, y + 500).map(contoursOf)); hs.push(heightAt(sets, x, y, { R: 400 })?.h ?? null); }
    const flip = hs[0] != null && hs[1] != null && hs[0] > hs[1];
    const xs = flip ? [...L.xs].reverse() : L.xs, ys = flip ? [...L.ys].reverse() : L.ys, [ha, hb] = flip ? [hs[1], hs[0]] : hs;
    out.push({ lid: `${Math.round(xs[0])}_${Math.round(ys[0])}`, c: L.c, n: L.n || null, m: Math.round(L.m), ms: rideMs(L),
      xs: xs.map(Math.round), ys: ys.map(Math.round), lo: ha != null ? Math.round(ha) : null, hi: hb != null ? Math.round(hb) : null });
  }
  return out;
}
/** A lift's ride: the time on it (a little waiting included), by kind. */
const rideMs = (L) => ((L.m / (L.c === "lift_main" ? 6 : 2.4)) + 8 * 60) * 1000;
/** One walking leg between two points (pack metres), with the options: {line, runs, stats} or null. */
async function walkLeg([ax, ay], [bx, by], opts) {
  const heights = !!(opts.mode.time || opts.steep);
  const R = await routerFor(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), heights);
  const a = R.snap(ax, ay), b = a ? R.snap(bx, by, 500, R.comp[a.k]) : null, r = a && b ? R.leg(a, b, opts) : null;
  return r ? { line: R.line(r.pieces), runs: R.runs(r.pieces), stats: R.stats(r.pieces) } : null;
}
/** A leg that rides a lift (via.lift: {xs, ys, ms, n}): walk to its station, ride, walk on. */
async function liftLeg(A, B, lift, opts) {
  const n = lift.xs.length, S = [lift.xs[0], lift.ys[0]], E = [lift.xs[n - 1], lift.ys[n - 1]];
  const w1 = await walkLeg(A, S, opts), w2 = await walkLeg(E, B, opts);
  if (!w1 || !w2) return null;
  const rl = []; for (let i = 0; i < n; i++) rl.push(lift.xs[i], lift.ys[i]);
  let lm = 0; for (let i = 1; i < n; i++) lm += Math.hypot(lift.xs[i] - lift.xs[i - 1], lift.ys[i] - lift.ys[i - 1]);
  const ride = { cols: "", cat: -2, m: lm, line: rl, key: "|lift" };
  const f1 = hardened(await legFigures(w1.line), w1.stats), f2 = hardened(await legFigures(w2.line), w2.stats);
  const s1 = w1.stats, s2 = w2.stats, shift = (cols, d) => cols.map(([a, b, c]) => [a + d, b + d, c]);
  const stats = { m: s1.m + lm + s2.m, trail: s1.trail + s2.trail, path: s1.path + s2.path, road: s1.road + s2.road, fresh: s1.fresh + s2.fresh, hard: (s1.hard || 0) + (s2.hard || 0), dfx: 0,
    cols: [...s1.cols, ...shift(s2.cols, s1.m + lm)] };
  const bins = f1.bins.map((b, i) => b + (f2.bins[i] || 0));
  return { line: [...w1.line, ...rl, ...w2.line], runs: [...w1.runs, ride, ...w2.runs], stats, fig: { std: f1.std + f2.std + lift.ms, up: f1.up + f2.up, down: f1.down + f2.down, bins, steep: Math.max(f1.steep || 0, f2.steep || 0) } };
}
export const optsOf = (o) => ({ mode: MODES[o.mode] || MODES.zalecana, steep: !!o.steep, roads: !!o.roads, fresh: !!o.fresh });
/** The ways (global keys) of a leg's pieces: what the next legs had rather not walk again. */
export const usedOf = (R, pieces, into) => { for (const [k] of pieces) into.add(R.net.keys[k]); return into; };
/**
 * A long route (W.index.routes: the Główny Szlak Sudecki...) as one profile, as a plan's (growprof.js): its pieces
 * chained from the west end, sampled every 100 m, heights from the map; the places along it. Kept once made.
 * -> {P, places, km} | null
 */
const longMemo = new Map();
export async function longRoute(id) {
  if (longMemo.has(id)) return longMemo.get(id);
  const R = (W.index.routes || []).find((q) => q.id === id);
  if (!R?.line?.length) return null;
  const pieces = R.line.map((f) => { const [xs, ys] = decodeLine(f, 1); return Array.from(xs, (x, i) => [x, ys[i]]); }).filter((p) => p.length > 1);
  // chained: from the westmost end, each next the piece whose end is nearest (turned to meet it)
  let at = pieces.flatMap((p) => [p[0], p.at(-1)]).reduce((a, b) => (b[0] < a[0] ? b : a));
  const left = new Set(pieces.map((_, i) => i)), chain = [];
  while (left.size) {
    let best = null;
    for (const i of left) for (const rev of [false, true]) { const q = rev ? pieces[i].at(-1) : pieces[i][0], dd = Math.hypot(q[0] - at[0], q[1] - at[1]); if (!best || dd < best.dd) best = { i, rev, dd }; }
    left.delete(best.i);
    const p = best.rev ? [...pieces[best.i]].reverse() : pieces[best.i];
    chain.push(p); at = p.at(-1);
  }
  const part = [], flat = [];
  let D = 0, prev = null;
  for (const p of chain) for (const q of p) {
    if (prev) D += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
    const [lon, lat] = W.atlas.unproject(q[0], q[1]);
    part.push({ lat, lon, t: D }); flat.push(q[0], q[1]); prev = q;
  }
  // (every 100 m: a 30 km window has 300 samples; heights from the map for each)
  let P = sampleProfile([part], [], W.atlas.project, { max: Infinity, minStep: 100 });
  if (!P) return null;
  await mapHeights(P);
  P = finishProfile(P, PLAN_SMOOTH);
  P.t.fill(NaN);
  const places = await placesOn(flat);
  const out = { P, places, km: D / 1000 };
  longMemo.set(id, out);
  return out;
}

export async function planRoute(pts, o) {
  const legs = [], snapped = [], used = new Set(); // (legs marked "other": not back the way the route came, if it can be helped)
  for (let i = 0; i < pts.length - 1; i++) {
    const opts = optsOf({ ...o, ...(o.legs?.[i] || {}) }), heights = !!(opts.mode.time || opts.steep);
    if (o.legs?.[i]?.other) opts.used = used;
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    if (o.legs?.[i]?.lift) { // this leg rides a lift (chosen on the card): walk, ride, walk
      const L = await liftLeg(pts[i], pts[i + 1], o.legs[i].lift, optsOf({ ...o, lift: null }));
      if (L) {
        if (!i) snapped.push([ax, ay]);
        snapped.push([bx, by]);
        legs.push({ line: L.line, runs: L.runs, ...L.stats, fixed: L.fig });
        continue;
      }
    }
    const R = await routerFor(...(o.box || [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]), heights); // (box: one router for many ways)
    const a = R.snap(ax, ay), b = a ? R.snap(bx, by, 500, R.comp[a.k]) : R.snap(bx, by);
    if (!i) snapped.push(a ? [a.x, a.y] : null);
    snapped.push(b ? [b.x, b.y] : null);
    const r = a && b ? R.leg(a, b, opts) : null;
    if (!r) { const m = Math.hypot(bx - ax, by - ay); legs.push({ line: [ax, ay, bx, by], m, none: true, cols: [], runs: [{ key: "|-1", cols: "", cat: -1, m, line: [ax, ay, bx, by] }] }); continue; }
    legs.push({ line: R.line(r.pieces), runs: R.runs(r.pieces), ...R.stats(r.pieces) });
    usedOf(R, r.pieces, used);
  }
  if (pts.length === 1) { const R = await routerFor(pts[0][0], pts[0][1], pts[0][0], pts[0][1], false), a = R.snap(...pts[0]); snapped.push(a ? [a.x, a.y] : null); setTimeout(() => warmRouter(...pts[0]), 0); }
  // the whole line, its profile (heights from the contours) and the standard time per leg
  const line = [], bounds = [0], travs = [], surf = []; // (surf: the ground along, [d0, d1, kind] in the line's metres)
  let D = 0;
  for (const L of legs) {
    for (let i = 0; i < L.line.length; i += 2) { if (line.length) D += Math.hypot(L.line[i] - line[line.length - 2], L.line[i + 1] - line[line.length - 1]); line.push(L.line[i], L.line[i + 1]); }
    for (const [d0, d1, c] of L.cols || []) travs.push([bounds.at(-1) + d0, bounds.at(-1) + d1, c]);
    { const b = bounds.at(-1), k = L.m ? (D - b) / L.m : 1; for (const [d0, d1, g] of L.surf || []) surf.push([b + d0 * k, b + d1 * k, g]); }
    bounds.push(D);
  }
  // each leg's figures on its own (a fixed grid, its own heights): adding a point never changes the
  // legs before it, and the route's figures are their sums
  let std = 0, up = 0, down = 0;
  for (let i = 0; i < legs.length; i++) {
    const f = legs[i].fixed || hardened(await legFigures(legs[i].line), legs[i]);
    Object.assign(legs[i], f, { km: (bounds[i + 1] - bounds[i]) / 1000 });
    std += f.std; up += f.up; down += f.down;
  }
  let P = null;
  if (line.length >= 4 && D > 60) {
    const part = [];
    let d = 0;
    for (let i = 0; i < line.length; i += 2) { if (i) d += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]); const [lon, lat] = W.atlas.unproject(line[i], line[i + 1]); part.push({ lat, lon, t: d }); }
    P = sampleProfile([part], travs, W.atlas.project);
    if (P) {
      await mapHeights(P);
      P = finishProfile(P, PLAN_SMOOTH);
      // standard time (Tobler) along the profile, cumulative: each leg's share
      const T = new Float64Array(P.d.length);
      for (let i = 1; i < P.d.length; i++) {
        const dx = P.d[i] - P.d[i - 1], g = (P.slope[i - 1] + P.slope[i]) / 200;
        T[i] = T[i - 1] + stdMs(dx, g);
      }
      // hard ground (sac_scale, rock, scree): each leg's time stretched by its share of it
      { // a leg riding a lift: its share of the profile takes the ride's time, not walking up the cable
        const raw = legs.map(() => 0);
        for (let j = 0, i = 1; i < P.d.length; i++) { while (j < legs.length - 1 && P.d[i] > bounds[j + 1]) j++; raw[j] += T[i] - T[i - 1]; }
        legs.forEach((L, j) => { if (L.fixed && raw[j] > 0) L.k = L.fixed.std / raw[j]; }); }
      { let acc = 0, prev = 0; for (let j = 0, i = 1; i < P.d.length; i++) { while (j < legs.length - 1 && P.d[i] > bounds[j + 1]) j++; const dt = T[i] - prev; prev = T[i]; acc += dt * (legs[j]?.k || 1); T[i] = acc; } }
      P.T = T;
      P.t.fill(NaN); // no clock on a plan
      P.surf = surf;
    }
  }
  // the description: the route's runs placed along it, joined into steps (a trail colour, a path, a road)
  const all = [];
  let d0 = 0;
  for (const L of legs) for (const r of L.runs) { all.push({ ...r, d0, d1: d0 + r.m }); d0 += r.m; }
  const k = d0 > 0 ? D / d0 : 1; // the runs' metres to the line's (the joins drop a few)
  for (const r of all) { r.d0 *= k; r.d1 *= k; }
  const steps = describeRuns(all);

  const places = await placesOn(line);
  // each step: its time (the standard), climb, where it ends (a named place there, else the nearest name) and how high
  const at = (dd) => (P ? Math.min(P.d.length - 1, Math.max(0, Math.round(dd / P.step))) : 0);
  const tAt = (dd) => (P?.T ? P.T[at(dd)] : 0);
  for (const st of steps) {
    st.m = st.d1 - st.d0; st.std = tAt(st.d1) - tAt(st.d0);
    let su = 0, sd = 0;
    if (P) for (let i = at(st.d0) + 1; i <= at(st.d1); i++) { const dh = P.h[i] - P.h[i - 1]; if (Number.isFinite(dh)) { if (dh > 0) su += dh; else sd -= dh; } }
    st.up = Math.round(su); st.down = Math.round(sd);
    st.h = P && Number.isFinite(P.h[at(st.d1)]) ? Math.round(P.h[at(st.d1)]) : null;
    const near = places.filter((q) => Math.abs(q.d - st.d1) < 220).sort((a, b) => Math.abs(a.d - st.d1) - Math.abs(b.d - st.d1))[0];
    if (near) st.to = near.n;
    else {
      const j = Math.min(line.length - 2, 2 * Math.round(((line.length / 2 - 1) * st.d1) / Math.max(1, D)));
      const nm = line.length >= 4 ? await nameAt(line[j], line[j + 1], 350) : null;
      if (nm) st.to = nm.n;
    }
  }
  const bins = GBINS.map(() => 0).concat([0]);
  for (const L of legs) L.bins?.forEach((v, b) => (bins[b] += v));
  const hardKm = legs.reduce((s, L) => s + (L.hard || 0), 0) / 1000;
  return { hardKm, bins, pts: snapped, legs: legs.map((L) => ({ m: L.m, km: L.km, up: L.up, down: L.down, bins: L.bins, trail: L.trail || 0, path: L.path || 0, road: L.road || 0, fresh: L.fresh || 0, std: L.std || 0, none: !!L.none, runs: L.runs.map(({ cols, cat, line: ln }) => ({ cols, cat, line: ln })) })), line, km: D / 1000, up, down, std, P, places, bounds, steps, rides: all.filter((r) => r.cat === -2).map((r) => ({ d0: r.d0, d1: r.d1 })) };
}

/** The named places along a line (flat [x, y, ...], pack metres): {id, c, n, e, x, y, d (m along it)}, by d. */
async function placesOn(line) {
  const places = [];
  if (line.length >= 4) {
    const xs = [], ys = [];
    for (let i = 0; i < line.length; i += 2) { xs.push(line[i]); ys.push(line[i + 1]); }
    const PL = new Polyline(Float64Array.from(xs), Float64Array.from(ys));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < xs.length; i++) { x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); y0 = Math.min(y0, ys[i]); y1 = Math.max(y1, ys[i]); }
    const lms = await Promise.all(W.atlas.tilesIn(x0, y0, x1, y1, 200).map((t) => W.atlas.lm(t)));
    // the edges by 400 m cells (a long route: thousands of edges, thousands of signs; each sign only the edges near it)
    const G = 400, grid = new Map(), ck = (i, j) => i * 100003 + j;
    for (let e = 0; e < xs.length - 1; e++) {
      const i0 = Math.floor(Math.min(xs[e], xs[e + 1]) / G), i1 = Math.floor(Math.max(xs[e], xs[e + 1]) / G), j0 = Math.floor(Math.min(ys[e], ys[e + 1]) / G), j1 = Math.floor(Math.max(ys[e], ys[e + 1]) / G);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = ck(i, j); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(e); }
    }
    const near = (x, y, r = 60) => {
      if (x < x0 - r - 20 || x > x1 + r + 20 || y < y0 - r - 20 || y > y1 + r + 20) return null;
      let best = null; const ci = Math.floor(x / G), cj = Math.floor(y / G), seenE = new Set();
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const e of grid.get(ck(i, j)) || []) {
        if (seenE.has(e)) continue; seenE.add(e);
        const [dd, sAt] = PL.projectEdge(e, x, y); if (dd <= r && (!best || dd < best[0])) best = [dd, sAt];
      }
      return best;
    };
    const seen = new Set();
    for (const lm of lms) for (const p0 of lm.pois) {
      if (!p0.n || seen.has(p0.id)) continue;
      const p = p0.c === "peak" ? withAccess(p0, accessOf(p0, W.access, W.badgeFull.filter((k) => k.ax != null && Math.hypot(k.x - p0.x, k.y - p0.y) < 400))) : p0;
      const hit = near(p.x, p.y, p.c === "hut" ? 160 : 60) || (p.ax != null ? near(p.ax, p.ay) : null); // (a hut stands a little off its trail)
      if (!hit) continue;
      seen.add(p.id);
      places.push({ id: p.id, c: p.c, n: p.n, e: p.e, x: p.x, y: p.y, d: hit[1] });
    }
    places.sort((a, b) => a.d - b.d);
  }
  return places;
}

/** Quick legs while a point is dragged: just the lines, as runs (no profile, no places). */
export async function planLegs(pairs, o) {
  const out = [];
  for (let j = 0; j < pairs.length; j++) {
    const [[ax, ay], [bx, by]] = pairs[j], opts = optsOf({ ...o, ...(o.legOpts?.[j] || {}) }), heights = !!(opts.mode.time || opts.steep);
    const R = await routerFor(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), heights);
    const a = R.snap(ax, ay), b = a ? R.snap(bx, by, 500, R.comp[a.k]) : null, r = a && b ? R.leg(a, b, opts) : null;
    out.push(r ? R.runs(r.pieces).map(({ cols, cat, line: ln }) => ({ cols, cat, line: ln })) : [{ cols: "", cat: -1, line: [ax, ay, bx, by] }]);
  }
  return out;
}

/**
 * Other ways for one leg (a -> b) than the one taken: faster, over trails not walked yet, gentler
 * (no steep descents). Only the ones that really go another way and give something: the plan keeps
 * its points, the card offers them at that leg.  -> [{kind, std, up, down, km, fresh, steep}] with
 * the base leg's figures as {base}.
 */
const VARIANTS = { szybciej: { mode: "najszybsza" }, nowe: { mode: "nieznana" }, lagodniej: { mode: "zalecana", steep: true } };
export async function legVariants(a0, b0, base, skip = null) {
  const go = async (o) => {
    const opts = optsOf(o), heights = !!(opts.mode.time || opts.steep);
    const [ax, ay] = a0, [bx, by] = b0;
    const R = await routerFor(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), heights);
    const a = R.snap(ax, ay), b = a ? R.snap(bx, by, 500, R.comp[a.k]) : null, r = a && b ? R.leg(a, b, opts) : null;
    if (!r) return null;
    const line = R.line(r.pieces), st = R.stats(r.pieces), f = hardened(await legFigures(line), st);
    let m = 0;
    for (let i = 2; i < line.length; i += 2) m += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    return { line, km: m / 1000, fresh: st.fresh || 0, ...f };
  };
  const cells = (ln) => { const S = new Set(); for (let i = 0; i < ln.length - 2; i += 2) { const L = Math.hypot(ln[i + 2] - ln[i], ln[i + 3] - ln[i + 1]), n = Math.max(1, Math.ceil(L / 20)); for (let k = 0; k <= n; k++) S.add(`${Math.round((ln[i] + (ln[i + 2] - ln[i]) * k / n) / 40)},${Math.round((ln[i + 1] + (ln[i + 3] - ln[i + 1]) * k / n) / 40)}`); } return S; };
  const B = await go(base || {});
  if (!B) return { base: null, out: [] };
  const bc = cells(B.line), out = [];
  for (const [kind, o] of Object.entries(VARIANTS)) {
    if ((base?.mode || "zalecana") === o.mode && !!base?.steep === !!o.steep) continue;
    const V = await go({ ...base, ...o });
    if (!V) continue;
    // how much of it runs elsewhere
    const vc = cells(V.line);
    let off = 0;
    for (const c of vc) { const [x, y] = c.split(",").map(Number); let hit = false; for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) hit = bc.has(`${x + dx},${y + dy}`); if (!hit) off++; }
    const dt = V.std - B.std;
    if (off / Math.max(1, vc.size) < 0.15) continue;
    const worth = kind === "szybciej" ? dt <= -Math.max(5 * 60000, B.std * 0.08)
      : kind === "nowe" ? V.fresh - B.fresh >= 500 && dt <= 60 * 60000
      : B.steep >= 25 && V.steep <= B.steep - 5 && dt <= 45 * 60000;
    if (worth) out.push({ kind, opts: o, std: V.std, up: V.up, down: V.down, km: V.km, fresh: V.fresh, steep: V.steep, line: V.line });
  }
  // through a place worth it near the way (a peak of the lists, a high peak, a hut): "przez Kasprowy · +40 min"
  try {
    const L = B.line, xs = [], ys = [];
    for (let i = 0; i < L.length; i += 2) { xs.push(L[i]); ys.push(L[i + 1]); }
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < xs.length; i++) { bx0 = Math.min(bx0, xs[i]); bx1 = Math.max(bx1, xs[i]); by0 = Math.min(by0, ys[i]); by1 = Math.max(by1, ys[i]); }
    const dist = (x, y) => { let d = Infinity; for (let i = 0; i < xs.length; i += 3) d = Math.min(d, Math.hypot(xs[i] - x, ys[i] - y)); return d; };
    const lms = await Promise.all(W.atlas.tilesIn(bx0, by0, bx1, by1, 1800).map((t) => W.atlas.lm(t)));
    const skipIds = new Set(skip?.ids || []);
    const listed = new Set(W.badgeFull.filter((k) => k.x >= bx0 - 1800 && k.x <= bx1 + 1800 && k.y >= by0 - 1800 && k.y <= by1 + 1800).map((k) => `${Math.round(k.x / 200)},${Math.round(k.y / 200)}`));
    const score = (p) => p.c === "hut" ? 60 : p.c === "peak" ? (p.e || 0) / 25 + (listed.has(`${Math.round(p.x / 200)},${Math.round(p.y / 200)}`) ? 60 : 0) : 0;
    const cands = lms.flatMap((l) => l.pois).filter((p) => p.n && (p.c === "peak" || p.c === "hut") && score(p) >= 60)
      .filter((p) => !skipIds.has(p.id) && !(skip?.pts || []).some(([x, y]) => Math.hypot(x - p.x, y - p.y) < 250))
      .map((p) => ({ p, d: dist(p.x, p.y) })).filter((q) => q.d > 150 && q.d < 1800).sort((a, b) => score(b.p) - score(a.p)).slice(0, 3);
    let best = null;
    for (const { p } of cands) {
      const opts = optsOf(base || {});
      const w1 = await walkLeg(a0, [p.x, p.y], opts), w2 = w1 && await walkLeg([p.x, p.y], b0, opts);
      if (!w1 || !w2) continue;
      const f1 = hardened(await legFigures(w1.line), w1.stats), f2 = hardened(await legFigures(w2.line), w2.stats), std = f1.std + f2.std, dt = std - B.std;
      if (dt < 10 * 60000 || dt > 75 * 60000) continue; // a real detour, but not half a day
      const val = score(p) / (dt / 60000);
      if (!best || val > best.val) best = { val, kind: "przez", opts: { insert: { x: p.x, y: p.y, n: p.n } }, std, up: f1.up + f2.up, down: f1.down + f2.down, km: (w1.stats.m + w2.stats.m) / 1000, fresh: w1.stats.fresh + w2.stats.fresh, steep: Math.max(f1.steep || 0, f2.steep || 0), name: p.n, line: [...w1.line, ...w2.line] };
    }
    if (best) { delete best.val; out.push(best); }
  } catch (e) { console.warn("through variant", e); }
  // a cable car or a chair lift near the way: walk to it, ride, walk on (only when it saves a good while)
  try {
    const [ax, ay] = a0, [bx, by] = b0, D = Math.hypot(bx - ax, by - ay);
    const lifts = await liftsNear(Math.min(ax, bx) - 2500, Math.min(ay, by) - 2500, Math.max(ax, bx) + 2500, Math.max(ay, by) + 2500);
    let best = null;
    for (const L of lifts.slice(0, 8)) for (const rev of [false, true]) {
      const xs = rev ? [...L.xs].reverse() : L.xs, ys = rev ? [...L.ys].reverse() : L.ys, n = xs.length;
      const dS = Math.hypot(xs[0] - ax, ys[0] - ay), dE = Math.hypot(xs[n - 1] - bx, ys[n - 1] - by);
      if (dS + dE > D * 0.9 + 800) continue; // the lift must carry a good part of the way
      const lift = { xs, ys, ms: rideMs(L), n: L.n || null, c: L.c };
      const V = await liftLeg(a0, b0, lift, optsOf({ ...base, lift: null }));
      if (!V) continue;
      const dt = V.fig.std - B.std;
      if (dt <= -15 * 60000 && (!best || V.fig.std < best.std)) best = { kind: "kolejka", opts: { lift: { xs: xs.map(Math.round), ys: ys.map(Math.round), ms: lift.ms, n: lift.n } }, std: V.fig.std, up: V.fig.up, down: V.fig.down, km: V.stats.m / 1000, fresh: V.stats.fresh, steep: V.fig.steep, name: L.n, line: V.line };
    }
    if (best) out.push(best);
  } catch (e) { console.warn("lift variant", e); }
  return { base: { std: B.std, up: B.up, down: B.down, km: B.km, fresh: B.fresh, steep: B.steep }, out };
}

/** Pace of outings (time in motion against the standard over their profile), one by one. */
