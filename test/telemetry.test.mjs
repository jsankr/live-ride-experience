import { test } from 'node:test';
import assert from 'node:assert/strict';
import { telemetryData, telemetryLines, panelSize, createTelemetryLayer } from '../public/js/telemetry-overlay.js';
import { burnSize, BURN_MAX_SHORT } from '../public/js/dashcam.js';
import { planShareParts, logFileName, PART_MAX_FILES } from '../public/js/share-pack.js';

const t = new Date(2026, 11, 7, 8, 57, 34).getTime();
const fix = { lat: 12.736507, lon: 80.007377, accuracy: 2.4, heading: 47, alt: 31.6 };

test('the stamp shows date, time, speed, GPS, heading and altitude', () => {
  const td = telemetryData({ t, speedKmh: 46.4, fix, fresh: true });
  assert.equal(td.date, '07 DEC 2026'); assert.equal(td.time, '08:57:34');
  assert.equal(td.speed, '46'); assert.equal(td.unit, 'km/h');
  assert.equal(td.lat, '12.73651°N'); assert.equal(td.lon, '80.00738°E');
  assert.equal(td.heading, 'NE 47°'); assert.equal(td.alt, '32 m'); assert.equal(td.acc, '±2 m');
  assert.deepEqual(telemetryLines(td), ['2026-12-07 08:57:34  ·  46 km/h', '12.73651°N, 80.00738°E (±2 m)  ·  NE 47°  ·  alt 32 m  ·  RideLens']);
});
test('no GPS fix: the stamp says so instead of showing an old position', () => {
  const td = telemetryData({ t, speedKmh: null, fix, fresh: false });
  assert.equal(td.gps, false); assert.equal(td.lat, null); assert.equal(td.speed, '—');
  assert.match(telemetryLines(td)[1], /^GPS —/);
  const mph = telemetryData({ t, speedKmh: 100, imperial: true, fix, fresh: true });
  assert.equal(mph.speed, '62'); assert.equal(mph.unit, 'mph'); assert.equal(mph.alt, '104 ft');
  assert.equal(telemetryData({ t, speedKmh: 1, fix, fresh: true }).heading, null, 'heading is noise when standing still');
});
test('the panel fits a portrait and a landscape frame', () => {
  for (const [W, H] of [[1080, 1920], [1920, 1080], [720, 1280]]) {
    const { w, h } = panelSize(Math.min(W, H));
    assert.ok(w + 0.07 * Math.min(W, H) <= W && h < H * 0.25, `${W}x${H}`);
  }
});
test('the layer redraws only when the text changes', () => {
  let draws = 0;
  const ctx = new Proxy({}, { get: (_, k) => (k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : k === 'clearRect' ? () => { draws++; } : () => {}), set: () => true });
  const layer = createTelemetryLayer(1920, 1080, (w, h) => ({ width: w, height: h, getContext: () => ctx }));
  const td = telemetryData({ t, speedKmh: 40, fix, fresh: true });
  assert.equal(layer.update(td), true); assert.equal(layer.update({ ...td }), false); assert.equal(draws, 1);
  assert.equal(layer.update(telemetryData({ t: t + 1000, speedKmh: 40, fix, fresh: true })), true);
});
test('a stamped recording is at most 1080p and never upscaled', () => {
  assert.deepEqual(burnSize(2160, 3840, 2160), [1080, 1920]);
  assert.deepEqual(burnSize(1080, 1920, 720), [720, 1280]);
  assert.deepEqual(burnSize(720, 1280, 1080), [720, 1280]);
  assert.equal(BURN_MAX_SHORT, 1080);
});

// 7 Dec: 38 clips (4.2 GB) + the log as one share: nothing happened
test('the analysis pack is split into parts a share sheet accepts', () => {
  const items = [{ name: 'log', size: 3e6 }, ...Array.from({ length: 38 }, (_, i) => ({ name: `c${i}`, size: 111e6 }))];
  const parts = planShareParts(items);
  assert.ok(parts.every((p) => p.items.length <= PART_MAX_FILES && (p.bytes <= 400e6 || p.items.length === 1)));
  assert.equal(parts.flatMap((p) => p.items).length, 39);
  assert.equal(parts[0].items[0].name, 'log', 'the detector log comes first');
  const small = planShareParts([{ name: 'log', size: 1e6 }, ...Array.from({ length: 12 }, (_, i) => ({ name: `s${i}`, size: 1e6 }))]);
  assert.deepEqual(small.map((p) => p.items.length), [10, 3], 'at most 10 files per share');
  assert.equal(planShareParts([{ name: 'big', size: 900e6 }]).length, 1, 'a file larger than the limit still gets a part');
});
test('the log is shared as .txt where JSON files cannot be shared (Chrome)', () => {
  assert.equal(logFileName('RideLens_analysis_x', true), 'RideLens_analysis_x.json');
  assert.equal(logFileName('RideLens_analysis_x', false), 'RideLens_analysis_x.json.txt');
});
