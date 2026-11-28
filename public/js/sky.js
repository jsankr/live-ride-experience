// The camera HUD's weather strip: what the sky is doing (one animated picture), the
// temperature and its trend, the CPCB India AQI, rain and visibility, from Open-Meteo.
// Pure logic plus the forecast request; the drawing lives in hud-weather.js.
// Same rules as the mobile app (lib/core/sky.dart). Tested in test/sky.test.mjs.
import { airCategory } from './air-quality.js';
import { dist } from './nav.js';

export const SKY = ['sunny', 'clearNight', 'partlyCloudy', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'heavyRain', 'storm'];
const WET = new Set(['drizzle', 'rain', 'heavyRain', 'storm']);
export const isWet = (kind) => WET.has(kind);

// CPCB's colours for the India AQI categories (cpcb.nic.in)
export const AQI_COLORS = {
  Good: '#00B050', Satisfactory: '#92D050', Moderate: '#FFFF00',
  Poor: '#FF9900', 'Very poor': '#FF0000', Severe: '#C00000', Unavailable: '#9E9E9E',
};

const num = (v) => (Number.isFinite(v) ? v : null);

/** Open-Meteo current weather (+ visibility, chance, rainInMin) and AQI -> what the HUD shows. */
export function hudConditions(weather, air, previousTempC = null) {
  const code = num(weather?.weather_code);
  const precip = num(weather?.precipitation) ?? 0;
  const isDay = weather?.is_day !== 0;
  const vis = num(weather?.visibility);
  const wind = num(weather?.wind_speed_10m);
  const gust = num(weather?.wind_gusts_10m);
  const temp = num(weather?.temperature_2m);
  const prob = num(weather?.probability);
  const rainIn = num(weather?.rainInMin);
  let kind;
  if (code == null) kind = isDay ? 'partlyCloudy' : 'clearNight';
  else if (code >= 95) kind = 'storm';
  else if (precip >= 2.5 || [65, 67, 82].includes(code)) kind = 'heavyRain';
  else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82) || precip >= 0.3) kind = 'rain';
  else if ((code >= 51 && code <= 57) || precip > 0) kind = 'drizzle';
  else if (code === 45 || code === 48 || (vis != null && vis < 1000)) kind = 'fog';
  else if (code === 3) kind = 'overcast';
  else if (code === 2) kind = 'cloudy';
  else if (code === 1) kind = 'partlyCloudy';
  else kind = isDay ? 'sunny' : 'clearNight';
  const wet = isWet(kind);
  const aqi = num(air?.india_aqi);
  const rainLine = {
    storm: 'Thunderstorm', heavyRain: 'Heavy rain', rain: 'Raining', drizzle: 'Drizzle',
  }[kind] ?? (rainIn != null
    // ~: outside Europe / North America Open-Meteo's 15-minute steps are interpolated from hourly forecasts
    ? `Rain in ${rainIn <= 5 ? 'minutes' : `~${Math.round(rainIn)} min`}`
    : prob != null && prob >= 30 ? `Rain ${Math.round(prob)}%` : null);
  let visLine = null;
  if (vis != null) {
    visLine = vis >= 10000 ? 'Vis 10+ km' : vis >= 1000 ? `Vis ${(vis / 1000).toFixed(vis < 5000 ? 1 : 0)} km` : `Vis ${Math.round(vis / 50) * 50} m`;
  }
  return {
    kind, isDay, tempC: temp, windKmh: wind,
    windy: (wind ?? 0) >= 30 || (gust ?? 0) >= 45,
    hot: (temp ?? 0) >= 35 && !wet && isDay, // heat shimmer and an orange sun belong to the day
    trend: temp == null || previousTempC == null || Math.abs(temp - previousTempC) < 1 ? 0 : temp > previousTempC ? 1 : -1,
    aqi, aqiLabel: airCategory(aqi ?? NaN).label, visM: vis, rainChance: prob, rainLine, visLine,
    rainInMin: wet ? null : rainIn,
  };
}

/** The picture or a number worth noticing changed: the HUD draws attention to it. */
export function differs(a, b) {
  return !b || a.kind !== b.kind || a.windy !== b.windy || a.hot !== b.hot || a.aqiLabel !== b.aqiLabel
    || Math.abs((a.tempC ?? 0) - (b.tempC ?? 0)) >= 1 || (a.rainInMin == null) !== (b.rainInMin == null);
}

/** Fetch again every 30 min, after moving 3 km, or every 10 min while it rains or rain is likely. */
export function weatherDue({ now, lastAt, lastPos, pos, wet = false }) {
  if (lastAt == null || !lastPos) return true;
  if (now - lastAt >= (wet ? 10 : 30) * 60000) return true;
  return dist(lastPos, pos) >= 3000;
}

/** Minutes until rain starts within the next hour, from 15-minute precipitation (GMT times);
 * null if none, or if it already rains now. */
export function rainStartsIn(times, mm, nowIso) {
  if (!Array.isArray(times) || !Array.isArray(mm)) return null;
  const now = Date.parse(`${nowIso}Z`);
  if (!Number.isFinite(now)) return null;
  for (let i = 0; i < Math.min(times.length, mm.length); i++) {
    const t = Date.parse(`${times[i]}Z`);
    if (!Number.isFinite(t)) continue;
    const dt = Math.round((t - now) / 60000);
    if (dt < -14 || dt > 60) continue; // the current slot through the next hour
    if ((mm[i] ?? 0) >= 0.1) return dt <= 0 ? null : dt;
  }
  return null;
}

/** Current conditions for a ~1 km cell ("13.08,80.27"), with visibility, rain chance and
 * minutes until rain. No key needed. */
export async function loadHudWeather(cell, signal) {
  const [latitude, longitude] = cell.split(',');
  const params = new URLSearchParams({
    latitude, longitude,
    current: 'temperature_2m,weather_code,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day',
    hourly: 'visibility,precipitation_probability', forecast_days: '2', timezone: 'GMT',
    minutely_15: 'precipitation', forecast_minutely_15: '5',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal });
  if (!response.ok) throw new Error('Forecast request failed');
  const j = await response.json();
  const cur = j.current;
  if (!cur?.time) throw new Error('Forecast has no current conditions');
  const slot = j.hourly?.time?.indexOf(`${cur.time.slice(0, 13)}:00`) ?? -1;
  return {
    ...cur,
    visibility: slot >= 0 ? j.hourly.visibility?.[slot] ?? null : null,
    probability: slot >= 0 ? j.hourly.precipitation_probability?.[slot] ?? null : null,
    rainInMin: rainStartsIn(j.minutely_15?.time, j.minutely_15?.precipitation, cur.time),
    cell,
  };
}
