'use strict';
// Keyboard shortcuts: the list (?), views (Alt+1 to 4), and single keys
// that never fire while typing.
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.js');

test('the shortcuts list, Alt+1 to 4, and single keys left alone while typing', async ({ page }) => {
  await page.goto('./');
  // ? in a text box is just a question mark.
  await page.locator('#text-a').fill('');
  await page.locator('#text-a').press('?');
  await expect(page.locator('#text-a')).toHaveValue('?');
  await expect(page.locator('#shortcuts-dialog')).toBeHidden();
  await page.locator('#drop-b').getByRole('button', { name: 'Try an example' }).click();
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  // ? opens the list, with Mac variants; Escape closes it.
  await page.locator('#diff').focus();
  await page.keyboard.press('Shift+Slash');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('row', { name: /^Compare/ })).toContainText('\u2318 + Enter');
  await expect(dialog.locator('tbody tr')).toHaveCount(8);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // From the menu too.
  await openMenu(page);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  // Alt+1 to 4 pick the views.
  await page.locator('#diff').focus();
  for (const [key, view] of [['2', 'inline'], ['3', 'changes'], ['4', 'redline'], ['1', 'split']]) {
    await page.keyboard.press(`Alt+Digit${key}`);
    await expect(page.locator(`input[name="view"][value="${view}"]`)).toBeChecked();
  }
  // M while typing in the merged result types an m.
  await page.keyboard.press('m');
  await expect(page.locator('#merge-bar')).toBeVisible();
  await page.locator('#merged').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('m?');
  await expect(page.locator('#merged')).toHaveValue(/m\?$/);
  await expect(dialog).toBeHidden();
  // Ctrl+Enter never drops a merge; Escape never clears anything.
  await page.keyboard.press('Control+Enter');
  await page.locator('#merge-count').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#merge-bar')).toBeVisible();
  await expect(page.locator('#merged')).toHaveValue(/m\?$/);
});
