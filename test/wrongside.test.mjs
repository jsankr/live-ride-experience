import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWrongSideTracker, REAL_WIDTH_M, REAL_HEIGHT_M, watchRegion, nextInterval, tailLightScore, looksLikeRear, mergeRiders } from '../public/js/wrongside-watch.js';

// Synthetic camera geometry: build the box a vehicle of known width would make at a
// given distance and lateral offset, then check the tracker's decision.
const W = 640, H = 480, FOV = 60;
const tanHalf = Math.tan((FOV * Math.PI) / 360);
const F = W / (2 * tanHalf); // focal length in px
// sideM: length of vehicle side visible (a car we pass on the left shows its flank too)
function box(cls, d, lateral, { sideM = 0, score = 0.8 } = {}) {
  const front = (REAL_WIDTH_M[cls] / d) * F;
  const cx = (0.5 + lateral / (2 * d * tanHalf)) * W;
  // flank of length sideM at lateral offset: projects from x/d to x/(d+sideM)
  const flank = sideM ? Math.abs(lateral) * F * (1 / d - 1 / (d + sideM)) : 0;
  const w = front + flank, h = (REAL_HEIGHT_M[cls] / d) * F;
  const bottom = H * 0.45 + (1.1 / d) * F;
  const x = lateral < 0 ? cx - front / 2 : cx - front / 2 - flank; // flank sits on the side nearer the centre
  return { class: cls, score, bbox: [x, bottom - h, w, h] };
}
// own: rider speed km/h; other: other vehicle's speed TOWARD us (negative = moving away)
function run({ cls = 'car', own, other, lateral, keep = 'left', ownKnown = true, start = 60 }) {
  const tr = createWrongSideTracker({ fovDeg: FOV, keep });
  const closing = (own + other) / 3.6;
  const alerts = [];
  for (let t = 0, d = start; d > 4 && t < 20; t += 0.35, d = start - closing * t) {
    alerts.push(...tr.update(t * 1000, [box(cls, d, lateral)], W, H, ownKnown ? own : null));
  }
  return alerts;
}

test('flags a car coming at us in our own lane (keep-left)', () => {
  const a = run({ own: 30, other: 30, lateral: 0 });
  assert.equal(a.length, 1);
  assert.equal(a[0].type, 'Car');
  assert.ok(Math.abs(a[0].closingKmh - 60) <= 6, `closing ${a[0].closingKmh}`);
  assert.ok(Math.abs(a[0].oncomingKmh - 30) <= 6, `oncoming ${a[0].oncomingKmh}`);
  assert.ok(a[0].distanceM <= 30);
});

test('ignores normal oncoming traffic in the opposite lane', () => {
  assert.equal(run({ own: 30, other: 30, lateral: 3.5 }).length, 0);
});

test('ignores slower same-direction traffic we are catching up to', () => {
  assert.equal(run({ own: 40, other: -25, lateral: 0 }).length, 0);
});

test('ignores parked vehicles in our lane', () => {
  assert.equal(run({ own: 30, other: 0, lateral: 0 }).length, 0);
});

test('works for a two-wheeler, also while we wait at a signal', () => {
  const a = run({ cls: 'motorcycle', own: 0, other: 25, lateral: -0.5 });
  assert.equal(a.length, 1);
  assert.equal(a[0].type, 'Two-wheeler');
  assert.equal(a[0].direction, 'estimated toward you');
  assert.equal(run({ cls: 'motorcycle', own: 0, other: 8, lateral: 0 }).length, 0, 'walking pace is not flagged');
});

test('without GPS speed nothing is flagged: oncoming and slower traffic look alike', () => {
  assert.equal(run({ own: 30, other: 30, lateral: 0, ownKnown: false }).length, 0);
});

test('a same-direction vehicle we overtake is not flagged even with ±20 % distance error', () => {
  // scale error makes closing speed look 20 % higher than it is
  const tr = createWrongSideTracker({ fovDeg: FOV * 0.85 });
  const alerts = [];
  for (let t = 0, d = 50; d > 4; t += 0.35, d = 50 - ((60 - 25) / 3.6) * t) alerts.push(...tr.update(t * 1000, [box('car', d, -0.5)], W, H, 60));
  assert.equal(alerts.length, 0);
});

test('jittery detections (no steady approach) are not flagged', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  const ds = [22, 14, 25, 12, 20, 11, 19, 13];
  ds.forEach((d, i) => alerts.push(...tr.update(i * 350, [box('car', d, 0)], W, H, 30)));
  assert.equal(alerts.length, 0);
});

test('a box cut off by the picture edge is not used for distance', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  for (let t = 0, d = 40; d > 4; t += 0.35, d = 40 - (60 / 3.6) * t) {
    const b = box('car', d, 0); b.bbox[0] = 0; // always touching the left edge
    alerts.push(...tr.update(t * 1000, [b], W, H, 30));
  }
  assert.equal(alerts.length, 0);
});

test('mirrors lanes for keep-right countries', () => {
  assert.equal(run({ own: 30, other: 30, lateral: 0, keep: 'right' }).length, 1);
  assert.equal(run({ own: 30, other: 30, lateral: -3.5, keep: 'right' }).length, 0);
  // keep-right: +3.5 m is beyond our kerb-side lane edge, still not the oncoming side → wrong side
  assert.equal(run({ own: 30, other: 30, lateral: 3.5, keep: 'right' }).length, 1);
});

test('fires once per vehicle', () => {
  assert.equal(run({ own: 20, other: 40, lateral: 0.2, start: 80 }).length, 1);
});

test('keeps tracking a fast-approaching vehicle at a low check rate (2/s)', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  const closing = 58 / 3.6;
  for (let t = 0, d = 50; d > 3; t += 0.5, d = 50 - closing * t) {
    alerts.push(...tr.update(t * 1000, [box('car', d, -0.3)], W, H, 20));
  }
  assert.equal(alerts.length, 1, 'one alert for one approaching car');
});

test('keep-left India: only vehicles coming at us on our left (or dead ahead) count', () => {
  assert.equal(run({ own: 30, other: 30, lateral: -1.5 }).length, 1, 'on our left, near the kerb');
  assert.equal(run({ own: 30, other: 30, lateral: 0.1 }).length, 1, 'dead ahead');
  assert.equal(run({ own: 30, other: 30, lateral: 0.8 }).length, 0, 'slightly to our right is not flagged');
  assert.equal(run({ own: 30, other: 30, lateral: 3.5 }).length, 0, 'normal oncoming lane');
});

test('watches only the rider-side part of the picture', () => {
  const [x, y, w, h] = watchRegion('left', 1920, 1080);
  assert.equal(x, 0); assert.ok(w < 1920 * 0.65 && w > 1920 * 0.55); assert.ok(y > 0 && h < 1080);
  assert.equal(watchRegion('right', 1920, 1080)[0], 1920 - w);
});

test('checks slow down when stopped or idle, speed up when a vehicle is near, back off when the phone is slow', () => {
  assert.equal(nextInterval({ ownSpeedKmh: 0, active: false }), 1200);
  assert.equal(nextInterval({ ownSpeedKmh: 30, active: false }), 250);
  assert.equal(nextInterval({ ownSpeedKmh: 30, active: true }), 150);
  assert.equal(nextInterval({ ownSpeedKmh: 30, active: true, lastInferMs: 400 }), 800);
  assert.equal(nextInterval({ ownSpeedKmh: 30, active: true, lastInferMs: 2000 }), 2000);
});

// ---- regressions from the 27 Nov 2026 ride: 15 alerts, all slower traffic we overtook on
// the left (tail lamps visible), while real wrong-side riders on the left were missed ----

// step a scene through the tracker at a fixed check rate; make(d, i) returns detections
function drive({ own, closingKmh, start, dt = 0.25, make, stop = 4, tracker = createWrongSideTracker({ fovDeg: FOV }) }) {
  const alerts = [];
  for (let t = 0, i = 0, d = start; d > stop && t < 30; t += dt, i++, d = start - (closingKmh / 3.6) * t) {
    alerts.push(...tracker.update(t * 1000, make(d, i), W, H, own));
  }
  return alerts;
}

test('overtaking a slower car on our left, its flank in view, is not flagged', () => {
  for (const [own, other] of [[68, 45], [62, 40], [40, 20], [57, 30]]) {
    const a = drive({ own, closingKmh: own - other, start: 30, make: (d) => [box('car', d, -2.2, { sideM: 4 })] });
    assert.equal(a.length, 0, `own ${own}, car ${other}: ${JSON.stringify(a[0])}`);
  }
});

test('a car showing tail lamps is never flagged, even if the numbers say oncoming', () => {
  const a = drive({ own: 30, closingKmh: 60, start: 40, make: (d) => [{ ...box('car', d, -0.5), rear: true }] });
  assert.equal(a.length, 0);
  const b = drive({ own: 30, closingKmh: 60, start: 40, make: (d) => [{ ...box('car', d, -0.5), rear: false }] });
  assert.equal(b.length, 1, 'same car seen from the front is flagged');
});

test('wrong-side rider flickering between person and motorcycle is still one track and flagged', () => {
  const a = drive({ own: 40, closingKmh: 40 + 25, start: 32, make: (d, i) => {
    const bike = box('motorcycle', d, -1.8, { score: 0.38 });
    if (i % 3 === 1) return [{ ...bike, class: 'person', bbox: [bike.bbox[0] + bike.bbox[2] * 0.15, bike.bbox[1], bike.bbox[2] * 0.67, bike.bbox[3] * 0.7] }];
    if (i % 3 === 2) return [bike, { class: 'person', score: 0.6, bbox: [bike.bbox[0] + 2, bike.bbox[1] - 10, bike.bbox[2] * 0.7, bike.bbox[3] * 0.6] }];
    return [bike];
  } });
  assert.equal(a.length, 1);
  assert.equal(a[0].type, 'Two-wheeler');
});

test('a low-confidence two-wheeler can qualify with a long enough track', () => {
  const a = drive({ own: 50, closingKmh: 50 + 25, start: 42, make: (d) => [box('motorcycle', d, -1.5, { score: 0.32 })] });
  assert.equal(a.length, 1);
});

test('a pedestrian walking toward us on the left is not flagged', () => {
  const p = (d) => ({ class: 'person', score: 0.8, bbox: (({ bbox }) => bbox)(box('person', d, -2)) });
  assert.equal(drive({ own: 30, closingKmh: 35, start: 30, make: (d) => [p(d)] }).length, 0);
  assert.equal(drive({ own: 0, closingKmh: 6, start: 20, dt: 0.5, make: (d) => [p(d)] }).length, 0);
});

test('a far car appearing inside a near car\'s old box is not chained into one fast track', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  // near car steady at 8 m (moving with us), then gone; a far car shows up at the same spot
  for (let i = 0; i < 4; i++) alerts.push(...tr.update(i * 250, [box('car', 8, -0.3)], W, H, 40));
  for (let i = 4; i < 10; i++) alerts.push(...tr.update(i * 250, [box('car', 25 - (i - 4) * 0.5, -0.3)], W, H, 40));
  assert.equal(alerts.length, 0);
});

test('a wrong-side auto (labelled truck) coming at us is flagged; one we overtake is not', () => {
  assert.equal(drive({ own: 35, closingKmh: 35 + 25, start: 30, make: (d) => [box('truck', d, -1.2)] }).length, 1);
  assert.equal(drive({ own: 38, closingKmh: 38 - 20, start: 30, make: (d) => [box('truck', d, -1.5, { sideM: 2.6 })] }).length, 0);
});

test('rider evidence leaves the vehicle dimensions unchanged', () => {
  const m = mergeRiders([{ class: 'motorcycle', score: 0.4, bbox: [100, 200, 40, 60] }, { class: 'person', score: 0.7, bbox: [105, 150, 30, 90] }]);
  assert.equal(m.length, 1); assert.equal(m[0].class, 'motorcycle'); assert.deepEqual(m[0].bbox, [100, 200, 40, 60]); assert.equal(m[0].withRider, true);
});

test('tail-lamp check: red on both sides = rear; red all over = not rear', () => {
  const img = (paint) => { const w = 40, h = 30, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = paint(x / w, y / h); data.set([r, g, b, 255], (y * w + x) * 4); }
    return { data, width: w, height: h }; };
  const rear = img((fx, fy) => (fy > 0.35 && fy < 0.55 && (fx < 0.15 || fx > 0.85) ? [200, 30, 40] : [230, 230, 230]));
  assert.ok(looksLikeRear(tailLightScore(rear)));
  const redBus = img(() => [190, 30, 35]);
  assert.ok(!looksLikeRear(tailLightScore(redBus)));
  const front = img((fx, fy) => (fy > 0.35 && fy < 0.55 && (fx < 0.15 || fx > 0.85) ? [250, 245, 220] : [120, 120, 125]));
  assert.ok(!looksLikeRear(tailLightScore(front)));
});

test('portrait crop fed to the detector is close to square', () => {
  const [, , w, h] = watchRegion('left', 1080, 1984);
  assert.ok(h / w <= 1.35, `aspect ${h / w}`);
});

// ---- parked vehicles facing us on the kerb are not wrong-side riders ----
// box of a vehicle with a given REAL size (not the class average)
function sized(cls, d, lateral, realW, realH) {
  const w = (realW / d) * F, h = (realH / d) * F, cx = (0.5 + lateral / (2 * d * tanHalf)) * W;
  const bottom = H * 0.45 + (1.1 / d) * F;
  return { class: cls, score: 0.8, rear: false, bbox: [cx - w / 2, bottom - h, w, h] };
}
test('parked vehicles of any size, facing us at the kerb, are never flagged', () => {
  for (const [cls, w, h] of [['car', 1.6, 1.42], ['car', 1.8, 1.95], ['truck', 1.4, 1.7], ['truck', 2.5, 3.5], ['motorcycle', 0.6, 1.1], ['motorcycle', 0.9, 1.2], ['bus', 2.55, 3.2]]) {
    for (const own of [20, 40, 65]) {
      const a = drive({ own, closingKmh: own, start: 35, make: (d) => [sized(cls, d, -2.2, w, h)] });
      assert.equal(a.length, 0, `${cls} ${w}x${h} parked, us ${own}: ${JSON.stringify(a[0])}`);
    }
  }
});
test('a parked scooter is not flagged while GPS lags behind our acceleration', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  for (let t = 0, d = 35, v = 30; d > 4; t += 0.25) {
    v += 1.5 * 3.6 * 0.25; d -= (v / 3.6) * 0.25; // accelerating 1.5 m/s²
    alerts.push(...tr.update(t * 1000, [sized('motorcycle', d, -2, 0.62, 1.1)], W, H, v - 1.5 * 3.6)); // GPS ~1 s behind
  }
  assert.equal(alerts.length, 0);
});
test('a small wrong-side scooter coming at us IS flagged, with its size measured from the road', () => {
  const a = drive({ own: 40, closingKmh: 40 + 25, start: 35, make: (d) => [sized('motorcycle', d, -1.6, 0.62, 1.1)] });
  assert.equal(a.length, 1);
  assert.ok(Math.abs(a[0].sizeMeasured - 0.62) < 0.08, `measured ${a[0].sizeMeasured}`);
  assert.equal(a[0].category, 'Two-wheeler');
});

// ---- evidence: follow the alerted vehicle and keep its closest views ----
import { createSubjectFollower, subjectCrop } from '../public/js/wrongside-watch.js';
test('follower keeps the first and the largest views, and hands over when the vehicle leaves', () => {
  const f = createSubjectFollower({ followS: 2.5, keepShots: 3 });
  f.start({ trackId: 7 }, 0);
  for (const a of [100, 50, 400, 900, 30, 2500]) f.add(7, { areaPx: a });
  assert.deepEqual(f.get(7).shots.map((s) => s.areaPx), [100, 900, 2500]);
  const tracks = [{ id: 7, last: { t: 1, clipped: false } }];
  assert.equal(f.due(1, tracks).length, 0, 'still in view');
  tracks[0].last = { t: 1.25, clipped: true };
  const done = f.due(1.25, tracks);
  assert.equal(done.length, 1); assert.equal(done[0].alert.trackId, 7);
  assert.equal(f.has(7), false);
});
test('follower hands over after the follow time even if the vehicle is still seen', () => {
  const f = createSubjectFollower({ followS: 2.5 });
  f.start({ trackId: 1 }, 0);
  assert.equal(f.due(3, [{ id: 1, last: { t: 3, clipped: false } }]).length, 1);
});
test('evidence crop leaves room above for the rider and stays inside the frame', () => {
  const [x, y, w, h] = subjectCrop([100, 400, 100, 200], 1080, 1920);
  assert.ok(y <= 400 - 100 && x < 100 && x + w > 200 && y + h > 600);
  const c = subjectCrop([0, 0, 50, 50], 1080, 1920);
  assert.equal(c[0], 0); assert.equal(c[1], 0);
});

// 27 Nov 08:24: a white van ahead going our way (tail lamps, rear plate in the photo) was
// flagged by the old detector after 3 jittery sightings: "closed in at 124 km/h while you
// rode at 57". The new rules must not flag it.
test('27 Nov 08:24 van: rear view, 3 jittery sightings, not flagged', () => {
  // its box swells unevenly as we close on it at 57 - 45 = 12 km/h, as on the ride
  const seq = [[14, 1.0], [12.5, 1.12], [10.2, 1.25]];
  const tr = createWrongSideTracker({ fovDeg: FOV });
  const alerts = [];
  seq.forEach(([d, k], i) => alerts.push(...tr.update(i * 330, [{ ...sized('car', d / k, -1.2, 1.7, 1.75), rear: true }], W, H, 57)));
  assert.equal(alerts.length, 0, 'three sightings are not enough');
  // and seen longer, with tail lamps, still not flagged however it seems to close
  const tr2 = createWrongSideTracker({ fovDeg: FOV });
  const more = [];
  for (let i = 0; i < 8; i++) more.push(...tr2.update(i * 300, [{ ...sized('car', 20 - i * 2.2, -1.2, 1.7, 1.75), rear: true }], W, H, 57));
  assert.equal(more.length, 0, 'tail lamps on both sides: seen from behind');
});

// ---- 27 Nov 12:50 ride: 0 wrong-side alerts although the video shows many riders coming
// the wrong way on the left. Causes: a scooter was first detected only 5-13 m away (the
// watched crop squeezed into 300 px), and a slow rider (20 km/h) while we rode at 40 could
// never pass the "smallest scooter" margin ----
import { farRegion, dedupeTiles, headlampScore, looksLit } from '../public/js/wrongside-watch.js';
import { survey, fieldRun } from './wrongside-field.mjs';

const ridden = (d, lateral, i) => { // a scooter with its rider, as the detector sees it (rider merged half the time)
  const b = box('motorcycle', d, lateral, { score: 0.5 });
  return i % 2 ? [b, { class: 'person', score: 0.6, bbox: [b.bbox[0] + b.bbox[2] * 0.15, b.bbox[1] - b.bbox[3] * 0.1, b.bbox[2] * 0.7, b.bbox[3] * 0.6] }] : [b];
};
test('a slow wrong-side rider (20 km/h) is flagged while we ride at 40', () => {
  const a = drive({ own: 40, closingKmh: 60, start: 30, make: (d, i) => ridden(d, -1.4, i) });
  assert.equal(a.length, 1);
  assert.equal(a[0].ridden, true);
  assert.ok(a[0].oncomingKmh >= 12 && a[0].oncomingKmh <= 28, `own speed toward us ${a[0].oncomingKmh}`);
});
test('a headlamp corroborates an oncoming scooter while a parked scooter with its lamp on stays unflagged', () => {
  const lit = drive({ own: 45, closingKmh: 65, start: 38, make: (d) => [{ ...box('motorcycle', d, -1.2), lit: true }] });
  assert.equal(lit.length, 1); assert.equal(lit[0].headlamp, true);
  const parked = drive({ own: 45, closingKmh: 45, start: 30, make: (d) => [{ ...sized('motorcycle', d, -1.8, 0.62, 1.1), lit: true }] });
  assert.equal(parked.length, 0);
});
test('headlamp check: a compact bright blob in the middle = lit; a white panel all over = not', () => {
  const img = (paint) => { const w = 40, h = 30, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = paint(x / w, y / h); data.set([r, g, b, 255], (y * w + x) * 4); }
    return { data, width: w, height: h }; };
  assert.ok(looksLit(headlampScore(img((fx, fy) => (Math.hypot(fx - 0.5, fy - 0.45) < 0.08 ? [255, 252, 240] : [90, 90, 95])))));
  assert.ok(!looksLit(headlampScore(img(() => [245, 245, 245]))), 'white scooter in the sun');
  assert.ok(!looksLit(headlampScore(img(() => [80, 80, 80]))), 'lamp off');
});
test('the far tile sits around the horizon on the rider side, inside the frame', () => {
  const [x, y, w, h] = farRegion('left', 2160, 3840);
  assert.ok(x >= 0 && x + w <= 2160 && y >= 0 && y + h <= 3840);
  assert.ok(x + w / 2 < 1080, 'left of centre'); assert.ok(y < 0.42 * 3840 && y + h > 0.42 * 3840, 'spans the horizon');
  const [, ly] = farRegion('left', 2160, 3840, 0.5); assert.ok(ly > y, 'follows a learned horizon');
  assert.ok(farRegion('right', 2160, 3840)[0] > 1080 - w / 2);
  assert.ok(w <= watchRegion('left', 2160, 3840)[2] * 0.75, 'finer than the main crop');
});
test('one vehicle found in both tiles stays one detection (the uncut box wins)', () => {
  const A = [0, 0, 100, 100], B = [50, 0, 100, 100];
  const d = dedupeTiles([{ class: 'motorcycle', score: 0.7, bbox: [98, 40, 10, 20], tile: A }, { class: 'motorcycle', score: 0.5, bbox: [97, 40, 11, 20], tile: B }],
    (bx, tile) => bx[0] + bx[2] >= tile[0] + tile[2] - 1.5);
  assert.equal(d.length, 1); assert.equal(d[0].tile, B); assert.equal(d[0].clipped, false);
});
test('vehicles that came close on our side but were not flagged are kept with the reason', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  drive({ own: 30, closingKmh: 30, start: 30, tracker: tr, make: (d) => [sized('motorcycle', d, -1.8, 0.62, 1.1)] }); // parked
  for (let i = 0; i < 8; i++) tr.update(40000 + i * 250, [], W, H, 30); // it leaves the picture
  assert.equal(tr.nearMisses.length, 1);
  assert.equal(tr.nearMisses[0].reason, 'not clearly oncoming');
  assert.ok(tr.nearMisses[0].minD <= 6);
});
test('field simulation: the far tile preserves real catches with few false alerts', () => {
  const vw = 2160, vh = 3840;
  const before = survey({ checksPerS: 3 }); // main crop only (as on 27 Nov)
  const now = survey({ checksPerS: 3, tiles: [watchRegion('left', vw, vh), farRegion('left', vw, vh)] });
  assert.ok(before.caught <= 10, `main crop only caught ${before.caught}/${before.total}`);
  assert.ok(now.caught >= 40, `caught ${now.caught}/${now.total}`);
  assert.ok(now.falseAlerts <= 1, `false alerts ${now.falseAlerts}/${now.negatives}: ${now.fps.join(' ')}`);
});

test('person-only tracks cannot trigger even when their box implies an oncoming motorcycle', () => {
  const tracker = createWrongSideTracker({ fovDeg: FOV });
  const alerts = drive({ tracker, own: 7, closingKmh: 126, start: 65,
    make: (d) => [{ ...box('motorcycle', d, -0.5), class: 'person' }] });
  assert.deepEqual(alerts, []);
  assert.equal(tracker.tracks.length, 0);
});

test('a growing box alone cannot turn roadside or same-direction traffic into an alert', () => {
  for (const cls of ['car', 'motorcycle']) {
    const detections = drive({ own: 25, closingKmh: 82, start: 45, make: (d) => {
      const det = box(cls, d, -1.3);
      det.bbox[1] = H * 0.53 - det.bbox[3]; // box grows but road contact stays still
      return [{ ...det, lit: true, rear: false }];
    } });
    assert.deepEqual(detections, [], cls);
  }
});

test('four sightings or stale observations cannot confirm an otherwise valid track', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV });
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(tr.update(i * 300, [box('car', 28 - 4.6 * i, -0.6)], W, H, 20), []);
  }
  for (let i = 4; i < 7; i++) assert.deepEqual(tr.update(i * 300, [], W, H, 20), []);
});

// ---- 2 Dec: parked two-wheelers and parts of our own vehicle ----
// a scooter at the kerb, facing us, while GPS reads our speed 35 % low (it lags while we
// accelerate): the numbers alone say "coming at us"
function parkedScooter({ lit = false, rider = false, sampled = true, parkedLampChecks } = {}) {
  const tr = createWrongSideTracker({ fovDeg: FOV, keep: 'left', ...(parkedLampChecks != null ? { parkedLampChecks } : {}) });
  const own = 45, alerts = [];
  for (let t = 0, d = 45; d > 4 && t < 20; t += 0.35, d = 45 - (own / 3.6) * t) {
    const b = box('motorcycle', d, -0.6);
    if (sampled) b.lit = lit;
    if (rider) b.withRider = true;
    alerts.push(...tr.update(t * 1000, [b], W, H, own * 0.6));
  }
  return { alerts, tr };
}
test('a parked scooter (lamp checked, no rider, no headlamp) is never flagged, even when GPS lags', () => {
  const without = parkedScooter({ parkedLampChecks: Infinity });
  assert.ok(without.alerts.length >= 1, 'the scenario does fool the speed check on its own');
  const { alerts, tr } = parkedScooter();
  assert.equal(alerts.length, 0);
  assert.ok(tr.nearMisses.some((m) => m.reason === 'parked two-wheeler (no rider, no headlamp)') || tr.tracks.some((x) => x.decision?.reason === 'parked two-wheeler (no rider, no headlamp)'));
});
test('the parked rule needs evidence: a lamp never sampled, a rider, or a headlamp keeps the old decision', () => {
  assert.ok(parkedScooter({ sampled: false }).alerts.length >= 1, 'too small to sample: no veto');
  assert.ok(parkedScooter({ rider: true }).alerts.length >= 1, 'ridden: no veto');
  assert.ok(parkedScooter({ lit: true }).alerts.length >= 1, 'headlamp on: no veto');
});
test('a wrong-side rider coming at us is still flagged when the lamp check sees no headlamp', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV, keep: 'left' });
  const alerts = [];
  for (let t = 0, d = 45; d > 4 && t < 20; t += 0.35, d = 45 - (55 / 3.6) * t) {
    alerts.push(...tr.update(t * 1000, [{ ...box('motorcycle', d, -0.5), lit: false, withRider: true }], W, H, 35));
  }
  assert.equal(alerts.length, 1);
});

// a box that never moves while our speed goes 20 -> 45 km/h: the mirror / fairing / windshield
const fixedBox = { class: 'car', score: 0.7, bbox: [40, 300, 120, 90] };
test('a box that stays put while our speed changes is our own vehicle: masked, never tracked again', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV, keep: 'left' });
  for (let t = 0; t <= 9; t += 0.35) tr.update(t * 1000, [{ ...fixedBox, bbox: [...fixedBox.bbox] }], W, H, 20 + 25 * (t / 9));
  assert.equal(tr.masks.length, 1, 'learned as part of our vehicle');
  tr.update(10000, [{ ...fixedBox, bbox: [...fixedBox.bbox] }], W, H, 45);
  assert.equal(tr.tracks.length, 0, 'not tracked any more');
  // a real vehicle elsewhere in the picture is still tracked
  tr.update(10350, [box('car', 25, 0)], W, H, 45);
  assert.equal(tr.tracks.length, 1);
});
test('a car ahead holding our exact speed (steady speed) is NOT mistaken for our own vehicle', () => {
  const tr = createWrongSideTracker({ fovDeg: FOV, keep: 'left' });
  for (let t = 0; t <= 9; t += 0.35) tr.update(t * 1000, [{ ...fixedBox, bbox: [...fixedBox.bbox] }], W, H, 40);
  assert.equal(tr.masks.length, 0);
  assert.equal(tr.tracks.length, 1);
});

// ---- wide-angle camera ----
import { pickUltraWide, fovFor, ROAD_FOCUS } from '../public/js/reports.js';
test('the ultra-wide back camera is picked from the browser device list; never a front camera', () => {
  const cams = [{ label: 'Front Camera', deviceId: 'f' }, { label: 'Back Camera', deviceId: 'b' }, { label: 'Back Ultra Wide Camera', deviceId: 'uw' }];
  assert.equal(pickUltraWide(cams).deviceId, 'uw');
  assert.equal(pickUltraWide([{ label: 'Front Ultra Wide Camera', deviceId: 'fu' }, { label: 'Back Camera', deviceId: 'b' }]), null);
  assert.equal(pickUltraWide([{ label: '', deviceId: 'x' }]), null, 'no labels before permission: default camera');
});
test('field of view follows the lens, so distances from box sizes stay right on the ultra-wide', () => {
  assert.equal(fovFor('wide', 1920, 1080), 64); assert.equal(fovFor('wide', 1080, 1920), 48);
  assert.equal(fovFor('ultra-wide', 1920, 1080), 104); assert.equal(fovFor('ultra-wide', 1080, 1920), 72);
  assert.ok(ROAD_FOCUS.y >= 0.42 && ROAD_FOCUS.y <= 0.6, 'focus on the road just below the horizon');
});

// ---- detector log ("black box"): replaying a ride's log gives the same alerts as the ride ----
import { watchLogEntry, replayWatchLog } from '../public/js/wrongside-watch.js';
test('a ride\'s detector log replays to the same alerts and keeps the reasons for each track', () => {
  const live = createWrongSideTracker({ fovDeg: FOV });
  const reg = [[0, 0, W, H]], log = [], liveAlerts = [];
  const own = 40, closing = (40 + 25) / 3.6;
  for (let t = 0, d = 35; d > 4 && t < 30; t += 0.25, d = 35 - closing * t) {
    // a wrong-side scooter, a same-direction car we slowly gain on, and a low-score false box
    const preds = [sized('motorcycle', d, -1.6, 0.62, 1.1), box('car', 20 - t, 2.5), { class: 'motorcycle', score: 0.27, bbox: [10, 10, 30, 30] }].map((p) => ({ ...p, tile: reg[0], rear: null, lit: null }));
    liveAlerts.push(...live.update(t * 1000, preds, W, H, own, reg[0]));
    log.push(watchLogEntry({ tMs: t * 1000, ownKmh: own, inferMs: 60, fovDeg: FOV, fw: W, fh: H, regions: reg, preds, tracks: live.tracks }));
  }
  const json = JSON.parse(JSON.stringify(log)); // exactly as it is stored with the ride
  const { alerts, tracks } = replayWatchLog(json);
  assert.equal(liveAlerts.length, 1);
  assert.equal(alerts.length, liveAlerts.length);
  assert.equal(alerts[0].vehicleClass, liveAlerts[0].vehicleClass);
  assert.ok(Math.abs(alerts[0].distanceM - liveAlerts[0].distanceM) < 0.5);
  // the low-score box is in the log (what the detector saw) even though the tracker dropped it
  assert.ok(json.some((e) => e.det.some((d) => d[1] < 0.3)));
  // every track's reasons are kept
  const reasons = [...tracks.values()].map((l) => l.at(-1).reason);
  assert.ok(reasons.includes('flagged'), reasons.join());
  assert.ok(reasons.some((r) => r && r !== 'flagged'), 'the car we gain on keeps its reason for not being flagged');
  assert.ok(JSON.stringify(json).length / json.length < 600, 'compact: under 600 bytes a check');
});
