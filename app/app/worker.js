// Background worker: import files, keep them in IndexedDB, match each outing
// once against the tiles it crosses (results cached per outing), and send the
// map everything it needs. Nothing leaves the device.
// Its parts, one subject each: wplaces.js, wroute.js, woutings.js, wtrips.js, wfriends.js (state: wstate.js).

import { Atlas, geomOf, pip, rangeRings } from "../core/atlas.js";
import { badgePoints, badgesOf } from "../core/badges.js";
import { accessOf, withAccess } from "../core/access.js";
import { pickAnchor, routeName } from "../core/routes.js";
import { Matcher } from "../core/matcher.js";
import { importFiles } from "../core/pipeline.js";
import { DISCOVERABLE, aggregate, discover } from "../core/stats.js";
import { activityIds, allMeta, allResults, allTitles, clearActivities, deleteActivity, getActivity, putActivities, putResult, setTitle } from "./store.js";
import { mergeSide, openPacks, packUrl } from "../core/packs.js";
import { friendFromFiles, friendOnMap, shareLinesOf } from "./wfriends.js";
import { coverageOf, freshFor, pacesOf, simplify, topsOf, yearRanges } from "./woutings.js";
import { contoursIn, elevCheck, outingsNear, placeArea, profileOf, slopeTiles, thumbOf, trackOf } from "./wplaces.js";
import { legVariants, liftStations, longRoute, planLegs, planRoute, trailsNear, warmRouter } from "./wroute.js";
import { nameAt, parkingsFor, startNear, tripStarts, tripsFrom } from "./wtrips.js";
import { W } from "./wstate.js";
const MATCH_V = 5; // bump when matching changes: every outing is matched again
const MANUAL_V = 1; // the same for the outings added by hand only
const REVEAL_R = 220, SUMMIT_R = 450, REVEAL_STEP = 50; // discs of ~220 m every 50 m: continuous, half the shapes of 30 m

const NAME_V = 1; // bump when route naming changes: names are made again

/** spec: a pack's base or the packs on the phone [{id, base, groups}]: one map (core/packs.js). */
async function init(spec) {
  const load = async (u) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
    return r.json();
  };
  const opened = await openPacks(spec, load);
  W.index = opened.index;
  W.atlas = new Atlas(W.index, load, { cache: 4 });
  W.rings = rangeRings(W.index);
  // optional (tools/access.mjs), one per pack
  W.access = mergeSide(await Promise.all(opened.packs.map((p) => load(packUrl(p.base, "access.json")).catch(() => null))));
  W.badgeFull = badgePoints(W.atlas.project);
  W.badgePts = W.badgeFull.map((k) => withAccess({ id: k.id, c: "peak", x: k.x, y: k.y, r: k.r }, accessOf({ id: k.id, x: k.x, y: k.y }, W.access, [k])));
}

// deterministic per-activity seed
const seedOf = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
function rng(seed) { let t = seed; return () => { t = (Math.imul(t, 1664525) + 1013904223) >>> 0; return t / 4294967296; }; }

function revealFor(id, parts) {
  const out = [], r = rng(seedOf(id));
  for (const part of parts) {
    let last = null;
    const phase = r() * 100;
    part.forEach((q, i) => {
      if (last && Math.hypot(q.x - last.x, q.y - last.y) < REVEAL_STEP) return;
      const rad = REVEAL_R * (1 + 0.18 * Math.sin(i / 23 + phase) + 0.1 * Math.sin(i / 7.3 + 2 * phase));
      out.push(Math.round(q.x), Math.round(q.y), Math.round(rad), Math.floor(r() * 1e4));
      last = q;
    });
  }
  return out;
}


const sig0Of = () => `${W.index.snapshot}|${W.index.tiles.length}|${MATCH_V}|a${W.access ? `${W.access.v}:${Object.keys(W.access.peaks).length}` : 0}`;
const PLACES_V = 1; // bump when the kinds of places found change: places again, no new matching
const sigOf = () => `${sig0Of()}|p${PLACES_V}`;

/** Match one outing against the tiles it crosses. */
/** Points every <= 8 m along a line (x, y, t interpolated). */
function densify(part, step = 8) {
  const out = [];
  for (let i = 0; i < part.length; i++) {
    const q = part[i], p = part[i - 1];
    if (p) {
      const d = Math.hypot(q.x - p.x, q.y - p.y), k = Math.floor(d / step);
      for (let j = 1; j < k; j++) { const f = j / k; out.push({ t: p.t + (q.t - p.t) * f, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f }); }
    }
    out.push(q);
  }
  return out;
}
export async function matchOne(act, settings, sig) {
  const meta = { id: act.id, sig, name: act.name, sport: act.sport, start: act.start, km: act.km };
  let parts = act.parts.map((p) => p.map((q) => { const [x, y] = W.atlas.project(q.lon, q.lat); return { t: q.t, x, y }; }));
  // an outing added by hand is the planned line: its corners only, far apart on straight stretches. The matcher
  // wants a track (a point every few metres): without points in between, long stretches came out as holes
  if (act.manual) parts = parts.map((p) => densify(p));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of parts) for (const q of part) { if (q.x < x0) x0 = q.x; if (q.y < y0) y0 = q.y; if (q.x > x1) x1 = q.x; if (q.y > y1) y1 = q.y; }
  // list peaks reached (by coordinates: also outside the map)
  const badges = [];
  for (const [id, d] of discover(W.badgePts, new Map([[act.id, parts]]))) if (d.first != null) badges.push([id, d.first]);
  const tiles = parts.length ? W.atlas.tilesIn(x0, y0, x1, y1, 300) : [];
  if (!tiles.length) return { ...meta, outside: true, segs: {}, trav: [], found: [], reveal: [], badges };

  const net = await W.atlas.merged(tiles), m = 200;
  const near = (k) => {
    const { xs, ys } = net.lines[k];
    for (let i = 0; i < xs.length; i++) if (xs[i] >= x0 - m && xs[i] <= x1 + m && ys[i] >= y0 - m && ys[i] <= y1 + m) return true;
    return false;
  };
  const traversals = new Matcher(net, {}, near).matchActivity(act.id, parts);
  const segs = {}, trav = [];
  for (const t of traversals) {
    const key = net.keys[t.k];
    segs[key] ??= [net.len[t.k], net.cat[t.k], net.cols[t.k].join(","), net.rg[t.k], geomOf(net, t.k)];
    trav.push([key, t.full ? 1 : 0, t.lo, t.hi, t.t0, t.t1]);
  }
  const off = offWays(parts, traversals);
  const found = await foundIn(act.id, parts, tiles);
  return { ...meta, outside: false, segs, trav, found, reveal: revealFor(act.id, parts), badges, off };
}
/** The places an outing went by: the signs (peaks, huts...) and the passes and stations (drawn from the
 * tiles' anchors: an id from the kind and the spot). -> [[id, first, c, n, e, x, y, rg]] */
async function foundIn(id, parts, tiles) {
  const lms = await Promise.all(tiles.map((t) => W.atlas.lm(t)));
  // a summit with no way to it is reached from its access point on a trail
  const pois = lms.flatMap((l) => l.pois).map((p) => (p.c === "peak" ? withAccess(p, accessOf(p, W.access, W.badgeFull.filter((k) => k.ax != null && Math.hypot(k.x - p.x, k.y - p.y) < 400))) : p));
  for (const l of lms) for (const a of l.anchors || []) if (a.k === "pass" || a.k === "station") pois.push({ id: anchorId(a), c: a.k, n: a.n || null, e: null, x: a.x, y: a.y, rg: -1 });
  const found = [], disc = discover(pois, new Map([[id, parts]])), seen = new Set();
  for (const p of pois) {
    const d = disc.get(p.id);
    if (d && d.first != null && !seen.has(p.id)) { seen.add(p.id); found.push([p.id, d.first, p.c, p.n, p.e, p.x, p.y, p.rg]); }
  }
  return found;
}
export const anchorId = (a) => `a${a.k === "pass" ? "p" : "s"}${Math.round(a.x)}:${Math.round(a.y)}`;
/** An outing's places again with the rest of its match as it was (a new kind of place: no new matching). */
async function placesAgain(act, r, sig) {
  let parts = act.parts.map((p) => p.map((q) => { const [x, y] = W.atlas.project(q.lon, q.lat); return { t: q.t, x, y }; }));
  if (act.manual) parts = parts.map((p) => densify(p));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of parts) for (const q of part) { if (q.x < x0) x0 = q.x; if (q.y < y0) y0 = q.y; if (q.x > x1) x1 = q.x; if (q.y > y1) y1 = q.y; }
  const tiles = parts.length ? W.atlas.tilesIn(x0, y0, x1, y1, 300) : [];
  return { ...r, sig, found: tiles.length && !r.outside ? await foundIn(act.id, parts, tiles) : r.found };
}

/** The stretches of a track on no way of the map (a path it lacks, across a meadow): the track
 * itself, simplified, so the traces have no gaps there. Delta-encoded at the pack's scale. */
function offWays(parts, traversals) {
  const iv = traversals.map((t) => [t.t0 - 15000, t.t1 + 15000]).sort((a, b) => a[0] - b[0]);
  const covered = (t) => { for (const [a, b] of iv) { if (a > t) return false; if (t <= b) return true; } return false; };
  const sc = W.atlas.scale, out = [];
  const flush = (run) => {
    if (run.length < 3) return;
    let len = 0;
    for (let i = 1; i < run.length; i++) len += Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y);
    // a real stretch, not the scribble of a stop (a start, a rest): it gets somewhere
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of run) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
    const span = Math.hypot(x1 - x0, y1 - y0);
    if (len < 80 || span < 70 || len > span * 3) return;
    const f = simplify(run.map((q) => [q.x, q.y]), 4), enc = [];
    let px = 0, py = 0;
    for (let i = 0; i < f.length; i += 2) { const x = Math.round(f[i] * sc), y = Math.round(f[i + 1] * sc); enc.push(i ? x - px : x, i ? y - py : y); px = x; py = y; }
    out.push(enc);
  };
  for (const part of parts) {
    if (part.some((q) => q.t == null)) continue; // no times: no way to tell
    let run = [];
    for (const q of part) { if (covered(q.t)) { flush(run); run = []; } else run.push(q); }
    flush(run);
  }
  return out;
}

/** % of each range's area inside the scratched holes, on a 200 m grid: only
 * cells under a hole are tested; a range's cell count comes from its area. */
function discoveredPct(reveal) {
  const cell = 200, hit = new Map();
  for (const [x, y, r] of reveal) {
    for (let cy = Math.floor((y - r) / cell); cy <= Math.floor((y + r) / cell); cy++) for (let cx = Math.floor((x - r) / cell); cx <= Math.floor((x + r) / cell); cx++) {
      const px = (cx + 0.5) * cell, py = (cy + 0.5) * cell;
      if ((px - x) ** 2 + (py - y) ** 2 <= r * r) hit.set(cx * 1e6 + cy, [px, py]);
    }
  }
  const pts = [...hit.values()];
  return W.index.ranges.map((rg, i) => {
    const tot = Math.max(1, Math.round((rg.areaKm2 * 1e6) / (cell * cell)));
    let h = 0;
    for (const ring of W.rings[i]) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      for (const [px, py] of pts) if (px >= x0 && px <= x1 && py >= y0 && py <= y1 && pip(px, py, ring)) h++;
    }
    return [Math.min(h, tot), tot];
  });
}

/** Name an outing: where it started and ended, and the main places reached (core/routes.js). */
async function autoName(r, m, settings) {
  const act = await getActivity(r.id);
  if (!act) return null;
  const parts = act.parts;
  if (!parts.length) return null;
  const a = parts[0][0], b = parts[parts.length - 1][parts[parts.length - 1].length - 1];
  const [ax, ay] = W.atlas.project(a.lon, a.lat), [bx, by] = W.atlas.project(b.lon, b.lat);
  const near = async (x, y) => {
    const out = [];
    for (const t of W.atlas.tilesIn(x - 5000, y - 5000, x + 5000, y + 5000)) {
      const lm = await W.atlas.lm(t), d = (q) => Math.hypot(q.x - x, q.y - y);
      for (const p of lm.places || []) out.push({ n: p.n, k: p.p, d: d(p) });
      for (const p of lm.anchors || []) out.push({ n: p.n, k: p.k, d: d(p) });
      for (const p of lm.pois || []) if (p.c === "hut" && p.n) out.push({ n: p.n, k: "hut", d: d(p) });
    }
    return out;
  };
  const visited = (r.found || []).map(([, t, c, n, e, x, y]) => ({ n, c, e, t, ...(badgesOf({ c, n, x, y }, W.badgeFull) || {}) }));
  return routeName({
    start: pickAnchor(await near(ax, ay)), end: pickAnchor(await near(bx, by)),
    loop: Math.hypot(ax - bx, ay - by) < 1000, km: m?.km || 0, visited, fallback: m?.name || "",
  });
}

/** Route names for outings that have none yet (or older naming / map data): in the
 * background after the map is up. Returns {id: name} of the new ones. */
async function nameAll() {
  const metaById = new Map((await allMeta()).map((m) => [m.id, m])), nameSig = `${NAME_V}|${W.index.snapshot}`, out = {};
  for (const r of W.lastLive) {
    if (r.autoSig === nameSig) continue;
    try { r.auto = await autoName(r, metaById.get(r.id), W.lastSettings); } catch (e) { console.warn("name", r.id, e); r.auto = null; }
    r.autoSig = nameSig;
    await putResult(r);
    out[r.id] = r.auto;
  }
  return out;
}

/** Outings that passed within their scratched band of a point (newest first). */
export const emptyCov = () => ({ trails: { totalKm: 0, walkedKm: 0, pct: 0, byColor: {}, atLeast: { 2: 0, 5: 0, 10: 0 } }, pathsKm: 0, roadsKm: 0 });

const routeSets = {};
async function analyseAll(settings = {}, onProgress = () => {}) {
  const t0 = performance.now(), sig = sigOf(settings);
  const [ids, cached] = await Promise.all([activityIds(), allResults()]);
  const results = new Map(cached.map((r) => [r.id, r]));
  // outings added by hand: matched again once their line is made dense (MANUAL_V), the rest as they were
  const man = (id) => String(id).startsWith("man-"), sig0 = sig0Of();
  const sigFor = (id) => (man(id) ? `${sig}|m${MANUAL_V}` : sig);
  const placesOnly = (id) => results.get(id)?.sig === (man(id) ? `${sig0}|m${MANUAL_V}` : sig0); // (matched as now before PLACES_V)
  const todo = ids.filter((id) => results.get(id)?.sig !== sigFor(id));
  let n = 0;
  for (const id of todo) {
    onProgress({ stage: "match", n: ++n, of: todo.length });
    const act = await getActivity(id);
    if (!act) continue;
    const r = placesOnly(id) ? await placesAgain(act, results.get(id), sigFor(id)) : await matchOne(act, settings, sigFor(id));
    await putResult(r);
    results.set(id, r);
  }
  const live = ids.map((id) => results.get(id)).filter(Boolean);
  W.atlas.cache.clear(); // decoded tiles are big; the next import fetches what it needs

  const meta = await allMeta();
  W.lastLive = live; W.lastSettings = settings;

  // aggregate over all outings
  const travs = [], segs = new Map(), found = new Map(), reveal = [], badges = new Map(), off = [];
  // reveal discs: [x, y, r, seed, g] - g: outing number (>= 0), or -visits for a summit
  let og = 0;
  for (const r of live) {
    for (const [id, first] of r.badges || []) {
      const b = badges.get(id);
      if (!b) badges.set(id, { first, visits: 1, outs: [[r.id, first]] }); else { b.first = Math.min(b.first, first); b.visits++; b.outs.push([r.id, first]); }
    }
    if (r.outside) continue;
    for (const f of r.off || []) off.push(f);
    for (const [k, full, lo, hi, a, b] of r.trav) { travs.push({ k, activity: r.id, full: !!full, lo, hi, t0: a, t1: b }); if (!segs.has(k)) segs.set(k, r.segs[k]); }
    for (const [id, first, c, nm, e, x, y, rg] of r.found) {
      const f = found.get(id);
      if (!f) found.set(id, { first, visits: 1, c, n: nm, e, x, y, rg, outs: [[r.id, first]] });
      else { f.first = Math.min(f.first, first); f.visits++; f.outs.push([r.id, first]); }
    }
    const g = og++;
    for (let i = 0; i < r.reveal.length; i += 4) reveal.push([r.reveal[i], r.reveal[i + 1], r.reveal[i + 2], r.reveal[i + 3], g]);
  }
  for (const [id, f] of found) if (f.c === "peak") reveal.push([Math.round(f.x), Math.round(f.y), SUMMIT_R, seedOf(id) % 1e4, -f.visits]);
  for (const k of W.badgePts) if (badges.has(k.id) && ![...found.values()].some((f) => f.c === "peak" && Math.hypot(f.x - k.x, f.y - k.y) < 300)) reveal.push([Math.round(k.x), Math.round(k.y), SUMMIT_R, seedOf(k.id) % 1e4, -badges.get(k.id).visits]);
  const agg = aggregate(travs, "activities");
  const { cov, total } = coverageOf(agg, segs);
  const R = W.index.ranges;

  // discoveries per range
  const tally = R.map((r) => Object.fromEntries(DISCOVERABLE.map((c) => [c, [0, r.pois[c] || 0]])));
  const tallyAll = Object.fromEntries(DISCOVERABLE.map((c) => [c, [0, R.reduce((s, r) => s + (r.na ? 0 : r.pois[c] || 0), 0)]]));
  for (const f of found.values()) {
    if (f.rg < 0 || !f.n || !tally[f.rg][f.c]) continue;
    tally[f.rg][f.c][0]++; tallyAll[f.c][0]++;
  }
  const dp = discoveredPct(reveal);
  const dpAll = dp.reduce((s, [h, t], i) => (R[i].na ? s : [s[0] + h, s[1] + t]), [0, 0]);

  const ranges = R.map((r, i) => ({ id: r.id, label: r.label, short: r.short, coverage: cov[i], tally: tally[i], discoveredPct: dp[i][1] ? (100 * dp[i][0]) / dp[i][1] : 0 })).filter((r, i) => !R[i].na);
  // long routes (the Główny Szlak Sudecki): km walked of their segments (pack: index.routes)
  const routes = (W.index.routes || []).map((L) => {
    const set = (routeSets[L.id] ||= new Set(L.keys));
    let w = 0;
    for (const [k, a] of agg) if (set.has(k)) w += (segs.get(k)[0] / 1000) * a.frac;
    return { id: L.id, name: L.name, km: L.km, walkedKm: w, pct: L.km ? Math.min(100, (100 * w) / L.km) : 0 };
  });
  const res = new Map(live.map((r) => [r.id, r]));
  const titles = new Map((await allTitles()).map((t) => [t.id, t.title]));
  W.tripKnown = { found: new Set(found.keys()), badges: new Set(badges.keys()) }; W.tripPois = null;
  return {
    agg: [...agg].map(([k, a]) => [k, a.count, a.intervals, segs.get(k)[2], segs.get(k)[4]]),
    reveal,
    off,
    found: Object.fromEntries(found),
    badges: Object.fromEntries(badges),
    coverage: total,
    tally: tallyAll,
    discoveredPct: dpAll[1] ? (100 * dpAll[0]) / dpAll[1] : 0,
    ranges,
    routes,
    matched: todo.length,
    ms: performance.now() - t0,
    activities: meta.map((a) => {
      const r = res.get(a.id), title = titles.get(a.id) || null, auto = r?.auto || null;
      return { id: a.id, name: title || auto || a.name, title, auto, garmin: a.name, sport: a.sport, start: a.start, end: a.end, km: a.km, ele: !!a.ele, asc: a.asc, desc: a.desc, outside: !!r?.outside, manual: !!a.manual };
    }).sort((a, b) => (b.start ?? -1) - (a.start ?? -1)),
  };
}


self.onmessage = async (e) => {
  const { id, type, ...msg } = e.data;
  const reply = (data) => self.postMessage({ id, ...data });
  const progress = (p) => self.postMessage({ id, progress: p });
  try {
    if (type === "init") { await init(msg.base); reply({ ok: true, tiles: W.index.tiles.length }); }
    else if (type === "analyse") reply({ ok: true, result: await analyseAll(msg.settings, progress) });
    else if (type === "shareLines") reply({ ok: true, ...shareLinesOf(W.lastLive) });
    else if (type === "friendOnMap") reply({ ok: true, ...(await friendOnMap(msg.lines, msg.settings || W.lastSettings, progress)) });
    else if (type === "friendFromFiles") reply({ ok: true, ...(await friendFromFiles(msg.files, msg.settings || W.lastSettings, progress)) });
    else if (type === "import") {
      // outings stored before elevations were kept come in again and are replaced (same id,
      // or the same start under another id, e.g. intervals.icu then the Garmin export)
      const meta = await allMeta(), full = meta.filter((m) => m.ele), bare = meta.filter((m) => !m.ele);
      const { activities, skipped } = await importFiles(msg.files, { knownIds: full.map((m) => m.id), knownStarts: full.map((m) => m.start).filter((t) => t != null) }, progress);
      const titles = new Map((await allTitles()).map((t) => [t.id, t.title])), added = [];
      let refreshed = 0;
      for (const a of activities) {
        const old = bare.find((m) => m.id === a.id || (m.start != null && a.start != null && Math.abs(m.start - a.start) < 90_000));
        if (!old) { added.push(a); continue; }
        refreshed++;
        if (old.id !== a.id) { await deleteActivity(old.id); if (titles.has(old.id)) { await setTitle(a.id, titles.get(old.id)); await setTitle(old.id, null); } }
      }
      await putActivities(activities);
      const result = await analyseAll(msg.settings, progress);
      const out = new Set(W.lastLive.filter((r) => r.outside).map((r) => r.id)); // (kept, but no map of ours has them)
      reply({ ok: true, added: added.map((a) => ({ id: a.id, name: a.name, start: a.start, km: a.km, outside: out.has(a.id) })), refreshed, skipped, result });
    } else if (type === "addManual") {
      // an outing added by hand (from a planned route): stored like the imported ones, then scratched
      await putActivities([msg.act]);
      reply({ ok: true, result: await analyseAll(msg.settings, progress) });
    } else if (type === "replaceManual") {
      // an outing added by hand, changed (its date, its points): the new one in its place, its own name kept
      const title = (await allTitles()).find((t) => t.id === msg.old)?.title;
      await deleteActivity(msg.old);
      if (title) { await setTitle(msg.act.id, title); await setTitle(msg.old, null); }
      await putActivities([msg.act]);
      reply({ ok: true, result: await analyseAll(msg.settings, progress) });
    } else if (type === "delete") { await deleteActivity(msg.activity); reply({ ok: true, result: await analyseAll(msg.settings, progress) }); }
    else if (type === "names") reply({ ok: true, names: await nameAll() });
    else if (type === "near") reply({ ok: true, ids: await outingsNear(msg.x, msg.y, msg.r || 0) });
    else if (type === "nearPlace") {
      // a town or village: by its built-up area when the map has it, else a circle of its rough size
      const area = await placeArea(msg.x, msg.y, msg.kind);
      const ids = area ? await outingsNear(msg.x, msg.y, 0, area) : await outingsNear(msg.x, msg.y, msg.r || 600);
      reply({ ok: true, ids, area: area ? area.map((A) => { const f = []; for (let i = 0; i < A.xs.length; i++) f.push(Math.round(A.xs[i]), Math.round(A.ys[i])); return f; }) : null });
    }
    else if (type === "warmRoute") { warmRouter(msg.x, msg.y); reply({ ok: true }); }
    else if (type === "route") reply({ ok: true, route: await planRoute(msg.pts, msg.opts || {}) });
    else if (type === "longRoute") reply({ ok: true, long: await longRoute(msg.route) });
    else if (type === "routesTo") { // from one point to several (stations), or from them to it (back): one router for them all, figures only
      const [ax, ay] = msg.from, xs = [ax, ...msg.to.map((q) => q[0])], ys = [ay, ...msg.to.map((q) => q[1])];
      const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], out = [];
      for (const b of msg.to) {
        const r = await planRoute(msg.back ? [b, msg.from] : [msg.from, b], { ...(msg.opts || {}), box }).catch(() => null); // (back: from them to the point)
        out.push(r && !(r.legs || []).some((L) => L.none) ? { km: r.km, up: r.up, down: r.down, std: r.std, bins: r.bins } : null);
      }
      reply({ ok: true, routes: out });
    }
    else if (type === "routeLegs") reply({ ok: true, legs: await planLegs(msg.pairs, msg.opts || {}) });
    else if (type === "legVariants") reply({ ok: true, ...(await legVariants(msg.a, msg.b, msg.opts || {}, msg.skip || null)) });
    else if (type === "fresh") reply({ ok: true, fresh: await freshFor(msg.activity) });
    else if (type === "yearRanges") reply({ ok: true, ...(await yearRanges(msg.year)) });
    else if (type === "tripStarts") reply({ ok: true, starts: await tripStarts(msg.pts || null, msg.R) });
    else if (type === "tripsFrom") reply({ ok: true, trips: await tripsFrom(msg) });
    else if (type === "parkingsFor") { let parks = await parkingsFor(msg.line, msg.opts || {}); if (!parks.length) parks = await parkingsFor(msg.line, msg.opts || {}, 4000); reply({ ok: true, parks }); } // (none within 2 km: within 4)
    else if (type === "startNear") reply({ ok: true, start: await startNear(msg.x, msg.y) });
    else if (type === "contours") reply({ ok: true, lines: await contoursIn(msg.x0, msg.y0, msg.x1, msg.y1) });
    else if (type === "slope") reply({ ok: true, tiles: await slopeTiles(msg.x0, msg.y0, msg.x1, msg.y1, msg.have || []) });
    else if (type === "trailsNear") reply({ ok: true, ...(await trailsNear(msg.x0, msg.y0, msg.x1, msg.y1)) });
    else if (type === "liftStations") reply({ ok: true, lifts: await liftStations(msg.x0, msg.y0, msg.x1, msg.y1) });
    else if (type === "nameAt") reply({ ok: true, place: await nameAt(msg.x, msg.y, msg.R || 600, !!msg.towns) });
    else if (type === "paces") reply({ ok: true, paces: await pacesOf(msg.ids, progress) });
    else if (type === "tops") reply({ ok: true, tops: await topsOf(msg.ids) }); // (app/winter.js: the snow there that day)
    else if (type === "elevcheck") reply({ ok: true, check: await elevCheck(msg.ids) });
    else if (type === "thumbs") { const out = {}; for (const id of msg.ids || []) { try { out[id] = await thumbOf(id); } catch { out[id] = null; } } reply({ ok: true, thumbs: out }); }
    else if (type === "track") { const t = await trackOf(msg.activity); reply({ ok: true, track: t }); }
    else if (type === "profile") reply({ ok: true, profile: await profileOf(msg.activity) });
    else if (type === "rename") { await setTitle(msg.activity, (msg.title || "").trim() || null); reply({ ok: true }); }
    else if (type === "clear") { await clearActivities(); reply({ ok: true, result: await analyseAll(msg.settings, progress) }); }
  } catch (err) {
    reply({ ok: false, error: String(err?.stack || err) });
  }
};
