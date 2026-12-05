// Dense-traffic model of the wrong-side watcher, for the failure seen on 3 Dec (1951 vehicles,
// every close one seen only 1-3 times, no alert): the handlebar sways and steers so the whole
// picture slides sideways, the detector's score flickers around its threshold, nearer vehicles
// hide farther ones, and the scene is full of traffic going our way and in the other lane.
// A wrong-side rider may come at us through all that.
import { createWrongSideTracker, watchRegion, farRegion, watchLogEntry, REAL_WIDTH_M, REAL_HEIGHT_M } from '../public/js/wrongside-watch.js';
import { rng } from './wrongside-field.mjs';

const VW = 2160, VH = 3840, FOV = 48, CAM_H = 1.1;
const F = VW / (2 * Math.tan((FOV * Math.PI) / 360));
const HORIZON = VH * 0.42;

// old = the tracker as on 3 Dec: detector threshold 0.25, no low-score stage, no gyro
export const OLD = { detThreshold: 0.25, trackerOpts: { lowScore: null, motionCompensation: false }, gyro: false };
export const NEW = { detThreshold: 0.12, trackerOpts: {}, gyro: true };

// wrongSide: null for a scene without one; sway: handlebar sway amplitude (deg)
export function crowdRun({ seed = 1, own = 30, wrongSide = { cls: 'motorcycle', other: 20, lateral: -1.4 }, traffic = 8, sway = 1.5, pitch = 0,
  checksPerS = 4.2, detThreshold, trackerOpts = {}, gyro = true, gyroNoise = 0.6, gyroBias = 0.4, duration = 14, warmup = 0, flip = false, trace = null, log = null }) {
  // warmup: seconds of the same traffic before the wrong-side vehicle shows up (the tracker
  // runs the whole ride and has learned the gyro's signs by then)
  const r = rng(seed);
  const g = () => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const tr = createWrongSideTracker({ keep: 'left', ...trackerOpts });
  tr.config.fovDeg = FOV;
  const regions = [watchRegion('left', VW, VH), farRegion('left', VW, VH)];
  // vehicles: d (m ahead), lateral (m, + = right), toward (km/h toward us, own motion excluded)
  const vs = [];
  if (wrongSide) vs.push({ target: true, cls: wrongSide.cls, d: 45 + r() * 10, lateral: wrongSide.lateral, toward: wrongSide.other, rider: wrongSide.cls === 'motorcycle', lamp: 0.5 });
  for (let i = 0; i < traffic; i++) {
    const kind = r();
    if (kind < 0.6) { // going our way, on our side: we overtake some, some pull away
      const cls = r() < 0.7 ? 'motorcycle' : 'car';
      vs.push({ cls, d: 6 + r() * 45, lateral: -2.2 + r() * 3, toward: -(own + (r() - 0.6) * 20), rider: cls === 'motorcycle', lamp: 0.03, rearSeen: 0.35 });
    } else if (kind < 0.85) { // oncoming, in its own lane
      const cls = r() < 0.5 ? 'motorcycle' : 'car';
      vs.push({ cls, d: 20 + r() * 40, lateral: 2.6 + r() * 2.5, toward: 15 + r() * 30, rider: cls === 'motorcycle', lamp: 0.5 });
    } else { // parked at the kerb
      vs.push({ cls: 'motorcycle', d: 10 + r() * 45, lateral: -2.4 - r() * 0.6, toward: 0, rider: false, lamp: 0.03 });
    }
  }
  // camera yaw: handlebar sway (two frequencies) plus slow steering; the gyro measures its rate
  const ph1 = r() * 6.3, ph2 = r() * 6.3, f1 = 0.7 + r() * 0.8, f2 = 2 + r() * 1.5;
  const yawAt = (t) => sway * Math.sin(2 * Math.PI * f1 * t + ph1) + 0.4 * sway * Math.sin(2 * Math.PI * f2 * t + ph2) + 2 * Math.sin(0.15 * t);
  // pitch: the mount nods over the road surface (deg); positive = camera tilts up
  const pp = [r() * 6.3, r() * 6.3], pf = [1.5 + r(), 4 + r() * 3];
  const pitchAt = (t) => pitch * (0.7 * Math.sin(2 * Math.PI * pf[0] * t + pp[0]) + 0.5 * Math.sin(2 * Math.PI * pf[1] * t + pp[1]));
  const alerts = [];
  let t = r() * 0.3 - warmup, gyroYaw = 0, gyroPitch = 0, lastT = t;
  while (t < duration) {
    // integrate the measured rate between checks (200 Hz)
    for (let s = lastT; s < t; s += 0.005) {
      gyroYaw += ((yawAt(s + 0.005) - yawAt(s)) / 0.005 + gyroBias + g() * gyroNoise) * 0.005;
      gyroPitch += ((pitchAt(s + 0.005) - pitchAt(s)) / 0.005 - gyroBias + g() * gyroNoise) * 0.005;
    }
    lastT = t;
    const yaw = yawAt(t), yawRad = (yaw * Math.PI) / 180;
    const rate = Math.abs((yawAt(t + 0.01) - yawAt(t)) / 0.01);
    const boxes = [];
    for (const v of vs) {
      if (v.d < 2.5 || v.d > 80 || (v.target && t < 0)) continue;
      const W = REAL_WIDTH_M[v.cls], H = REAL_HEIGHT_M[v.cls];
      const w = (W / v.d) * F, h = (H / v.d) * F;
      const cx = VW / 2 + F * Math.tan(Math.atan(v.lateral / v.d) - yawRad);
      const bottom = VH / 2 + F * Math.tan(Math.atan((HORIZON - VH / 2 + (CAM_H / v.d) * F) / F) + (pitchAt(t) * Math.PI) / 180);
      boxes.push({ v, truth: [cx - w / 2, bottom - h, w, h] });
    }
    boxes.sort((a, b) => a.v.d - b.v.d); // nearest first: they hide what is behind
    const dets = [];
    boxes.forEach(({ v, truth }, i) => {
      const [x, y, w, h] = truth;
      let hidden = 0;
      for (let j = 0; j < i; j++) {
        const o = boxes[j].truth;
        const ix = Math.max(0, Math.min(x + w, o[0] + o[2]) - Math.max(x, o[0])), iy = Math.max(0, Math.min(y + h, o[1] + o[3]) - Math.max(y, o[1]));
        hidden = Math.max(hidden, (ix * iy) / (w * h));
      }
      if (hidden > 0.85) return;
      for (const [rx, ry, rw, rh] of regions) {
        if (!(x + w > rx && x < rx + rw && y + h > ry && y < ry + rh)) continue;
        const k = 416 / Math.max(rw, rh);
        const px = Math.min(w, h * 0.7) * k;
        if (px < 12) continue;
        // the score: size, then crowding, motion blur from the sway, and frame-to-frame flicker
        let score = 0.22 + 0.55 * Math.min(1, (px - 12) / 45) - 0.45 * hidden - 0.004 * rate + g() * 0.13;
        score = Math.min(0.95, score);
        if (score < detThreshold) continue;
        const j = 0.05 + 0.08 * Math.max(0, (30 - px) / 30);
        const bw = w * (1 + g() * j), bh = h * (1 + g() * j);
        const bx = x + (w - bw) / 2 + g() * w * j * 0.5, by = y + (h - bh) + g() * h * j * 0.3;
        const x0 = Math.max(rx, bx), y0 = Math.max(ry, by), x1 = Math.min(rx + rw, bx + bw), y1 = Math.min(ry + rh, by + bh);
        const det = { class: v.cls, score, bbox: [x0, y0, x1 - x0, y1 - y0], tile: [rx, ry, rw, rh],
          lit: v.cls === 'motorcycle' && w > 24 ? r() < v.lamp : null, rear: v.rearSeen && w > 24 ? r() < v.rearSeen : null, truth: v };
        if (v.cls === 'motorcycle' && v.rider) {
          const fl = r();
          if (fl < 0.2) det.class = 'person';
          else if (fl < 0.7) dets.push({ class: 'person', score: 0.55, bbox: [det.bbox[0] + det.bbox[2] * 0.15, det.bbox[1] - det.bbox[3] * 0.1, det.bbox[2] * 0.7, det.bbox[3] * 0.65], tile: det.tile });
        }
        dets.push(det);
      }
    });
    const ownSeen = Math.max(0, own + g() * 1.5);
    const motion = gyro ? { yawDeg: flip ? -gyroYaw : gyroYaw, pitchDeg: flip ? gyroPitch * -1 : gyroPitch } : {};
    // the detector log as the app writes it (for replays in the web and phone trackers)
    if (log) log.push(watchLogEntry({ tMs: (t + 1e6) * 1000, ownKmh: ownSeen, inferMs: 80, fovDeg: FOV, fw: VW, fh: VH, regions, preds: dets.map((d) => ({ ...d, bbox: [...d.bbox] })), tracks: [], motion }));
    for (const a of tr.update(t * 1000, dets, VW, VH, ownSeen, undefined, motion)) {
      // whose alert: the vehicle whose box it is
      const hit = dets.find((d) => d.truth && d.bbox.every((q, i) => Math.abs(q - a.box[i]) < 1e-6));
      alerts.push({ ...a, target: !!hit?.truth?.target, truth: hit?.truth ? { cls: hit.truth.cls, toward: Math.round(hit.truth.toward), lateral: +hit.truth.lateral.toFixed(1), d: +hit.truth.d.toFixed(1) } : null });
    }
    if (trace) for (const k of tr.tracks) {
      const d = dets.find((q) => q.truth?.target && q.bbox.every((z, i) => Math.abs(z - k.last.box[i]) < 1e-6));
      if (d && k.last.t === t) trace.push({ t: +t.toFixed(2), id: k.id, n: k.obs.length, low: k.obs.filter((o) => o.low).length, d: +(d.truth.d).toFixed(1), reason: k.decision?.t === t ? k.decision.reason : '-' });
    }
    const dt = (1 / checksPerS) * (0.8 + 0.4 * r());
    for (const v of vs) {
      if (v.target && t < 0) continue;
      v.d -= ((own + v.toward) / 3.6) * dt;
      // traffic keeps coming: a vehicle that left the picture is replaced by another like it
      if (!v.target && (v.d < 2 || v.d > 90)) v.d = v.toward > -own ? 50 + r() * 30 : 6 + r() * 10;
    }
    t += dt;
  }
  return { alerts, nearMisses: tr.nearMisses, motion: tr.motion };
}

// recall over wrong-side riders and cars in dense traffic, and false alerts in the same scenes
export function crowdSurvey(variant, { sway = 1.5, pitch = 0, traffic = 8, warmup = 30 } = {}) {
  const res = { caught: 0, total: 0, falseAlerts: 0, scenes: 0, minutes: 0, misses: [] };
  let seed = 100;
  for (const own of [20, 30, 40]) for (const other of [15, 25]) for (const lateral of [-0.8, -1.6]) for (const cls of ['motorcycle', 'motorcycle', 'car']) {
    const { alerts } = crowdRun({ seed: seed++, own, wrongSide: { cls, other, lateral }, sway, pitch, traffic, warmup, ...variant });
    res.total++; res.scenes++; res.minutes += (14 + warmup) / 60;
    if (alerts.some((a) => a.target)) res.caught++; else res.misses.push(`${cls} ${own}/${other}/${lateral}`);
    res.falseAlerts += alerts.filter((a) => !a.target).length;
  }
  for (const own of [20, 30, 40, 50]) for (let rep = 0; rep < 6; rep++) {
    const { alerts } = crowdRun({ seed: seed++, own, wrongSide: null, sway, pitch, traffic: traffic + 2, warmup, ...variant });
    res.scenes++; res.minutes += (14 + warmup) / 60; res.falseAlerts += alerts.length;
  }
  return res;
}
