// A plan's files and names, apart from the planner's screen (planner.js): the GPX for the watch, the name a route
// is given when you give none, a saved route's light line.
import { shortName } from "./labels.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** A route's name made up: its ends' places, the top peak between them (a loop, or both ends the same
 * place: "Karpacz – Śnieżka – Karpacz"), else the date. */
export function planName(plan, route) {
  const P = plan.pts, end = (q) => q && (q.n || q.near?.n || (q.spot?.near && q.spot.near.d <= 2500 ? q.spot.near.n : null));
  let a = end(P[0]), b = end(P.at(-1));
  a = a && shortName(a); b = b && shortName(b);
  const peaks = (route?.places || []).filter((p) => p.c === "peak" && p.n), top = peaks.sort((x, y) => (y.e ?? 0) - (x.e ?? 0))[0];
  const t = top && shortName(top.n);
  const loop = P.length >= 2 && Math.hypot(P[0].x - P.at(-1).x, P[0].y - P.at(-1).y) < 300;
  if (a && b && (a === b || loop)) return t && t !== a ? `${a} – ${t} – ${a}` : a;
  if (a && b) return `${a} – ${b}`;
  if ((a || b) && t && t !== (a || b)) return a ? `${a} – ${t}` : `${t} – ${b}`;
  return a || b || t || `Trasa ${new Date().toLocaleDateString("pl-PL", { day: "numeric", month: "long" })}`;
}

/** A saved route's line for the map: a point every ~25 m, whole metres. */
export function lightLine(ln) {
  const out = [];
  for (let i = 0; i < ln.length; i += 2) if (!out.length || i === ln.length - 2 || Math.hypot(ln[i] - out[out.length - 2], ln[i + 1] - out[out.length - 1]) >= 25) out.push(Math.round(ln[i]), Math.round(ln[i + 1]));
  return out;
}

/** The plan as GPX 1.1: the line with heights from its profile (the watch's climb view), its points as
 * waypoints. unproject: pack metres -> [lon, lat]; word(i, n): a point's name when it has none. */
export function gpxOf(plan, route, name, unproject, word) {
  const pts = [], L = route.line, P = route.P;
  // heights from the plan's profile (the watch's climb view needs them), by the distance along the line
  const eleAt = (d) => { const h = P?.h?.[Math.min(P.h.length - 1, Math.max(0, Math.round(d / P.step)))]; return Number.isFinite(h) ? `<ele>${h.toFixed(1)}</ele>` : ""; };
  let d = 0, last = "";
  for (let i = 0; i < L.length; i += 2) {
    if (i) d += Math.hypot(L[i] - L[i - 2], L[i + 1] - L[i - 1]);
    const [lon, lat] = unproject(L[i], L[i + 1]), at = `lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"`;
    if (at === last) continue; // the legs' joins: one point, not two
    last = at; pts.push(`<trkpt ${at}>${eleAt(d)}</trkpt>`);
  }
  const wpts = plan.pts.map((q, i) => { const [lon, lat] = unproject(q.x, q.y), b = route.bounds?.[i]; return `<wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${b != null ? eleAt(b) : ""}<name>${esc(q.n || q.near?.n || word(i, plan.pts.length))}</name></wpt>`; }).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Zdrapka górska" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${esc(name)}</name></metadata>\n${wpts}\n<trk><name>${esc(name)}</name><trkseg>\n${pts.join("\n")}\n</trkseg></trk>\n</gpx>\n`;
  return xml;
}
