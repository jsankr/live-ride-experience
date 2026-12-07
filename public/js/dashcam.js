// Dashcam: continuous ride video in short segments, kept on the phone for N days and
// overwritten after that; segments around an incident are locked and never overwritten.
//
// Browser facts this is built around:
//  * MediaRecorder makes MP4 on Safari (iOS) and recent Chrome; Firefox only makes WebM.
//  * The camera stops whenever RideLens is not on screen (all browsers; iOS for any app).
//  * A web page cannot write into Photos/Files on its own: clips are stored in the app's
//    own storage and exported per clip through the share/save sheet.

// ---------- pure helpers (unit-tested) ----------
export const MIME_PREFERENCE = [
  'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4',
  'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm',
];
export function pickMime(isSupported) {
  return MIME_PREFERENCE.find((m) => { try { return isSupported(m); } catch { return false; } }) || '';
}
export const extFor = (mime) => (/mp4/.test(mime) ? 'mp4' : 'webm');

const pad = (n) => String(n).padStart(2, '0');
export function stamp(t) { // local date-time, e.g. 2026-11-25 14:30:05
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function fileName(t, mime, tag = '') {
  return `RideLens_${stamp(t).replace(' ', '_').replace(/:/g, '-')}${tag ? `_${tag}` : ''}.${extFor(mime)}`;
}

// Time-of-day presets for bulk delete (local time, 24 h "HH:MM"; a range may wrap past midnight)
export const DAY_PARTS = {
  all: ['00:00', '24:00'], morning: ['05:00', '12:00'], afternoon: ['12:00', '17:00'],
  evening: ['17:00', '22:00'], night: ['22:00', '05:00'],
};
// Clips (or the part of them) recorded on `day` ("YYYY-MM-DD", local) whose start falls in
// [from, to). Locked (incident) clips are left out unless includeLocked is set.
export function clipsInRange(clips, { day = null, from = '00:00', to = '24:00', includeLocked = false } = {}) {
  const mins = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  const a = mins(from), b = mins(to);
  return clips.filter((c) => {
    if (c.locked && !includeLocked) return false;
    const st = stamp(c.start);
    if (day && st.slice(0, 10) !== day) return false;
    const m = mins(st.slice(11, 16));
    return a <= b ? m >= a && m < b : m >= a || m < b;
  }).map((c) => c.id);
}

// Which clips to delete: unlocked clips older than `days`, then (if over the byte budget)
// the oldest unlocked clips until under it. Locked clips are never deleted here.
export function retention(clips, now, { days = 7, maxBytes = Infinity } = {}) {
  const cutoff = now - days * 86400000;
  const del = new Set(clips.filter((c) => !c.locked && c.end < cutoff).map((c) => c.id));
  let total = clips.filter((c) => !del.has(c.id)).reduce((a, c) => a + (c.size || 0), 0);
  for (const c of [...clips].filter((c) => !c.locked && !del.has(c.id)).sort((a, b) => a.start - b.start)) {
    if (total <= maxBytes) break;
    del.add(c.id); total -= c.size || 0;
  }
  return [...del];
}

// Clips overlapping [t - before, t + after] (ms) are the incident's footage.
export const overlapping = (clips, t, before = 30000, after = 30000) =>
  clips.filter((c) => c.start <= t + after && c.end >= t - before);

// Subtitle sidecar: one cue per second with the stamp lines (time, speed, GPS). Players
// (VLC, QuickTime with the .srt beside the video, the in-app player via WebVTT) show it
// over the picture, without the phone redrawing every 4K frame to burn it in.
const ts = (ms, sep) => {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s2 = Math.floor(ms / 1000) % 60, f = Math.floor(ms % 1000);
  return `${pad(h)}:${pad(m)}:${pad(s2)}${sep}${String(f).padStart(3, '0')}`;
};
export function toSrt(cues, endMs) { // cues: [{ t: ms from clip start, lines: [] }]
  return cues.map((c, i) => `${i + 1}\n${ts(c.t, ',')} --> ${ts(Math.min(cues[i + 1]?.t ?? endMs, endMs), ',')}\n${c.lines.join('\n')}\n`).join('\n');
}
export function srtToVtt(srt) {
  return `WEBVTT\n\n${srt.replace(/^\d+\n/gm, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2')}`;
}

// ---------- recorder ----------
// Burning the stamp in means drawing every frame on a canvas. Above this many lines (the
// shorter side) that copy competes with the wrong-side detector, so a burned-in recording is
// made at 1080p at most; the 4K setting with the stamp off records the camera as it is.
export const BURN_MAX_SHORT = 1080;
export function burnSize(vw, vh, target, maxShort = BURN_MAX_SHORT) {
  const k = Math.min(1, Math.min(target, maxShort) / Math.min(vw, vh));
  return [Math.round((vw * k) / 2) * 2, Math.round((vh * k) / 2) * 2];
}

export class Dashcam {
  // burnIn: the telemetry panel drawn into the picture (default). The panel is rendered only
  // when its text changes (telemetry-overlay.js); each frame copies the camera and the panel.
  // getOverlay: the subtitle lines (always written as a same-named .srt as well).
  // makeLayer(w, h): the panel layer for the recording size ({ update(), drawOn(ctx) }).
  constructor({ getOverlay, getTelemetry = null, makeLayer = null, onSegment, onError, segmentMs = 60000, height = 720, fps = 24, bitsPerSecond = 2500000, burnIn = true }) {
    Object.assign(this, { getOverlay, getTelemetry, makeLayer, onSegment, onError, segmentMs, height, fps, bitsPerSecond, burnIn });
    this.mime = pickMime((m) => window.MediaRecorder?.isTypeSupported(m));
    this.running = false;
  }

  get supported() { return !!window.MediaRecorder && !!this.mime && (!this.burnIn || !!HTMLCanvasElement.prototype.captureStream); }

  start(video) {
    if (this.running) return;
    if (!this.supported) throw new Error('This browser cannot record video');
    this.video = video;
    const src = video.srcObject;
    this.cueTimer = setInterval(() => { const lines = this.getOverlay?.() || []; if (lines.length && this.segStart) this.cues.push({ t: Date.now() - this.segStart, lines }); }, 1000);
    if (!this.burnIn && src?.getVideoTracks?.().length) {
      // the camera's own stream, encoded natively: no per-frame work for the page. A clone, so
      // stopping the dashcam never stops the camera (or the detector watching it).
      const track = src.getVideoTracks()[0].clone();
      this.stream = new MediaStream([track]);
      const st = track.getSettings?.() || {};
      this.width = st.width || video.videoWidth; this.height = st.height || video.videoHeight;
      this.running = true;
      this.nextSegment();
      return;
    }
    // Camera frame + telemetry panel on a canvas, recorded: every frame carries its own
    // evidence of when and where. Never upscaled, so the file is honest about the camera.
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
    const [w, h] = burnSize(vw, vh, this.height);
    this.canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    this.width = w; this.height = h;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.layer = this.makeLayer?.(w, h) ?? null;
    const refresh = () => { const td = this.getTelemetry?.(); if (td && this.layer) this.layer.update(td); };
    refresh();
    this.layerTimer = setInterval(refresh, 250); // the clock ticks each second; speed may change sooner
    this.stream = this.canvas.captureStream(this.fps);
    this.running = true;
    const minGap = 1000 / this.fps - 2;
    let lastDraw = 0;
    const draw = (now = performance.now()) => {
      if (!this.running) return;
      if (now - lastDraw >= minGap) {
        lastDraw = now;
        this.ctx.drawImage(video, 0, 0, w, h);
        if (this.layer) this.layer.drawOn(this.ctx);
        else this.drawLines();
      }
      schedule();
    };
    // draw once per new camera frame where the browser says when one arrives (no wasted
    // redraws of the same frame); otherwise on a timer at the recording rate
    const schedule = video.requestVideoFrameCallback
      ? () => { this.frameCb = video.requestVideoFrameCallback((now) => draw(now)); }
      : () => { this.drawTimer = setTimeout(() => draw(), 1000 / this.fps); };
    draw();
    this.nextSegment();
  }

  // plain-text stamp, when no panel layer was given
  drawLines() {
    const lines = this.getOverlay?.() || [];
    if (!lines.length) return;
    const { ctx, width: w, height: h } = this;
    const fs = Math.round(Math.min(w, h) / 28);
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    const lh = fs * 1.3, boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + fs;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, h - lh * lines.length - fs * 0.4, boxW, lh * lines.length + fs * 0.4);
    ctx.fillStyle = '#fff';
    lines.forEach((l, i) => ctx.fillText(l, fs / 2, h - lh * (lines.length - i - 1) - fs * 0.55));
  }

  nextSegment() {
    if (!this.running) return;
    const rec = new MediaRecorder(this.stream, { mimeType: this.mime, videoBitsPerSecond: this.bitsPerSecond });
    const chunks = [], start = Date.now();
    const cues = this.cues = []; this.segStart = start;
    const first = this.getOverlay?.() || []; if (first.length) cues.push({ t: 0, lines: first });
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => {
      const end = Date.now();
      if (chunks.length) this.onSegment?.({ blob: new Blob(chunks, { type: this.mime.split(';')[0] }), start, end, mime: this.mime.split(';')[0], srt: cues.length ? toSrt(cues, end - start) : null });
    };
    rec.onerror = (e) => this.onError?.(e.error || new Error('Recorder error'));
    rec.start(1000);
    this.rec = rec;
    // restart on a fresh recorder so every file is a complete, playable video on its own
    this.segTimer = setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); this.nextSegment(); }, this.segmentMs);
  }

  stop() {
    this.running = false;
    clearTimeout(this.segTimer); clearTimeout(this.drawTimer); clearInterval(this.cueTimer); clearInterval(this.layerTimer);
    if (this.frameCb != null) this.video?.cancelVideoFrameCallback?.(this.frameCb);
    if (this.rec?.state === 'recording') this.rec.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
  }
}
