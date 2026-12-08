// Ride telemetry stamp, in the style of action-camera telemetry overlays: a speed dial at the
// bottom left, then the time, date, GPS position, heading and altitude beside it.
//
// The same panel is burned into the dashcam video, drawn over the live camera, and written as
// the subtitle lines of each clip, so what the rider sees is what the video carries.
//
// Cost: the panel is re-drawn only when its text changes (about once a second) into its own
// small canvas; each video frame then only copies that canvas. Drawing the text on every frame
// at 4K is what starved the wrong-side detector on 27 Nov.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const pad = (n) => String(n).padStart(2, '0');

// Everything the stamp shows, as text. input: { t, speedKmh, imperial, fix: { lat, lon,
// accuracy, heading, alt }, fresh (GPS fix recent), limitKmh (road's speed limit, or null),
// limitEstimated (a default for the road class, not a posted limit), speedState ('ok' | 'near' |
// 'over' | 'none', from createSpeedWarner) }
export function telemetryData({ t = Date.now(), speedKmh = null, imperial = false, fix = null, fresh = !!fix, limitKmh = null, limitEstimated = false, speedState = 'none' }) {
  const d = new Date(t);
  const gps = !!(fresh && fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lon));
  const v = Number.isFinite(speedKmh) ? (imperial ? speedKmh * 0.621371 : speedKmh) : null;
  const hd = gps && Number.isFinite(fix.heading) && v != null && v >= 3 ? ((fix.heading % 360) + 360) % 360 : null;
  return {
    date: `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    stamp: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    speed: v == null ? '—' : String(Math.round(v)),
    speedFrac: v == null ? 0 : Math.max(0, Math.min(1, v / (imperial ? 80 : 120))),
    unit: imperial ? 'mph' : 'km/h',
    gps,
    lat: gps ? `${Math.abs(fix.lat).toFixed(5)}°${fix.lat >= 0 ? 'N' : 'S'}` : null,
    lon: gps ? `${Math.abs(fix.lon).toFixed(5)}°${fix.lon >= 0 ? 'E' : 'W'}` : null,
    acc: gps && Number.isFinite(fix.accuracy) ? `±${Math.round(fix.accuracy)} m` : null,
    heading: hd == null ? null : `${COMPASS[Math.round(hd / 45) % 8]} ${Math.round(hd)}°`,
    alt: gps && Number.isFinite(fix.alt) ? `${Math.round(imperial ? fix.alt * 3.28084 : fix.alt)} ${imperial ? 'ft' : 'm'}` : null,
    limit: Number.isFinite(limitKmh) && limitKmh > 0 ? String(imperial ? Math.round((limitKmh * 0.621371) / 5) * 5 : Math.round(limitKmh)) : null,
    limitEst: !!limitEstimated,
    state: v == null || !(limitKmh > 0) ? 'none' : speedState === 'over' ? 'over' : 'ok',
  };
}

// The two subtitle lines of a clip (.srt): the same facts as the picture.
export function telemetryLines(td) {
  return [`${td.stamp}  ·  ${td.speed} ${td.unit}${td.limit ? `  ·  limit ${td.limit}${td.limitEst ? '*' : ''}` : ''}`,
    `${td.gps ? `${td.lat}, ${td.lon}${td.acc ? ` (${td.acc})` : ''}` : 'GPS —'}${td.heading ? `  ·  ${td.heading}` : ''}${td.alt ? `  ·  alt ${td.alt}` : ''}  ·  RideLens`];
}

const DISPLAY = '"Barlow Semi Condensed", "SF Pro Display", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, "SF Mono", monospace';

// Size of the panel for a unit S (the frame's shorter side, px). PANEL_W: its width / S.
export const PANEL_W = 0.8;
export function panelSize(S) {
  return { w: Math.round(S * PANEL_W), h: Math.round(S * 0.215) };
}
const GREEN = '#30d158', RED = '#ff453a';

// Draws the panel with its top-left corner at (x, y), unit S. ctx: any 2D context.
export function drawTelemetryPanel(ctx, x, y, S, td) {
  const R = S * 0.085, cx = x + R + S * 0.01, cy = y + S * 0.105;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = S * 0.008; ctx.shadowOffsetY = S * 0.002;
  // dial: a 240° track, the speed as a bright arc, and ticks every tenth
  const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
  ctx.lineWidth = S * 0.012;
  ctx.strokeStyle = 'rgba(255,255,255,.28)';
  ctx.beginPath(); ctx.arc(cx, cy, R, a0, a0 + sweep); ctx.stroke();
  if (td.speedFrac > 0) {
    // within the limit: green; over it: red; no known limit: the neutral gradient
    let g = td.state === 'over' ? RED : td.state === 'ok' ? GREEN : null;
    if (!g) {
      g = ctx.createLinearGradient(cx - R, cy, cx + R, cy);
      g.addColorStop(0, '#2ee6c8'); g.addColorStop(0.6, '#ffd60a'); g.addColorStop(1, RED);
    }
    ctx.strokeStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, a0 + sweep * td.speedFrac); ctx.stroke();
  }
  ctx.lineWidth = S * 0.003; ctx.strokeStyle = 'rgba(255,255,255,.6)';
  for (let i = 0; i <= 10; i++) {
    const a = a0 + (sweep * i) / 10, r1 = R - S * 0.016, r2 = R - S * (i % 5 ? 0.024 : 0.032);
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); ctx.stroke();
  }
  ctx.fillStyle = td.state === 'over' ? RED : '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${Math.round(S * 0.07)}px ${DISPLAY}`;
  ctx.fillText(td.speed, cx, cy + S * 0.022);
  ctx.font = `600 ${Math.round(S * 0.022)}px ${DISPLAY}`;
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillText(td.unit.toUpperCase(), cx, cy + S * 0.058);
  // text column: time (large), date, position, heading/altitude
  const tx = cx + R + S * 0.03;
  ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(S * 0.052)}px ${MONO}`;
  ctx.fillText(td.time, tx, y + S * 0.07);
  ctx.font = `700 ${Math.round(S * 0.026)}px ${DISPLAY}`;
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.fillText(td.date, tx, y + S * 0.106);
  ctx.font = `600 ${Math.round(S * 0.025)}px ${MONO}`;
  if (td.gps) {
    ctx.fillText(`${td.lat}  ${td.lon}`, tx, y + S * 0.145);
    const extra = [td.heading, td.alt && `ALT ${td.alt}`, td.acc].filter(Boolean).join('  ·  ');
    ctx.font = `600 ${Math.round(S * 0.022)}px ${DISPLAY}`; ctx.fillStyle = 'rgba(255,255,255,.78)';
    if (extra) ctx.fillText(extra, tx, y + S * 0.178);
  } else {
    ctx.fillStyle = '#ffb340';
    ctx.fillText('GPS —  waiting for a fix', tx, y + S * 0.145);
  }
  // the road's limit as a round sign at the right; it turns solid red while over the limit
  if (td.limit) drawLimitSign(ctx, x + S * 0.71, y + S * 0.1, S * 0.056, td.limit, td.state === 'over', td.limitEst, S);
  // small mark under the dial
  ctx.font = `700 ${Math.round(S * 0.017)}px ${DISPLAY}`; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.textAlign = 'center';
  ctx.fillText('RIDELENS', cx, y + S * 0.205);
  ctx.restore();
}

function drawLimitSign(ctx, cx, cy, r, text, over, est, S) {
  ctx.save();
  ctx.shadowColor = over ? 'rgba(255,69,58,.8)' : 'rgba(0,0,0,.5)'; ctx.shadowBlur = S * (over ? 0.03 : 0.008);
  ctx.fillStyle = over ? RED : '#fff';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  if (!over) { ctx.lineWidth = r * 0.2; ctx.strokeStyle = RED; ctx.beginPath(); ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2); ctx.stroke(); }
  ctx.fillStyle = over ? '#fff' : '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.round(r * (text.length > 2 ? 0.78 : 0.95))}px ${DISPLAY}`;
  ctx.fillText(text, cx, cy + r * 0.04);
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${Math.round(S * 0.016)}px ${DISPLAY}`; ctx.fillStyle = over ? RED : 'rgba(255,255,255,.8)';
  ctx.fillText(over ? 'SLOW DOWN' : est ? 'LIMIT (EST.)' : 'LIMIT', cx, cy + r + S * 0.03);
  ctx.restore();
}

// A video-sized overlay layer: a soft dark band at the bottom with the panel on it. update()
// redraws only when the text changed; drawOn() copies the band onto a frame.
export function createTelemetryLayer(W, H, makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })) {
  const S = Math.min(W, H), { h: ph } = panelSize(S), m = Math.round(S * 0.035);
  const bandH = ph + 2 * m;
  const canvas = makeCanvas(W, bandH), ctx = canvas.getContext('2d');
  let last = '';
  return {
    canvas, bandH,
    update(td) {
      const key = JSON.stringify(td);
      if (key === last) return false;
      last = key;
      ctx.clearRect(0, 0, W, bandH);
      const g = ctx.createLinearGradient(0, 0, 0, bandH);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.55, 'rgba(0,0,0,.32)'); g.addColorStop(1, 'rgba(0,0,0,.55)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, bandH);
      drawTelemetryPanel(ctx, m, m, S, td);
      return true;
    },
    drawOn(target) { target.drawImage(canvas, 0, H - bandH); },
  };
}
