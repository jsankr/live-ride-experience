// Builds the offline speed-limit tiles from OpenStreetMap roads.
//
//   osmium tags-filter region.osm.pbf w/highway=motorway,...,tertiary_link w/maxspeed w/maxspeed:motorcycle -o roads.osm.pbf
//   osmium export roads.osm.pbf -f geojsonseq -o roads.geojsonseq --geometry-types=linestring
//   node scripts/speedlimits/build.mjs roads.geojsonseq out/speedlimits [--region "name:s,w,n,e"]...
//
// Writes out/<z>/<x>/<y>.json for every tile with roads, and out/index.json (build date, covered
// regions, attribution). Run monthly by .github/workflows/speedlimits.yml. See public/js/speed-limit.js.
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ATTRIBUTION, MINOR_CLASSES, ROAD_CLASSES, TILE_ZOOM, encodeWay, tileOf, wayLimit } from '../../public/js/speed-limit.js';

/** The kept way for a GeoJSON feature, or null. */
export function wayFromFeature(f) {
  const p = f?.properties ?? {}, g = f?.geometry;
  if (!g || g.type !== 'LineString' || g.coordinates.length < 2) return null;
  const limit = wayLimit(p);
  const cls = ROAD_CLASSES[p.highway] ?? (limit != null ? MINOR_CLASSES[p.highway] : undefined);
  if (!cls) return null;
  return { cls, limit, pts: g.coordinates.map(([lon, lat]) => [lat, lon]) };
}

/** Splits a way into runs of points per tile. Each segment goes to the tile of each of its ends,
 * so a segment crossing a tile edge is found from either side; consecutive segments in the same
 * tile become one run. (A segment longer than a tile skips the tiles between its ends; the
 * matcher also reads the 8 neighbouring tiles, which covers that.) */
export function splitByTile(pts, z = TILE_ZOOM) {
  const out = new Map();
  const key = ([la, lo]) => { const { x, y } = tileOf(la, lo, z); return `${x}/${y}`; };
  for (let i = 1; i < pts.length; i++) {
    for (const k of new Set([key(pts[i - 1]), key(pts[i])])) {
      let parts = out.get(k);
      if (!parts) out.set(k, (parts = []));
      const run = parts[parts.length - 1];
      if (run && run.last === i - 1) { run.pts.push(pts[i]); run.last = i; }
      else parts.push({ pts: [pts[i - 1], pts[i]], last: i });
    }
  }
  return new Map([...out].map(([k, parts]) => [k, parts.map((r) => r.pts)]));
}

export async function build(lines, outDir, { regions = [], date = new Date().toISOString().slice(0, 10) } = {}) {
  const tiles = new Map();
  let ways = 0, withLimit = 0;
  for await (const line of lines) {
    const s = line.replace(/^\x1e/, '').trim();
    if (!s) continue;
    const w = wayFromFeature(JSON.parse(s));
    if (!w) continue;
    ways++;
    if (w.limit) withLimit++;
    for (const [k, parts] of splitByTile(w.pts)) {
      let t = tiles.get(k);
      if (!t) tiles.set(k, (t = []));
      for (const part of parts) t.push(encodeWay(w.cls, w.limit, part));
    }
  }
  for (const [k, w] of tiles) {
    const [x, y] = k.split('/');
    await mkdir(join(outDir, String(TILE_ZOOM), x), { recursive: true });
    await writeFile(join(outDir, String(TILE_ZOOM), x, `${y}.json`), JSON.stringify({ v: 1, w }));
  }
  const index = { v: 1, zoom: TILE_ZOOM, built: date, attribution: ATTRIBUTION, regions, tiles: tiles.size, ways, withLimit };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'index.json'), JSON.stringify(index, null, 1));
  return index;
}

/** "name:s,w,n,e" -> { name, s, w, n, e } */
export function parseRegion(arg) {
  const [name, box] = arg.split(':');
  const [s, w, n, e] = box.split(',').map(Number);
  if (![s, w, n, e].every(Number.isFinite)) throw new Error(`bad region ${arg}`);
  return { name, s, w, n, e };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [input, outDir, ...rest] = process.argv.slice(2);
  const regions = [];
  for (let i = 0; i < rest.length; i++) if (rest[i] === '--region') regions.push(parseRegion(rest[++i]));
  const index = await build(createInterface({ input: createReadStream(input) }), outDir, { regions });
  console.log(JSON.stringify(index));
}
