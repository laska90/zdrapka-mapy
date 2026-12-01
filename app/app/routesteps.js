// A planned route's steps as the card writes them (by trail colour, path, road, lift: words and coloured bars) and the
// figures of a stretch of it from its profile (planner.js's description and legs).

const COL_PL = { red: "czerwonym", blue: "niebieskim", green: "zielonym", yellow: "żółtym", black: "czarnym" };
const COL_CSS = { red: "#d0202a", blue: "#2160c8", green: "#16903c", yellow: "#e0b800", black: "#1a1a1a" };
export const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const howOf = (st) => {
  if (st.cols) { const c = st.cols.split(",").map((q) => COL_PL[q] || q); return `szlakiem ${c.length > 1 ? `${c.slice(0, -1).join(", ")} i ${c.at(-1)}` : c[0]}`; }
  return st.cat === -2 ? "kolejką (sprawdź, czy kursuje)" : st.cat === 1 ? "ścieżką" : st.cat === 2 ? "drogą" : st.cat === 3 ? "ścieżkami i drogami" : "bez drogi w mapie";
};
export const barOf = (st) => {
  if (!st.cols && st.cat === -2) return "background: repeating-linear-gradient(#3d3f45 0 2px, transparent 2px 6px)";
  if (!st.cols) return st.cat === -1 ? "background: repeating-linear-gradient(#b3261e 0 3px, transparent 3px 7px)" : "background: repeating-linear-gradient(#8a5a3a 0 6px, transparent 6px 10px)";
  const c = st.cols.split(","), h = 100 / c.length;
  return `background: linear-gradient(${c.map((q, i) => `${COL_CSS[q] || "#777"} ${i * h}% ${(i + 1) * h}%`).join(", ")})`;
};
/** The lift rides on a route: [{d0, d1, ms}] (its steps of kind "kolejką", the ride times from the plan's points). */
export function ridesOf(r, pts) {
  if (r._rides) return r._rides;
  const vias = (pts || []).map((q) => q.via?.lift).filter(Boolean), st = r.rides || []; // (exactly the rides: the description's steps join short bits to them)
  return (r._rides = st.map((x, k) => ({ d0: x.d0, d1: x.d1, ms: vias[k]?.ms || ((x.d1 - x.d0) / 2.4 + 480) * 1000 })));
}
/** On a lift at sample i (the ride's part: no climb, no walking time). */
export const riddenAt = (r, i, pts) => { const d = r.P.d[i]; for (const q of ridesOf(r, pts)) if (d > q.d0 && d <= q.d1) return q; return null; };
/** Figures of a stretch [d0, d1] of the route from its profile: standard time, climb (not on a lift), height at its end. */
export function stretchOf(r, d0, d1, pts) {
  const P = r.P;
  if (!P) return { std: 0, up: 0, down: 0, h: null };
  const at = (dd) => Math.min(P.d.length - 1, Math.max(0, Math.round(dd / P.step)));
  let up = 0, down = 0;
  for (let i = at(d0) + 1; i <= at(d1); i++) { if (riddenAt(r, i, pts)) continue; const dh = P.h[i] - P.h[i - 1]; if (Number.isFinite(dh)) { if (dh > 0) up += dh; else down -= dh; } }
  const h = P.h[at(d1)];
  return { std: P.T ? P.T[at(d1)] - P.T[at(d0)] : 0, up: Math.round(up), down: Math.round(down), h: Number.isFinite(h) ? Math.round(h) : null };
}
