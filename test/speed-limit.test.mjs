// Road speed limits: tile builder, road matching, Chennai defaults and the over-limit warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSpeedLimitTracker, createSpeedWarner, decodeWay, defaultLimit, encodeWay, parseMaxspeed, tileOf, TILE_ZOOM, wayLimit,
} from '../public/js/speed-limit.js';
import { build, parseRegion, splitByTile, wayFromFeature } from '../scripts/speedlimits/build.mjs';

test('maxspeed tags: numbers, units, lists, and words', () => {
  assert.equal(parseMaxspeed('50'), 50);
  assert.equal(parseMaxspeed('50 km/h'), 50);
  assert.equal(parseMaxspeed('30 mph'), 48);
  assert.equal(parseMaxspeed('40;60'), 40);
  assert.equal(parseMaxspeed('IN:urban'), null);
  assert.equal(parseMaxspeed('none'), null);
  assert.equal(parseMaxspeed('signals'), null);
  assert.equal(parseMaxspeed('500'), null, 'not a road speed');
  assert.equal(wayLimit({ maxspeed: '60', 'maxspeed:motorcycle': '50' }), 50, 'a motorcycle limit wins');
});

test('ways round-trip through the compact encoding to ~1 m', () => {
  const pts = [[12.92741, 80.12673], [12.92801, 80.12702], [12.92855, 80.12699]];
  const w = decodeWay(encodeWay('pr', 50, pts));
  assert.equal(w.cls, 'pr');
  assert.equal(w.limit, 50);
  w.pts.forEach((p, i) => { assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-5 && Math.abs(p[1] - pts[i][1]) < 1e-5); });
  assert.equal(decodeWay(encodeWay('te', null, pts)).limit, null);
});

test('Chennai defaults: two-wheelers 50 km/h, residential 30; outside: 60 / 80 / 30', () => {
  assert.equal(defaultLimit('pr', 13.04, 80.24), 50);
  assert.equal(defaultLimit(null, 13.04, 80.24), 30, 'a minor road in the city');
  assert.equal(defaultLimit('re', 13.04, 80.24), 30);
  assert.equal(defaultLimit('pr', 12.5, 79.9), 60);
  assert.equal(defaultLimit('tr', 12.5, 79.9), 80);
  assert.equal(defaultLimit(null, 12.5, 79.9), 30);
});

// GST Road heading north-east, with a service road 12 m beside it and a side street crossing
const gst = [[12.9200, 80.1200], [12.9240, 80.1240], [12.9280, 80.1280]];
const service = gst.map(([a, o]) => [a + 0.000076, o - 0.000076]); // ~12 m north-west, same direction
const side = [[12.9230, 80.1260], [12.9250, 80.1220]]; // crossing at right angles
const tilesWith = (ways) => {
  const map = new Map();
  for (const w of ways) for (const [k, parts] of splitByTile(w.pts)) {
    if (!map.has(k)) map.set(k, []);
    for (const p of parts) map.get(k).push({ ...w, pts: p });
  }
  return (x, y) => map.get(`${x}/${y}`) ?? (Math.abs(x - tileOf(12.924, 80.124).x) < 5 ? [] : undefined);
};

test('matches the road we ride along, not the parallel service road or a crossing street', () => {
  const tiles = tilesWith([{ cls: 'tr', limit: 60, pts: gst }, { cls: 'sv', limit: 20, pts: service }, { cls: 're', limit: 30, pts: side }]);
  const tr = createSpeedLimitTracker({ tiles });
  // on GST Road (2 m off its centre line), heading 45°
  let r = tr.update({ lat: 12.92400 - 0.000013, lon: 80.12400 + 0.000013, heading: 45, speedKmh: 52 });
  assert.deepEqual(r, { limit: 60, estimated: false, cls: 'tr' });
  // crossing the side street's junction, still heading 45°: stays on GST Road
  r = tr.update({ lat: 12.92402, lon: 80.12398, heading: 45, speedKmh: 50 });
  assert.equal(r.limit, 60);
  // turned into the side street (heading ~315°)
  const tr2 = createSpeedLimitTracker({ tiles });
  r = tr2.update({ lat: 12.9240, lon: 80.1240, heading: 300, speedKmh: 25 });
  assert.equal(r.limit, 30);
});

test('no main road nearby in a covered area: a minor road (estimated); outside coverage: nothing', () => {
  const tiles = tilesWith([{ cls: 'tr', limit: 60, pts: gst }]);
  const tr = createSpeedLimitTracker({ tiles });
  assert.deepEqual(tr.update({ lat: 12.9300, lon: 80.1150, heading: 90, speedKmh: 20 }), { limit: 30, estimated: true, cls: null });
  const none = createSpeedLimitTracker({ tiles: () => undefined });
  assert.equal(none.update({ lat: 12.93, lon: 80.115 }), null);
});

test('while a nearby tile is still downloading, no guess is made', () => {
  const full = tilesWith([{ cls: 'tr', limit: 60, pts: gst }]);
  let ready = false;
  const tiles = (x, y) => (ready ? full(x, y) : x === tileOf(12.93, 80.115).x + 1 ? null : full(x, y));
  const tr = createSpeedLimitTracker({ tiles });
  assert.equal(tr.update({ lat: 12.9300, lon: 80.1150, heading: 90, speedKmh: 20 }), null);
  ready = true;
  assert.equal(tr.update({ lat: 12.9300, lon: 80.1150, heading: 90, speedKmh: 20 }).limit, 30);
});

test('a main road without a posted limit gets the Chennai default, marked estimated', () => {
  const tr = createSpeedLimitTracker({ tiles: tilesWith([{ cls: 'pr', limit: null, pts: gst }]) });
  assert.deepEqual(tr.update({ lat: 12.9240, lon: 80.1240, heading: 45, speedKmh: 40 }), { limit: 50, estimated: true, cls: 'pr' });
});

test('poor GPS keeps the last road instead of guessing', () => {
  const tr = createSpeedLimitTracker({ tiles: tilesWith([{ cls: 'tr', limit: 60, pts: gst }]) });
  tr.update({ lat: 12.9240, lon: 80.1240, heading: 45, speedKmh: 50 });
  assert.equal(tr.update({ lat: 12.9300, lon: 80.1100, accuracy: 80 }).limit, 60);
});

test('warning: red at once above the limit, chirp after 3 km/h over for 2.5 s, then every 30 s', () => {
  const w = createSpeedWarner();
  assert.deepEqual(w.update(0, 48, 50), { state: 'near', warn: false });
  assert.deepEqual(w.update(500, 40, 50), { state: 'ok', warn: false });
  assert.deepEqual(w.update(1000, 52, 50), { state: 'over', warn: false }, 'red, but within GPS wobble');
  assert.equal(w.update(2000, 55, 50).warn, false, 'over, not yet held');
  assert.equal(w.update(4600, 56, 50).warn, true);
  assert.equal(w.update(10000, 56, 50).warn, false, 'not every second');
  assert.equal(w.update(35000, 56, 50).warn, true, 'again after 30 s');
  assert.equal(w.update(36000, 45, 50).warn, false);
  assert.deepEqual(w.update(37000, 45, null), { state: 'none', warn: false }, 'no limit known');
});

test('warning: a lower limit while already fast warns straight away', () => {
  const w = createSpeedWarner();
  w.update(0, 70, 60); w.update(3000, 70, 60); // warned at 60
  w.update(4000, 70, 60);
  assert.equal(w.update(4500, 58, 50).warn, false, 'just entered: hold first');
  assert.equal(w.update(7100, 58, 50).warn, true, 'held, and the limit dropped');
});

test('builder: keeps main roads and posted limits, writes tiles and an index', async () => {
  const feat = (highway, coords, extra = {}) => JSON.stringify({ type: 'Feature', properties: { highway, ...extra }, geometry: { type: 'LineString', coordinates: coords } });
  const lines = [
    '\x1e' + feat('trunk', [[80.12, 12.92], [80.124, 12.924]], { maxspeed: '60' }),
    feat('residential', [[80.13, 12.93], [80.131, 12.931]]), // minor, no limit: dropped
    feat('residential', [[80.13, 12.93], [80.131, 12.931]], { maxspeed: '30' }),
    feat('footway', [[80.13, 12.93], [80.131, 12.931]], { maxspeed: '10' }),
    '',
  ];
  const dir = await mkdtemp(join(tmpdir(), 'sl-'));
  const index = await build(lines, dir, { regions: [parseRegion('tamil-nadu:8,76,13.6,80.4')], date: '2026-12-08' });
  assert.equal(index.ways, 2);
  assert.equal(index.withLimit, 2);
  assert.deepEqual(index.regions, [{ name: 'tamil-nadu', s: 8, w: 76, n: 13.6, e: 80.4 }]);
  const { x, y } = tileOf(12.922, 80.122);
  const tile = JSON.parse(await readFile(join(dir, String(TILE_ZOOM), String(x), `${y}.json`), 'utf8'));
  assert.equal(tile.v, 1);
  const w = decodeWay(tile.w[0]);
  assert.equal(w.cls, 'tr');
  assert.equal(w.limit, 60);
  assert.ok(JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')).attribution.includes('OpenStreetMap'));
  assert.equal(wayFromFeature({ properties: { highway: 'primary' }, geometry: { type: 'Point', coordinates: [80, 13] } }), null);
});

import { createSpeedLimitSource, tileCovered } from '../public/js/speed-limit-source.js';
import { telemetryData, telemetryLines } from '../public/js/telemetry-overlay.js';

test('tile source: null while loading, ways once in, undefined outside, retries after failure', async () => {
  const regions = [{ name: 'tn', s: 8, w: 76.2, n: 13.6, e: 80.4 }];
  const { x, y } = tileOf(13.0, 80.2, 14);
  let t = 0, fail = true;
  const calls = [];
  const fetchFn = async (u) => {
    calls.push(u);
    if (u.endsWith('index.json')) return { ok: true, json: async () => ({ v: 1, zoom: 14, regions }) };
    if (fail) throw new Error('offline');
    return { ok: true, json: async () => ({ v: 1, w: [encodeWay('pr', 60, [[13.0, 80.2], [13.001, 80.2]])] }) };
  };
  const src = createSpeedLimitSource({ fetchFn, now: () => t, retryMs: 1000 });
  assert.equal(src.tiles(x, y), null, 'index still loading');
  await src.ready();
  assert.equal(tileCovered(x, y, regions), true);
  const far = tileOf(28.6, 77.2, 14);
  assert.equal(src.tiles(far.x, far.y), undefined, 'Delhi is not covered');
  assert.equal(src.tiles(x, y), null);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(src.tiles(x, y), null, 'failed: waits before retrying');
  t = 2000; fail = false;
  src.tiles(x, y);
  await new Promise((r) => setTimeout(r, 0));
  const ways = src.tiles(x, y);
  assert.equal(ways.length, 1); assert.equal(ways[0].limit, 60);
  assert.equal(calls.filter((u) => u.includes('/14/')).length, 2);
});

test('dashcam panel: limit, red when over, mph rounding', () => {
  const fix = { lat: 13, lon: 80.2, accuracy: 3 };
  const over = telemetryData({ t: 0, speedKmh: 72, fix, limitKmh: 60, speedState: 'over' });
  assert.equal(over.limit, '60'); assert.equal(over.state, 'over');
  assert.match(telemetryLines(over)[0], /72 km\/h {2}· {2}limit 60$/);
  const ok = telemetryData({ t: 0, speedKmh: 40, fix, limitKmh: 50, limitEstimated: true, speedState: 'ok' });
  assert.equal(ok.state, 'ok'); assert.match(telemetryLines(ok)[0], /limit 50\*$/);
  assert.equal(telemetryData({ t: 0, speedKmh: 40, fix, imperial: true, limitKmh: 50 }).limit, '30');
  assert.equal(telemetryData({ t: 0, speedKmh: 40, fix }).state, 'none');
});
