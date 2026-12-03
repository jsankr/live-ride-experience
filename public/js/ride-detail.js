// Detailed end-of-ride report: one summary of everything measured on a ride, exported as a
// self-contained HTML file or a JPG image (for the phone's gallery / Photos).
// rideDetail() is pure and unit-tested. Every figure comes from the ride itself; anything the
// ride did not measure is shown as '—' with the reason, never filled in.

import { haversine } from './analytics.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gmaps = (lat, lon) => `https://maps.google.com/?q=${lat},${lon}`;
const fmtT = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const fmtDT = (t) => new Date(t).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtDur = (ms) => { if (ms > 0 && ms < 30000) return 'under 1 min'; const m = Math.round((ms || 0) / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const num = (v, d = 0) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d));

const GAP_MS = 60000;        // track points further apart than this were not recorded continuously
const MIN_SCORE_KM = 0.5;

const LABEL = {
  pothole: 'Pothole', bump: 'Speed breaker', rough: 'Rough stretch', brake: 'Hard brake', accel: 'Hard acceleration',
  crash: 'Crash alert', fall: 'Fall alert', gap: 'Recording paused', overheat: 'Engine hot',
};

// thin a series to at most n points, keeping the extremes of each bucket so peaks survive
function thin(points, n, key) {
  if (points.length <= n) return points;
  const out = [], size = points.length / (n / 2);
  for (let i = 0; i < points.length; i += size) {
    const b = points.slice(Math.floor(i), Math.floor(i + size));
    if (!b.length) continue;
    let lo = b[0], hi = b[0];
    for (const p of b) { if (p[key] < lo[key]) lo = p; if (p[key] > hi[key]) hi = p; }
    out.push(...(lo.t <= hi.t ? [lo, hi] : [hi, lo]));
  }
  return out;
}

// Each point describes the distance accepted by the GPS motion filter since the prior
// sample. Older rides only stored speed, so use that where distance was recorded.
export function recordedRouteSegments(track = [], summary) {
  if (summary?.distanceKm === 0 && !track.some((p) => p.gpsStepM > 0)) return [];
  const segments = [];
  let prev, segment;
  for (const point of track) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) {
      prev = segment = undefined;
      continue;
    }
    const moved = point.gpsStepM == null ? point.v == null || point.v > 0 : point.gpsStepM > 0;
    if (prev && moved && !point.gpsJump && point.t - prev.t <= GAP_MS) {
      if (!segment) { segment = [prev]; segments.push(segment); }
      segment.push(point);
    } else segment = undefined;
    prev = point;
  }
  return segments;
}

export function routeEmptyMessage(track, summary) {
  return track.length >= 2 && summary?.distanceKm === 0
    ? 'No movement recorded' : 'Not enough GPS fixes to draw the route';
}

export function rideDetail(ride, wrongSide = []) {
  const s = ride.summary || {}, events = [...(ride.events || [])].sort((a, b) => a.t - b.t);
  const track = (ride.track || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const startT = s.startT ?? track[0]?.t ?? null;
  const endT = Math.max(...[s.endT, track.at(-1)?.t, ride.timeline?.at(-1)?.t, startT].filter(Number.isFinite));
  const wallMs = Math.max(0, endT - startT);
  const gaps = events.filter((e) => e.type === 'gap');
  const pausedMs = Math.min(wallMs, gaps.reduce((a, g) => a + Math.max(0, Math.min(g.durationMs || 0, endT - g.t)), 0));
  const recordedMs = wallMs - pausedMs;
  // distance between consecutive fixes that straddle a pause: the bike moved but nothing was measured
  let unrecordedKm = 0;
  const segments = recordedRouteSegments(ride.track, s);
  const pauses = [];
  for (let i = 1; i < track.length; i++) {
    const p = track[i], q = track[i - 1];
    if (p.t - q.t > GAP_MS) {
      const d = haversine(q.lat, q.lon, p.lat, p.lon) / 1000;
      if (d > 0.2) { unrecordedKm += d; pauses.push([q, p]); }
    }
  }
  // Draw pause estimates only between actual route points, never around a parked trace.
  const endpoints = new Set(segments.flat());
  const jumps = pauses.filter(([a, b]) => endpoints.has(a) && endpoints.has(b));

  const km = s.distanceKm || 0;
  const scored = s.scores?.overall != null && km >= MIN_SCORE_KM;
  const pick = (type) => events.filter((e) => e.type === type);
  const bumps = pick('bump');
  const counts = {
    potholes: pick('pothole').length, breakers: bumps.filter((e) => e.form !== 'small' && e.form !== 'strip').length, smallBumps: bumps.filter((e) => e.form === 'small').length, strips: bumps.filter((e) => e.form === 'strip').length,
    rough: pick('rough').length, hardBrakes: pick('brake').length, hardAccels: pick('accel').length,
    crashes: pick('crash').length, falls: pick('fall').length, pauses: gaps.length,
  };
  const ws = wrongSide.filter((r) => r.status !== 'dismissed');
  const wrong = {
    total: ws.length, withPlate: ws.filter((r) => r.plate).length,
    noHelmet: ws.filter((r) => r.analysis?.helmet?.verdict === 'no helmet').length,
    plates: [...new Set(ws.map((r) => r.plate).filter(Boolean))],
  };
  const obd = ride.timeline?.some((p) => p.rpm != null);

  const notes = [];
  if (pausedMs > 60000) notes.push(`Recorded ${fmtDur(recordedMs)} of ${fmtDur(wallMs)}: recording was paused ${gaps.length} time${gaps.length > 1 ? 's' : ''} (${fmtDur(pausedMs)}) because the screen locked, another app was in front or a call came in. iPhone and Android browsers stop web apps in the background; keep RideLens on screen on the mount, phone on charge.`);
  if (unrecordedKm >= 1) notes.push(`The bike covered at least ${unrecordedKm.toFixed(0)} km (straight line between the fixes either side of a pause) while nothing was recorded. That distance, its potholes and its braking are not in this report.`);
  if (!scored) notes.push(`Not scored: ${km < MIN_SCORE_KM ? `only ${km.toFixed(2)} km was recorded` : 'too little moving time'}. A score needs at least ${MIN_SCORE_KM} km and 1 min of riding.`);
  if (s.standstillTilts) notes.push(`The phone was tilted on its side ${s.standstillTilts} time${s.standstillTilts > 1 ? 's' : ''} while the bike was not moving (mounting or handling the phone). No fall alert was raised for ${s.standstillTilts > 1 ? 'these' : 'this'}.`);
  if (counts.falls && events.some((e) => e.type === 'fall' && !(e.speedKmh > 0) && (ride.detector ?? 0) <= 4)) notes.push('A fall alert on this ride happened at 0 km/h. Older app versions raised these when the phone was handled before setting off; check it before treating it as a real fall.');
  if (s.mountShake != null && s.mountShake > 1) notes.push(`Mount shake ${s.mountShake} m/s² on smooth road (a firm mount reads 0.3–0.6): pothole and breaker counts are less reliable.`);
  if (!obd) notes.push('No OBD-II engine data: gear, clutch, rpm and coolant are not available.');

  const speed = thin((ride.timeline || []).filter((p) => Number.isFinite(p.v)).map((p) => ({ t: p.t, v: p.v })), 240, 'v');
  const elev = thin(track.filter((p) => Number.isFinite(p.alt)).map((p) => ({ t: p.t, alt: p.alt })), 240, 'alt');
  const hazards = events.filter((e) => ['pothole', 'bump', 'rough', 'brake', 'accel', 'crash', 'fall'].includes(e.type));
  return {
    id: ride.id, startT, endT, wallMs, recordedMs, pausedMs,
    coveragePct: wallMs ? Math.round((100 * recordedMs) / wallMs) : 0,
    km, unrecordedKm: +unrecordedKm.toFixed(1), movingMs: s.movingMs ?? null,
    avgKmh: km > 0 ? s.avgSpeedKmh : null, maxKmh: km > 0 ? s.maxSpeedKmh : null,
    ascent: s.ascent ?? null, descent: s.descent ?? null, minAlt: s.minAlt ?? null, maxAlt: s.maxAlt ?? null,
    leanL: s.maxLeanLeft || null, leanR: s.maxLeanRight || null, peakG: s.peakG || null,
    roughness: km > 0 ? s.avgRoughness ?? null : null, mountShake: s.mountShake ?? null,
    score: scored ? { overall: s.scores.overall, smooth: s.scores.smooth, braking: s.scores.braking, shifting: s.scores.shifting } : null,
    engine: obd ? { maxCoolant: s.maxCoolant ?? null, shifts: s.shifts ?? 0, clutchPct: s.clutchPct ?? null, avgShiftMs: s.scores?.avgShiftMs ?? null, gears: (s.gearRatios || []).length } : null,
    counts, wrong, notes, segments, jumps, speed, elev, hazards,
    routeMessage: routeEmptyMessage(track, s),
    start: segments[0]?.[0] || null, end: segments.at(-1)?.at(-1) || null,
  };
}

// ---------- HTML ----------
const CSS = `
:root{--bg:#f6f8fa;--fg:#14191f;--muted:#5b6672;--line:#dde3e9;--card:#fff;--accent:#127a5c;--bad:#c62828;--warn:#b26a00;--ok:#2e7d32}
@media (prefers-color-scheme:dark){:root{--bg:#0d1216;--fg:#e8edf2;--muted:#9aa5b1;--line:#26313b;--card:#151c23;--accent:#3ed6a0;--bad:#ef6461;--warn:#f0a63a;--ok:#5cc489}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px 16px}
main{max-width:920px;margin:0 auto;display:grid;gap:16px}h1{font-size:1.6rem;margin:0}h2{font-size:1.05rem;margin:0 0 10px}
.muted{color:var(--muted)}section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px}
.stat{border:1px solid var(--line);border-radius:10px;padding:8px 12px}.stat small{display:block;color:var(--muted);font-size:.78rem}.stat b{font-size:1.3rem;font-variant-numeric:tabular-nums}
.bar{height:12px;border-radius:6px;background:var(--line);overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}
.note{border-left:4px solid var(--warn);background:var(--card);padding:8px 12px;border-radius:6px;margin:0}
table{width:100%;border-collapse:collapse;font-size:.88rem}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.wrap{overflow-x:auto}a{color:inherit}svg{width:100%;height:auto;display:block}footer{font-size:.8rem;color:var(--muted)}
@media print{section{break-inside:avoid}}
:root{--bg:#090f21;--fg:#eef4ff;--muted:#a9b8d3;--line:#344564;--card:#15213b;--accent:#70d9ff;--warn:#ffd078;--bad:#ff718f}body{background:radial-gradient(ellipse at top,#26365b 0,transparent 55%),#090f21;color:var(--fg)}main{max-width:1400px;grid-template-columns:repeat(2,minmax(0,1fr))}header,main>section:first-of-type,main>section:last-of-type,main>footer,main>.note{grid-column:1/-1}section{background:linear-gradient(145deg,#202e49,#10192e);box-shadow:0 12px 30px #0004;border-radius:20px}header{padding:20px 4px}h1{font-size:clamp(24px,4vw,40px)}.stat{background:linear-gradient(135deg,#35486988,#14213a);border-radius:14px}.stat b{color:#91defb}.eventbar{display:grid;grid-template-columns:minmax(110px,1fr) 2fr 38px;gap:8px;align-items:center;margin:10px 0}.eventbar i{display:block;height:10px;border-radius:9px;background:linear-gradient(90deg,#7768ef,#69d8ff)}.eventbar span:last-child{text-align:right}.note{color:#ffe0a2}.donut{width:128px;height:128px;border-radius:50%;display:grid;place-items:center;margin:0 auto 15px}.donut b{width:92px;height:92px;border-radius:50%;background:#14213a;display:grid;place-items:center;font-size:26px}@media(max-width:720px){main{grid-template-columns:1fr}}@media print{body{background:#090f21;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

const COLOR = { pothole: '#c62828', bump: '#b26a00', rough: '#8a5a00', brake: '#6a3fb5', accel: '#2b6cb0', crash: '#000', fall: '#000' };

function routeSvg(d) {
  const pts = d.segments.flat();
  if (pts.length < 2) return `<p class="muted">${d.routeMessage}.</p>`;
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length, kx = Math.cos(lat0 * Math.PI / 180);
  const xs = pts.map((p) => p.lon * kx), ys = pts.map((p) => p.lat);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const W = 800, H = 460, pad = 26, span = Math.max(x1 - x0, ((y1 - y0) * W) / H, 1e-4), k = (W - 2 * pad) / span;
  const P = (lat, lon) => [(W / 2 + (lon * kx - (x0 + x1) / 2) * k).toFixed(1), (H / 2 - (lat - (y0 + y1) / 2) * k).toFixed(1)];
  const lines = d.segments.map((sg) => `<polyline points="${sg.map((p) => P(p.lat, p.lon).join(',')).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  const jumps = d.jumps.map(([a, b]) => { const [ax, ay] = P(a.lat, a.lon), [bx, by] = P(b.lat, b.lon); return `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="var(--muted)" stroke-width="2" stroke-dasharray="6 6"><title>Not recorded</title></line>`; }).join('');
  const dots = d.hazards.filter((e) => Number.isFinite(e.lat)).map((e) => { const [x, y] = P(e.lat, e.lon); return `<circle cx="${x}" cy="${y}" r="6" fill="${COLOR[e.type] || '#555'}" stroke="#fff" stroke-width="1.5"><title>${esc(LABEL[e.type] || e.type)} ${fmtT(e.t)}</title></circle>`; }).join('');
  const [sx, sy] = P(d.start.lat, d.start.lon), [ex, ey] = P(d.end.lat, d.end.lon);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Route: solid where recorded, dashed where recording was paused">${jumps}${lines}${dots}<circle cx="${sx}" cy="${sy}" r="8" fill="#2e7d32" stroke="#fff" stroke-width="2"/><circle cx="${ex}" cy="${ey}" r="8" fill="#14191f" stroke="#fff" stroke-width="2"/></svg>
<p class="muted" style="margin:6px 0 0">Green: start · black: finish · solid: recorded · dashed: recording paused${d.hazards.length ? ' · dots: road and riding events' : ''}</p>`;
}

function chartSvg(points, key, unit, label) {
  if (points.length < 2) return `<p class="muted">${label}: not enough data.</p>`;
  const W = 800, H = 180, pl = 44, pb = 22, t0 = points[0].t, t1 = points.at(-1).t || t0 + 1;
  const vs = points.map((p) => p[key]), lo = Math.min(0, ...vs), hi = Math.max(...vs, lo + 1);
  const X = (t) => (pl + ((t - t0) / Math.max(1, t1 - t0)) * (W - pl - 8)).toFixed(1), Y = (v) => (8 + (1 - (v - lo) / (hi - lo)) * (H - pb - 8)).toFixed(1);
  let path = '';
  points.forEach((p, i) => { const gap = i && p.t - points[i - 1].t > GAP_MS; path += `${i === 0 || gap ? 'M' : 'L'}${X(p.t)},${Y(p[key])}`; });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} over time"><line x1="${pl}" y1="${H - pb}" x2="${W - 8}" y2="${H - pb}" stroke="var(--line)"/>
<text x="4" y="16" font-size="12" fill="var(--muted)">${Math.round(hi)} ${unit}</text><text x="4" y="${H - pb}" font-size="12" fill="var(--muted)">${Math.round(lo)}</text>
<text x="${pl}" y="${H - 4}" font-size="12" fill="var(--muted)">${fmtT(t0)}</text><text x="${W - 8}" y="${H - 4}" font-size="12" fill="var(--muted)" text-anchor="end">${fmtT(t1)}</text>
<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
}

const stat = (label, val) => `<div class="stat"><small>${label}</small><b>${val}</b></div>`;
const where = (e) => (Number.isFinite(e.lat) ? `<a href="${gmaps(e.lat, e.lon)}">${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}</a>` : 'no GPS fix');
function detailOf(e) {
  if (e.type === 'brake') return `${num(e.peakG, 2)} g · ${num(e.fromKmh)} → ${num(e.toKmh)} km/h`;
  if (e.type === 'accel') return `${num(e.peakG, 2)} g`;
  if (e.type === 'rough') return `${e.lengthM != null ? `${e.lengthM} m · ` : ''}${e.jolts ?? '?'} jolts`;
  if (e.type === 'fall') return `tilted ${e.tiltDeg}°`;
  if (e.type === 'crash') return `${num(e.peakG, 1)} g, ${esc(e.confirmedBy || '')}`;
  return `${e.p2pG != null ? `${e.p2pG} g` : ''}${e.speedKmh != null ? ` at ${Math.round(e.speedKmh)} km/h` : ''}`;
}

function infographic(d) {
  const events = d.hazards, c = d.counts;
  const types = [['Potholes',c.potholes],['Speed breakers',c.breakers],['Small bumps',c.smallBumps],['Rumble strips',c.strips],['Rough stretches',c.rough],['Hard brakes',c.hardBrakes],['Hard acceleration',c.hardAccels],['Crash / fall alerts',c.crashes+c.falls]];
  const bars = (pairs) => {const max=Math.max(1,...pairs.map(p=>p[1]));return pairs.map(([label,n])=>'<div class="eventbar"><span>'+esc(label)+'</span><i style="width:'+100*n/max+'%"></i><span>'+n+'</span></div>').join('');};
  const sev = ['critical','severe','serious','moderate','warning','minor','unspecified'].map(k=>[k,events.filter(e=>(['critical','severe','serious','moderate','warning','minor'].includes(e.severity)?e.severity:'unspecified')===k).length]);
  const minutes = new Map(); for(const e of events){if(Number.isFinite(e.t)){const k=Math.floor(e.t/60000)*60000;minutes.set(k,(minutes.get(k)||0)+1);}}
  const hot=[...minutes].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,5).map(([t,n])=>[fmtT(t),n]);
  const rough=events.filter(e=>e.type==='rough'&&Number.isFinite(e.lengthM)), impacts=events.filter(e=>e.type==='pothole'&&Number.isFinite(e.p2pG));
  const brake=events.filter(e=>e.type==='brake'&&Number.isFinite(e.peakG)), accel=events.filter(e=>e.type==='accel'&&Number.isFinite(e.peakG));
  const mean=(arr,key)=>arr.length?num(arr.reduce((a,e)=>a+e[key],0)/arr.length,2)+' g':'—';
  let cursor=0; const colors=['#ff718f','#fbb768','#e3dc79','#fa9b62','#9a84ff','#64c7ff','#f476c7','#8fd3a8']; const stops=types.map((p,i)=>{const a=cursor;cursor+=events.length?p[1]/events.length*100:0;return colors[i]+' '+a+'% '+cursor+'%';}).join(',');
  return '<section><h2>Event overview</h2><div class="donut" style="background:'+(events.length?'conic-gradient('+stops+')':'#344564')+'"><b>'+events.length+'</b></div>'+bars(types)+'</section>'+
  '<section><h2>Severity distribution</h2>'+bars(sev)+'</section>'+
  '<section><h2>Road condition analysis</h2><div class="grid">'+stat('Potholes / km',d.km>0?num(c.potholes/d.km,2):'—')+stat('Logged rough length (may overlap)',rough.length?num(rough.reduce((a,e)=>a+e.lengthM,0))+' m':'—')+stat('Peak detected pothole',impacts.length?num(Math.max(...impacts.map(e=>e.p2pG)),2)+' g':'—')+stat('Average pothole impact',mean(impacts,'p2pG'))+'</div></section>'+
  '<section><h2>Risk &amp; activity insights</h2><div class="grid">'+stat('Mean braking',mean(brake,'peakG'))+stat('Mean acceleration',mean(accel,'peakG'))+stat('Unconfirmed crash / fall alerts',c.crashes+c.falls)+'</div><h3>Peak event minutes</h3>'+(hot.length?bars(hot):'<p>No events recorded.</p>')+'<p class="muted">Sensor events are estimates, not verified road defects or accidents. A score is not a definitive safety assessment.</p></section>';
}

export function detailReportHtml(d) {
  const c = d.counts, sc = d.score, en = d.engine;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RideLens ride report ${esc(fmtDT(d.startT))}</title><style>${CSS}</style></head><body><main>
<header><h1>RideLens · Ride report analysis</h1><div class="muted">${esc(fmtDT(d.startT))} → ${esc(fmtT(d.endT))}</div></header>
<section><h2>Summary</h2><div class="grid">
${stat('Distance recorded', `${d.km.toFixed(1)} km`)}${stat('Time', fmtDur(d.wallMs))}${stat('Moving time', d.movingMs != null ? fmtDur(d.movingMs) : '—')}
${stat('Average speed', d.avgKmh != null ? `${Math.round(d.avgKmh)} km/h` : '—')}${stat('Top speed', d.maxKmh != null ? `${Math.round(d.maxKmh)} km/h` : '—')}
${stat('Ride score', sc ? `${sc.overall}/100` : '—')}${stat('Climb / descent', `${num(d.ascent)} / ${num(d.descent)} m`)}${stat('Altitude', d.minAlt != null ? `${d.minAlt}–${d.maxAlt} m` : '—')}
</div>
<p style="margin:12px 0 4px">Recorded ${fmtDur(d.recordedMs)} of ${fmtDur(d.wallMs)} (${d.coveragePct}%)</p><div class="bar" role="img" aria-label="${d.coveragePct}% of the ride recorded"><i style="width:${d.coveragePct}%"></i></div></section>
${d.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
${infographic(d)}
<section><h2>Route</h2>${routeSvg(d)}</section>
<section><h2>Speed</h2>${chartSvg(d.speed, 'v', 'km/h', 'Speed')}</section>
<section><h2>Elevation</h2>${chartSvg(d.elev, 'alt', 'm', 'Elevation')}</section>
${d.fuel ? `<section><h2>Fuel</h2><div class="grid">${stat('Fuel used', `${d.fuel.used.toFixed(2)} ${esc(d.fuel.unit)}`)}${stat('Fuel cost', d.fuel.cost != null ? `₹${Math.round(d.fuel.cost)}` : '—')}${stat('Mileage', `${d.fuel.eff.toFixed(1)} km/${esc(d.fuel.unit)}`)}${stat('Cost per km', d.fuel.cpk != null ? `₹${d.fuel.cpk.toFixed(2)}` : '—')}</div><p class="muted" style="margin:8px 0 0">${esc(d.fuel.vehicle)}: ride distance at the mileage and cost per km from its Valam360 fuel log (full tank to full tank).</p></section>` : ''}
<section><h2>Road</h2><div class="grid">${stat('Potholes', c.potholes)}${stat('Speed breakers', c.breakers)}${stat('Small bumps', c.smallBumps)}${stat('Rumble strips', c.strips)}${stat('Rough stretches', c.rough)}${stat('Roughness', d.roughness != null ? `${d.roughness} m/s²` : '—')}${stat('Mount shake', d.mountShake != null ? `${d.mountShake} m/s²` : '—')}</div></section>
<section><h2>Riding</h2><div class="grid">${stat('Hard brakes', c.hardBrakes)}${stat('Hard accelerations', c.hardAccels)}${stat('Peak g', d.peakG != null ? `${d.peakG.toFixed(2)} g` : '—')}${stat('Max lean L / R', d.leanL || d.leanR ? `${Math.round(d.leanL || 0)}° / ${Math.round(d.leanR || 0)}°` : '—')}${stat('Smoothness', sc ? sc.smooth : '—')}${stat('Braking score', sc ? sc.braking : '—')}${stat('Crash / fall alerts', c.crashes + c.falls)}${stat('Recording pauses', c.pauses)}</div></section>
<section><h2>Engine (OBD-II)</h2>${en ? `<div class="grid">${stat('Max coolant', en.maxCoolant != null ? `${en.maxCoolant} °C` : '—')}${stat('Gear shifts', en.shifts)}${stat('Clutch time', en.clutchPct != null ? `${en.clutchPct}%` : '—')}${stat('Avg shift', en.avgShiftMs != null ? `${en.avgShiftMs} ms` : '—')}${stat('Shifting score', sc?.shifting ?? '—')}${stat('Gears learned', en.gears)}</div>` : '<p class="muted" style="margin:0">No OBD-II adapter connected on this ride.</p>'}</section>
<section><h2>Wrong-side vehicles</h2><div class="grid">${stat('Reported', d.wrong.total)}${stat('Plate read', d.wrong.withPlate)}${stat('Likely no helmet', d.wrong.noHelmet)}</div>${d.wrong.plates.length ? `<p style="margin:10px 0 0">Plates: ${d.wrong.plates.map(esc).join(', ')}. Photos and evidence are in the separate wrong-side report.</p>` : ''}</section>
<section><h2>Events (${d.hazards.length})</h2>${d.hazards.length ? `<div class="wrap"><table><thead><tr><th>Time</th><th>Event</th><th>Severity</th><th>Detail</th><th>Location</th></tr></thead><tbody>${d.hazards.map((e) => `<tr><td>${fmtT(e.t)}</td><td>${esc(LABEL[e.type] || e.type)}</td><td>${esc(e.severity || '')}</td><td>${detailOf(e)}</td><td>${where(e)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No road or riding events recorded.</p>'}</section>
<footer>Measured by RideLens on the rider's phone. Road events are estimates from the phone's motion sensors and need a firmly mounted phone; locations are GPS fixes (typically ±5–10 m). '—' means the ride did not measure it.</footer>
</main></body></html>`;
}

// ---------- JPG (browser only) ----------
// A tall 1080 px card for the gallery. Drawn directly on a canvas so it works offline on every
// phone browser (no screenshot library).
export async function detailReportJpeg(d, { quality = 0.9 } = {}) {
  const W = 1080, P = 56, c = document.createElement('canvas');
  const notes = d.notes.slice(0, 4);
  const ctx0 = c.getContext('2d');
  ctx0.font = '30px system-ui, -apple-system, sans-serif';
  const wrapLines = (text, width) => {
    const words = text.split(' '), lines = []; let line = '';
    for (const w of words) { const tryL = line ? `${line} ${w}` : w; if (ctx0.measureText(tryL).width > width && line) { lines.push(line); line = w; } else line = tryL; }
    if (line) lines.push(line); return lines;
  };
  const noteLines = notes.map((n) => wrapLines(n, W - 2 * P - 40));
  const notesH = noteLines.reduce((a, l) => a + l.length * 40 + 30, 0);
  const H = 1880 + notesH + 1880;
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const BG = '#090f21', CARD = '#1b2944', LINE = '#344564', FG = '#eef4ff', MUTED = '#b3c5e5', ACC = '#70d9ff', WARN = '#ffd078';
  const font = (px, w = 600) => { x.font = `${w} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`; };
  const rr = (X, Y, w, h, r, fill) => { x.beginPath(); x.roundRect ? x.roundRect(X, Y, w, h, r) : x.rect(X, Y, w, h); x.fillStyle = fill; x.fill(); };
  x.fillStyle = BG; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W * 0.2, -40, 20, W * 0.2, -40, 760); g.addColorStop(0, 'rgba(62,214,160,.30)'); g.addColorStop(1, 'rgba(62,214,160,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, 800);
  let y = P + 40;
  font(36, 800); x.fillStyle = ACC; x.fillText('RideLens', P, y);
  font(30, 500); x.fillStyle = MUTED; x.textAlign = 'right'; x.fillText('Ride report analysis', W - P, y); x.textAlign = 'left';
  y += 70; font(46, 800); x.fillStyle = FG; x.fillText(fmtDT(d.startT), P, y);
  y += 46; font(30, 500); x.fillStyle = MUTED; x.fillText(`${fmtT(d.startT)} → ${fmtT(d.endT)} · ${fmtDur(d.wallMs)}`, P, y);

  // big numbers
  y += 40;
  const big = [['km recorded', d.km.toFixed(1)], ['avg km/h', d.avgKmh != null ? Math.round(d.avgKmh) : '—'], ['top km/h', d.maxKmh != null ? Math.round(d.maxKmh) : '—'], ['score', d.score ? d.score.overall : '—']];
  const bw = (W - 2 * P - 3 * 20) / 4;
  big.forEach(([l, v], i) => {
    const X = P + i * (bw + 20); rr(X, y, bw, 160, 24, CARD);
    font(64, 800); x.fillStyle = FG; x.fillText(String(v), X + 24, y + 86);
    font(26, 500); x.fillStyle = MUTED; x.fillText(l, X + 24, y + 130);
  });
  y += 200;

  // coverage
  font(30, 600); x.fillStyle = FG; x.fillText(`Recorded ${fmtDur(d.recordedMs)} of ${fmtDur(d.wallMs)} (${d.coveragePct}%)`, P, y);
  if (d.fuel) { x.textAlign = 'right'; x.fillStyle = ACC; x.fillText(`Fuel ${d.fuel.used.toFixed(2)} ${d.fuel.unit}${d.fuel.cost != null ? ` · ₹${Math.round(d.fuel.cost)}` : ''}`, W - P, y); x.textAlign = 'left'; }
  y += 22; rr(P, y, W - 2 * P, 18, 9, LINE); rr(P, y, Math.max(18, ((W - 2 * P) * d.coveragePct) / 100), 18, 9, d.coveragePct < 80 ? WARN : ACC);
  y += 50;

  // route
  const RH = 560; rr(P, y, W - 2 * P, RH, 28, CARD);
  const pts = d.segments.flat();
  if (pts.length >= 2) {
    const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length, kx = Math.cos((lat0 * Math.PI) / 180);
    const xs = pts.map((p) => p.lon * kx), ys = pts.map((p) => p.lat);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const iw = W - 2 * P - 80, ih = RH - 80, span = Math.max(x1 - x0, ((y1 - y0) * iw) / ih, 1e-4), k = iw / span;
    const Pt = (p) => [W / 2 + (p.lon * kx - (x0 + x1) / 2) * k, y + RH / 2 - (p.lat - (y0 + y1) / 2) * k];
    x.setLineDash([14, 14]); x.strokeStyle = MUTED; x.lineWidth = 4;
    d.jumps.forEach(([from, to]) => { const a = Pt(from), b = Pt(to); x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke(); });
    x.setLineDash([]); x.strokeStyle = ACC; x.lineWidth = 8; x.lineJoin = 'round'; x.lineCap = 'round';
    x.shadowColor = 'rgba(62,214,160,.6)'; x.shadowBlur = 18;
    for (const sg of d.segments) { x.beginPath(); sg.forEach((p, i) => (i ? x.lineTo(...Pt(p)) : x.moveTo(...Pt(p)))); if (sg.length === 1) x.lineTo(...Pt(sg[0])); x.stroke(); }
    x.shadowBlur = 0;
    for (const e of d.hazards) if (Number.isFinite(e.lat)) { const [hx, hy] = Pt(e); x.beginPath(); x.arc(hx, hy, 9, 0, 7); x.fillStyle = COLOR[e.type] === '#000' ? '#fff' : COLOR[e.type] || '#888'; x.fill(); }
    const dot = (p, fill) => { const [px, py] = Pt(p); x.beginPath(); x.arc(px, py, 14, 0, 7); x.fillStyle = fill; x.fill(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke(); };
    dot(d.start, '#2e9d4f'); dot(d.end, '#111');
  } else { font(30, 500); x.fillStyle = MUTED; x.fillText(d.routeMessage, P + 40, y + RH / 2); }
  y += RH + 36;

  // speed chart
  const CH = 220; rr(P, y, W - 2 * P, CH, 28, CARD);
  font(26, 600); x.fillStyle = MUTED; x.fillText('Speed', P + 28, y + 44);
  if (d.speed.length >= 2 && d.speed.some((p) => p.v >= 1)) {
    const t0 = d.speed[0].t, t1 = d.speed.at(-1).t, hi = Math.max(10, ...d.speed.map((p) => p.v));
    font(24, 500); x.textAlign = 'right'; x.fillText(`max ${Math.round(hi)} km/h`, W - P - 28, y + 44); x.textAlign = 'left';
    x.strokeStyle = ACC; x.lineWidth = 4; x.beginPath();
    d.speed.forEach((p, i) => { const px = P + 28 + ((p.t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P - 56), py = y + CH - 28 - (p.v / hi) * (CH - 96); const gap = i && p.t - d.speed[i - 1].t > GAP_MS; if (!i || gap) x.moveTo(px, py); else x.lineTo(px, py); });
    x.stroke();
  } else { font(28, 500); x.fillText(d.speed.length ? 'No movement recorded' : 'No speed data', P + 28, y + 125); }
  y += CH + 36;

  // counts
  const c2 = d.counts;
  const tiles = [['Potholes', c2.potholes], ['Breakers', c2.breakers], ['Rough', c2.rough], ['Hard brakes', c2.hardBrakes], ['Hard accel.', c2.hardAccels], ['Wrong-side', d.wrong.total], ['Climb m', d.ascent ?? '—'], ['Lean L/R°', d.leanL || d.leanR ? `${Math.round(d.leanL || 0)}/${Math.round(d.leanR || 0)}` : '—'], ['Alerts', c2.crashes + c2.falls]];
  const tw = (W - 2 * P - 2 * 20) / 3;
  tiles.forEach(([l, v], i) => {
    const X = P + (i % 3) * (tw + 20), Y = y + Math.floor(i / 3) * 140;
    rr(X, Y, tw, 120, 22, CARD); font(48, 800); x.fillStyle = FG; x.fillText(String(v), X + 24, Y + 62); font(24, 500); x.fillStyle = MUTED; x.fillText(l, X + 24, Y + 100);
  });
  y += 3 * 140 + 10;

  // Detailed infographic panels, shared by the closure preview and gallery export.
  const events = d.hazards;
  const types = [['Potholes', c2.potholes], ['Speed breakers', c2.breakers], ['Small bumps', c2.smallBumps], ['Rumble strips', c2.strips], ['Rough stretches', c2.rough], ['Hard brakes', c2.hardBrakes], ['Hard accelerations', c2.hardAccels], ['Crash / fall alerts', c2.crashes+c2.falls]];
  const severityKeys = ['critical','severe','serious','moderate','warning','minor'];
  const severity = [...severityKeys.map(k=>[k,events.filter(e=>e.severity===k).length]), ['Other',events.filter(e=>!severityKeys.includes(e.severity)).length]];
  const colors = ['#ff718f','#ffb768','#e3dc79','#fa9b62','#9a84ff','#64c7ff','#f476c7','#8fd3a8'];
  const panel = (title, pairs, height) => {
    rr(P,y,W-2*P,height,26,CARD);
    font(32,800); x.fillStyle=FG; x.fillText(title,P+28,y+48);
    const max=Math.max(1,...pairs.map(p=>p[1]));
    pairs.forEach(([label,n],i)=>{
      const yy=y+83+i*42;
      font(25,500); x.fillStyle=MUTED; x.fillText(label,P+28,yy+22);
      rr(P+350,yy+4,480,18,9,LINE);
      if(n>0) rr(P+350,yy+4,480*n/max,18,9,colors[i%colors.length]);
      font(25,800); x.fillStyle=FG; x.textAlign='right'; x.fillText(String(n),W-P-28,yy+22); x.textAlign='left';
    });
    y+=height+24;
  };
  panel('Event overview • '+events.length+' recorded',types,390);
  panel('Severity distribution',severity,390);
  const minutes=new Map();
  for(const e of events) if(Number.isFinite(e.t)){const k=Math.floor(e.t/60000)*60000;minutes.set(k,(minutes.get(k)||0)+1);}
  const hot=[...minutes].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,5).map(([t,n])=>[fmtT(t),n]);
  panel('Peak activity minutes',hot.length?hot:[['No events',0]],310);
  const impacts=events.filter(e=>e.type==='pothole'&&Number.isFinite(e.p2pG));
  const rough=events.filter(e=>e.type==='rough'&&Number.isFinite(e.lengthM));
  const brake=events.filter(e=>e.type==='brake'&&Number.isFinite(e.peakG));
  const accel=events.filter(e=>e.type==='accel'&&Number.isFinite(e.peakG));
  const mean=(arr,key)=>arr.length?num(arr.reduce((a,e)=>a+e[key],0)/arr.length,2)+' g':'—';
  const metrics=[['Potholes / km',d.km>0?num(c2.potholes/d.km,2):'—'],['Peak pothole',impacts.length?num(impacts.reduce((a,e)=>Math.max(a,e.p2pG),0),2)+' g':'—'],['Logged rough length',rough.length?num(rough.reduce((a,e)=>a+e.lengthM,0))+' m':'—'],['Mean hard brake',mean(brake,'peakG')],['Mean hard accel.',mean(accel,'peakG')],['Mount shake',d.mountShake!=null?num(d.mountShake,2)+' m/s²':'—'],['Roughness',d.roughness!=null?num(d.roughness,2)+' m/s²':'—'],['Smoothness',d.score?.smooth??'—'],['Braking score',d.score?.braking??'—'],['Plate read',d.wrong.withPlate],['Likely no helmet',d.wrong.noHelmet],['Moving time',d.movingMs!=null?fmtDur(d.movingMs):'—']];
  font(32,800); x.fillStyle=FG; x.fillText('Road, riding & safety indicators',P,y+38); y+=64;
  metrics.forEach(([label,value],i)=>{
    const X=P+(i%3)*(tw+20),Y=y+Math.floor(i/3)*130;
    rr(X,Y,tw,114,20,CARD);font(33,800);x.fillStyle=ACC;x.fillText(String(value),X+20,Y+48,tw-40);
    font(23,500);x.fillStyle=MUTED;x.fillText(label,X+20,Y+87,tw-40);
  });
  y+=520;
  font(25,600);x.fillStyle=WARN;x.fillText('Data reliability • alerts are unconfirmed sensor estimates.',P,y+28,W-2*P);y+=46;
  font(24,500);x.fillStyle=MUTED;x.fillText('Logged rough segments may overlap. Missing data is shown as —.',P,y+24,W-2*P);y+=48;

  // notes
  for (const lines of noteLines) {
    const h = lines.length * 40 + 10; rr(P, y, 8, h, 4, WARN);
    font(30, 500); x.fillStyle = FG; lines.forEach((l, i) => x.fillText(l, P + 32, y + 32 + i * 40));
    y += h + 20;
  }
  font(24, 500); x.fillStyle = MUTED; x.fillText('Measured on the rider\'s phone by RideLens · \'—\' = not measured', P, H - 40);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Image could not be made'))), 'image/jpeg', quality));
}
