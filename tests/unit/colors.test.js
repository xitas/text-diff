'use strict';
// The palette: variables only, monochrome apart from added/removed, never
// pure black, and WCAG contrast for every pair the page uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const css = fs.readFileSync(path.join(ROOT, 'assets', 'css', 'style.css'), 'utf8');
const END = '/* ===== End of colors ===== */';

function block(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start !== -1, selector);
  const body = css.slice(start, css.indexOf('}', start));
  const vars = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g)) vars[m[1]] = m[2];
  return vars;
}
const themes = { dark: block(':root[data-theme="dark"]'), light: block(':root[data-theme="light"]') };

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// [foreground, background] pairs as the page uses them.
const TEXT = [
  ['text', 'bg'], ['text', 'panel'], ['text', 'field'], ['text', 'button-hover'],
  ['text-muted', 'bg'], ['text-muted', 'panel'], ['placeholder', 'field'],
  ['button-text', 'button-bg'], ['button-text', 'button-hover'],
  ['primary-text', 'primary-bg'], ['primary-text', 'primary-hover'],
  ['selected-text', 'selected-bg'],
  ['added-text', 'added-bg'], ['removed-text', 'removed-bg'],
  // Diff rows: text and signs on line and word highlights, line numbers.
  ['text', 'added-bg'], ['text', 'removed-bg'], ['text', 'added-word-bg'], ['text', 'removed-word-bg'],
  ['added-text', 'panel'], ['removed-text', 'panel'],
  ['gutter-text', 'panel'], ['gutter-text', 'added-bg'], ['gutter-text', 'removed-bg'], ['gutter-text', 'filler-bg'],
  ['text', 'fold-bg'], ['text', 'filler-bg'],
  // Redesign: chips, segmented controls, moved lines.
  ['text', 'chip-bg'], ['text-muted', 'chip-bg'], ['text', 'seg-bg'], ['text-muted', 'seg-bg'],
  ['text', 'moved-bg'], ['text-muted', 'moved-bg'], ['gutter-text', 'moved-bg'], ['gutter-text', 'field'],
  ['added-text', 'bg'], ['removed-text', 'bg'],
];
// Controls, focus rings and icons against what they sit on.
const CONTROLS = [
  ['control-border', 'bg'], ['control-border', 'panel'],
  ['focus', 'bg'], ['focus', 'panel'],
  ['primary-bg', 'bg'], ['selected-bg', 'panel'],
  // Moved-block border, and the current-change outline over any row.
  ['move-border', 'panel'], ['focus', 'added-bg'], ['focus', 'removed-bg'], ['focus', 'fold-bg'],
  // Moved bar on its gray, the current-change outline (text color), the
  // change map's marks and frame, and controls on the segmented bar.
  ['move-border', 'moved-bg'], ['text', 'bg'], ['text', 'added-bg'], ['text', 'removed-bg'],
  ['added-text', 'bg'], ['removed-text', 'bg'], ['map-changed', 'bg'], ['map-frame', 'bg'],
  ['selected-bg', 'seg-bg'], ['control-border', 'chip-bg'],
];

for (const [name, vars] of Object.entries(themes)) {
  test(`${name} theme: text meets WCAG AA (4.5:1)`, () => {
    for (const [fg, bg] of TEXT) {
      const r = contrast(vars[fg], vars[bg]);
      assert.ok(r >= 4.5, `${fg} on ${bg}: ${r.toFixed(2)}`);
    }
  });

  test(`${name} theme: controls and graphics meet 3:1`, () => {
    for (const [fg, bg] of CONTROLS) {
      const r = contrast(vars[fg], vars[bg]);
      assert.ok(r >= 3, `${fg} on ${bg}: ${r.toFixed(2)}`);
    }
  });

  test(`${name} theme: grays only, never pure black, except added and removed`, () => {
    for (const [v, hex] of Object.entries(vars)) {
      assert.notEqual(hex, '#000000', v);
      if (/^(added|removed)-/.test(v)) continue;
      const [r, g, b] = [1, 3, 5].map((i) => hex.slice(i, i + 2));
      assert.ok(r === g && g === b, `${v} ${hex} is gray`);
    }
  });
}

test('both themes define the same variables', () => {
  assert.deepEqual(Object.keys(themes.dark).sort(), Object.keys(themes.light).sort());
  assert.ok(Object.keys(themes.dark).length >= 15);
});

test('the dark page is charcoal, panels a step lighter, text off-white', () => {
  const d = themes.dark;
  const gray = (hex) => parseInt(hex.slice(1, 3), 16);
  assert.ok(gray(d.bg) >= 0x1a && gray(d.bg) <= 0x20, d.bg);
  assert.ok(gray(d.panel) >= 0x26 && gray(d.panel) <= 0x2a, d.panel);
  assert.ok(gray(d.text) >= 0xe0 && gray(d.text) <= 0xf0, d.text);
  const l = themes.light;
  assert.ok(gray(l.text) >= 0x1f && gray(l.text) <= 0x26, l.text);
  assert.ok(gray(l['primary-bg']) >= 0x1f && gray(l['primary-bg']) <= 0x26, l['primary-bg']);
});

test('no literal colors below the variable blocks', () => {
  const at = css.indexOf(END);
  assert.ok(at !== -1, 'end marker present');
  const rest = css.slice(at + END.length).replace(/\/\*[\s\S]*?\*\//g, '');
  const literal = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(black|white|red|green|blue|gray|grey|silver)(?![\w-])/gi;
  assert.deepEqual(rest.match(literal) || [], []);
  const COLOR_PROPS = /^(color|background|background-color|border-color|outline-color|fill|stroke|caret-color|accent-color)$/;
  const OK = /^(var\(--[a-z-]+\)|transparent|currentColor|inherit|none)$/;
  let checked = 0;
  for (const m of rest.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)) {
    const [, prop, value] = m;
    if (COLOR_PROPS.test(prop)) {
      checked++;
      // A gradient (the hatch) may be used when its colors are variables;
      // literal colors anywhere are caught by the scan above.
      if (/gradient\(/.test(value)) assert.match(value, /^repeating-linear-gradient\(.*var\(--[a-z-]+\)/, `${prop}: ${value}`);
      else assert.match(value.trim(), OK, `${prop}: ${value}`);
    } else if (/^(border|border-[a-z]+|outline)$/.test(prop) && /solid|dashed|dotted/.test(value)) {
      checked++;
      assert.match(value, /var\(--[a-z-]+\)|currentColor|transparent/, `${prop}: ${value}`);
    }
  }
  assert.ok(checked > 10, 'found the color properties');
});
