// Weather strip on the full-screen camera HUD: one small animated picture of the sky (sun,
// clouds, dark clouds, fog, drizzle, rain, heavy rain, thunderstorm, wind streaks when windy,
// heat shimmer when hot), °C with its trend, the CPCB India AQI in its colour, rain status
// ("Rain in ~20 min"), visibility and wind. Small and translucent; rain is animated only in
// this strip, never over the camera picture. Lights up briefly when rain arrives or the
// temperature moves.
//
// Refreshed every 30 min, after 3 km, or every 10 min while it rains or rain is near. Weather
// is per ~1 km cell, so it does not wait for a navigation-grade GPS fix: indoors, before the
// first fix or with no signal it uses the browser's last known / network position.
import { airCell, loadAirQuality } from './air-quality.js';
import { hudConditions, differs, weatherDue, isWet, loadHudWeather, AQI_COLORS } from './sky.js';

/** The data side (no DOM): exported for tests. */
export function createWeatherFeed({
  getFix, enabled = () => true, roughLocate, loadWeather = loadHudWeather, loadAir = loadAirQuality,
  onChange = () => {}, now = () => Date.now(),
}) {
  const st = { sky: null, wait: null, changedAt: 0 };
  let weather = null, air = null, tempBefore = null;
  let weatherAt = null, weatherPos = null, lastTry = 0, lastAirTry = 0;
  let rough = null, roughAt = -Infinity, roughBusy = false;

  const update = () => {
    if (!weather) return; // AQI alone is not a weather strip
    const next = hudConditions(weather, air, tempBefore);
    if (differs(next, st.sky)) st.changedAt = now();
    st.sky = next;
    onChange(st);
  };
  const setWait = (w) => { if (!st.sky && st.wait !== w) { st.wait = w; onChange(st); } };

  async function seedRough() {
    const t = now();
    if (roughBusy || !roughLocate || t - roughAt < 5 * 60000) return;
    roughBusy = true; roughAt = t;
    try {
      const p = await roughLocate();
      if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) { rough = { lat: p.lat, lon: p.lon }; lastTry = 0; tick(); }
      else roughAt = t - 4 * 60000;
    } catch { roughAt = t - 4 * 60000; } // try again in a minute
    finally { roughBusy = false; }
  }

  function tick() {
    if (!enabled()) return;
    const f = getFix();
    const pos = f && Number.isFinite(f.lat) && Number.isFinite(f.lon) ? { lat: f.lat, lon: f.lon } : rough;
    if (!pos) { setWait('locating'); seedRough(); return; }
    const t = now();
    const cell = airCell(pos);
    const sky = st.sky;
    const wet = (sky && (isWet(sky.kind) || sky.rainInMin != null)) || (sky?.rainChance ?? 0) >= 50;
    if (t - lastTry > 60000 && weatherDue({ now: t, lastAt: weatherAt, lastPos: weatherPos, pos, wet })) {
      lastTry = t;
      const due = weatherAt == null || t - weatherAt >= 25 * 60000;
      setWait('loading');
      Promise.resolve().then(() => loadWeather(cell)).then((w) => {
        const before = weather?.temperature_2m;
        if (Number.isFinite(before)) tempBefore = before; // the trend compares weather readings, not AQI updates
        weather = w; weatherAt = t; weatherPos = pos; st.wait = null;
        update();
      }).catch(() => setWait('offline'));
      if (due || !air) lastAirTry = 0; // AQI is hourly data: on the weather's schedule
    }
    if (t - lastAirTry > (air?.cell === cell ? 30 * 60000 : 60000)) {
      lastAirTry = t;
      Promise.resolve().then(() => loadAir(cell)).then((a) => { air = { ...a, cell }; update(); }).catch(() => {});
    }
  }
  return { state: st, tick };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SPOKEN = { sunny: 'sunny', clearNight: 'clear night', partlyCloudy: 'partly cloudy', cloudy: 'cloudy', overcast: 'dark clouds',
  fog: 'fog', drizzle: 'drizzle', rain: 'rain', heavyRain: 'heavy rain', storm: 'thunderstorm' };
const ARROW_UP = '<svg class="hud-wx-trend up" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ARROW_DOWN = '<svg class="hud-wx-trend down" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v15M6 13l6 6 6-6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The strip's markup (text and AQI chip; the sky picture is a canvas). Exported for tests. */
export function stripHtml(s) {
  const temp = s.tempC == null ? '—' : `${Math.round(s.tempC)}°C`;
  const color = AQI_COLORS[s.aqiLabel] ?? '#9E9E9E';
  // each reading stays in one piece; a line breaks only between readings (narrow phones)
  const keep = (xs) => xs.filter(Boolean).map((x) => x.replace(/ /g, '\u00a0'));
  const line2 = keep([`${s.aqiLabel} air`, s.visLine]);
  const line3 = keep([s.rainLine, s.windy && s.windKmh != null ? `Wind ${Math.round(s.windKmh)} km/h` : null]);
  return `<canvas class="hud-wx-sky" width="40" height="36" aria-hidden="true"></canvas><span class="hud-wx-text">`
    + `<span class="hud-wx-l1"><b class="hud-wx-temp${s.hot ? ' hot' : ''}">${esc(temp)}</b>${s.trend > 0 ? ARROW_UP : s.trend < 0 ? ARROW_DOWN : ''}`
    + `<span class="hud-wx-aqi" style="background:${color};color:${luminance(color) > 0.5 ? '#000' : '#fff'}">AQI ${s.aqi ?? '—'}</span></span>`
    + `<span class="hud-wx-line">${esc(line2.join(' · '))}</span>`
    + (line3.length ? `<span class="hud-wx-line">${esc(line3.join(' · '))}</span>` : '')
    + '</span>';
}
export function stripLabel(s) {
  const temp = s.tempC == null ? 'temperature unavailable' : `${Math.round(s.tempC)} °C${s.trend > 0 ? ' and rising' : s.trend < 0 ? ' and falling' : ''}`;
  return `Weather: ${SPOKEN[s.kind]}, ${temp}, India AQI ${s.aqi ?? 'unavailable'} ${s.aqiLabel}${[s.visLine, s.rainLine].filter(Boolean).map((x) => `, ${x}`).join('')}`;
}
export const WAIT_TEXT = { locating: 'Weather · finding your location', loading: 'Weather · loading', offline: 'Weather · no network, retrying' };

/** The full-screen HUD's weather strip. el: the #hudWx container. */
export function createHudWeather({ el, getFix, enabled = () => true }) {
  let timer = null, raf = 0, freshTimer = null, shown = '', kind = null;
  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const roughLocate = () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('no geolocation'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }), reject,
      { enableHighAccuracy: false, maximumAge: 30 * 60000, timeout: 20000 });
  });

  const render = (st) => {
    if (!el) return;
    const s = st.sky;
    if (!enabled() || (!s && !st.wait)) { el.hidden = true; return; }
    el.hidden = false;
    if (!s) {
      const html = `<span class="hud-wx-wait">${WAIT_TEXT[st.wait]}</span>`;
      if (html !== shown) { el.innerHTML = html; shown = html; el.classList.add('waiting'); el.setAttribute('aria-label', WAIT_TEXT[st.wait]); }
      return;
    }
    const html = stripHtml(s);
    if (html !== shown) { el.innerHTML = html; shown = html; el.classList.remove('waiting'); el.setAttribute('aria-label', stripLabel(s)); }
    kind = s;
    const fresh = Date.now() - st.changedAt < 6000;
    el.classList.toggle('fresh', fresh);
    clearTimeout(freshTimer);
    if (fresh) freshTimer = setTimeout(() => el.classList.remove('fresh'), 6000 - (Date.now() - st.changedAt));
    draw();
  };

  let lastFrame = 0;
  function draw(ts = performance.now()) {
    raf = 0;
    const c = el?.querySelector('canvas.hud-wx-sky');
    if (!c || !kind || el.hidden) return;
    if (ts - lastFrame >= 45) { // ~20 frames a second is plenty for a 40 px picture
      lastFrame = ts;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (c.width !== 40 * dpr) { c.width = 40 * dpr; c.height = 36 * dpr; }
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, 40, 36);
      paintSky(g, 40, 36, kind, reduceMotion() ? 0.3 : (ts / 3000) % 1);
    }
    if (!reduceMotion() && timer) raf = requestAnimationFrame(draw);
  }

  const feed = createWeatherFeed({ getFix, enabled, roughLocate, onChange: render });
  return {
    feed,
    start() {
      if (timer) return;
      timer = setInterval(feed.tick, 30000);
      feed.tick();
      render(feed.state);
    },
    stop() {
      clearInterval(timer); timer = null;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      if (el) el.hidden = true;
    },
  };
}

/** Draws the sky in a w×h box; t runs 0..1 and loops. Same picture as the mobile app. */
export function paintSky(g, w, h, s, t) {
  const TAU = Math.PI * 2;
  const drift = (amp, phase = 0) => Math.sin((t + phase) * TAU) * amp;
  const circle = (x, y, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  const line = (x1, y1, x2, y2, col, width) => { g.strokeStyle = col; g.lineWidth = width; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
  const sun = (x, y, r, hot) => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8 + t / 8) * TAU, pulse = 1 + 0.12 * Math.sin((t * 2 + i / 8) * TAU);
      line(x + Math.cos(a) * r * 1.35, y + Math.sin(a) * r * 1.35, x + Math.cos(a) * r * 1.8 * pulse, y + Math.sin(a) * r * 1.8 * pulse, hot ? '#FF7043' : '#FFCA28', 2);
    }
    circle(x, y, r, hot ? '#FF8F00' : '#FFD54F');
  };
  const cloud = (x, y, r, col) => {
    circle(x - r * 0.9, y + r * 0.2, r * 0.7, col);
    circle(x, y - r * 0.15, r, col);
    circle(x + r * 0.95, y + r * 0.2, r * 0.75, col);
    g.beginPath(); g.roundRect ? g.roundRect(x - r * 1.55, y + r * 0.05, r * 3.2, r * 0.85, r * 0.45) : g.rect(x - r * 1.55, y + r * 0.05, r * 3.2, r * 0.85); g.fill();
  };
  const moon = (x, y, r) => {
    g.save(); g.beginPath(); g.arc(x, y, r, 0, TAU); g.arc(x + r * 0.5, y - r * 0.3, r * 0.85, 0, TAU, true); g.fillStyle = '#FFF59D'; g.fill('evenodd'); g.restore();
    const tw = 0.5 + 0.5 * Math.sin(t * TAU);
    g.globalAlpha = 0.5 + 0.5 * tw; circle(x + r * 1.2, y - r * 0.6, 1.4 + tw, '#fff'); g.globalAlpha = 1;
  };
  const drops = (n, len, col, slant) => {
    const top = h * 0.5, span = h * 0.55;
    g.globalAlpha = 1;
    for (let i = 0; i < n; i++) {
      const ph = (t * 2 + i * 0.618) % 1;
      const x = w * (0.18 + 0.64 * ((i * 0.37) % 1)) - slant * ph * w * 0.3, y = top + ph * span;
      if (y > h) continue;
      g.globalAlpha = 1 - ph * 0.6;
      line(x, y, x - slant * len, y + len * 0.6, col, 1.6);
    }
    g.globalAlpha = 1;
  };
  switch (s.kind) {
    case 'sunny':
      sun(w * 0.5, h * 0.42, h * 0.2, s.hot);
      if (s.hot) { // heat shimmer rising from the ground
        for (let i = 0; i < 3; i++) {
          const ph = (t + i / 3) % 1, x = w * (0.25 + i * 0.25), y = h * (1 - ph * 0.3);
          g.globalAlpha = Math.sin(ph * Math.PI); g.strokeStyle = '#FF7043'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x, y);
          for (let k = 1; k <= 4; k++) g.lineTo(x + (k % 2 ? 2.5 : -2.5), y - k * 2.2);
          g.stroke();
        }
        g.globalAlpha = 1;
      }
      break;
    case 'clearNight': moon(w * 0.5, h * 0.45, h * 0.24); break;
    case 'partlyCloudy': // the moon behind the cloud after sunset (Open-Meteo is_day)
      if (s.isDay === false) moon(w * 0.36, h * 0.38, h * 0.19); else sun(w * 0.36, h * 0.36, h * 0.16, s.hot);
      cloud(w * 0.58 + drift(w * 0.06), h * 0.62, h * 0.2, '#F5F5F5'); break;
    case 'cloudy': cloud(w * 0.38 + drift(w * 0.05, 0.3), h * 0.4, h * 0.17, '#CFD8DC'); cloud(w * 0.6 + drift(w * 0.07), h * 0.62, h * 0.21, '#F5F5F5'); break;
    case 'overcast': cloud(w * 0.36 + drift(w * 0.05, 0.3), h * 0.42, h * 0.19, '#546E7A'); cloud(w * 0.6 + drift(w * 0.06), h * 0.6, h * 0.22, '#37474F'); break;
    case 'fog':
      cloud(w * 0.5, h * 0.36, h * 0.17, '#B0BEC5');
      for (let i = 0; i < 3; i++) { const dx = Math.sin((t + i / 3) * TAU) * w * 0.08, y = h * (0.66 + i * 0.12); line(w * 0.15 + dx, y, w * 0.85 + dx, y, 'rgba(207,216,220,.87)', 2.2); }
      break;
    case 'drizzle': cloud(w * 0.5, h * 0.36, h * 0.2, '#90A4AE'); drops(5, h * 0.12, '#81D4FA', 0); break;
    case 'rain': cloud(w * 0.5, h * 0.34, h * 0.21, '#607D8B'); drops(7, h * 0.18, '#4FC3F7', 0.1); break;
    case 'heavyRain': cloud(w * 0.5, h * 0.32, h * 0.22, '#37474F'); drops(11, h * 0.22, '#29B6F6', 0.25); break;
    case 'storm':
      cloud(w * 0.5, h * 0.3, h * 0.22, '#263238'); drops(9, h * 0.2, '#4FC3F7', 0.3);
      if ((t > 0.1 && t < 0.18) || (t > 0.24 && t < 0.29)) { // lightning: two flashes per loop
        g.fillStyle = '#FFEB3B'; g.beginPath();
        [[0.56, 0.42], [0.44, 0.66], [0.53, 0.66], [0.42, 0.95], [0.64, 0.6], [0.54, 0.6]].forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
        g.closePath(); g.fill();
      }
      break;
    default: break;
  }
  if (s.windy) {
    g.lineWidth = 1.6; g.lineCap = 'round'; g.strokeStyle = '#fff';
    for (let i = 0; i < 3; i++) {
      const ph = (t + i / 3) % 1, x0 = -w * 0.3 + ph * w * 1.2, y = h * (0.25 + i * 0.25);
      g.globalAlpha = 0.85 * Math.sin(ph * Math.PI);
      g.beginPath(); g.moveTo(x0, y); g.quadraticCurveTo(x0 + w * 0.25, y - 3, x0 + w * 0.45, y); g.arc(x0 + w * 0.45, y - 3, 3, Math.PI / 2, -Math.PI / 2, true); g.stroke();
    }
    g.globalAlpha = 1;
  }
}
