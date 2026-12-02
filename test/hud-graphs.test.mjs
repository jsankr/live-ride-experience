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
