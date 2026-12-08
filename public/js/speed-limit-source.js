// Loads the offline speed-limit tiles (see speed-limit.js) for wherever the rider is: the index
// once, then each tile the first time it is needed. The service worker keeps them on the phone,
// so a road ridden before has its limits with no signal.
import { TILE_ZOOM, decodeWay } from './speed-limit.js';

const tileLat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(Math.sinh(n)); };
const tileLon = (x, z) => (x / 2 ** z) * 360 - 180;

/** Does the tile touch one of the covered regions ({ s, w, n, e })? */
export function tileCovered(x, y, regions, z = TILE_ZOOM) {
  const n = tileLat(y, z), s = tileLat(y + 1, z), w = tileLon(x, z), e = tileLon(x + 1, z);
  return (regions ?? []).some((r) => s <= r.n && n >= r.s && w <= r.e && e >= r.w);
}

/**
 * `tiles(x, y)` for createSpeedLimitTracker: decoded ways, [] for a covered tile without main
 * roads, null while downloading, undefined outside the covered area (or with no tiles published).
 */
export function createSpeedLimitSource({ base = 'speedlimits', fetchFn = (u) => fetch(u), now = () => Date.now(), retryMs = 30000 } = {}) {
  let index; // undefined: loading; null: none published
  const tiles = new Map(), failedAt = new Map();
  let indexFailedAt = -Infinity;
  const loadIndex = () => fetchFn(`${base}/index.json`)
    .then((r) => (r.ok ? r.json() : r.status === 404 ? null : Promise.reject(new Error(String(r.status)))))
    .then((j) => { index = j?.v === 1 ? j : null; }, () => { indexFailedAt = now(); });
  let indexP = loadIndex();

  function get(x, y) {
    if (index === undefined) {
      if (now() - indexFailedAt >= retryMs && indexFailedAt > -Infinity) { indexFailedAt = -Infinity; indexP = loadIndex(); }
      return null;
    }
    if (!index || !tileCovered(x, y, index.regions, index.zoom ?? TILE_ZOOM)) return undefined;
    const k = `${x}/${y}`;
    if (tiles.has(k)) return tiles.get(k);
    if (now() - (failedAt.get(k) ?? -Infinity) < retryMs) return null; // offline: try again later
    tiles.set(k, null);
    fetchFn(`${base}/${index.zoom ?? TILE_ZOOM}/${x}/${y}.json`)
      .then((r) => (r.ok ? r.json() : r.status === 404 ? { w: [] } : Promise.reject(new Error(String(r.status)))))
      .then((j) => tiles.set(k, (j.w ?? []).map(decodeWay)), () => { tiles.delete(k); failedAt.set(k, now()); });
    return null;
  }
  return { tiles: get, ready: () => indexP, info: () => index ?? null };
}
