'use strict';
// The page over the local server: layout, keyboard, screen-reader names,
// themes and contrast as actually rendered.
const { test, expect } = require('@playwright/test');
const { settled, watch, withKit, waitForStored, compareSample, choose } = require('./helpers.js');

test('the page is labelled and shows typed text safely', async ({ page }) => {
  const seen = watch(page);
  await page.goto('./');
  await expect(page).toHaveTitle('Text Diff');
  await expect(page.getByRole('heading', { level: 1, name: 'Text Diff' })).toBeVisible();
  const a = page.getByRole('textbox', { name: 'Original text' });
  const b = page.getByRole('textbox', { name: 'Changed text' });
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  await expect(page.getByRole('group', { name: 'Theme' }).getByRole('button')).toHaveCount(3);
  await expect(page.getByText('Stays on this device')).toBeVisible();
  // Before comparing: empty panes with a drop area, and no results yet.
  await expect(page.locator('#drop-a')).toContainText('Paste text, or drop a file here');
  await expect(page.locator('#source-a')).toHaveText('empty');
  await expect(page.locator('#results')).toBeHidden();


  // Typed text is never parsed as HTML.
  await compareSample(page, 'same line\nthe quick brown fox\n<img src=x onerror="window.pwned=1">\nend\n',
    'same line\nthe quick red fox\nend\nnew line\n');
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed \u00b7 1 changed');
  await expect(page.locator('#diff')).toContainText('<img src=x onerror="window.pwned=1">');
  await expect(page.locator('#diff img')).toHaveCount(0);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
  expect(seen.errors).toEqual([]);
});

test('keyboard only: everything is reachable in order with a visible focus ring', async ({ page }) => {
  await page.goto('./');
  const order = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    order.push(await withKit(page, (k) => {
      const el = document.activeElement;
      const s = getComputedStyle(el);
      const ring = k.parse(s.outlineColor);
      return {
        name: el.getAttribute('aria-label') || el.id || el.textContent.trim(),
        ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 ? k.ratio(ring, k.bgOf(el.parentElement)) : 0,
      };
    }));
  }
  expect(order.map((o) => o.name)).toEqual([
    'Skip to content', 'System theme', 'Light theme', 'Dark theme',
    'Open file for the original text', 'text-a', 'Try an example', 'Swap sides', 'Clear both',
  ]);
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.textContent.trim()));
  }
  expect(order.slice(9)).toEqual(['Open file for the changed text', 'text-b', 'Try an example', 'options-toggle', 'compare']);
  for (const o of order.slice(0, 9)) expect(o.ring, `focus ring of ${o.name}`).toBeGreaterThanOrEqual(3);

  // Theme buttons work from the keyboard.
  await page.getByRole('button', { name: 'Light theme' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
  test(`layout at ${name} width`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('./');
    if (name === 'desktop') {
      const a = await page.locator('#text-a').boundingBox();
      const b = await page.locator('#text-b').boundingBox();
      expect(Math.abs(a.y - b.y)).toBeLessThan(2);
      expect(b.x).toBeGreaterThan(a.x + a.width);
      await expect(page.getByRole('tab', { name: 'Original' })).toBeHidden();
    } else {
      // One pane at a time, picked with tabs.
      await expect(page.getByRole('tab', { name: 'Original' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#text-a')).toBeVisible();
      await expect(page.locator('#text-b')).toBeHidden();
      await page.getByRole('tab', { name: 'Changed' }).click();
      await expect(page.locator('#text-b')).toBeVisible();
      await expect(page.locator('#text-a')).toBeHidden();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const visible = (els) => els.filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().toJSON());
    for (const box of await page.locator('button').evaluateAll(visible)) {
      // Touch targets: 44px on a phone, 24px (WCAG 2.2 AA) with a mouse.
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(name === 'phone' ? 44 : 24);
    }
  });
}

test('theme switch: stored, pressed, follows the system, and applied before first paint', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('./');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'System theme' })).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');

  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'System theme' })).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('text-diff.theme'))).toBe('dark');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['text-diff.theme']);

  // On reload the theme is set before <body> exists, so nothing flashes.
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      if (document.body) {
        window.__themeAtBody = document.documentElement.getAttribute('data-theme');
        obs.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await waitForStored(page, 'text-diff.theme', 'dark');
  await page.reload();
  expect(await page.evaluate(() => window.__themeAtBody)).toBe('dark');
  await expect(page.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true');
});

for (const theme of ['dark', 'light']) {
  test(`${theme} theme: rendered text meets AA and controls meet 3:1`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
    await page.goto('./');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await compareSample(page);
    for (const view of ['split', 'changes']) {
    await choose(page, 'view', view);
    await page.getByRole('button', { name: 'Next change' }).click();
    await page.mouse.move(0, 0);
    await settled(page);
    const problems = await withKit(page, (k) => {
      const out = [];
      let texts = 0;
      for (const el of document.querySelectorAll('body *')) {
        const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const r = el.getBoundingClientRect();
        if (!hasText || r.width === 0 || r.bottom < 0 || r.top < -1000) continue;
        texts++;
        const s = getComputedStyle(el);
        const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
        const c = k.ratio(k.parse(s.color), k.bgOf(el));
        if (c < (large ? 3 : 4.5)) out.push(`text ${el.tagName}.${el.className}: ${c.toFixed(2)}`);
      }
      for (const el of document.querySelectorAll('.button:not(:disabled), textarea, .theme-switch, .segmented span, .move-link, .context select')) {
        const s = getComputedStyle(el);
        const outside = k.bgOf(el.parentElement);
        const edge = Math.max(k.ratio(k.parse(s.borderTopColor), outside), k.ratio(k.bgOf(el), outside));
        if (edge < 3) out.push(`control ${el.id || el.className}: ${edge.toFixed(2)}`);
      }
      for (const svg of document.querySelectorAll('.theme-switch svg')) {
        const c = k.ratio(k.parse(getComputedStyle(svg).color), k.bgOf(svg));
        if (c < 3) out.push(`icon: ${c.toFixed(2)}`);
      }
      // Marks: the moved-block bar and the current-change outline.
      for (const el of document.querySelectorAll('#diff .moved')) {
        const bar = k.parse(getComputedStyle(el).boxShadow.match(/rgba?\([^)]+\)/)[0]);
        const c = k.ratio(bar, k.bgOf(el.parentElement));
        if (c < 3) out.push(`moved bar: ${c.toFixed(2)}`);
      }
      const box = document.querySelector('.current-box');
      if (box && !box.hidden) {
        const c = k.ratio(k.parse(getComputedStyle(box).borderTopColor), k.bgOf(document.getElementById('diff')));
        if (c < 3) out.push(`current outline: ${c.toFixed(2)}`);
      }
      if (texts < 8) out.push(`only ${texts} text elements found`);
      return out;
    });
    expect(problems, view).toEqual([]);
    }
  });
}

test('reduced motion turns transitions off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  const durations = await page.locator('button').evaluateAll((els) => els.map((e) => getComputedStyle(e).transitionDuration));
  expect(new Set(durations)).toEqual(new Set(['0s']));
});
