// What you walked, as the map draws it at each distance (a part of MapView: glmap.js mixes it in), and the same
// language with friends:
//   far (to z 10.6): alone, a heat map in violets, light where you went once, deep where often; with friends no heat
//     map (there the colour tells who, not how often): each a soft glow with a dark core in their colour;
//   middle (z 10 to 12.4): a soft glow with a dark core (you violet, friends in their colours, side by side);
//   near (from z 11.6): the bands under the trails (glmap.js mine-band, group-line) with a white edge that sets them off
//     the forest and from each other; alone the band's shade by how often you walked it.

export const CORE = "#4b22c4", GLOW = "#8f6cf0";
const HEAT_STEP = 120; // m between the heat map's points along the walked lines

const lay = { "line-cap": "round", "line-join": "round" };
const Z = (...s) => ["interpolate", ["linear"], ["zoom"], ...s];
// how strongly each part shows (k: 1, or less while one outing is picked: the rest steps back)
const OPACITY = {
  "heat": ["heatmap-opacity", (k) => Z(6, 0.9 * k, 10, 0.85 * k, 10.8, 0)],
  "walk-glow": ["line-opacity", (k) => Z(9.8, 0, 10.6, 0.4 * k, 11.8, 0.4 * k, 12.4, 0)],
  "walk-line": ["line-opacity", (k) => Z(9.8, 0, 10.6, k, 11.8, k, 12.4, 0)],
  "mine-band": ["line-opacity", (k) => Z(11.6, 0, 12.4, k)],
  "mine-edge": ["line-opacity", (k) => Z(11.6, 0, 12.4, 0.95 * k)],
};
const FOCUS = 0.28; // the rest of what you walked while one outing is picked

export const traceLayers = {
  /** Mine: the heat map, the glow and the core (before `first`), the white edge under the band. */
  addTrace(map, first) {
    map.addSource("heat", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "heat", type: "heatmap", source: "heat", maxzoom: 10.8, paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "n"], 1, 0.45, 8, 1],
      "heatmap-intensity": Z(6, 0.5, 10, 1),
      "heatmap-radius": Z(6, 3, 8, 6, 10, 10),
      "heatmap-opacity": OPACITY.heat[1](1),
      // (violets only: pink, brown and olive are the friends' colours)
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(106,61,240,0)", 0.12, "rgba(170,145,245,0.55)", 0.35, "#9b7cf0", 0.65, "#6a3df0", 1, "#3a148f"] } }, first);
    map.addLayer({ id: "walk-glow", type: "line", source: "mine", minzoom: 9.6, maxzoom: 12.6, layout: lay,
      paint: { "line-color": GLOW, "line-blur": 4, "line-width": Z(10, 9, 12, 13), "line-opacity": OPACITY["walk-glow"][1](1) } }, first);
    map.addLayer({ id: "walk-line", type: "line", source: "mine", minzoom: 9.6, maxzoom: 12.6, layout: lay,
      paint: { "line-color": CORE, "line-width": Z(10, 2.2, 12, 2.8), "line-opacity": OPACITY["walk-line"][1](1) } }, first);
    map.addLayer({ id: "mine-edge", type: "line", source: "mine", minzoom: 11.6, layout: lay,
      paint: { "line-color": "#ffffff", "line-opacity": OPACITY["mine-edge"][1](1), "line-width": Z(12.5, 11, 14, 16, 15, 20, 17, 29) } }, "mine-band");
  },
  /** One outing picked (its line drawn over it all by the overlay): the rest of what you walked steps back. */
  focusTrace(on) {
    const map = this.map, k = on ? FOCUS : 1;
    if (!map || this.traceK === k) return;
    this.traceK = k;
    for (const [id, [prop, f]] of Object.entries(OPACITY)) if (map.getLayer(id)) map.setPaintProperty(id, prop, f(k));
  },
  /** The heat map's points: every HEAT_STEP m along the walked lines (lon/lat), with how often. */
  heatOf(feats) {
    const pts = [], k = Math.cos((this.P?.lat0 ?? 50) * Math.PI / 180) * 111320;
    for (const f of feats) {
      const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates, n = f.properties.n || 1;
      for (const ln of lines) {
        let acc = HEAT_STEP / 2;
        for (let i = 1; i < ln.length; i++) {
          const a = ln[i - 1], b = ln[i];
          acc += Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 111320);
          if (acc >= HEAT_STEP) { acc = 0; pts.push({ type: "Feature", properties: { n }, geometry: { type: "Point", coordinates: b } }); }
        }
      }
    }
    this.map?.getSource("heat")?.setData({ type: "FeatureCollection", features: pts });
  },
  /** With friends: the glow and a dark core each (far and middle), a white edge under each band (near). */
  addGroupTrace(map, first, wz) {
    const off = Z(8, ["*", ["get", "off"], 4], 11, ["*", ["get", "off"], 6], 12.4, ["*", ["get", "off"], 7]);
    map.addLayer({ id: "group-glow", type: "line", source: "group", maxzoom: 12.6, layout: lay,
      paint: { "line-color": ["get", "c"], "line-blur": 4, "line-width": Z(7, 6, 10, 9, 12, 11), "line-opacity": Z(6, 0.4, 11.8, 0.4, 12.4, 0), "line-offset": off } }, first);
    map.addLayer({ id: "group-core", type: "line", source: "group", maxzoom: 12.6, layout: lay,
      paint: { "line-color": ["get", "c"], "line-width": Z(7, 1.6, 10, 2.2, 12, 2.8), "line-opacity": Z(6, 1, 11.8, 1, 12.4, 0), "line-offset": off } }, first);
    map.addLayer({ id: "group-edge", type: "line", source: "group", minzoom: 11.6, layout: lay,
      paint: { "line-color": "#ffffff", "line-opacity": Z(11.6, 0, 12.4, 0.95), "line-width": wz(1, 3), "line-offset": wz(0) } }, "group-line");
  },
};
