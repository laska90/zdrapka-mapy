// A plan by train on a chosen day: from home to the stations near its start (walking from there on the trails at
// your pace), the route itself, then from the stations near its finish home again, and the last train back.
// The same Polish timetable as "home by train" (trip.js: loadTrains, fastestHome), on the phone once fetched.
// C: the app as these parts see it (ctx in app.js).
import { fastestHome, koleoUrl, loadTrains, stationsNear, timetableDays } from "./trip.js";
import { site as mapsSite } from "./maps.js";
import { unprojector, projector } from "../core/pack.js";
import { state } from "./state.js";

const SPARE = 5 * 60000; // at the station a little before the train
const KM = 25, NEAR = 8; // the stations round a point: within 25 km, the nearest 8
const OUT_N = 4, BACK_N = 3, LAST_MAX = 20;
const p2 = (v) => String(v).padStart(2, "0");
const dayVal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const dayTxt = (t) => new Date(t).toLocaleDateString("pl-PL");
const timeVal = (t) => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };

/** The options there: leaving home (one of homes) not before t0, the earliest at the start (the train, then the
 * walk from its station) first; the next ones leaving later. homes: [station index]; cands: [{s, walk}]. */
export function waysThere(T, homes, cands, t0, n = OUT_N, change = 3) {
  const out = [], seen = new Set();
  for (const h of homes) {
    let t = t0;
    for (let k = 0; k < n * 2 && out.filter((o) => o.home === h).length < n; k++) {
      const res = fastestHome(T, h, t, cands.map((c) => c.s.i), change);
      let best = null;
      for (const c of cands) {
        const j = res[c.s.i];
        if (!j?.legs.length) continue;
        const at = j.arr + c.walk;
        if (!best || at < best.at || (at === best.at && j.legs[0].dep > best.j.legs[0].dep)) best = { home: h, c, j, at };
      }
      if (!best) break;
      const key = `${h}|${best.j.legs[0].dep}|${best.c.s.i}`;
      if (!seen.has(key)) { seen.add(key); out.push(best); }
      t = best.j.legs[0].dep + 60000;
    }
  }
  return out.sort((a, b) => a.at - b.at || a.j.legs[0].dep - b.j.legs[0].dep).slice(0, n * homes.length);
}

/** The options back: from the finish at t0, walking to a station (cands: [{s, walk}]), the earliest home first;
 * one option a station, the best few. */
export function waysBack(T, homes, cands, t0, n = BACK_N, change = 3) {
  const out = [];
  for (const c of cands) {
    const res = fastestHome(T, c.s.i, t0 + c.walk + SPARE, homes, change);
    const best = homes.map((h) => res[h] && { home: h, j: res[h] }).filter((o) => o?.j.legs.length).sort((a, b) => a.j.arr - b.j.arr)[0];
    if (best) out.push({ ...best, c, leave: best.j.legs[0].dep - c.walk - SPARE });
  }
  return out.sort((a, b) => a.j.arr - b.j.arr || a.c.walk - b.c.walk).slice(0, n);
}

/** The last train back that day (home before 3 in the night): the latest one to leave the finish for, over the
 * stations given. -> {c, home, j, leave} | null */
export function lastBack(T, homes, cands, t0, change = 3) {
  const night = new Date(t0); night.setHours(27, 0, 0, 0);
  let last = null;
  for (const c of cands) {
    let t = t0 + c.walk + SPARE;
    for (let k = 0; k < LAST_MAX; k++) {
      const res = fastestHome(T, c.s.i, t, homes, change);
      const best = homes.map((h) => res[h] && { home: h, j: res[h] }).filter((o) => o?.j.legs.length && o.j.arr <= night.getTime()).sort((a, b) => b.j.legs[0].dep - a.j.legs[0].dep)[0];
      if (!best) break;
      const leave = best.j.legs[0].dep - c.walk - SPARE;
      if (!last || leave > last.leave) last = { ...best, c, leave };
      t = best.j.legs[0].dep + 60000;
    }
  }
  return last;
}

export function createPlanTrains(C) {
  /** The plan by train. p: {a: {x, y, n}, b: {x, y, n}, ms (the route's time), at (its start, ms | null), setAt(t)}. */
  async function planByTrain(p, day = null, from = null) {
    const label = "Pociągiem tam i z powrotem";
    if (!state.settings.home?.a) { C.toast("Najpierw podaj stację domową", 3000); C.openSettings("homerow"); return; }
    C.openTip(`<h4>${label}</h4><p class="muted">Liczę pociągi i dojścia…</p>`, null, "plantrain", { label });
    let T;
    try { T = await loadTrains(mapsSite()); } catch (e) { C.openTip(`<h4>${label}</h4><p>${C.esc(e.message)}</p>`, null, "plantrain", { label }); return; }
    const idx = (n) => (n ? T.byName.get(n.toLowerCase()) ?? null : null);
    const homes = [idx(state.settings.home.a), idx(state.settings.home.b)].filter((i) => i != null);
    const name = (i) => T.st[i][0], change = state.settings.homeChange || 3;
    // the day: the one asked, else the plan's, else tomorrow; leaving home from 4 h before the plan's start, else 6:00
    const base = day ?? (p.at ? new Date(p.at).setHours(0, 0, 0, 0) : new Date(Date.now() + 864e5).setHours(0, 0, 0, 0));
    const t0 = from ?? (p.at && new Date(p.at).setHours(0, 0, 0, 0) === base ? Math.max(base + 3 * 3600e3, p.at - 4 * 3600e3) : base + 6 * 3600e3);
    const { first, end } = timetableDays(T);
    const again = (d, f) => planByTrain(p, d, f);

    // the walks: from the stations to the start, from the finish to the stations (one router for each end)
    const un = unprojector(C.view.meta), proj = projector(C.view.meta);
    const near = async (q, back) => {
      const [lon, lat] = un(q.x, q.y);
      const cs = stationsNear(T, lat, lon, KM, NEAR).map((s) => ({ s, xy: proj(s.lon, s.lat) })).filter((c) => C.view.onMap(c.xy[0], c.xy[1]));
      const ways = await C.call("routesTo", { from: [q.x, q.y], to: cs.map((c) => c.xy), back, opts: state.settings.plan || {} }).then((r) => r.routes).catch(() => []);
      return cs.map((c, k) => {
        const r = c.s.km < 0.15 ? { km: 0, up: 0, std: 0 } : ways[k];
        return r ? { ...c, km: r.km, up: r.up, walk: r.std ? C.routeTime(r).ms : 0 } : null;
      }).filter(Boolean);
    };
    const [candA, candB] = await Promise.all([near(p.a, true), near(p.b, false)]);

    const outs = base >= first && base < end ? waysThere(T, homes, candA, t0, OUT_N, change) : [];
    // the one picked: the latest one at the start by the plan's time, else the first
    let pick = 0;
    if (p.at) { const ok = outs.map((o, k) => [o, k]).filter(([o]) => o.at <= p.at); if (ok.length) pick = ok.at(-1)[1]; }

    const head = `<h4>${label}</h4><div class="hfrom"><input id="ptday" type="date" value="${dayVal(base)}" min="${dayVal(first)}" max="${dayVal(end - 864e5)}"><label>z domu od <input id="ptfrom" type="time" value="${timeVal(t0)}"></label></div>`;
    const walkTxt = (c, dir) => (c.walk ? `${dir} ${C.hm(c.walk).replace(" h", "")}${c.km ? ` · ${C.nf(c.km)} km` : ""}` : "przy stacji");
    const trainTxt = (j, to) => { const L0 = j.legs[0], ch = j.legs.length - 1; return `<b>${C.hhmm(L0.dep)}</b> ${C.esc(L0.from)} → ${C.esc(to)} <b>${C.hhmm(j.arr)}</b> · ${j.legs.map((l) => C.esc(l.label)).join(" + ")}${ch ? ` · przesiadka: ${j.legs.slice(1).map((l) => C.esc(l.from)).join(", ")}` : ""}`; };
    const ticket = (k, side) => `<button class="pill" data-koleo="${side}${k}">Bilet w Koleo</button>`;

    function draw() {
      let html = head;
      html += `<h5 class="ptsec">Tam · start: ${C.esc(p.a.n || "start trasy")}</h5>`;
      if (base < first || base >= end) html += `<p>Rozkład obejmuje dni ${dayTxt(first)} – ${dayTxt(end - 864e5)}.</p>`;
      else if (!outs.length) html += `<p>Brak połączeń ze stacji ${homes.map((h) => C.esc(name(h))).join(" ani ")} do stacji w promieniu ${KM} km od startu po ${C.hhmm(t0)}.</p>`;
      html += outs.map((o, k) => `<div class="hopt ptopt${k === pick ? " best" : ""}" data-pick="${k}"><div class="htr">${trainTxt(o.j, o.c.s.name)}</div>` +
        `<div class="hst"><span>${walkTxt(o.c, "dojście do startu")} · na starcie <b>${C.hhmm(o.at)}</b>${p.at && o.at > p.at ? " · po planowanym wyjściu" : ""}</span></div>` +
        (k === pick ? `<div class="hbtn">${ticket(k, "a")}${p.setAt && o.at !== p.at ? `<button class="pill go" data-setat="${k}">Wyjście o ${C.hhmm(o.at)}</button>` : ""}</div>` : "") + `</div>`).join("");
      const O = outs[pick];
      const startAt = O ? O.at : p.at || t0, finish = startAt + p.ms;
      html += `<h5 class="ptsec">Trasa · ${C.hm(p.ms)}</h5><p class="small">Start <b>${C.hhmm(startAt)}</b> · meta ok. <b>${C.hhmm(finish)}</b> (${C.esc(p.b.n || "meta trasy")})</p>`;
      html += `<h5 class="ptsec">Z powrotem</h5><div id="ptback"><p class="muted">Liczę…</p></div>`;
      html += `<p class="muted small">Rozkład PKP PLK (GTFS: mkuran.pl), dni ${dayTxt(first)} – ${dayTxt(end - 864e5)}, tylko pociągi w Polsce. Dojścia Twoim tempem, ${SPARE / 60000} min zapasu na stacji. Sprawdź zmiany i opóźnienia przed wyjazdem.</p>`;
      C.openTip(html, null, "plantrain", { label, reopen: () => again(base, t0) });
      C.sheet("open"); C.$("tip").scrollTop = 0;
      const el = C.$("tip");
      const re = () => {
        const d = new Date(`${el.querySelector("#ptday").value}T00:00`).getTime(), f = new Date(`${el.querySelector("#ptday").value}T${el.querySelector("#ptfrom").value || "06:00"}`).getTime();
        if (Number.isFinite(d) && Number.isFinite(f)) again(d, f);
      };
      el.querySelector("#ptday").onchange = re; el.querySelector("#ptfrom").onchange = re;
      el.querySelectorAll("[data-pick]").forEach((b) => (b.onclick = (e) => { if (e.target.closest("button")) return; if (+b.dataset.pick !== pick) { pick = +b.dataset.pick; draw(); } }));
      el.querySelectorAll("[data-setat]").forEach((b) => (b.onclick = () => { p.setAt(outs[+b.dataset.setat].at); p.at = outs[+b.dataset.setat].at; C.toast(`Wyjście ${C.hhmm(p.at)}`, 2500); draw(); }));
      // the way back after the card is up (the last train looks through the day)
      setTimeout(() => {
        const box = C.$("tip").querySelector("#ptback");
        if (!box) return;
        const backs = waysBack(T, homes, candB, finish, BACK_N, change), last = lastBack(T, homes, backs.map((o) => o.c), finish, change);
        let h = backs.map((o, k) => `<div class="hopt${k ? "" : " best"}"><div class="hst"><b>${C.esc(o.c.s.name)}</b><span>${walkTxt(o.c, "dojście z mety")} · wyjście z mety do <b>${C.hhmm(o.leave)}</b></span></div><div class="htr">${trainTxt(o.j, name(o.home))}</div><div class="hbtn">${ticket(k, "b")}</div></div>`).join("");
        if (!backs.length) h = `<p>Brak połączeń do stacji ${homes.map((i) => C.esc(name(i))).join(" ani ")} ze stacji w promieniu ${KM} km od mety po ${C.hhmm(finish)}.</p>`;
        if (last) h += `<p class="small">Ostatni pociąg: <b>${C.hhmm(last.j.legs[0].dep)}</b>, ${C.esc(last.c.s.name)} → ${C.esc(name(last.home))} ${C.hhmm(last.j.arr)} · wyjście z mety do <b>${C.hhmm(last.leave)}</b></p>`;
        box.innerHTML = h;
        box.querySelectorAll("[data-koleo]").forEach((b) => (b.onclick = () => { const o = backs[+b.dataset.koleo.slice(1)]; C.openExternal(koleoUrl(o.j.legs[0].from, name(o.home), o.j.legs[0].dep - 60000)); }));
      }, 30);
      el.querySelectorAll("[data-koleo^=a]").forEach((b) => (b.onclick = () => { const o = outs[+b.dataset.koleo.slice(1)]; C.openExternal(koleoUrl(o.j.legs[0].from, o.c.s.name, o.j.legs[0].dep - 60000)); }));
    }
    draw();
  }
  return { planByTrain };
}
