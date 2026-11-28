import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hudConditions, differs, weatherDue, rainStartsIn, SKY, AQI_COLORS } from '../public/js/sky.js';
import { createWeatherFeed, stripHtml, stripLabel, paintSky, WAIT_TEXT } from '../public/js/hud-weather.js';

const chennai = { lat: 13.0827, lon: 80.2707 };
const flush = () => new Promise((r) => setTimeout(r, 0));

test('weather codes and measurements pick the sky picture', () => {
  const k = (w) => hudConditions(w, null).kind;
  assert.equal(k({ weather_code: 0, is_day: 1 }), 'sunny');
  assert.equal(k({ weather_code: 0, is_day: 0 }), 'clearNight');
  assert.equal(k({ weather_code: 1 }), 'partlyCloudy');
  assert.equal(k({ weather_code: 2 }), 'cloudy');
  assert.equal(k({ weather_code: 3 }), 'overcast');
  assert.equal(k({ weather_code: 45 }), 'fog');
  assert.equal(k({ weather_code: 2, visibility: 600 }), 'fog');
  assert.equal(k({ weather_code: 51 }), 'drizzle');
  assert.equal(k({ weather_code: 61 }), 'rain');
  assert.equal(k({ weather_code: 3, precipitation: 0.5 }), 'rain', 'measured rain beats the code');
  assert.equal(k({ weather_code: 65 }), 'heavyRain');
  assert.equal(k({ weather_code: 61, precipitation: 3 }), 'heavyRain');
  assert.equal(k({ weather_code: 95 }), 'storm');
});

test('the strip reads like the mobile app: °C, India AQI, rain, visibility, wind, heat', () => {
  const s = hudConditions({ weather_code: 0, is_day: 1, temperature_2m: 36.4, visibility: 24140, wind_speed_10m: 34 }, { india_aqi: 142 });
  assert.equal(s.hot, true);
  assert.equal(s.windy, true);
  assert.equal(s.aqi, 142);
  assert.equal(s.aqiLabel, 'Moderate');
  assert.equal(s.visLine, 'Vis 10+ km');
  assert.equal(hudConditions({ visibility: 3200 }, null).visLine, 'Vis 3.2 km');
  assert.equal(hudConditions({ visibility: 430 }, null).visLine, 'Vis 450 m');
  assert.equal(hudConditions({ weather_code: 2, rainInMin: 20 }, null).rainLine, 'Rain in ~20 min');
  assert.equal(hudConditions({ weather_code: 2, rainInMin: 4 }, null).rainLine, 'Rain in minutes');
  assert.equal(hudConditions({ weather_code: 2, probability: 60 }, null).rainLine, 'Rain 60%');
  assert.equal(hudConditions({ weather_code: 61, rainInMin: 20 }, null).rainInMin, null, 'already raining: no countdown');
  assert.equal(hudConditions({ weather_code: 0, temperature_2m: 38, precipitation: 1 }, null).hot, false, 'not "hot" in the rain');
  assert.equal(hudConditions({}, null).aqiLabel, 'Unavailable');
  for (const label of ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very poor', 'Severe', 'Unavailable']) assert.ok(AQI_COLORS[label], label);
});

test('trend: rising / falling only for a change of 1 °C or more', () => {
  assert.equal(hudConditions({ temperature_2m: 31 }, null, 29.5).trend, 1);
  assert.equal(hudConditions({ temperature_2m: 28 }, null, 29.5).trend, -1);
  assert.equal(hudConditions({ temperature_2m: 30 }, null, 29.5).trend, 0);
  assert.equal(hudConditions({ temperature_2m: 30 }, null, null).trend, 0);
});

test('a change worth noticing: rain arriving, 1 °C, AQI band, rain countdown', () => {
  const a = hudConditions({ weather_code: 2, temperature_2m: 30 }, { india_aqi: 80 });
  assert.equal(differs(a, null), true);
  assert.equal(differs(a, hudConditions({ weather_code: 2, temperature_2m: 30.4 }, { india_aqi: 90 })), false);
  assert.equal(differs(a, hudConditions({ weather_code: 61, temperature_2m: 30 }, { india_aqi: 80 })), true);
  assert.equal(differs(a, hudConditions({ weather_code: 2, temperature_2m: 31.2 }, { india_aqi: 80 })), true);
  assert.equal(differs(a, hudConditions({ weather_code: 2, temperature_2m: 30 }, { india_aqi: 120 })), true);
  assert.equal(differs(a, hudConditions({ weather_code: 2, temperature_2m: 30, rainInMin: 15 }, { india_aqi: 80 })), true);
});

test('refresh: every 30 min, after 3 km, every 10 min when wet', () => {
  const now = 1e9;
  assert.equal(weatherDue({ now, pos: chennai }), true, 'first reading');
  assert.equal(weatherDue({ now, lastAt: now - 20 * 60000, lastPos: chennai, pos: chennai }), false);
  assert.equal(weatherDue({ now, lastAt: now - 30 * 60000, lastPos: chennai, pos: chennai }), true);
  assert.equal(weatherDue({ now, lastAt: now - 11 * 60000, lastPos: chennai, pos: chennai, wet: true }), true);
  assert.equal(weatherDue({ now, lastAt: now - 60000, lastPos: chennai, pos: { lat: chennai.lat + 0.03, lon: chennai.lon } }), true, '3.3 km away');
  assert.equal(weatherDue({ now, lastAt: now - 60000, lastPos: chennai, pos: { lat: chennai.lat + 0.02, lon: chennai.lon } }), false, '2.2 km');
});

test('rain in N minutes from the 15-minute forecast', () => {
  const times = ['2026-11-28T12:00', '2026-11-28T12:15', '2026-11-28T12:30', '2026-11-28T12:45', '2026-11-28T13:00'];
  assert.equal(rainStartsIn(times, [0, 0, 0.4, 1, 1], '2026-11-28T12:05'), 25);
  assert.equal(rainStartsIn(times, [0.3, 0.5, 0, 0, 0], '2026-11-28T12:05'), null, 'raining now');
  assert.equal(rainStartsIn(times, [0, 0, 0, 0, 0], '2026-11-28T12:05'), null);
  assert.equal(rainStartsIn(null, null, '2026-11-28T12:05'), null);
});

test('without a GPS fix the strip uses a rough position: finding location -> loading -> weather', async () => {
  let fix = null, roughCalls = 0, cells = [];
  const states = [];
  const feed = createWeatherFeed({
    getFix: () => fix,
    roughLocate: async () => { roughCalls++; return { lat: 13.08, lon: 80.27 }; },
    loadWeather: async (cell) => { cells.push(cell); return { weather_code: 61, temperature_2m: 27, visibility: 4000 }; },
    loadAir: async () => ({ india_aqi: 95 }),
    onChange: (st) => states.push(st.sky ? 'sky' : st.wait),
  });
  feed.tick();
  assert.equal(states[0], 'locating');
  await flush(); await flush(); await flush();
  assert.equal(roughCalls, 1);
  assert.deepEqual(cells, ['13.08,80.27']);
  assert.ok(states.includes('loading'));
  assert.equal(feed.state.sky.kind, 'rain');
  assert.equal(feed.state.sky.aqi, 95);
  assert.equal(feed.state.wait, null);
});

test('no network: the strip says so instead of vanishing', async () => {
  const feed = createWeatherFeed({ getFix: () => chennai, loadWeather: async () => { throw new Error('offline'); }, loadAir: async () => { throw new Error('offline'); } });
  feed.tick();
  await flush(); await flush();
  assert.equal(feed.state.sky, null);
  assert.equal(feed.state.wait, 'offline');
  assert.match(WAIT_TEXT.offline, /no network/);
});

test('the trend compares weather readings, so an AQI update does not reset it', async () => {
  let t = 1e9, temp = 29;
  const feed = createWeatherFeed({
    getFix: () => chennai, now: () => t,
    loadWeather: async () => ({ weather_code: 1, temperature_2m: temp }),
    loadAir: async () => ({ india_aqi: 60 }),
  });
  feed.tick(); await flush(); await flush();
  assert.equal(feed.state.sky.trend, 0);
  t += 31 * 60000; temp = 31;
  feed.tick(); await flush(); await flush();
  assert.equal(feed.state.sky.trend, 1, 'warmer than the reading before');
  assert.equal(feed.state.sky.aqi, 60);
});

test('only the strip animates rain: no full-screen overlay on the camera', async () => {
  const html = stripHtml(hudConditions({ weather_code: 65, temperature_2m: 26 }, { india_aqi: 40 }));
  assert.match(html, /<canvas class="hud-wx-sky" width="40" height="36"/);
  assert.match(html, /AQI 40/);
  assert.match(html, /Heavy\u00a0rain/);
  const shell = await readFile('src/Shell.jsx', 'utf8');
  const css = await readFile('public/styles.css', 'utf8');
  assert.ok(shell.includes('id="hudWx"'));
  assert.ok(!/rain-overlay|rainOverlay/i.test(shell + css), 'no rain layer over the picture');
});

test('trend arrow is a drawn icon (no font glyph) and the label speaks it', () => {
  const s = hudConditions({ weather_code: 0, temperature_2m: 33 }, { india_aqi: 210 }, 31);
  const html = stripHtml(s);
  assert.match(html, /hud-wx-trend up/);
  assert.ok(!/[↑↓]/.test(html));
  assert.match(stripLabel(s), /33 °C and rising, India AQI 210 Poor/);
});

test('every sky picture draws at every phase', () => {
  const calls = { n: 0 };
  const g = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => { calls.n++; }), set: (o, k, v) => { o[k] = v; return true; } });
  for (const kind of SKY) for (const t of [0, 0.15, 0.5, 0.99]) for (const windy of [false, true]) paintSky(g, 40, 36, { kind, windy, hot: kind === 'sunny' }, t);
  assert.ok(calls.n > 1000);
});

test('partly cloudy at night: the moon behind the cloud, never the sun', () => {
  const colours = (sky) => {
    const seen = new Set();
    const g = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { if (k === 'fillStyle' || k === 'strokeStyle') seen.add(v); o[k] = v; return true; } });
    paintSky(g, 40, 36, sky, 0.4);
    return seen;
  };
  const night = colours(hudConditions({ weather_code: 1, is_day: 0, temperature_2m: 25 }, null));
  assert.ok(night.has('#FFF59D'), 'moon');
  assert.ok(!night.has('#FFD54F') && !night.has('#FFCA28'), 'no sun at night');
  const day = colours(hudConditions({ weather_code: 1, is_day: 1, temperature_2m: 25 }, null));
  assert.ok(day.has('#FFD54F') && !day.has('#FFF59D'));
  assert.equal(hudConditions({ weather_code: 0, is_day: 0, temperature_2m: 36 }, null).hot, false, 'no heat shimmer at night');
});
