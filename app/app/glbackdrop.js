// The backdrop (tlo: the land, relief, towns and ways round and between the packs) on the map, and the
// camera kept over it. MapView's (glmap.js), mixed in.

import { packUrl } from "../core/packs.js";
import { FILL, FOREST_FAR, INK } from "./glstyle.js";
import { note } from "./diag.js";

/** Far out (Poświata): the big cities (r 1) and the places hikers set out from (r 2: resorts, gateways). */
const TOWNS = [
  ["Kraków", 19.94, 50.06, 1], ["Wrocław", 17.03, 51.11, 1], ["Katowice", 19.02, 50.26, 1], ["Ostrava", 18.29, 49.82, 1], ["Rzeszów", 22.0, 50.04, 1], ["Košice", 21.26, 48.72, 1],
  ["Kielce", 20.63, 50.87, 1], ["Opole", 17.93, 50.67, 1], ["Hradec Králové", 15.83, 50.21, 1], ["Liberec", 15.06, 50.77, 1], ["Olomouc", 17.25, 49.59, 1], ["Dresden", 13.74, 51.05, 1],
  ["Bielsko-Biała", 19.04, 49.82, 1], ["Jelenia Góra", 15.73, 50.9, 1], ["Wałbrzych", 16.28, 50.77, 1], ["Žilina", 18.74, 49.22, 1], ["Nowy Sącz", 20.69, 49.62, 1], ["Tarnów", 20.99, 50.01, 1],
  ["Banská Bystrica", 19.15, 48.74, 1], ["Prešov", 21.24, 49.0, 1], ["Krosno", 21.77, 49.69, 1], ["Kłodzko", 16.65, 50.44, 1], ["Nowy Targ", 20.03, 49.48, 1], ["Poprad", 20.3, 49.06, 1],
  ["Zakopane", 19.95, 49.3, 2], ["Karpacz", 15.76, 50.78, 2], ["Szklarska Poręba", 15.52, 50.83, 2], ["Świeradów-Zdrój", 15.33, 50.91, 2], ["Szczyrk", 19.03, 49.72, 2], ["Wisła", 18.86, 49.66, 2],
  ["Ustroń", 18.81, 49.72, 2], ["Krynica-Zdrój", 20.96, 49.42, 2], ["Szczawnica", 20.49, 49.43, 2], ["Rabka-Zdrój", 19.96, 49.61, 2], ["Ustrzyki Dolne", 22.59, 49.43, 2], ["Wetlina", 22.47, 49.14, 2],
  ["Cisna", 22.33, 49.21, 2], ["Zawoja", 19.54, 49.64, 2], ["Korbielów", 19.34, 49.56, 2], ["Kudowa-Zdrój", 16.24, 50.44, 2], ["Duszniki-Zdrój", 16.39, 50.4, 2], ["Polanica-Zdrój", 16.51, 50.41, 2],
  ["Międzygórze", 16.78, 50.23, 2], ["Lądek-Zdrój", 16.88, 50.34, 2], ["Bukowina Tatrzańska", 20.11, 49.34, 2], ["Muszyna", 20.9, 49.36, 2], ["Komańcza", 22.06, 49.34, 2], ["Špindlerův Mlýn", 15.61, 50.73, 2],
  ["Pec pod Sněžkou", 15.73, 50.69, 2], ["Harrachov", 15.43, 50.77, 2], ["Jeseník", 17.2, 50.23, 2], ["Karlova Studánka", 17.31, 50.07, 2], ["Starý Smokovec", 20.22, 49.14, 2], ["Štrbské Pleso", 20.06, 49.12, 2],
  ["Ždiar", 20.27, 49.27, 2], ["Terchová", 19.03, 49.26, 2], ["Liptovský Mikuláš", 19.61, 49.08, 2], ["Ružomberok", 19.3, 49.08, 2], ["Martin", 18.92, 49.07, 2], ["Święta Katarzyna", 20.89, 50.9, 2],
  ["Nowa Słupia", 21.09, 50.86, 2], ["Żywiec", 19.19, 49.69, 2], ["Limanowa", 20.42, 49.71, 2], ["Sokołowsko", 16.24, 50.68, 2],
];

export const backdrop = {
  /** The backdrop (tlo: land cover and relief round and between the packs, towns): far out the map
   * is this (Poświata): the forests as smooth shapes, the relief's light and shade, both fading out at
   * the edges (no hard end), the big towns and the mountain resorts named; it gives way to the packs'
   * own map in the neighbourhood. The camera stays over it. base: its folder. */
  async setBackdrop(base) {
    const map = this.map;
    if (!map || !this.ready) { this.bdWant = base; return; } // (when the map is up)
    if (!base || this.backdrop === base) return;
    this.backdrop = base; // (once: a second call while this one loads would lay it all twice)
    let ix;
    try { ix = await (await fetch(packUrl(base, "index.json"))).json(); } catch (e) { note(`tło: ${e.message}`); this.backdrop = null; return; }
    const P = ix.proj, ll = (x, y) => [P.lon0 + x / P.kx, P.lat0 - y / P.ky];
    const corners = ([x0, y0, x1, y1]) => [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1)];
    const before = this.styleLayers(map).find((l) => /^area[:-]/.test(l.id))?.id;
    // far out the land; closer in it stays under the packs' own map, fainter (no blank paper between the packs)
    const far = (a, near, z1 = 9.2) => ["interpolate", ["linear"], ["zoom"], 5, a, z1, a, z1 + 1.2, near, 12, near, 13.5, 0];
    const put = (id, url, rect, op, near) => {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      map.addSource(id, { type: "image", url, coordinates: corners(rect) });
      map.addLayer({ id, type: "raster", source: id, maxzoom: 13.5, paint: { "raster-opacity": id === "tlo-relief" ? ["interpolate", ["linear"], ["zoom"], 5, 0.6, 8.8, 0.6, 10, 0.16, 12, 0.06, 13.5, 0] : far(op, near), "raster-fade-duration": 0, "raster-resampling": "linear" } }, before);
    };
    let places = null;
    try {
      // the relief picture and the places, made in a worker (bdworker.js): the page stays free
      const abs = (f) => new URL(packUrl(base, f), location.href).href;
      const pics = await new Promise((res, rej) => {
        const w = new Worker(new URL("./bdworker.js", import.meta.url), { type: "module" });
        w.onmessage = ({ data }) => { w.terminate(); if (data.error) rej(new Error(data.error)); else res(data); };
        w.onerror = (e) => { w.terminate(); rej(new Error(e.message || "worker")); };
        w.postMessage({ relief: ix.relief?.file ? abs(ix.relief.file) : null, places: ix.places?.file ? abs(ix.places.file) : null });
      });
      places = pics.places;
      if (pics.relief) put("tlo-relief", URL.createObjectURL(pics.relief), ix.relief.rect, 0.45, 0.14);
    } catch (e) { note(`tło: ${e.message}`); }
    // ---- the land as vector tiles (a newer backdrop): sharp woods, water, rivers and the countries' borders
    // far out (the pictures blurred them); the land picture is then not used, the relief stays as light shade
    if (ix.vector?.file) {
      try {
        for (const id of ["tlo-forest", "tlo-water", "tlo-river", "tlo-border-band", "tlo-border"]) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource("tlo-v")) map.removeSource("tlo-v");
        map.addSource("tlo-v", { type: "vector", url: "pmtiles://" + packUrl(base, ix.vector.file), maxzoom: 10 });
        const Z = (...st) => ["interpolate", ["linear"], ["zoom"], ...st];
        const under = this.styleLayers(map).find((l) => /^area[:-]/.test(l.id))?.id;
        // under the packs' own areas (their woods from the neighbourhood on: the same green)
        map.addLayer({ id: "tlo-forest", type: "fill", source: "tlo-v", "source-layer": "forest", paint: { "fill-color": Z(8, FOREST_FAR, 9.4, FILL.forest) } }, under); // (far out paler: FOREST_FAR)
        if (map.getLayer("tlo-relief")) map.moveLayer("tlo-relief", under);
        map.addLayer({ id: "tlo-water", type: "fill", source: "tlo-v", "source-layer": "water", paint: { "fill-color": FILL.water } }, under);
        map.addLayer({ id: "tlo-river", type: "line", source: "tlo-v", "source-layer": "river", maxzoom: 11, layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": INK.waterFar, "line-width": Z(6, 0.5, 10, 1.1), "line-opacity": Z(6, 0.75, 10, 0.75, 11, 0) } }, under);
        // the border as on tourist maps: a wide soft band, a dark dash-dot line (over the land, under the roads);
        // closer in the packs' own border (the same look) takes over
        const top = this.styleLayers(map).find((l) => /^road-(case|minor-case)/.test(l.id))?.id;
        map.addLayer({ id: "tlo-border-band", type: "line", source: "tlo-v", "source-layer": "border", maxzoom: 10.6, layout: { "line-join": "round" },
          paint: { "line-color": "#dcdad4", "line-blur": 1.5, "line-width": Z(5, 7, 8, 9, 10.6, 8) } }, top); // (opaque: no darker blots where the line folds; soft edges)
        map.addLayer({ id: "tlo-border", type: "line", source: "tlo-v", "source-layer": "border", maxzoom: 10.6, layout: { "line-join": "round" },
          paint: { "line-color": INK.border, "line-width": Z(5, 1.4, 9, 2, 10.6, 1.8), "line-dasharray": [3.5, 1.6, 1, 1.6] } }, top);
        for (const l of this.styleLayers(map)) if (/^(border|border-band):/.test(l.id)) map.setLayerZoomRange(l.id, 10.6, 24);
        this.bordersUp();
        this.vecBackdrop = true;
      } catch (e) { note(`tło, wektor: ${e.message}`); }
    }
    // ---- names far out: the cities (a dot, the name moving round it to make room), the towns by size, the
    // mountain resorts closer in (the packs' own names from the neighbourhood on)
    places ||= [];
    const popOf = new Map();
    for (const [n, , , , pop] of places) if (pop) popOf.set(n, Math.max(pop, popOf.get(n) || 0));
    const seen = new Set(TOWNS.map((t) => t[0]));
    const feats = TOWNS.map(([n, lon, lat, r]) => ({ type: "Feature", properties: { n, r, p: popOf.get(n) || (r === 1 ? 60000 : 3000) }, geometry: { type: "Point", coordinates: [lon, lat] } }));
    this.townsData = places;
    this.labelOrder();
    if (ix.bounds) this.bdBounds = ix.bounds; // (the search: towns, villages and stations also between the packs)
    if (this.fitKey === `${this.s}|${this.ox}|${this.oy}`) { this.keepInBackdrop(); this.draw?.(); } // (the start, not moved yet: inside the backdrop)
    // (the big villages too, 1500 people and more: Węgierska Górka, Milówka, Rajcza on the main road are where you go;
    // the small ones only from the packs, closer in)
    for (const [n, lon, lat, p, pop] of places) if (p !== "station" && (p !== "village" || (pop || 0) >= 1500) && !seen.has(n)) { seen.add(n); feats.push({ type: "Feature", properties: { n, r: 3, p: pop || (p === "city" ? 50000 : 3000) }, geometry: { type: "Point", coordinates: [lon, lat] } }); }
    for (const id of ["towns", "towns-big", "cities"]) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource("towns")) map.removeSource("towns");
    this.townsFc = { type: "FeatureCollection", features: feats };
    map.addSource("towns", { type: "geojson", data: this.townsFc });
    if (!map.hasImage("town-dot")) {
      const k = 2, B = 12, c = new OffscreenCanvas(B * k, B * k), g = c.getContext("2d");
      g.scale(k, k); g.beginPath(); g.arc(B / 2, B / 2, 3.6, 0, 7); g.fillStyle = "#fff"; g.fill(); g.lineWidth = 1.6; g.strokeStyle = INK.place; g.stroke();
      map.addImage("town-dot", g.getImageData(0, 0, B * k, B * k), { pixelRatio: k });
    }
    const pop = ["coalesce", ["get", "p"], 0], halo = { "text-halo-color": "rgba(245,243,237,.95)", "text-halo-width": 2 };
    // (a town a pack names too: from z 10, the tiles' zoom, only the pack's name; townTwins)
    const twin = ["any", ["<", ["zoom"], 10], ["!", ["has", "tw"]]];
    // the towns (under the ranges' names and the peaks): by size as you come closer, the resorts (green) from the regions' scale
    const lowest = this.styleLayers(map).find((l) => l.id.startsWith("ranges"))?.id;
    map.addLayer({ id: "towns", type: "symbol", source: "towns", maxzoom: 11.5,
      filter: ["all", ["<", pop, 60000], twin, ["step", ["zoom"], false, 7.6, ["any", [">=", pop, 15000], ["==", ["get", "r"], 2]], 8.5, [">=", pop, 4000], 9.3, [">=", pop, 1500]]],
      layout: { "text-field": ["get", "n"], "text-font": ["literal", ["Noto Sans Bold"]], "text-size": ["interpolate", ["linear"], ["zoom"], 7.6, 13.5, 10, 16.5], "text-max-width": 8,
        "text-padding": ["interpolate", ["linear"], ["zoom"], 9, 3, 10, 20], // (the packs' own name of a town from z 10: one of the two shows)
        "symbol-sort-key": ["-", 0, pop] },
      paint: { "text-color": INK.place, ...halo } }, lowest);
    // the cities over everything far out (what you find your way by)
    map.addLayer({ id: "cities", type: "symbol", source: "towns", maxzoom: 11.5, filter: ["all", [">=", pop, 60000], twin],
      layout: { "icon-image": ["step", ["zoom"], "town-dot", 9.6, ""], "text-field": ["get", "n"], "text-font": ["literal", ["Noto Sans Bold"]], "text-size": ["interpolate", ["linear"], ["zoom"], 6, 15, 9, 17.5, 11, 19],
        "text-variable-anchor": ["left", "top", "bottom"], "text-radial-offset": 0.75, "text-padding": 3, "symbol-sort-key": ["-", 0, pop] }, // (never left of its dot: read as the next town's)
      paint: { "text-color": INK.place, ...halo } });
    if (!map.getLayer("towns-big")) {
      const t = map.getStyle().layers.find((l) => l.id === "towns");
      map.addLayer({ ...t, id: "towns-big", filter: ["all", t.filter, [">=", pop, 15000]] });
      map.setFilter("towns", ["all", t.filter, ["<", pop, 15000]]);
    }
    this.labelOrder();
    this.data.namesReady?.then(() => this.townTwins());
    // ---- the ways there (far out and between the packs): motorways, main roads, railways
    if (ix.ways?.file) {
      try {
        // (by its address: MapLibre's worker fetches and parses it, megabytes, not the page)
        const ways = new URL(packUrl(base, ix.ways.file), location.href).href;
        for (const id of ["bw-rail", "bw-road-case", "bw-road-p", "bw-road"]) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource("bways")) map.removeSource("bways");
        map.addSource("bways", { type: "geojson", data: ways, tolerance: 0.5 });
        const k = ["get", "k"], Z = (...st) => ["interpolate", ["linear"], ["zoom"], ...st];
        // under the fog and the names
        const at = map.getLayer("fog") ? "fog" : this.styleLayers(map).find((l) => l.type === "symbol")?.id;
        // far out one quiet network, every main road thin and light (the motorways alone broke off where one turns
        // into a main road, Czechia: pieces that end nowhere); from 8 as on road maps: motorways orange with an
        // edge, main roads light orange; railways from the regions' scale
        map.addLayer({ id: "bw-rail", type: "line", source: "bways", minzoom: 8.4, maxzoom: 11.2, filter: ["==", k, "rail"], paint: { "line-color": "#8f8c94", "line-opacity": Z(8.4, 0, 8.9, 0.8, 10.6, 0.8, 11.2, 0), "line-width": Z(8.4, 0.7, 11, 1.3) } }, at);
        map.addLayer({ id: "bw-road-p", type: "line", source: "bways", maxzoom: 11.2, filter: ["==", k, "primary"], layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": Z(8, "#ecc49c", 8.8, "#e9a866"), "line-opacity": Z(5, 1, 10.6, 1, 11.2, 0), "line-width": Z(6, 0.7, 8.4, 1.2, 9, 1.8, 11, 2.4) } }, at); // (light orange: the main roads, where you drive to a trail; not the yellow of a trail)
        map.addLayer({ id: "bw-road-case", type: "line", source: "bways", minzoom: 8, maxzoom: 11.2, filter: ["in", k, ["literal", ["motorway", "trunk"]]], layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#c0632e", "line-opacity": Z(8, 0, 8.8, 1, 10.6, 1, 11.2, 0), "line-width": Z(6, 2.6, 9, 4.4, 11, 5.8) } }, at);
        map.addLayer({ id: "bw-road", type: "line", source: "bways", maxzoom: 11.2, filter: ["in", k, ["literal", ["motorway", "trunk"]]], layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": Z(8, "#e59a5c", 8.8, "#ef8f4a"), "line-opacity": Z(5, 1, 10.6, 1, 11.2, 0), "line-width": Z(6, 1.1, 8.4, 1.6, 9, 2.4, 11, 3.2) } }, at); // (orange: motorways and expressways)
        // the border over the roads (as on tourist maps: a road never cuts it)
        for (const id of ["tlo-border-band", "tlo-border"]) if (map.getLayer(id)) map.moveLayer(id, at);
      } catch (e) { note(`tło, drogi: ${e.message}`); }
    }
    this.backdrop = base;
   
  },

  /** The start's view inside the backdrop (no empty grey band beyond it): closer in if it is wider than the backdrop,
   * then moved in. Only the start: zooming out by hand stays free. The backdrop may come after the start: then
   * done again if the camera was not moved meanwhile (fitKey). */
  keepInBackdrop() {
    const B = this.bdBounds;
    const key = () => `${this.s}|${this.ox}|${this.oy}`;
    if (!B || !this.P) { this.fitKey = key(); return; }
    const box = () => { const c = [[0, 0], [this.W, 0], [0, this.H], [this.W, this.H]].map(([x, y]) => this.toWorld(x, y)), X = c.map((q) => q[0]), Y = c.map((q) => q[1]);
      return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
    let [vx0, vy0, vx1, vy1] = box();
    const f = Math.max((vx1 - vx0) / (B[2] - B[0]), (vy1 - vy0) / (B[3] - B[1]));
    let [cx, cy] = this.centre();
    if (f > 1) { this.s *= f * 1.02; this.anchor(cx, cy, this.W / 2, this.H / 2); [vx0, vy0, vx1, vy1] = box(); }
    const dx = vx0 < B[0] ? B[0] - vx0 : vx1 > B[2] ? B[2] - vx1 : 0, dy = vy0 < B[1] ? B[1] - vy0 : vy1 > B[3] ? B[3] - vy1 : 0;
    if (dx || dy) { [cx, cy] = this.centre(); this.anchor(cx + dx, cy + dy, this.W / 2, this.H / 2); }
    this.fitKey = key();
  }
};
