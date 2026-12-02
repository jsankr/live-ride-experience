import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHudTrace, roadWord } from '../public/js/hud-graphs.js';

test('HUD trace: 30 s at 5 Hz, the jolt peak between ticks, lean maxima (same as the app)', () => {
  const h = createHudTrace();
  for (let i = 0; i < 200; i++) {
    h.noteVert(i === 150 ? -6 : 0.4); h.noteVert(0.2);
    h.add(i * 200, i === 100 ? -42 : i === 120 ? 35 : 5);
  }
  assert.equal(h.samples.length, 151);
  assert.equal(h.samples.find((s) => s.t === 150 * 200).jolt, 6);
  assert.equal(h.maxLeanL, -42); assert.equal(h.maxLeanR, 35);
  assert.equal(h.last(10000).length, 51);
  assert.equal(h.roughness(30000), 0.4);
  assert.equal(roadWord(0.4), 'smooth'); assert.equal(roadWord(6), 'very rough');
  h.clear(); assert.equal(h.samples.length, 0);
});

import { HUD_LAYOUTS, hudParts, nextHudLayout, applyHudLayout, HUD_LAYOUT_NAMES } from '../public/js/hud-layout.js';
test('HUD layouts: same table as the app; alerts always show; the pill cycles', () => {
  for (const l of HUD_LAYOUTS) { assert.equal(hudParts(l).alerts, true, l); assert.ok(HUD_LAYOUT_NAMES[l]); }
  const map = hudParts('map');
  assert.deepEqual([map.bigMap, map.turn, map.weather, map.traffic], [true, true, true, true]);
  assert.deepEqual([map.speed, map.graphs, map.stats, map.eta, map.miniMap], [false, false, false, false, false]);
  assert.deepEqual([hudParts('minimal').speed, hudParts('minimal').turn, hudParts('minimal').weather], [true, true, false]);
  assert.deepEqual([hudParts('simple').graphs, hudParts('simple').stats, hudParts('simple').eta], [false, false, true]);
  assert.equal(hudParts('bogus').graphs, true, 'unknown = full');
  let l = 'full'; const seen = []; for (let i = 0; i < 4; i++) seen.push(l = nextHudLayout(l));
  assert.deepEqual(seen, ['simple', 'minimal', 'map', 'full']);
  const el = { dataset: {} };
  applyHudLayout(el, 'map'); assert.equal(el.dataset.hudLayout, 'map');
  applyHudLayout(el, 'nonsense'); assert.equal(el.dataset.hudLayout, 'full');
});
