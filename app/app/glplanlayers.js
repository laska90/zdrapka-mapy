// What the planner draws on the GL map: the plan's band and legs, the candidates, the steep stretches,
// the lifts' stations, a route split where it leaves the trails. MapView's (glmap.js), mixed in.

import { HALO, PLATE } from "./glstyle.js";

/** The plan's highlighter band: far out (narrow, stronger) and close in (wide, pale). */
const PLAN_FAR = "#eea127", PLAN_BAND = "#f6cf7c";
/** A 40 m cell as one number (the packs: some 15000 cells across, either side of 0). */
export const cellKey = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);

export const planLayers = {
  /** The lifts' stations (lifts.js): [{lid, x, y, end: "lo" | "hi", n}] */
  setLiftStations(list) {
    this.liftSt = list;
    const map = this.map;
    if (!map || !this.ready) return; // (ready: the map's start adds them)
    if (!map.getSource("liftst")) {
      map.addSource("liftst", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      // a station on a named summit (Śnieżka) only close in, where the peak's name steps aside for it; further
      // out the summit keeps its sign and name (the station's sign lay on them)
      const lay = (pk) => ({ "icon-image": ["concat", "lift-", ["get", "end"]], "icon-size": PLATE, "icon-anchor": "center", "icon-allow-overlap": true, "icon-ignore-placement": !pk,
        "text-field": ["step", ["zoom"], "", 14, ["get", "n"]], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-anchor": "left", "text-offset": [1.2, 0], "text-optional": true, "text-max-width": 9 });
      const paint = { "text-color": "#1f2328", ...HALO }; // (as the stations' names)
      map.addLayer({ id: "liftst:0", type: "symbol", source: "liftst", minzoom: 13, filter: ["!=", ["get", "pk"], 1], layout: lay(false), paint });
      map.addLayer({ id: "liftst:1", type: "symbol", source: "liftst", minzoom: 14, filter: ["==", ["get", "pk"], 1], layout: lay(true), paint });
      this.labelOrder();
    }
    const peaks = (this.data?.names?.pois || []).filter((p) => p[2] === "peak" && p[1]);
    const onPeak = (q) => (peaks.some((p) => Math.abs(p[3] - q.x) < 150 && Math.abs(p[4] - q.y) < 150 && Math.hypot(p[3] - q.x, p[4] - q.y) < 150) ? 1 : 0);
    map.getSource("liftst").setData({ type: "FeatureCollection", features: list.map((q) => ({ type: "Feature", properties: { lid: q.lid, end: q.end, at: (q.at || []).join(","), n: q.n || "", pk: onPeak(q) }, geometry: { type: "Point", coordinates: this.ll(q.x, q.y) } })) });
  },

  /**
   * The plan as a highlighter on a paper map: one even band of pale amber (opaque: no darker spots where
   * its pieces meet or bend) under the trails, so their colours show which trails it follows; the part
   * already walked of the active route in grey; off the trails a thin line of its own over the band.
   * Saved plans: a narrower, paler band. All under the map's names and signs; no leg times on the map.
   */
  /** The route being planned or walked over what you walked (it is what you look at now), still under
   * the trails' colours; saved plans stay under your traces. */
  stackPlan() {
    const map = this.map, top = this.styleLayers(map).find((l) => l.id.startsWith("trail-0"))?.id;
    if (!top || !map.getLayer("plan-band")) return;
    for (const id of ["plan-band", "plan-done", "plan-closed"]) if (map.getLayer(id)) map.moveLayer(id, top);
  },

  /** A GeoJSON source's features, its layers shown only while it has any: an empty source asks for no tiles (its
   * tiles were made at every move for nothing). */
  geo(map, id, features) {
    map.getSource(id)?.setData({ type: "FeatureCollection", features });
    const vis = features.length ? "visible" : "none";
    for (const lid of map.style._order) { const l = map.getLayer(lid); if (l?.source === id && l.visibility !== vis) map.setLayoutProperty(lid, "visibility", vis); }
  },

  planLayer() {
    const map = this.map;
    // (not isStyleLoaded: that waits for every source's tiles too, and a plan set then stayed drawn by hand on
    // the canvas over everything, your traces and the trails, until it changed: seen after a restart mid-route)
    if (!map) return;
    if (!this.styleIn && !map.getSource("plan")) { if (!this.planWait) { this.planWait = true; map.once("style.load", () => { this.planWait = false; this.planLayer(); }); } return; }
    if (!map.getSource("plan")) {
      const layers = this.styleLayers(map), sym = layers.find((l) => l.type === "symbol")?.id;
      const under = layers.find((l) => l.id === "mine-band")?.id || layers.find((l) => l.id.startsWith("trail-"))?.id || sym;
      const Z = (st) => ["interpolate", ["linear"], ["zoom"], ...st.flat()], W = Z([[10, 6], [12, 12], [14, 18], [16, 26]]);
      for (const id of ["plan", "plandone", "planclosed", "saved"]) map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });
      const lay = { "line-cap": "round", "line-join": "round" };
      // far out narrower and stronger (the trails are thin there), close in wide and pale
      map.addLayer({ id: "saved-band", type: "line", source: "saved", layout: lay, paint: { "line-color": "#f3dca8", "line-width": Z([[10, 4], [12, 7], [14, 10], [16, 14]]) } }, under);
      // (solid trails in full colour, the yellow one among them: the highlighter in a colour no trail has)
      const [far, band] = [PLAN_FAR, PLAN_BAND];
      map.addLayer({ id: "plan-band", type: "line", source: "plan", layout: lay, paint: { "line-color": Z([[11, far], [12.6, band]]), "line-width": W } }, under);
      map.addLayer({ id: "plan-done", type: "line", source: "plandone", layout: lay, paint: { "line-color": "#dcd9d2", "line-width": W } }, under);
      // closed on the day you go: a red highlighter over the route and your traces, under the trails' colours
      map.addLayer({ id: "plan-closed", type: "line", source: "planclosed", layout: lay, paint: { "line-color": "#ef6a5f", "line-width": W } }, under);
      // off the trails (a path, a road): round dots in a deep amber, nothing like a trail's dashes; no way in the map: red dots
      map.addLayer({ id: "plan-off", type: "line", source: "plan", layout: lay, filter: ["all", ["!", ["get", "cols"]], ["!=", ["get", "cat"], -1]], paint: { "line-color": "#a85f0c", "line-width": Z([[11, 2.4], [14, 3.4], [16, 4.4]]), "line-dasharray": [0.01, 1.9] } }, sym);
      map.addLayer({ id: "plan-none", type: "line", source: "plan", layout: lay, filter: ["==", ["get", "cat"], -1], paint: { "line-color": "#b3261e", "line-width": 2, "line-dasharray": [1, 2.5] } }, sym);
      this.stackPlan();
    }
    const P = this.ov.plan, live = !!P?.live, line = (f) => Array.from({ length: f.length / 2 }, (_, i) => this.ll(f[2 * i], f[2 * i + 1]));
    this.geo(map, "plan", (P?.runs || []).map((r) => ({ type: "Feature", properties: { cols: r.cols.length > 0, cat: r.cat }, geometry: { type: "LineString", coordinates: line(r.line) } })));
    this.geo(map, "plandone", P?.done?.length >= 4 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line(P.done) } }] : []);
    this.geo(map, "planclosed", (P?.closed || []).map((f) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line(f) } })));
    this.geo(map, "saved", (this.ov.saved || []).filter((f) => f?.length >= 4).map((f) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line(f) } })));
    map.setPaintProperty("plan-band", "line-opacity", live ? 0.7 : 1);
    this.ov.glPlan = true;
  },

  /** Candidates to pick on the map (car parks for a loop): [{x, y, t: label, line: [x, y, ...] the way to the loop}]
   * or null. A white P with its label; the way to the loop dotted. */
  setCands(list) {
    const map = this.map;
    if (!map || !this.styleIn) return;
    if (!map.getSource("cands")) {
      map.addSource("cands", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "cands-way", type: "line", source: "cands", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": "#1a5fb4", "line-width": 3, "line-dasharray": [0.1, 1.8] } });
      map.addLayer({ id: "cands-dot", type: "circle", source: "cands", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 11, "circle-color": "#1a5fb4", "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
      map.addLayer({ id: "cands-p", type: "symbol", source: "cands", filter: ["==", ["geometry-type"], "Point"],
        layout: { "text-field": ["format", "P", { "text-font": ["literal", ["Noto Sans Bold"]] }], "text-size": 13, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#fff" } });
      map.addLayer({ id: "cands-t", type: "symbol", source: "cands", filter: ["==", ["geometry-type"], "Point"],
        layout: { "text-field": ["get", "t"], "text-font": ["literal", ["Noto Sans Bold"]], "text-size": 13, "text-offset": [0, 1.5], "text-anchor": "top", "text-allow-overlap": true },
        paint: { "text-color": "#1a5fb4", "text-halo-color": "#fff", "text-halo-width": 2 } });
    }
    const f = [];
    for (const c of list || []) {
      if (c.line?.length >= 4) f.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: Array.from({ length: c.line.length / 2 }, (_, i) => this.ll(c.line[2 * i], c.line[2 * i + 1])) } });
      f.push({ type: "Feature", properties: { t: c.t }, geometry: { type: "Point", coordinates: this.ll(c.x, c.y) } });
    }
    map.getSource("cands").setData({ type: "FeatureCollection", features: f });
  },

  /** The "Nachylenie" layer: how steep the ways are, a coloured band under them (core/slope.js runs:
   * [{b: 1..4, line}] in pack metres), or null: off. Under your traces, the plan and the trails. */
  setSlope(runs) {
    const map = this.map;
    this.slopeRuns = runs;
    if (!map) return;
    if (!this.styleIn && !map.getSource("slope")) { if (!this.slopeWait) { this.slopeWait = true; map.once("style.load", () => { this.slopeWait = false; this.setSlope(this.slopeRuns); }); } return; }
    if (!map.getSource("slope")) {
      if (!runs) return;
      map.addSource("slope", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.4 });
      const under = this.styleLayers(map).find((l) => /^(saved-band|plan-band|mine-band|track|path|hard|trail-|edu)/.test(l.id))?.id;
      const Z = (st) => ["interpolate", ["linear"], ["zoom"], ...st.flat()];
      // the paths and tracks only from z 14, as the map draws them (no bands floating over nothing)
      map.addLayer({ id: "slope", type: "line", source: "slope", minzoom: 11.6, filter: ["step", ["zoom"], ["!=", ["get", "c"], 1], 14, true], layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["match", ["get", "b"], 1, "#f3d34a", 2, "#f08a24", 3, "#d42a1e", "#6b1a6e"], "line-opacity": Z([[11.6, 0], [12, 0.85]]), "line-width": Z([[12, 4], [14, 9], [16, 15]]) } }, under);
    }
    map.setLayoutProperty("slope", "visibility", runs ? "visible" : "none");
    if (runs) map.getSource("slope").setData({ type: "FeatureCollection", features: runs.map((r) => ({ type: "Feature", properties: { b: r.b, c: r.c }, geometry: { type: "LineString", coordinates: Array.from({ length: r.line.length / 2 }, (_, i) => this.ll(r.line[2 * i], r.line[2 * i + 1])) } })) });
  },

  /**
   * A long trail (GSB, GSS...) split into what you walked (violet) and what is left (grey dashes), on the
   * map; parts: [x, y, ...] in pack metres. -> the gaps, longest first: [{km, a: [x, y], b: [x, y], pts}].
   * null clears it.
   */
  /** The gaps of a route (what you have not walked of it, over 300 m), nothing drawn. */
  splitGaps(parts) {
    const cells = this.walkedCells, CS = 40, gaps = [];
    if (!parts || !cells) return gaps;
    const near = (x, y) => { const cx = Math.floor(x / CS), cy = Math.floor(y / CS); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (cells.has(cellKey(cx + i, cy + j))) return true; return false; };
    for (const pt of parts) {
      let run = null;
      const flush = () => { if (run && !run.w && run.m > 300 && run.pts.length >= 2) gaps.push({ km: run.m / 1000, a: run.pts[0], b: run.pts.at(-1), pts: run.pts }); };
      for (let i = 0; i < pt.length; i += 2) {
        const x = pt[i], y = pt[i + 1], px = i ? pt[i - 2] : x, py = i ? pt[i - 1] : y, L = Math.hypot(x - px, y - py), k = i ? Math.max(1, Math.ceil(L / 20)) : 1;
        for (let j = 1; j <= k; j++) {
          const sx = i ? px + ((x - px) * j) / k : x, sy = i ? py + ((y - py) * j) / k : y, w = near(sx, sy) ? 1 : 0;
          if (!run || run.w !== w) { const last = run?.pts.at(-1); flush(); run = { w, pts: last ? [last] : [], m: 0 }; }
          const prev = run.pts.at(-1); if (prev) run.m += Math.hypot(sx - prev[0], sy - prev[1]);
          run.pts.push([sx, sy]);
        }
      }
      flush();
    }
    return gaps;
  },

  routeSplit(parts, { color = null, draw = true } = {}) {
    const map = this.map;
    if (!map) return [];
    if (!draw) return this.splitGaps(parts);
    if (!map.getSource("rsplit")) {
      map.addSource("rsplit", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      const at = this.styleLayers(map).find((l) => l.type === "symbol")?.id;
      map.addLayer({ id: "rsplit-miss-case", type: "line", source: "rsplit", filter: ["==", ["get", "w"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-opacity": 0.9, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3, 12, 7] } }, at);
      map.addLayer({ id: "rsplit-miss", type: "line", source: "rsplit", filter: ["==", ["get", "w"], 0], paint: { "line-color": "#6d6a75", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.6, 12, 3.4], "line-dasharray": [2, 1.6] } }, at);
      map.addLayer({ id: "rsplit-done", type: "line", source: "rsplit", filter: ["==", ["get", "w"], 1], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#5b2bd1", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.6, 12, 5] } }, at);
    }
    const src = map.getSource("rsplit");
    // a long route: the rest in its marking colour, solid and wide; a gap to go for (no colour): grey dashes
    map.setPaintProperty("rsplit-miss", "line-color", color || "#6d6a75");
    map.setPaintProperty("rsplit-miss", "line-dasharray", color ? [1, 0] : [2, 1.6]);
    map.setPaintProperty("rsplit-miss", "line-width", color ? ["interpolate", ["linear"], ["zoom"], 6, 2.4, 12, 4.6] : ["interpolate", ["linear"], ["zoom"], 6, 1.6, 12, 3.4]);
    if (!parts) { src.setData({ type: "FeatureCollection", features: [] }); return []; }
    const cells = this.walkedCells, C = 40;
    const near = (x, y) => { const cx = Math.floor(x / C), cy = Math.floor(y / C); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (cells.has(cellKey(cx + i, cy + j))) return true; return false; };
    const feats = [], gaps = [];
    for (const pt of parts) {
      let run = null;
      const flush = () => { if (run && run.pts.length >= 2) { feats.push({ type: "Feature", properties: { w: run.w }, geometry: { type: "LineString", coordinates: run.pts.map(([x, y]) => this.ll(x, y)) } }); if (!run.w && run.m > 300) gaps.push({ km: run.m / 1000, a: run.pts[0], b: run.pts.at(-1), pts: run.pts }); } };
      for (let i = 0; i < pt.length; i += 2) {
        const x = pt[i], y = pt[i + 1];
        // samples every ~20 m along the edge to here
        const px = i ? pt[i - 2] : x, py = i ? pt[i - 1] : y, L = Math.hypot(x - px, y - py), k = i ? Math.max(1, Math.ceil(L / 20)) : 1;
        for (let j = 1; j <= k; j++) {
          const sx = i ? px + ((x - px) * j) / k : x, sy = i ? py + ((y - py) * j) / k : y, w = near(sx, sy) ? 1 : 0;
          if (!run || run.w !== w) { const last = run?.pts.at(-1); flush(); run = { w, pts: last ? [last] : [], m: 0 }; }
          const prev = run.pts.at(-1); if (prev) run.m += Math.hypot(sx - prev[0], sy - prev[1]);
          run.pts.push([sx, sy]);
        }
      }
      flush();
    }
    src.setData({ type: "FeatureCollection", features: feats });
    return gaps.sort((a, b) => b.km - a.km);
  }
};
