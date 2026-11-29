import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKINS, SKIN_ORDER, DEFAULT_SKIN, skinTokens, sceneSvg } from '../public/js/skins.js';

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every look keeps text readable on its own page (WCAG AA 4.5:1)', () => {
  for (const id of SKIN_ORDER) {
    const s = SKINS[id], t = skinTokens(s);
    for (const [name, fg] of [['text', s.text], ['secondary text', s.text2], ['muted text', s.muted], ['accent text', t['--accent-text']]]) {
      assert.ok(contrast(fg, s.page) >= 4.5, `${s.name}: ${name} ${fg} on ${s.page} is ${contrast(fg, s.page).toFixed(2)}:1`);
    }
    assert.ok(contrast(s.on, s.accent) >= 4.5, `${s.name}: button text on accent ${contrast(s.on, s.accent).toFixed(2)}:1`);
  }
});

test('looks are complete, named after the mockups, and draw valid scenery', () => {
  assert.equal(SKIN_ORDER.length, 10); assert.equal(DEFAULT_SKIN, 'classic', 'looks are opt-in');
  const froms = SKIN_ORDER.map((id) => SKINS[id].from).sort().join('');
  assert.equal(froms, 'ABCDEFGHIJ', 'one look per ChatGPT dashboard design A–J');
  const keys = Object.keys(skinTokens(SKINS.obsidian)).sort().join();
  for (const id of SKIN_ORDER) {
    assert.equal(Object.keys(skinTokens(SKINS[id])).sort().join(), keys, `${id} sets every token`);
    const svg = sceneSvg(SKINS[id]);
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/); assert.doesNotMatch(svg, /undefined|NaN/);
  }
});
