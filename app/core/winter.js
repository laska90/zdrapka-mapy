// Winter: how much slower you walk on snow, from your own outings. An outing counts as a winter one with snow
// on its highest point that day (app/winter.js fetches it), or as you marked it; your pace by gradient on them
// (paceOf bins: the standard time and yours, in motion) against your pace on the others, class by class.

import { GBINS } from "./pace.js";

export const SNOW_CM = 5; // snow from 5 cm on: a winter outing
const NB = GBINS.length + 1;
const DOWN = [0, 1, 2, 3, 4], FLAT = [5], UP = [6, 7, 8, 9, 10]; // the classes: below -2 %, -2..2 %, above 2 %

/** Winter or not: as you marked it, else by the snow (cm), else not known (null). s: {cm, man} | null */
export const isWinter = (s) => (s ? s.man ?? (s.cm != null ? s.cm >= SNOW_CM : null) : null);

function sums(R) {
  const s = new Array(NB).fill(0), a = new Array(NB).fill(0);
  for (const r of R) r.bins.forEach(([x, y], b) => { s[b] += x; a[b] += y; });
  return { s, a, ss: s.reduce((x, y) => x + y, 0), sa: a.reduce((x, y) => x + y, 0) };
}

/**
 * The winter penalty from your outings. rows: [{bins (paceOf), moving, stops, winter: true | false | null}].
 * -> {f: [factor per gradient class], all, up, flat, down (factors), n, hours, stopsW, stopsS} when there are
 * enough winter outings (minN, minH hours in motion) and enough others; else {need: {n, minN, hours, minH}}.
 * A class with little winter walking leans on the overall winter factor (20 min of the standard as weight).
 */
export function winterPenalty(rows, { minN = 5, minH = 2 } = {}) {
  const ok = (r) => r?.bins?.length === NB;
  const Wr = rows.filter((r) => ok(r) && r.winter === true), Sr = rows.filter((r) => ok(r) && r.winter === false);
  const W = sums(Wr), S = sums(Sr), hours = W.sa / 3.6e6;
  if (Wr.length < minN || hours < minH || Sr.length < minN || !(S.ss > 0)) return { need: { n: Wr.length, minN, hours, minH } };
  const allW = W.sa / W.ss, allS = S.sa / S.ss, K = 20 * 60000;
  const rW = W.s.map((s, b) => (W.a[b] + K * allW) / (s + K)), rS = S.s.map((s, b) => (S.a[b] + K * allS) / (s + K));
  const f = rW.map((r, b) => r / rS[b]);
  // a group's factor: your winter time there against what the same ground takes you without snow
  const grp = (bs) => { const w = bs.reduce((t, b) => t + W.s[b] * rW[b], 0), s = bs.reduce((t, b) => t + W.s[b] * rS[b], 0); return s > 0 ? w / s : null; };
  const stop = (R) => { const st = R.reduce((t, r) => t + (r.stops || 0), 0), mv = R.reduce((t, r) => t + (r.moving || 0), 0); return mv > 0 ? st / (st + mv) : null; };
  return { f, all: allW / allS, up: grp(UP), flat: grp(FLAT), down: grp(DOWN), n: Wr.length, hours, stopsW: stop(Wr), stopsS: stop(Sr) };
}

/** Time (ms) for a way's bins (the standard time per class) at your rates r with the winter factors f on the
 * share of it under snow (0..1). */
export const winterMs = (bins, r, f, share = 1) => bins.reduce((t, v, b) => t + v * r[b] * (1 + share * (f[b] - 1)), 0);

/** The share of a route under snow from the depths (cm) at points spread evenly along it; null when none known. */
export function snowShare(cms) {
  const k = cms.filter((c) => c != null);
  return k.length ? { share: k.filter((c) => c >= SNOW_CM).length / k.length, max: Math.max(...k) } : null;
}
