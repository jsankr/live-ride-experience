// The wrong-side watcher on a real handlebar in real traffic: the camera sways and nods, the
// detector's score flickers, nearer vehicles hide farther ones (see wrongside-crowd.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWrongSideTracker, watchLogEntry, REAL_WIDTH_M, REAL_HEIGHT_M } from '../public/js/wrongside-watch.js';
import { createCameraMotion } from '../public/js/camera-motion.js';
import { crowdSurvey, OLD, NEW } from './wrongside-crowd.mjs';

test('camera motion: turn about the vertical and nod across the picture, however the phone is mounted', () => {
  const run = (acc, gyro) => { const m = createCameraMotion(); for (let i = 0; i <= 100; i++) m.pushImu(i * 10, acc, gyro); return m.angles(); };
  // portrait, upright: gravity along y
  let a = run({ x: 0, y: 9.8, z: 0 }, { x: 0, y: 10, z: 0 });
  assert.ok(Math.abs(Math.abs(a.yawDeg) - 10) < 0.3 && Math.abs(a.pitchDeg) < 0.1, JSON.stringify(a));
  a = run({ x: 0, y: 9.8, z: 0 }, { x: 10, y: 0, z: 0 });
  assert.ok(Math.abs(Math.abs(a.pitchDeg) - 10) < 0.3 && Math.abs(a.yawDeg) < 0.1, JSON.stringify(a));
  // landscape: gravity along x, so the turn is about x and the nod about y
  a = run({ x: 9.8, y: 0, z: 0 }, { x: 10, y: 0, z: 0 });
  assert.ok(Math.abs(Math.abs(a.yawDeg) - 10) < 0.3 && Math.abs(a.pitchDeg) < 0.1, JSON.stringify(a));
  a = run({ x: 9.8, y: 0, z: 0 }, { x: 0, y: 10, z: 0 });
  assert.ok(Math.abs(Math.abs(a.pitchDeg) - 10) < 0.3, JSON.stringify(a));
  assert.deepEqual(createCameraMotion().angles(), {}, 'nothing until the gyro reports');
});

test('a low-score box continues a track but never starts one', () => {
  const W = 640, H = 480, F = W / (2 * Math.tan(Math.PI / 6));
  const box = (d, score) => {
    const w = (REAL_WIDTH_M.car / d) * F, h = (REAL_HEIGHT_M.car / d) * F, cx = W / 2 - (1 / d) * F;
    return { class: 'car', score, bbox: [cx - w / 2, H * 0.45 + (1.1 / d) * F - h, w, h] };
  };
  const tr = createWrongSideTracker({ fovDeg: 60 });
  tr.update(0, [box(40, 0.2)], W, H, 30);
  assert.equal(tr.tracks.length, 0, 'weak box alone');
  tr.update(300, [box(38, 0.7)], W, H, 30);
  tr.update(600, [box(36, 0.2)], W, H, 30);
  tr.update(900, [box(34, 0.7)], W, H, 30);
  assert.equal(tr.tracks.length, 1);
  assert.equal(tr.tracks[0].obs.length, 3);
  assert.equal(tr.tracks[0].obs.filter((o) => o.low).length, 1);
  const old = createWrongSideTracker({ fovDeg: 60, lowScore: null });
  for (const [t, d, s] of [[0, 38, 0.7], [300, 36, 0.2], [600, 34, 0.7]]) old.update(t, [box(d, s)], W, H, 30);
  assert.equal(old.tracks[0].obs.length, 2, 'without the second stage the weak sighting is lost');
});

test('the detector log keeps the gyro angles for the replay', () => {
  const e = watchLogEntry({ tMs: 1, ownKmh: 30, inferMs: 80, fovDeg: 48, fw: 416, fh: 740, regions: [[0, 0, 416, 740]], preds: [], tracks: [], motion: { yawDeg: 1.234, pitchDeg: -0.5 } });
  assert.equal(e.yaw, 1.23); assert.equal(e.pit, -0.5);
  assert.equal(watchLogEntry({ tMs: 1, ownKmh: 30, inferMs: 80, fovDeg: 48, fw: 416, fh: 740, regions: [], preds: [], tracks: [] }).yaw, undefined);
});

// 1.5° of handlebar sway, ±1° of nod over the road, four other vehicles at a time: the old
// tracker lost almost every wrong-side rider (as on the 3 Dec ride: nothing in 1951 vehicles)
test('dense traffic on a swaying, nodding mount: gyro compensation and low-score matching catch wrong-siders', () => {
  const opts = { sway: 1.5, pitch: 1, traffic: 4 };
  const old = crowdSurvey(OLD, opts), now = crowdSurvey(NEW, opts);
  assert.ok(old.caught <= 3, `old tracker caught ${old.caught}/${old.total}`);
  assert.ok(now.caught >= 12, `caught ${now.caught}/${now.total}: ${now.misses.join(', ')}`);
  assert.ok(now.falseAlerts <= old.falseAlerts, `false alerts ${now.falseAlerts} (old ${old.falseAlerts}) in ${Math.round(now.minutes)} min`);
  // the gyro's sign is learned from the picture: a phone reporting it the other way round works the same
  const flipped = crowdSurvey({ ...NEW, flip: true }, opts);
  assert.equal(flipped.caught, now.caught);
});

test('a steady mount on a clear road: no worse than before', () => {
  const opts = { sway: 0, pitch: 0, traffic: 4 };
  const old = crowdSurvey(OLD, opts), now = crowdSurvey(NEW, opts);
  assert.ok(now.caught >= old.caught, `caught ${now.caught} vs ${old.caught}`);
  assert.ok(now.falseAlerts <= old.falseAlerts + 1, `false alerts ${now.falseAlerts} vs ${old.falseAlerts}`);
});
