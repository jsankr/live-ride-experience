// Camera HUD layouts: how much riding data sits over the dashcam picture, chosen by the rider
// (Setup, or the layout pill on the camera screen). The same table as the app
// (lib/core/hud_layout.dart). CSS does the rest from #hud[data-hud-layout].
//
// Whatever the layout, alerts (wrong-side, crash, hazard) always show, and recording and
// detection keep running: a layout only changes what is drawn.
export const HUD_LAYOUTS = ['full', 'simple', 'minimal', 'map'];
export const HUD_LAYOUT_NAMES = { full: 'Full sensor data', simple: 'Simple', minimal: 'Minimal', map: 'Map overlay' };
export const HUD_LAYOUT_HINTS = {
  full: 'Everything: speed, turn, weather, lean and road graphs, ETA, traffic, ride stats, mini-map.',
  simple: 'Speed, next turn, weather and AQI, ETA, traffic, mini-map. No graphs or ride stats.',
  minimal: 'Speed and the next turn only.',
  map: 'No sensor data: a see-through map over the whole picture, with the next turn, temperature and AQI, and traffic.',
};

// what each layout shows (alerts: always)
export function hudParts(layout) {
  switch (layout) {
    case 'simple': return { speed: true, turn: true, weather: true, eta: true, traffic: true, miniMap: true, graphs: false, stats: false, bigMap: false, alerts: true };
    case 'minimal': return { speed: true, turn: true, weather: false, eta: false, traffic: false, miniMap: false, graphs: false, stats: false, bigMap: false, alerts: true };
    case 'map': return { speed: false, turn: true, weather: true, eta: false, traffic: true, miniMap: false, graphs: false, stats: false, bigMap: true, alerts: true };
    default: return { speed: true, turn: true, weather: true, eta: true, traffic: true, miniMap: true, graphs: true, stats: true, bigMap: false, alerts: true };
  }
}

export const nextHudLayout = (layout) => HUD_LAYOUTS[(HUD_LAYOUTS.indexOf(layout) + 1) % HUD_LAYOUTS.length];

// Apply to the HUD element: CSS hides / enlarges parts from the attribute; the map is told its
// new size (Leaflet re-measures on a window resize).
export function applyHudLayout(hud, layout) {
  const l = HUD_LAYOUTS.includes(layout) ? layout : 'full';
  if (hud) hud.dataset.hudLayout = l;
  globalThis.dispatchEvent?.(new Event('resize'));
  return hudParts(l);
}
