// The backdrop's relief picture made off the page (the same work glmap.js setBackdrop did on it: seconds
// on a phone, the map stuck meanwhile): shadows warm dark, sunlit slopes light, flat ground clear, soft edges.
// In: {relief, places} (absolute URLs or null). Out: {relief, places} (a PNG blob, the places' list, or
// null) | {error}. (The places: megabytes of JSON, parsed here, not on the page: a third of a second on a phone.)

const W = 2048;
const cv = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext("2d", { willReadFrequently: true })]; };
const load = async (u) => createImageBitmap(await (await fetch(u)).blob());
const png = (c) => c.convertToBlob({ type: "image/png" });
// made once, kept (Cache Storage, by the source picture's address and this recipe's version): the next start takes
// the finished picture, not seconds of pixels again
const RECIPE = "bd-1";
async function cached(url, make) {
  let cache = null;
  try { cache = await caches.open("zdrapka-tlo"); } catch { /* no Cache Storage: made each time */ }
  const key = `${url}#${RECIPE}`;
  if (cache) { try { const hit = await cache.match(key); if (hit) return await hit.blob(); } catch { /* made again */ } }
  const blob = await make(url);
  if (cache && blob) { try { await cache.put(key, new Response(blob, { headers: { "content-type": "image/png" } })); } catch { /* not kept */ } }
  return blob;
}

async function relief(url) {
  const rl = await load(url), H = Math.round((rl.height * W) / rl.width);
  const edge = (x, y) => Math.max(0, Math.min(1, Math.min(x, y, W - 1 - x, H - 1 - y) / (W * 0.06)));
  const [cr, gr] = cv(W, H); gr.drawImage(rl, 0, 0, W, H);
  const rd = gr.getImageData(0, 0, W, H), hist = new Array(256).fill(0);
  for (let i = 0; i < rd.data.length; i += 4) hist[rd.data[i]]++;
  let acc = 0, flat = 128;
  for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc > rd.data.length / 8) { flat = k; break; } }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, val = rd.data[i], e = edge(x, y);
    if (val < flat) { rd.data[i] = 58; rd.data[i + 1] = 48; rd.data[i + 2] = 40; rd.data[i + 3] = Math.min(255, ((flat - val) / flat) * 255 * 0.95) * e; }
    else { rd.data[i] = 255; rd.data[i + 1] = 253; rd.data[i + 2] = 244; rd.data[i + 3] = Math.min(255, ((val - flat) / Math.max(1, 255 - flat)) * 255 * 0.7) * e; }
  }
  gr.putImageData(rd, 0, 0);
  return png(cr);
}

self.onmessage = async ({ data }) => {
  try {
    const pl = data.places ? fetch(data.places).then((x) => x.json()).catch(() => null) : null;
    const [r, p] = await Promise.all([data.relief ? cached(data.relief, relief) : null, pl]);
    self.postMessage({ relief: r, places: p });
  } catch (e) { self.postMessage({ error: String(e?.message || e) }); }
};
