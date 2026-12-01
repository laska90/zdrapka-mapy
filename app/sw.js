// Offline support: the app shell is precached; everything else from this
// origin (the region pack) is cached on first use and refreshed in the
// background. Activity files never pass through here - they are read locally.

const VERSION = "v305";
const CACHE = `zdrapka-${VERSION}`;
const SHELL = [
  "./", "index.html", "manifest.webmanifest",
  "app/app.js", "app/glmap.js", "app/glstyle.js", "app/glfog.js", "app/overlay.js", "app/mapdata.js", "app/worker.js", "app/bdworker.js", "app/store.js", "app/labels.js", "app/native.js", "app/diag.js", "app/advanced.js", "app/garmin.js", "app/incoming.js", "app/pace.js", "app/cards.js", "app/state.js", "app/seen.js", "app/settings.js", "app/pill.js", "app/layers.js", "app/outings.js", "app/goals.js", "app/progress.js", "app/friends.js", "app/account.js", "app/cloud.js", "app/cloudsync.js", "app/gpsui.js", "app/sheet.js", "app/drawer.js", "app/gestures.js", "app/gps.js", "app/haptics.js", "app/planner.js", "app/trip.js", "app/trips.js", "app/kpi.js", "app/growprof.js", "app/glyphs.js", "app/style.css",
  "app/sos.js", "app/peakcam.js", "app/peaks.js", "app/peak3d.js", "app/demsource.js", "app/navradar.js", "app/navterrain.js", "app/replay.js", "core/sun.js", "core/replaycam.js", "core/navradar.js", "app/caserec.js", "app/spotname.js", "app/lifts.js", "app/slopeview.js", "app/search.js", "app/train.js", "app/plantrain.js", "app/winter.js", "core/winter.js", "app/backup.js", "app/weather.js", "app/postcard.js", "app/year.js", "app/walked.js", "app/maps-ui.js",
  "core/fit.js", "core/horizon.js", "core/skyline.js", "core/demtiles.js", "core/notices.js", "core/packs.js", "core/badge-lists-karpaty.js", "core/gpx.js", "core/zip.js", "core/clean.js", "core/geometry.js", "core/matcher.js", "core/stats.js", "core/pack.js", "core/pipeline.js", "core/intervals.js", "core/atlas.js", "core/badges.js", "core/badge-lists.js", "core/routes.js", "core/elev.js", "core/contour-elev.js", "core/slope.js", "core/hud.js", "core/year.js", "core/access.js", "core/pace.js", "core/route.js", "core/onroute.js", "core/planlink.js", "core/trackcode.js", "core/groupcode.js", "core/profile.js", "core/fresh.js", "core/builtup.js",
  "assets/icon-192.png", "app/splash.js", "app/marks.js", "app/bench.js", "app/benchreport.js", "app/prefetch.js", "app/maps.js", "assets/icon-512.png",
  "app/glnames.js", "app/glbackdrop.js", "app/glplanlayers.js", "app/gltrace.js", "app/range-lines.js", "core/gcpersonal.js",
  "app/planfiles.js", "app/routesteps.js", "app/wstate.js", "app/wplaces.js", "app/wroute.js", "app/woutings.js", "app/wtrips.js", "app/wfriends.js",
  "vendor/maplibre-gl.js", "vendor/maplibre-gl.css", "vendor/pmtiles.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("zdrapka-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const u = new URL(req.url);
  // this origin, and the map packs from the maps site (not their lists: those are always asked fresh)
  const maps = /^https:\/\/(laska90\.github\.io\/zdrapka-mapy|raw\.githubusercontent\.com\/laska90\/zdrapka-mapy)\//.test(req.url) && !/(maps|files)\.json$/.test(u.pathname);
  if (req.method !== "GET" || (u.origin !== location.origin && !maps)) return;
  if (req.headers.has("range")) return; // parts of a file (the map's tiles): straight from the network
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => { if (res.ok) cache.put(req, res.clone()); return res; })
        .catch(() => hit);
      if (hit) { e.waitUntil(fresh); return hit; }
      return fresh;
    }),
  );
});
