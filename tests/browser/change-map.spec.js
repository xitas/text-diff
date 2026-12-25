'use strict';
// The change map at display scaling and page zoom: right after Compare,
// without scrolling, every mark sits where its change really is. (Page zoom
// z is a window of 1280 / z by 800 / z CSS pixels drawn at scale z, which is
// what zooming does.) The example fits on screen, so every row is drawn
// and its real height is known.
const { test, expect } = require('@playwright/test');

const CASES = [
  ['display scaling 1.25', 1280, 800, 1.25],
  ['display scaling 1.5', 1280, 800, 1.5],
  ['page zoom 0.67', 1280 / 0.67, 800 / 0.67, 0.67],
  ['page zoom 0.9', 1280 / 0.9, 800 / 0.9, 0.9],
  ['page zoom 1.1', 1280 / 1.1, 800 / 1.1, 1.1],
];

// Each mark's distance from its change's real place (from the drawn rows'
// own heights), and whether the canvas matches the map's size and scale.
function measure() {
  const lay = App.state().layout;
  const view = App.state().view;
  const heights = new Array(lay.rows.length).fill(null);
  for (const row of document.querySelectorAll('#diff .row[data-index]')) {
    heights[Number(row.getAttribute('data-index'))] = row.getBoundingClientRect().height;
  }
  const offsets = [0];
  heights.forEach((h, i) => offsets.push(offsets[i] + (h || 0)));
  const total = offsets[offsets.length - 1];
  const map = document.getElementById('change-map');
  const canvas = map.querySelector('canvas');
  return {
    undrawn: heights.filter((h) => h === null).length,
    marks: view.marks().length,
    worst: Math.max(...view.marks().map((m) => Math.abs(m.y - (offsets[lay.changes[m.change].first] / total) * map.clientHeight))),
    canvas: [canvas.width, canvas.height],
    expected: [Math.round(map.clientWidth * devicePixelRatio), Math.round(map.clientHeight * devicePixelRatio)],
  };
}

async function compareExample(page) {
  await page.goto('./');
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.waitForFunction(() => !App.busy() && document.querySelector('#diff .row'));
}

for (const [name, width, height, scale] of CASES) {
  test.describe(name, () => {
    test.use({ viewport: { width: Math.round(width), height: Math.round(height) }, deviceScaleFactor: scale });

    test('right after Compare, each change-map mark sits at its change', async ({ page }) => {
      await compareExample(page);
      // The map settles at once: no scrolling, no waiting for a second draw.
      await expect.poll(() => page.evaluate(measure)).toMatchObject({ undrawn: 0 });
      const m = await page.evaluate(measure);
      expect(m.marks).toBeGreaterThan(3);
      expect(m.worst, 'mark position, px').toBeLessThanOrEqual(2);
      expect(m.canvas).toEqual(m.expected);
    });
  });
}

// Browsers can't change an open page's display scale on cue (and Chromium's
// emulated change sends no media query event), so the test stands in for
// devicePixelRatio and for resolution queries, then fires the change.
test('a new display scale draws the map again at the new resolution', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.__scale = 1;
    window.__queries = [];
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => window.__scale });
    window.matchMedia = (q) => {
      if (!/resolution/.test(q)) return real(q);
      const query = { media: q, listeners: new Set(), matches: true,
        addEventListener: (type, f) => query.listeners.add(f), removeEventListener: (type, f) => query.listeners.delete(f) };
      window.__queries.push(query);
      return query;
    };
  });
  await compareExample(page);
  let m = await page.evaluate(measure);
  expect(m.canvas).toEqual(m.expected);
  const scaled = await page.evaluate(() => {
    window.__scale = 2;
    const live = window.__queries.filter((q) => q.listeners.size);
    live.forEach((q) => q.listeners.forEach((f) => f()));
    return { fired: live.map((q) => q.media), now: window.__queries.filter((q) => q.listeners.size).map((q) => q.media) };
  });
  // The query for the old scale fired and let go; one for the new scale waits.
  expect(scaled.fired).toEqual(['(resolution: 1dppx)']);
  expect(scaled.now).toEqual(['(resolution: 2dppx)']);
  m = await page.evaluate(measure);
  expect(m.canvas[1]).toBe(m.expected[1]);
  expect(m.canvas[1]).toBeGreaterThan(0);
  expect(m.worst).toBeLessThanOrEqual(2);
});
