// Camera HUD: lean angle and road undulation, live, see-through over the bottom of the picture
// (above the ride stats), so the road ahead and the kerb where wrong-side riders come from stay
// clear. Same model and look as the app (lib/core/hud_trace.dart, lib/ui/hud_graphs.dart).
// Tap: 10 s compact <-> 30 s with labels and maxima.

// The last seconds of riding, sampled at the HUD's 5 Hz: lean (degrees, + = right) and the
// largest vertical jolt (m/s²) between two samples. DOM-free (tested in Node).
export function createHudTrace({ keepMs = 30000 } = {}) {
  let peak = 0;
  const tr = {
    samples: [], maxLeanL: 0, maxLeanR: 0,
    noteVert(v) { peak = Math.max(peak, Math.abs(v)); },
    add(t, lean) {
      tr.samples.push({ t, lean, jolt: peak }); peak = 0;
      if (lean < tr.maxLeanL) tr.maxLeanL = lean;
      if (lean > tr.maxLeanR) tr.maxLeanR = lean;
      while (tr.samples.length && t - tr.samples[0].t > keepMs) tr.samples.shift();
    },
    clear() { tr.samples.length = 0; tr.maxLeanL = tr.maxLeanR = 0; peak = 0; },
    last(ms) { const t1 = tr.samples.at(-1)?.t; return t1 == null ? [] : tr.samples.filter((s) => t1 - s.t <= ms); },
    roughness(ms) { const j = tr.last(ms).map((s) => s.jolt).sort((a, b) => a - b); return j.length ? j[Math.min(j.length - 1, Math.floor(j.length * 0.9))] : 0; },
  };
  return tr;
}

// words for a jolt level (ISO 2631 comfort bands, not frequency-weighted: indicative)
export const roadWord = (ms2) => (ms2 < 1 ? 'smooth' : ms2 < 2.5 ? 'uneven' : ms2 < 5 ? 'rough' : 'very rough');

// categorical slots 1 and 2 (dark steps: drawn on video), white inks
const LEAN = '#338ced', JOLT = '#e76624', INK = 'rgba(255,255,255,.9)', MUTED = 'rgba(255,255,255,.62)', GRID = 'rgba(255,255,255,.2)';

export function drawHudGraphs(canvas, trace, { wide = false } = {}) {
  const dpr = globalThis.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 360, cssH = wide ? 112 : 64;
  canvas.style.height = `${cssH}px`;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) { canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr); }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cssW, cssH);
  const win = wide ? 30000 : 10000, pts = trace.last(win), lean = pts.at(-1)?.lean ?? 0, rough = trace.roughness(win);
  const font = (px, w = 500) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  // gauge
  const gw = cssH * 1.15, r = Math.min(gw / 2, cssH - 20) - 4, ox = 8 + gw / 2, oy = cssH - 22;
  const at = (deg, k) => { const a = ((deg - 90) * Math.PI) / 180; return [ox + Math.cos(a) * r * k, oy + Math.sin(a) * r * k]; };
  g.lineWidth = 2; g.strokeStyle = GRID; g.beginPath(); g.arc(ox, oy, r, Math.PI, 2 * Math.PI); g.stroke();
  for (const d of [-45, 0, 45]) { g.beginPath(); g.moveTo(...at(d, 0.82)); g.lineTo(...at(d, 1)); g.stroke(); }
  g.strokeStyle = MUTED;
  for (const m of [trace.maxLeanL, trace.maxLeanR]) if (Math.abs(m) >= 1) { const c = Math.max(-60, Math.min(60, m)); g.beginPath(); g.moveTo(...at(c, 0.86)); g.lineTo(...at(c, 1.04)); g.stroke(); }
  g.strokeStyle = LEAN; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(ox, oy); g.lineTo(...at(Math.max(-60, Math.min(60, lean)), 0.95)); g.stroke();
  g.fillStyle = INK; g.beginPath(); g.arc(ox, oy, 3, 0, 2 * Math.PI); g.fill();
  g.font = font(14, 600); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillText(`${Math.round(Math.abs(lean))}°${Math.abs(lean) < 1 ? '' : lean < 0 ? ' L' : ' R'}`, ox, cssH - 5);
  // traces
  const x0 = 8 + gw + 8, x1 = cssW - 8, top = 6, labelH = wide ? 14 : 0, footH = wide ? 14 : 0;
  const bandH = (cssH - top - 6 - footH - 2 * labelH - 4) / 2;
  const t1 = pts.at(-1)?.t ?? 0, X = (t) => x0 + (x1 - x0) * (1 - (t1 - t) / win);
  g.textAlign = 'left'; g.font = font(11);
  const band = (y, label, color, right) => {
    if (!wide) return y;
    g.fillStyle = color; g.textAlign = 'left'; g.fillText(label, x0, y + 11);
    g.fillStyle = MUTED; g.textAlign = 'right'; g.fillText(right, x1, y + 11); return y + labelH;
  };
  let y = band(top, 'Lean', LEAN, `max ${Math.round(Math.abs(trace.maxLeanL))}° L · ${Math.round(trace.maxLeanR)}° R`);
  const mid = y + bandH / 2;
  g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, mid); g.lineTo(x1, mid); g.stroke();
  if (pts.length > 1) {
    const Y = (v) => mid - Math.max(-1, Math.min(1, v / 45)) * (bandH / 2 - 1);
    g.strokeStyle = LEAN; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.lean)) : g.moveTo(X(p.t), Y(p.lean)))); g.stroke();
    g.fillStyle = LEAN; g.beginPath(); g.arc(X(t1), Y(lean), 3.5, 0, 2 * Math.PI); g.fill();
  }
  y += bandH + 4;
  y = band(y, 'Road', JOLT, `${roadWord(rough)} · ${rough.toFixed(1)} m/s²`);
  const base = y + bandH;
  g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(x0, base); g.lineTo(x1, base); g.stroke();
  g.strokeStyle = JOLT; g.lineWidth = Math.max(1.5, ((x1 - x0) / Math.max(1, pts.length)) * 0.6); g.lineCap = 'round';
  for (const p of pts) if (p.jolt > 0.05) { g.beginPath(); g.moveTo(X(p.t), base); g.lineTo(X(p.t), base - Math.min(1, p.jolt / 6) * (bandH - 1)); g.stroke(); }
  if (wide) { g.fillStyle = MUTED; g.textAlign = 'right'; g.fillText(`last ${win / 1000} s · tap to shrink`, x1, cssH - 4); }
  canvas.setAttribute('aria-label', `Lean ${Math.round(Math.abs(lean))} degrees ${lean < 0 ? 'left' : 'right'}; road ${roadWord(rough)}`);
}
