// The map's names that are not in the packs' tiles as they are drawn: the ranges' names along their hand-drawn
// arcs (range-lines.js), the backdrop's towns a pack names too, the booklets' summits OpenStreetMap has no peak
// for, the ranges' highest peaks, the borders over the names. MapView's (glmap.js), mixed in.

import { FAR_PEAKS, RANGE_ARCS, RANGE_EXTRA_ARCS } from "./range-lines.js";
import { KGP } from "../core/badges.js";
import { KS, SW } from "../core/badge-lists.js";
import { TKT, KGS, KBP, KBS, KBW } from "../core/badge-lists-karpaty.js";

// a range's name's size (the arcs: glmap "ranges-arc-*", and the letters' spacing worked out for it)
const rangeSize = (z, big) => Math.min(20, Math.max(15.5, 15.5 + (z - 7) * 1.5)) + [0, 1.5, 4][big];

export const namesOnMap = {
  /** The ranges' names: along the hand-drawn arcs (range-lines.js); a range not there (another region): at its
   * outline's middle, auto: placed by the map closer in. */
  rangeLabels() {
    const out = [];
    for (const r of this.ranges) {
      const big = (r.top || 0) >= 1300 ? 1 : 0, arc = RANGE_ARCS[r.id];
      if (arc === null) continue;
      if (arc) { out.push(...this.rangeArc(arc, big, r)); continue; }
      const ring = r.rings.reduce((p, q) => (q.length > p.length ? q : p), []), m = ring.length || 1;
      let x = 0, y = 0; for (const q of ring) { x += q[0]; y += q[1]; }
      out.push({ type: "Feature", properties: { n: (r.short || r.label).split(" / ")[0], big, top: r.top || 0, id: r.id, auto: 1 }, geometry: { type: "Point", coordinates: this.ll(x / m, y / m) } });
    }
    // (the mountains' own name far out, with its ranges)
    RANGE_EXTRA_ARCS.forEach(([n, pts, em, with_, zTo], xi) => { if (this.ranges.some((r) => r.id === with_)) out.push(...this.rangeArc([0, n, pts, em], 2, { id: n, top: 9999 }, xi, zTo)); });
    return out;
  },

  /** A range's name along its arc: the letters spaced so the name spans half the arc (at most a fifth of a
   * letter between letters), at each zoom. One line for each whole zoom (the tiles' own: the map lays a name out
   * once for a tile's zoom), only as long as the name there with a little to spare, around the arc's middle (past
   * its ends, straight on, where the name is longer than the arc: far out it may run past its range a little). A
   * longer line is cut by the tiles and its middle, where the name sits, is then not one place: twice the name. */
  rangeArc([z0, n, pts, em], big, r, xi, zTo) {
    const merc = ([lon, lat]) => [(lon + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2];
    const back = ([x, y]) => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
    const m = pts.map(merc), cum = [0];
    for (let i = 1; i < m.length; i++) cum.push(cum[i - 1] + Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]));
    const L = cum.at(-1);
    const at = (d) => { // (the point d along, straight on past either end)
      const i = d <= 0 ? 1 : d >= L ? m.length - 1 : cum.findIndex((c) => c >= d), a = m[i - 1], b = m[i], f = (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; };
    const props = { n, z0, big, top: r.top || 0, id: r.id, arc: 1, ...(xi != null && { xi }) };
    for (const z of [6, 7, 8, 9, 10, 11]) { const s = rangeSize(z, big); props[`s${z}`] = Math.max(0.08, Math.min(big === 2 ? 1 : 0.22, ((0.5 * L * 512 * 2 ** z) / s - em) / n.length)); }
    const out = [];
    for (const zb of [6, 7, 8, 9, 10].filter((z) => z <= (zTo ?? 10))) {
      const T = (em + n.length * props[`s${zb}`]) * rangeSize(zb + 1, big), h = (0.65 * T) / (512 * 2 ** zb); // (the size a tile lays a name out at: its zoom's next)
      const d0 = L / 2 - h, d1 = L / 2 + h, line = [at(d0), ...m.filter((_, i) => cum[i] > d0 && cum[i] < d1), at(d1)];
      out.push({ type: "Feature", properties: { ...props, zb }, geometry: { type: "LineString", coordinates: line.map(back) } });
    }
    return out;
  },

  /** The ranges' highest named peaks (from the packs' names): the far map's peaks, and which names show far out. */
  /** The backdrop's towns a loaded pack names too (the same name within 5 km): marked (tw), from z 10 only the
   * pack's own name shows. The two points are not one: Šternberk's 1.5 km apart, the name was there twice. */
  townTwins() {
    const map = this.map, src = map?.getSource("towns"), pl = this.data.names?.places || [];
    if (!src || !pl.length) return;
    const by = new Map();
    for (const p of pl) { const [lon, lat] = this.ll(p[2], p[3]); if (!by.has(p[0])) by.set(p[0], []); by.get(p[0]).push([lon, lat]); }
    const fc = this.townsFc; // (the towns as set: setBackdrop)
    if (!fc) return;
    let n = 0;
    for (const f of fc.features) {
      const [lon, lat] = f.geometry.coordinates, tw = (by.get(f.properties.n) || []).some(([a, b]) => Math.abs(b - lat) * 111.2 < 5 && Math.abs(a - lon) * 71.5 < 5);
      if (tw !== !!f.properties.tw) { if (tw) f.properties.tw = 1; else delete f.properties.tw; n++; }
    }
    if (n) src.setData(fc);
  },

  /** The booklets' summits the map's data has no peak for (Czarcia Ambona: a rock, not a peak in OpenStreetMap):
   * from the lists, as the map's own booklet summits (poi-list), where a pack is loaded. A summit counts as there
   * when a pack's peak within 1.5 km has its name (or one of its other names). */
  badgeExtra() {
    const map = this.map, pois = this.data.names?.pois || [];
    if (!map || !pois.length) return;
    const N = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
    const pk = pois.filter((p) => p[2] === "peak" && p[1]).map((p) => [N(p[1]), ...this.ll(p[3], p[4])]);
    if (!pk.length) return;
    const X = pk.map((q) => q[1]), Y = pk.map((q) => q[2]), bb = [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)];
    const lists = { k: KGP, t: TKT, s: KGS, b: KBP, y: KS, l: KBS, w: KBW, r: SW }, at = new Map();
    for (const [m, list] of Object.entries(lists)) for (const b of list) {
      if (b.lat == null || b.lon < bb[0] || b.lon > bb[2] || b.lat < bb[1] || b.lat > bb[3]) continue;
      const k = `${b.n}|${b.lat.toFixed(2)}|${b.lon.toFixed(2)}`; if (!at.has(k)) at.set(k, { ...b, m: "" }); at.get(k).m += m; // (two of one name: two)
    }
    const out = [];
    for (const b of at.values()) {
      const names = [b.n, ...(b.alt || [])].map(N), near = (q) => Math.abs(q[2] - b.lat) * 111.2 < 1.5 && Math.abs(q[1] - b.lon) * 71.5 < 1.5;
      if (pk.some((q) => near(q) && names.some((n) => q[0] === n || (q[0].includes(n) && n.length > 3) || (n.includes(q[0]) && q[0].length > 3)))) continue;
      const m = [..."ktsbylwr"].filter((c) => b.m.includes(c)).join(""); // (the map's medal order: glyphs MEDAL_OF)
      out.push({ type: "Feature", properties: { c: "peak", n: b.n, e: b.ele, m }, geometry: { type: "Point", coordinates: [b.lon, b.lat] } });
    }
    const fc = { type: "FeatureCollection", features: out };
    if (!out.length) { if (map.getLayer("poi-list:badge")) map.removeLayer("poi-list:badge"); if (map.getSource("badge-extra")) map.removeSource("badge-extra"); return; } // (none: no source to load)
    if (map.getSource("badge-extra")) { map.getSource("badge-extra").setData(fc); return; }
    map.addSource("badge-extra", { type: "geojson", data: fc });
    const like = map.getStyle().layers.find((l) => /^poi-list:/.test(l.id));
    if (!like) return;
    const l = { ...like, id: "poi-list:badge", source: "badge-extra", filter: ["==", ["get", "c"], "peak"] };
    delete l["source-layer"];
    map.addLayer(l, like.id);
    this.labelOrder();
  },

  rangeTops() {
    const pois = this.data.names?.pois || [], map = this.map;
    const inside = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
    const peaks = [], listed = [...KGP.map((q) => [...this.xy(q.lon, q.lat), q.n, q.ele]), ...FAR_PEAKS.map(([n, lon, lat, e]) => [...this.xy(lon, lat), n, e])];
    this.rpeakPts = [];
    for (const r of this.ranges) {
      let best = null;
      for (const p of pois) if (p[2] === "peak" && p[5] && p[1] && (!best || p[5] > best[5]) && p[3] >= r.bbox[0] && p[3] <= r.bbox[2] && p[4] >= r.bbox[1] && p[4] <= r.bbox[3] && r.rings.some((g) => inside(g, p[3], p[4]))) best = p;
      if (!best) continue;
      r.top = Math.round(best[5]);
      // the peaks named far out: from a list (the Korona Gór Polski and the best known over the border), the same
      // at every zoom; "the highest in each rough outline" looked arbitrary (Borowa, not Chełmiec; Kamenec).
      // A range with none on the list: its highest.
      const mine = listed.filter((q) => q[0] >= r.bbox[0] && q[0] <= r.bbox[2] && q[1] >= r.bbox[1] && q[1] <= r.bbox[3] && r.rings.some((g) => inside(g, q[0], q[1])));
      for (const q of mine.length ? mine.filter((q) => !q[4] && (q[4] = 1)) : [[best[3], best[4], best[1].split(" / ")[0], r.top]]) {
        this.rpeakPts.push([q[0], q[1]]);
        peaks.push({ type: "Feature", properties: { n: q[2], e: q[3] }, geometry: { type: "Point", coordinates: this.ll(q[0], q[1]) } });
      }
    }
    map?.getSource("ranges")?.setData({ type: "FeatureCollection", features: this.rangeLabels() });
    map?.getSource("rpeaks")?.setData({ type: "FeatureCollection", features: peaks });
  },

  /** The borders (the packs' and the backdrop's) just under the names: over your traces far out. */
  bordersUp() {
    const map = this.map, L = this.styleLayers(map), first = L.find((l) => l.type === "symbol")?.id;
    if (!first) return;
    for (const l of L) if (l.type === "line" && /^(tlo-)?border(-band)?(:|$)/.test(l.id)) map.moveLayer(l.id, first);
  }
};
