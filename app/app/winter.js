// Winter on your outings and plans (core/winter.js): the snow on each outing's highest point that day (open-meteo's
// archive, ERA5, no key; fetched once an outing, kept on this device), your winter penalty from them, the line
// about it on an outing's card, and the snow on a plan's way (the forecast) for its time.
// C: the app as these parts see it (ctx in app.js).
import { SNOW_CM, isWinter, snowShare, winterPenalty } from "../core/winter.js";
import { state } from "./state.js";

const KEY = "zdrapka.snow", V = 1;
const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
const LAG = 6 * 864e5; // the archive is a few days behind: newer outings wait

export function createWinter(C) {
  let store = null;
  const items = () => {
    if (!store) { try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); store = s?.v === V ? s : { v: V, items: {} }; } catch { store = { v: V, items: {} }; } }
    return store.items;
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* full: fetched again next time */ } memo = null; };

  /** The snow of an outing: {cm (null: no data), man (true/false: marked by you)} | undefined (not fetched yet). */
  const snowOf = (id) => items()[id];
  /** Your mark on an outing: true (winter), false (no snow), null (by the snow data). */
  function markSnow(id, man) {
    const s = { ...(items()[id] || { cm: null }) };
    if (man == null) delete s.man; else s.man = man;
    items()[id] = s; save();
  }

  /** The snow on the outings with a pace and none yet, a few at a time, quietly (once each: kept). */
  let job = false;
  async function ensureSnow() {
    if (job || !state.result || navigator.onLine === false) return;
    const P = C.paces(), S = items(), now = Date.now();
    const todo = state.result.activities.filter((a) => P[a.id] && !(a.id in S) && a.start && now - a.start > LAG).map((a) => a.id);
    if (!todo.length) return;
    job = true;
    try {
      for (let i = 0; i < todo.length; i += 10) {
        const tops = await C.call("tops", { ids: todo.slice(i, i + 10) }).then((r) => r.tops || {}).catch(() => ({}));
        for (const id of todo.slice(i, i + 10)) {
          const q = tops[id];
          if (!q) { S[id] = { cm: null }; continue; }
          const cm = await snowThen(q).catch(() => undefined);
          if (cm === undefined) continue; // (no answer: asked again next time)
          S[id] = { ...(S[id] || {}), cm };
        }
        save();
      }
    } finally { job = false; if (state.settings.outingSort === "pace") C.renderOutings(); }
  }
  /** Snow depth (cm) at a point and time from the archive: q {lat, lon, h, t}. */
  async function snowThen(q) {
    const d = new Date(q.t).toISOString().slice(0, 10);
    const url = `${ARCHIVE}?latitude=${q.lat.toFixed(4)}&longitude=${q.lon.toFixed(4)}${q.h != null ? `&elevation=${Math.round(q.h)}` : ""}&start_date=${d}&end_date=${d}&hourly=snow_depth&timezone=GMT`;
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`snow: HTTP ${r.status}`);
    const H = (await r.json())?.hourly, k = new Date(q.t).getUTCHours(), v = H?.snow_depth?.[k];
    return v == null ? null : Math.round(v * 100);
  }

  /** Your winter penalty (core/winter.js winterPenalty), worked out again when the outings or marks change. */
  let memo = null;
  function penalty() {
    const P = C.paces(), S = items();
    const key = `${Object.keys(P).length}|${Object.keys(S).length}`;
    if (memo?.key !== key) {
      const rows = (state.result?.activities || []).filter((a) => P[a.id]).map((a) => ({ ...P[a.id], winter: isWinter(S[a.id]) ?? false }));
      memo = { key, p: winterPenalty(rows) };
    }
    return memo.p;
  }
  /** The factors for a way, or null: share (0..1) of it under snow. */
  const winterFor = (share) => { const p = penalty(); return p?.f && share > 0 ? { f: p.f, all: p.all, share } : null; };

  const few = (n) => n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
  const pct = (x) => (x == null ? "–" : `${x >= 1 ? "+" : "−"}${Math.round(Math.abs(x - 1) * 100)}%`);
  /** The line in the pace summary (the outings by pace). */
  function winterSummary() {
    const p = penalty();
    if (p?.f) return `Na śniegu (od ${SNOW_CM} cm; ${p.n} ${few(p.n) ? "wyjścia" : "wyjść"}, ${C.nf(p.hours, 0)} h w ruchu): pod górę <b>${pct(p.up)}</b> · po płaskim <b>${pct(p.flat)}</b> · w dół <b>${pct(p.down)}</b>${p.stopsW != null && p.stopsS != null ? ` · postoje ${Math.round(p.stopsW * 100)}% czasu (bez śniegu ${Math.round(p.stopsS * 100)}%)` : ""}.`;
    if (p?.need) return `Na śniegu: ${p.need.n} z ${p.need.minN} wyjść potrzebnych do kary zimowej${job ? " · sprawdzam śnieg na wyjściach…" : ""}.`;
    return "";
  }
  /** On an outing's card (in the pace details): the snow that day and your mark. */
  function snowHtml(a) {
    const s = snowOf(a.id);
    if (s === undefined && !C.paces()[a.id]) return "";
    const w = isWinter(s), what = s?.cm != null ? `śnieg w najwyższym punkcie: ${s.cm} cm` : s ? "śnieg: brak danych" : "śnieg: jeszcze nie sprawdzony";
    return `<div class="osnow"><span>${what}</span><span class="seg osnowseg"><button data-snow="1" class="${s?.man === true ? "on" : ""}">Zima</button><button data-snow="0" class="${s?.man === false ? "on" : ""}">Bez śniegu</button><button data-snow="" class="${s?.man == null ? "on" : ""}">Wg danych${s?.man == null && w != null ? (w ? ": zima" : ": bez śniegu") : ""}</button></span></div>`;
  }
  function bindSnow(el, a) {
    el.querySelectorAll("[data-snow]").forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      markSnow(a.id, b.dataset.snow === "" ? null : b.dataset.snow === "1");
      const box = el.querySelector(".osnow"); if (box) { box.outerHTML = snowHtml(a); bindSnow(el, a); }
    }));
  }
  /** Snow on a plan's way from forecast rows (trip.js forecast: cm at points spread along it). */
  const planSnow = (rows) => snowShare((rows || []).map((w) => (w?.snow != null ? w.snow : null)));

  setTimeout(() => ensureSnow(), 30000); // (after the start and the paces: the map first)
  return { snowOf, markSnow, ensureSnow, winterPenalty: penalty, winterFor, winterSummary, snowHtml, bindSnow, planSnow };
}
