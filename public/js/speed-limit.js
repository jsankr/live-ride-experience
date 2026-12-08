// Road speed limits, offline, from OpenStreetMap.
//
// 8 Dec 2026: the rider wants the road's limit on the dashcam speedometer, green within it, red
// and a radio chirp above it, in an app that may be sold, so with no per-user API keys. Google's
// speed limits need an Asset Tracking licence; the public Overpass servers ask commercial apps
// not to query them live. So a monthly job (scripts/speedlimits/build.mjs) cuts OpenStreetMap's
// roads into small tiles published with this site, and the phone matches its position to them.
//
// Tiles: zoom 14 (about 2.4 km a side at Chennai's latitude), one JSON file each,
// speedlimits/14/<x>/<y>.json = { v: 1, w: [[class, limitKmh or 0, latE5, lonE5, dLat, dLon, ...], ...] }
// Only main roads and roads with a posted limit are stored; anywhere else inside the covered area
// is a minor road. Coordinates are 1e-5 degrees (about 1 m), deltas after the first point.
//
// OpenStreetMap data © OpenStreetMap contributors, available under the Open Database Licence.

export const TILE_ZOOM = 14;
export const ATTRIBUTION = 'Speed limits © OpenStreetMap contributors (ODbL)';

// Road classes kept in the tiles (OSM highway=*), with a short code each.
export const ROAD_CLASSES = {
  motorway: 'mw', motorway_link: 'mw', trunk: 'tr', trunk_link: 'tr', primary: 'pr', primary_link: 'pr',
  secondary: 'se', secondary_link: 'se', tertiary: 'te', tertiary_link: 'te',
};
// minor roads: stored only when they carry a posted limit
export const MINOR_CLASSES = { unclassified: 'un', residential: 're', living_street: 'li', service: 'sv', road: 'un' };

/** A maxspeed tag value in km/h, or null ("50", "50 km/h", "30 mph", "40;60" -> 40, "IN:urban" -> null). */
export function parseMaxspeed(v) {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(km\/h|kmh|kph|mph)?/);
  if (!m) return null;
  const n = parseFloat(m[1]) * (m[2] === 'mph' ? 1.609344 : 1);
  return n >= 5 && n <= 150 ? Math.round(n) : null;
}

/** The limit for a motorcycle from an OSM way's tags (a motorcycle-specific limit wins). */
export function wayLimit(tags) {
  return parseMaxspeed(tags['maxspeed:motorcycle']) ?? parseMaxspeed(tags.maxspeed) ?? null;
}

export function tileOf(lat, lon, z = TILE_ZOOM) {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** [class, limit, latE5, lonE5, dLat, dLon, ...] from a class code, limit and [[lat, lon], ...]. */
export function encodeWay(cls, limit, pts) {
  const out = [cls, limit ?? 0];
  let pa = 0, po = 0;
  pts.forEach(([la, lo], i) => {
    const a = Math.round(la * 1e5), o = Math.round(lo * 1e5);
    out.push(i ? a - pa : a, i ? o - po : o);
    pa = a; po = o;
  });
  return out;
}

export function decodeWay(w) {
  const pts = [];
  let a = 0, o = 0;
  for (let i = 2; i + 1 < w.length; i += 2) {
    a = i === 2 ? w[i] : a + w[i];
    o = i === 2 ? w[i + 1] : o + w[i + 1];
    pts.push([a / 1e5, o / 1e5]);
  }
  return { cls: w[0], limit: w[1] || null, pts };
}

// ---- limits where the map has none: Greater Chennai Police notification, 4 Nov 2023 ----
// Two-wheelers 50 km/h in the city; every vehicle 30 km/h in residential areas. Outside the
// city, conservative defaults for a motorcycle. Always shown as estimated.
const CHENNAI = { s: 12.75, n: 13.25, w: 79.95, e: 80.36 };
const inChennai = (lat, lon) => lat >= CHENNAI.s && lat <= CHENNAI.n && lon >= CHENNAI.w && lon <= CHENNAI.e;

export function defaultLimit(cls, lat, lon) {
  const minor = cls == null || cls === 're' || cls === 'li' || cls === 'sv' || cls === 'un';
  if (inChennai(lat, lon)) return minor ? 30 : 50;
  if (minor) return 30;
  return cls === 'mw' || cls === 'tr' ? 80 : 60;
}

// ---- matching the rider to a road ----
const M_PER_DEG = 111320;

/** Distance (m) from a point to a polyline, and the bearing (deg, 0-180) of the closest segment. */
export function nearestOnWay(lat, lon, pts) {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180), ky = M_PER_DEG;
  let best = Infinity, bearing = null;
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1][1] - lon) * kx, ay = (pts[i - 1][0] - lat) * ky;
    const bx = (pts[i][1] - lon) * kx, by = (pts[i][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) {
      best = d;
      bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 180;
    }
  }
  return { d: best, bearing };
}

const angleOff = (heading, bearing) => {
  const a = Math.abs((((heading % 180) + 180) % 180) - bearing);
  return Math.min(a, 180 - a);
};

/**
 * Follows the rider's road. `tiles(x, y)` returns a tile's ways (decoded, cached by the caller),
 * an empty array for a covered tile without main roads, null while it is still downloading, or
 * undefined when the area is not covered (then no limit is shown). update() returns
 * { limit, estimated, cls } or null.
 */
export function createSpeedLimitTracker({ tiles, maxDistM = 22, maxAngle = 40, stickyM = 32 } = {}) {
  let current = null; // the way we are on
  return {
    update({ lat, lon, heading = null, speedKmh = null, accuracy = null }) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      if (accuracy != null && accuracy > 40) return current ? result(current, lat, lon) : null;
      const { x, y } = tileOf(lat, lon);
      let covered = false, loading = false;
      const ways = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const t = tiles(x + dx, y + dy);
        if (t !== undefined) covered = true;
        if (t === null) loading = true;
        if (t) ways.push(...t);
      }
      if (!covered) { current = null; return null; }
      // a missing tile could hold the road we are on: no "minor road" guess until all are in
      if (loading) return current ? result(current, lat, lon) : null;
      const useHeading = Number.isFinite(heading) && heading >= 0 && (speedKmh == null || speedKmh >= 8);
      let best = null;
      for (const w of ways) {
        const { d, bearing } = nearestOnWay(lat, lon, w.pts);
        if (d > (w === current ? stickyM : maxDistM)) continue;
        const off = useHeading && bearing != null ? angleOff(heading, bearing) : 0;
        if (off > maxAngle) continue;
        // closer, better aligned, and the road we were already on (no flicker at junctions)
        const score = d + off * 0.25 - (w === current ? 8 : 0);
        if (!best || score < best.score) best = { w, score };
      }
      current = best?.w ?? null;
      return result(current, lat, lon);
    },
    reset() { current = null; },
  };
}

function result(w, lat, lon) {
  if (w?.limit) return { limit: w.limit, estimated: false, cls: w.cls };
  const cls = w?.cls ?? null;
  return { limit: defaultLimit(cls, lat, lon), estimated: true, cls };
}

// ---- over the limit ----
/**
 * Decides when to warn: red as soon as the speed is above the limit; the chirp and the spoken
 * limit only after `graceKmh` over for `holdMs` (GPS speed wobbles by a few km/h), then at most
 * every `repeatMs` while still over, and again (after the hold) when the limit drops.
 */
export function createSpeedWarner({ graceKmh = 3, holdMs = 2500, repeatMs = 30000 } = {}) {
  let overSince = null, lastWarn = -Infinity, warnedLimit = null, lastLimit = null;
  return {
    update(t, speedKmh, limit) {
      if (!limit || !Number.isFinite(speedKmh)) { overSince = null; lastLimit = null; return { state: 'none', warn: false }; }
      const state = speedKmh > limit ? 'over' : speedKmh > limit - 5 ? 'near' : 'ok';
      // a new limit (new road) restarts the hold, so a brief mis-match at a junction never chirps
      if (limit !== lastLimit) overSince = null;
      lastLimit = limit;
      if (speedKmh <= limit + graceKmh) { overSince = null; return { state, warn: false }; }
      overSince ??= t;
      const held = t - overSince >= holdMs;
      const warn = held && (t - lastWarn >= repeatMs || (warnedLimit != null && limit < warnedLimit));
      if (warn) { lastWarn = t; warnedLimit = limit; }
      return { state, warn };
    },
  };
}
