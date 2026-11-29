// Visual themes ("skins") modelled on the rider's ChatGPT mockups (Nov 2026): glass cards
// with glowing edges over drawn scenery. A skin only sets colour tokens and background
// art; it never changes what is measured or shown. 'classic' keeps the original look.
//
// Each skin: tokens (CSS custom properties the stylesheets already use, plus a few
// skin-only ones) and an art palette used to draw the scenery as SVG.

const dark = (o) => ({ scheme: 'dark', ...o });

export const SKINS = {
  obsidian: dark({ name: 'Obsidian Green', from: 'H', page: '#050a07', panel: ['#0f1a13', '#070d0a'], edge: '#7ddc5c', text: '#eef7ea', text2: '#c6d8c0', muted: '#93ab8f', accent: '#8fe36b', accent2: '#c7f59a', violet: '#a8e47a', on: '#06110a',
    art: { sky: ['#05100a', '#0b2416'], ridges: ['#0d2417', '#0a1c12', '#06120b'], fog: '#2c6b3a', glow: '#8fe36b', stars: true, moon: false } }),
  emerald: dark({ name: 'Emerald Glass', from: 'B', page: '#04110a', panel: ['#0d2a1a', '#06160d'], edge: '#3fd47a', text: '#ecfbf1', text2: '#bfe3cb', muted: '#8fb89c', accent: '#46e08a', accent2: '#b6f5cf', violet: '#7ee8b0', on: '#03150b',
    art: { sky: ['#0a2a18', '#1d4a2c'], ridges: ['#16402a', '#0f3220', '#082214'], fog: '#5fbf86', glow: '#5af09c', stars: false, moon: false } }),
  midnight: dark({ name: 'Midnight Analytics', from: 'A', page: '#06121a', panel: ['#0d2430', '#07161e'], edge: '#2bd38a', text: '#e9f6f8', text2: '#b9d6dc', muted: '#88a9b1', accent: '#36e08f', accent2: '#8df0c2', violet: '#5fd3c0', on: '#03160d',
    art: { sky: ['#071a26', '#0f3040'], ridges: ['#123545', '#0c2633', '#071823'], fog: '#2b8a7a', glow: '#36e08f', stars: true, moon: true } }),
  neonteal: dark({ name: 'Neon Teal', from: 'G', page: '#03100f', panel: ['#0a2422', '#051514'], edge: '#1fe0c0', text: '#e8fbf8', text2: '#b4e0da', muted: '#7fb0a9', accent: '#22e6c5', accent2: '#9af5e6', violet: '#6fd8f0', on: '#021412',
    art: { sky: ['#031614', '#0b2e2b'], ridges: ['#0c3330', '#082624', '#041816'], fog: '#1aa892', glow: '#22e6c5', stars: true, moon: false } }),
  aqua: dark({ name: 'Aqua Liquid Glass', from: 'F', page: '#062634', panel: ['#11485a', '#0a2c3b'], edge: '#7ff3e0', text: '#effcfd', text2: '#c3e6ec', muted: '#93bfc8', accent: '#45f0cf', accent2: '#b5fff1', violet: '#a99cff', on: '#022019',
    art: { sky: ['#0b4a5c', '#1b7a86'], ridges: ['#18606a', '#0f4a57', '#0a3644'], fog: '#5fe0d0', glow: '#45f0cf', stars: false, moon: false } }),
  cyber: dark({ name: 'Cyber Technical', from: 'I', page: '#020d10', panel: ['#08222a', '#041419'], edge: '#22d3ee', text: '#e6fbff', text2: '#b0dde6', muted: '#7eaab4', accent: '#b5f23d', accent2: '#22d3ee', violet: '#22d3ee', on: '#0a1402',
    art: { sky: ['#021216', '#062a33'], ridges: ['#0a2f38', '#07232b', '#04171d'], fog: '#1b8fa3', glow: '#b5f23d', stars: true, moon: false } }),
  neonsport: dark({ name: 'Neon Sport', from: 'J', page: '#06050b', panel: ['#1a0d1c', '#0b0710'], edge: '#ff2d95', text: '#fbeef6', text2: '#e3c3d6', muted: '#b28fa5', accent: '#ff3d9e', accent2: '#3ee6f0', violet: '#3ee6f0', on: '#1a0210',
    art: { sky: ['#0a0614', '#2a0f2e'], ridges: ['#24102a', '#1a0b1f', '#0f0714'], fog: '#7a1f5e', glow: '#ff3d9e', stars: true, moon: false } }),
  amber: dark({ name: 'Amber Touring', from: 'C', page: '#0d0905', panel: ['#22170d', '#120c07'], edge: '#ff8a1f', text: '#fbf3ea', text2: '#e6cfb7', muted: '#b39a80', accent: '#ff8a1f', accent2: '#ffc27a', violet: '#ffb35c', on: '#1c0c00',
    art: { sky: ['#1c0f08', '#7a3a12'], ridges: ['#3a2212', '#28180d', '#170e07'], fog: '#c86a24', glow: '#ff9a2e', stars: false, moon: false, sun: '#ffb347' } }),
  adventure: dark({ name: 'Adventure Explorer', from: 'E', page: '#07110a', panel: ['#142a18', '#0a170d'], edge: '#b8e84a', text: '#f1f8e6', text2: '#cfe0b6', muted: '#9fb38a', accent: '#c6f24e', accent2: '#8fd16a', violet: '#a3d977', on: '#142002',
    art: { sky: ['#13281a', '#3c5a32'], ridges: ['#24432a', '#1a331f', '#0e2113'], fog: '#8fae72', glow: '#c6f24e', stars: false, moon: false, sun: '#f5e39a' } }),
  pearl: { scheme: 'light', name: 'Pearl White', from: 'D', page: '#eef3ee', panel: ['#ffffffee', '#f4f8f4e6'], edge: '#9ccc9f', text: '#10231a', text2: '#334a3d', muted: '#5d7266', accent: '#257a3a', accent2: '#1d6a32', violet: '#4f7fbf', on: '#ffffff',
    art: { sky: ['#f4f8f4', '#e3efe3'], ridges: ['#cfe3cf', '#bcd8bd', '#a9cbab'], fog: '#ffffff', glow: '#3fae5a', stars: false, moon: false } },
};
export const SKIN_ORDER = ['obsidian', 'emerald', 'midnight', 'neonteal', 'aqua', 'cyber', 'neonsport', 'amber', 'adventure', 'pearl'];
// opt-in: riders keep the original look (or their Theme Lab choice) until they pick a look
export const DEFAULT_SKIN = 'classic';

// '#rrggbb' + alpha 0..1 -> '#rrggbbaa'
export function alpha(hex, a) {
  const h = hex.length === 9 ? hex.slice(0, 7) : hex;
  return h + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
}

// Token map a skin writes onto :root. Every value is a colour the base stylesheets read.
export function skinTokens(s) {
  const light = s.scheme === 'light';
  return {
    '--page': s.page,
    '--surface-1': light ? '#ffffff' : s.panel[1],
    '--surface-2': light ? '#eaf2ea' : s.panel[0],
    '--surface-3': light ? '#dde9dd' : alpha(s.edge, 0.18),
    '--glass': light ? '#ffffffd9' : alpha(s.panel[1], 0.78),
    '--glass-edge': alpha(s.edge, light ? 0.45 : 0.32),
    '--border': alpha(s.edge, light ? 0.35 : 0.22),
    '--text-primary': s.text, '--text-secondary': s.text2, '--text-muted': s.muted,
    '--accent': s.accent, '--accent-text': light ? s.accent2 : s.accent, '--accent-fill': s.accent, '--on-accent': s.on,
    '--series-1': s.accent, '--cockpit-aqua': s.accent, '--cockpit-violet': s.violet, '--cockpit-focus': s.accent2,
    '--cockpit-ambient': alpha(s.accent, light ? 0.18 : 0.16),
    '--panel-top': light ? s.panel[0] : alpha(s.panel[0], 0.86), '--panel-bottom': light ? s.panel[1] : alpha(s.panel[1], 0.9),
    '--checker': 'transparent',
    '--grid': alpha(s.edge, 0.16), '--axis': alpha(s.edge, 0.28),
    '--skin-glow': alpha(s.accent, light ? 0.22 : 0.38), '--skin-glow-soft': alpha(s.accent, light ? 0.1 : 0.16),
    '--skin-edge-strong': alpha(s.edge, light ? 0.7 : 0.6), '--skin-accent-2': s.accent2,
    '--route-line': s.accent2, '--route-glow': s.accent,
  };
}

// ---------- drawn scenery (SVG, no photos) ----------
// Mountain ridges, fog and a glowing road, in the skin's colours. Deterministic shapes.
const RIDGES = [
  'M0 250 L90 180 L160 215 L250 130 L330 190 L420 120 L520 200 L600 150 L700 210 L790 140 L880 190 L980 110 L1080 185 L1200 140 L1200 360 L0 360Z',
  'M0 280 L120 220 L210 255 L320 190 L430 245 L540 200 L660 260 L760 210 L870 250 L990 200 L1100 245 L1200 215 L1200 360 L0 360Z',
  'M0 310 L150 270 L280 300 L420 262 L560 300 L700 270 L840 305 L980 275 L1120 300 L1200 285 L1200 360 L0 360Z',
];
const STARS = [[80, 40], [180, 70], [260, 30], [390, 60], [470, 25], [610, 55], [720, 35], [830, 70], [910, 28], [1040, 50], [1130, 80], [340, 95], [560, 90], [980, 100]];

export function sceneSvg(s, { width = 1200, height = 360, road = true } = {}) {
  const a = s.art;
  const stars = a.stars ? STARS.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.2 : 1.8}" fill="#ffffff" opacity="${i % 2 ? 0.55 : 0.8}"/>`).join('') : '';
  const orb = a.sun ? `<circle cx="930" cy="150" r="60" fill="${a.sun}" opacity="0.85" filter="url(#b)"/><circle cx="930" cy="150" r="34" fill="${a.sun}"/>`
    : a.moon ? `<circle cx="960" cy="70" r="22" fill="#f4f7f2" opacity="0.9"/><circle cx="970" cy="64" r="20" fill="${a.sky[0]}"/>` : '';
  const roadPath = 'M560 360 C600 320 520 300 610 270 C700 240 640 215 720 195 C780 180 760 160 820 150';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMax slice">`
    + `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a.sky[0]}"/><stop offset="1" stop-color="${a.sky[1]}"/></linearGradient>`
    + `<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a.fog}" stop-opacity="0"/><stop offset="1" stop-color="${a.fog}" stop-opacity="0.7"/></linearGradient>`
    + `<filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>`
    + `<filter id="g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter></defs>`
    + `<rect width="${width}" height="${height}" fill="url(#s)"/>${stars}${orb}`
    // ridges with glowing crest lines (the 'neon terrain' look of the mockups)
    + `<path d="${RIDGES[0]}" fill="${a.ridges[0]}"/><path d="${RIDGES[0].replace(/ L1200 360 L0 360Z$/, '')}" fill="none" stroke="${a.glow}" stroke-opacity="0.55" stroke-width="2" filter="url(#g)"/>`
    + `<rect y="150" width="${width}" height="140" fill="url(#f)"/>`
    + `<path d="${RIDGES[1]}" fill="${a.ridges[1]}"/><path d="${RIDGES[1].replace(/ L1200 360 L0 360Z$/, '')}" fill="none" stroke="${a.glow}" stroke-opacity="0.4" stroke-width="1.5"/>`
    + `<path d="${RIDGES[2]}" fill="${a.ridges[2]}"/><path d="${RIDGES[2].replace(/ L1200 360 L0 360Z$/, '')}" fill="none" stroke="${a.glow}" stroke-opacity="0.3" stroke-width="1.2"/>`
    + (road ? `<path d="${roadPath}" fill="none" stroke="${a.glow}" stroke-width="10" opacity="0.55" filter="url(#g)"/><path d="${roadPath}" fill="none" stroke="${a.glow}" stroke-width="3" stroke-linecap="round"/>` : '')
    + '</svg>';
}
export const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

// Apply a skin to the page (browser only). 'classic' (or any unknown id) removes it.
// Every skin sets the same keys, so removing that fixed list undoes any of them, even one
// applied by another copy of this module (the page shell applies it before the app loads).
const KEYS = [...Object.keys(skinTokens(SKINS.obsidian)), '--skin-hero', '--skin-scene', 'color-scheme'];
export function applySkin(id, root = document.documentElement) {
  for (const k of KEYS) root.style.removeProperty(k);
  const s = SKINS[id];
  if (!s) { delete root.dataset.skin; delete root.dataset.skinScheme; return null; }
  const tokens = { ...skinTokens(s), '--skin-hero': svgUrl(sceneSvg(s)), '--skin-scene': svgUrl(sceneSvg(s, { width: 600, height: 360 })) };
  for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
  root.style.setProperty('color-scheme', s.scheme);
  root.dataset.skin = id;
  root.dataset.skinScheme = s.scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', s.page);
  return s;
}
// The saved choice: settings.skin, defaulting to the first skin for everyone (including
// riders who never opened Setup); 'classic' keeps the original look.
export function savedSkin() {
  try { const v = JSON.parse(localStorage.getItem('ridelens.settings') || '{}').skin; return v || DEFAULT_SKIN; } catch { return DEFAULT_SKIN; }
}
