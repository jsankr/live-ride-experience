// 7 Dec 2026 08:57, a car park at 17 km/h: a row of parked cars seen from their rear corners
// was flagged as a wrong-side car "closing at 60 km/h". 1 Dec 19:30: a car beside the road at
// night, its red tail lamp in the photo, flagged the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWrongSideTracker, REAL_WIDTH_M, REAL_HEIGHT_M, isLampRed, tailLightScore, looksLikeRear, looksLikeRearCorner } from '../public/js/wrongside-watch.js';

const W = 640, H = 480, FOV = 60;
const tanHalf = Math.tan((FOV * Math.PI) / 360);
const F = W / (2 * tanHalf);
// a car of real width wM at distance d and lateral offset (m), tyres on the road
function car(d, lateral, { wM = REAL_WIDTH_M.car, hM = REAL_HEIGHT_M.car, rear = false } = {}) {
  const w = (wM / d) * F, h = (hM / d) * F, cx = (0.5 + lateral / (2 * d * tanHalf)) * W;
  const bottom = H * 0.45 + (1.1 / d) * F;
  return { class: 'car', score: 0.8, rear, bbox: [cx - w / 2, bottom - h, w, h] };
}
function drive({ own, closingKmh, start, make, dt = 0.25, stop = 4 }) {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  for (let t = 0, i = 0, d = start; d > stop && t < 30; t += dt, i++, d = start - (closingKmh / 3.6) * t) alerts.push(...tr.update(t * 1000, make(d, i), W, H, own));
  return { alerts, tr };
}
const img = (paint) => { const w = 40, h = 30, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = paint(x / w, y / h); data.set([r, g, b, 255], (y * w + x) * 4); }
  return { data, width: w, height: h }; };

test('lamp red is told from orange and copper paint', () => {
  assert.ok(isLampRed(200, 30, 40), 'deep red lamp');
  assert.ok(isLampRed(225, 120, 130), 'tail lamp in daylight (pinkish)');
  assert.ok(!isLampRed(176, 98, 52), 'copper SUV body');
  assert.ok(!isLampRed(230, 140, 40), 'orange paint / amber indicator');
  assert.ok(!isLampRed(80, 30, 30), 'too dark to be a lamp');
});

test('a copper car from its rear corner: one tail lamp at its edge = rear', () => {
  const copper = [176, 98, 52];
  const corner = img((fx, fy) => (fy > 0.35 && fy < 0.5 && fx > 0.72 && fx < 0.9 ? [205, 35, 45] : copper));
  const s = tailLightScore(corner);
  assert.ok(looksLikeRearCorner(s), JSON.stringify(s));
  assert.ok(!looksLikeRearCorner(tailLightScore(img(() => copper))), 'plain copper is not a rear');
  const front = img((fx, fy) => (fy > 0.35 && fy < 0.5 && (fx < 0.12 || fx > 0.88) ? [250, 245, 225] : fx < 0.2 && fy > 0.5 && fy < 0.55 ? [235, 150, 40] : [120, 120, 125]));
  assert.ok(!looksLikeRear(tailLightScore(front)) && !looksLikeRearCorner(tailLightScore(front)), 'front: white lamps and amber indicators');
  assert.ok(!looksLikeRearCorner(tailLightScore(img(() => [150, 25, 35]))), 'a maroon car is red all over: not decided by lamps');
});

test('7 Dec car park: a row of parked cars is not flagged even when the numbers say oncoming', () => {
  // the boxes grew as if closing at 60 km/h while we rode at 17 (what the ride measured)
  const row = (d) => [-4.1, -2.3, -0.5, 1.3].map((lat) => car(d, lat));
  const parked = drive({ own: 17, closingKmh: 60, start: 28, make: row });
  assert.equal(parked.alerts.length, 0, JSON.stringify(parked.alerts[0]));
  assert.ok(parked.tr.tracks.some((t) => t.decision?.reason === 'in a row of parked vehicles'));
  // the same car on its own, with the same numbers, is still flagged: the row decided it
  assert.equal(drive({ own: 17, closingKmh: 60, start: 28, make: (d) => [car(d, -0.5)] }).alerts.length, 1);
});

test('two cars side by side coming at us are not mistaken for a parked row', () => {
  // only one neighbour: not a row
  const a = drive({ own: 30, closingKmh: 60, start: 30, make: (d) => [car(d, -0.4), car(d, -2.3)] });
  assert.ok(a.alerts.length >= 1);
});

test('a car standing across the road (its whole flank in view) is not flagged', () => {
  const across = drive({ own: 25, closingKmh: 55, start: 28, make: (d) => [car(d, -0.8, { wM: 4.3 })] });
  assert.equal(across.alerts.length, 0);
  assert.ok(across.tr.tracks.some((t) => /across the road/.test(t.decision?.reason ?? '')));
  assert.equal(drive({ own: 25, closingKmh: 55, start: 28, make: (d) => [car(d, -0.8)] }).alerts.length, 1, 'the same car facing us is');
});

test('1 Dec night: tail lamps in two sightings veto a long track', () => {
  const a = drive({ own: 46, closingKmh: 83, start: 30, make: (d, i) => [car(d, -1.0, { rear: i === 3 || i === 7 })] });
  assert.equal(a.alerts.length, 0);
});

// ---- frame time: a busy phone shows the camera late and in bursts ----
import { frameStamp } from '../public/js/wrongside-watch.js';
test('frame time: the capture time of the frame, or nothing when callbacks stalled', () => {
  assert.deepEqual(frameStamp({ at: 1000, captureTime: 940, presentationTime: 990, presentedFrames: 31 }, 1050), { perfMs: 940, n: 31 });
  assert.deepEqual(frameStamp({ at: 1000, presentationTime: 990, presentedFrames: 31 }, 1050), { perfMs: 990, n: 31 }, 'no capture time: when shown');
  assert.equal(frameStamp({ at: 1000, presentationTime: 990 }, 2500), null, 'over a second old: use the clock');
  assert.equal(frameStamp(null, 1000), null);
});

test('a lagging camera makes a parked car seem to close faster than we ride, unless stamped by frame time', () => {
  // We ride at 17 km/h toward a parked car. The phone is overloaded: the picture runs ~1 s
  // late, then catches up. Checks every 0.25 s. Stamped by the clock, the catch-up adds
  // distance in no time; stamped by the frame, it closes at exactly our speed.
  const own = 17, v = own / 3.6, start = 14;
  const closing = (useFrameTime) => {
    const tr = createWrongSideTracker({ fovDeg: FOV });
    for (let w = 0; w < 6; w += 0.25) {
      const lag = Math.max(0, 1 - w * 0.6), taken = w - lag, d = start - v * taken;
      if (d < 4) break;
      tr.update((useFrameTime ? taken : w) * 1000, [car(d, -0.5)], W, H, own);
    }
    return tr.tracks[0].decision.closingKmh;
  };
  assert.ok(closing(false) >= own * 1.4, `by the clock: ${closing(false)} km/h`);
  assert.ok(Math.abs(closing(true) - own) <= 1, `by the frame: ${closing(true)} km/h`);
});
