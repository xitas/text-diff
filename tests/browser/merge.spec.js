'use strict';
// Merging: decide changes, edit the result by hand, undo, and download a
// file that keeps the changed file's encoding, byte order mark and line
// endings.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.js');

async function open(page, side, name, bytes) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(bytes) });
  await expect(page.locator(`#source-${side}`)).toHaveText(name);
}

test('merge: decide, edit by hand, undo, and download the bytes of the changed file\u2019s kind', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', 'notes.txt', 'title\nold line\nkeep\nremoved\nend\n');
  // UTF-8 with a byte order mark, CRLF, no final newline.
  await open(page, 'b', 'notes-v2.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('title\r\nnew line\r\nkeep\r\nend\r\nadded')]));
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
  // M starts merging.
  await page.locator('#diff').focus();
  await page.keyboard.press('m');
  const bar = page.locator('#merge-bar');
  await expect(bar).toBeVisible();
  await expect(page.locator('#merge-count')).toHaveText('0 of 3 decided');
  // No ignore option: no note about ignored differences.
  await expect(page.locator('#merge-ignore-note')).toBeHidden();
  const merged = page.locator('#merged');
  await expect(merged).toHaveValue('title\nold line\nkeep\nremoved\nend\n');
  // Decide each change.
  const choice = (c, label) => page.locator(`.merge-choice[data-change="${c}"]`, { hasText: label });
  await choice(0, 'Use changed').click();
  await expect(choice(0, 'Use changed')).toHaveAttribute('aria-pressed', 'true');
  await choice(1, 'Keep original').click();
  await choice(2, 'Use both').click();
  await expect(page.locator('#merge-count')).toHaveText('3 of 3 decided');
  await expect(merged).toHaveValue('title\nnew line\nkeep\nremoved\nend\nadded\n');
  // A hand edit, then a choice elsewhere: the edit stays.
  await merged.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('My ');
  await choice(2, 'Use changed').click();
  await expect(merged).toHaveValue('My title\nnew line\nkeep\nremoved\nend\nadded\n');
  // Undo outside the text box takes back the last choice.
  await page.locator('#merge-count').click();
  await page.keyboard.press('Control+z');
  await expect(merged).toHaveValue('My title\nnew line\nkeep\nremoved\nend\nadded\n');
  await expect(choice(2, 'Use both')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+Shift+z');
  await expect(choice(2, 'Use changed')).toHaveAttribute('aria-pressed', 'true');
  // Download: the changed file's name, byte order mark, CRLF and no final newline.
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download merged file' }).click();
  const d = await wait;
  expect(d.suggestedFilename()).toBe('notes-v2-merged.txt');
  const bytes = fs.readFileSync(await d.path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.subarray(3).toString('utf8')).toBe('My title\r\nnew line\r\nkeep\r\nremoved\r\nend\r\nadded');
  await expect(page.locator('#status')).toHaveText('Merged file downloaded as notes-v2-merged.txt (UTF-8).');
  // Leaving with edits asks first, in the page; Stay keeps everything.
  await page.getByRole('button', { name: 'Exit merge' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('your edits to the result will be lost');
  await page.getByRole('button', { name: 'Stay' }).click();
  await expect(bar).toBeVisible();
  await page.getByRole('button', { name: 'Exit merge' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(bar).toBeHidden();
  await expect(page.locator('.merge-choice')).toHaveCount(0);
});

test('merge on a phone: a Merged result tab; documents get a note instead', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await openMenu(page);
  await page.getByRole('button', { name: 'Merge' }).click();
  await expect(page.locator('#merged')).toBeHidden();
  await expect(page.locator('#merge-ignore-note')).toBeHidden();
  await page.getByRole('tab', { name: 'Merged result' }).click();
  await expect(page.locator('#merged')).toBeVisible();
  await expect(page.locator('#diff')).toBeHidden();
  await page.getByRole('tab', { name: 'Changes' }).click();
  // Showing the tab again redraws the rows, so a choice found a moment ago
  // may already be replaced: poll until a drawn one has its height.
  await expect.poll(async () => {
    const box = await page.locator('.merge-choice').first().boundingBox();
    return box ? box.height : 0;
  }).toBeGreaterThanOrEqual(44);
  // Documents: no merging, a note says so.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Exit merge' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await page.getByRole('button', { name: 'New comparison' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
  for (const [side, name] of [['a', 'contract-v1.docx'], ['b', 'contract-v2.docx']]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
    await (await chooser).setFiles(path.join(DIR, name));
    await expect(page.locator(`#doc-${side}`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await openMenu(page);
  await expect(page.locator('#menu-merge')).toBeHidden();
  await expect(page.locator('#merge-doc-note')).toHaveText('Merging works for text files; documents can be exported as a report instead.');
  await page.keyboard.press('Escape');
  await page.locator('#diff').focus();
  await page.keyboard.press('m');
  await expect(page.locator('#merge-bar')).toBeHidden();
});

test('with an ignore option on, the merge says ignored differences use the changed text', async ({ page }) => {
  await page.goto('./');
  await page.locator('#options-toggle').click();
  await page.getByLabel('Upper and lower case').check();
  await page.locator('#text-a').fill('Same Words\nold\n');
  await page.locator('#text-b').fill('same words\nnew\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('#diff').focus();
  await page.keyboard.press('m');
  await expect(page.locator('#merge-ignore-note')).toHaveText('Ignored differences use the changed text');
  await expect(page.locator('#merged')).toHaveValue('same words\nold\n');
});
