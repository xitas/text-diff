'use strict';
// Opening and dropping text files: name, size and encoding, notes, and
// refusing binary files.
const { test, expect } = require('@playwright/test');
const { compareThenEdit } = require('./helpers.js');
const { zip } = require('../helpers/zip-write.js');

const file = (name, bytes, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(bytes) });

// Opens a file through the Open file button and the system file chooser.
async function openWithButton(page, side, f) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(f);
}

// Drops a file on a box the way a browser does: dragover, then drop.
async function dropFile(page, side, name, bytes) {
  const dt = await page.evaluateHandle(([n, b]) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(b)], n, { type: 'text/plain' }));
    return data;
  }, [name, [...bytes]]);
  const target = `#text-${side}`;
  await page.dispatchEvent(target, 'dragenter', { dataTransfer: dt });
  await page.dispatchEvent(target, 'dragover', { dataTransfer: dt });
  await page.dispatchEvent(target, 'drop', { dataTransfer: dt });
}

test('Open file reads a UTF-8 file and shows its name, size and encoding', async ({ page }) => {
  await page.goto('./');
  await openWithButton(page, 'a', file('notes.txt', 'first line\nsecond line\n'));
  await expect(page.locator('#text-a')).toHaveValue('first line\nsecond line\n');
  await expect(page.locator('#source-a')).toHaveText('notes.txt');
  await expect(page.locator('#file-info-a .file-name')).toHaveText('23 bytes \u00b7 UTF-8');
  await expect(page.locator('#file-note-a')).toBeHidden();
  // With a byte order mark, which is not put into the text.
  await openWithButton(page, 'b', file('bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('first line\nthird line\n')])));
  await expect(page.locator('#text-b')).toHaveValue('first line\nthird line\n');
  await expect(page.locator('#source-b')).toHaveText('bom.txt');
  await expect(page.locator('#file-info-b .file-name')).toHaveText('25 bytes \u00b7 UTF-8 with byte order mark');
  await compareThenEdit(page);
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  // Typing marks the file as edited.
  await page.locator('#text-a').press('End');
  await page.locator('#text-a').type('!');
  await expect(page.locator('#file-info-a .file-name')).toHaveText(/ \u00b7 edited$/);
});

test('the encoding note for Windows-1252 and for unreadable characters', async ({ page }) => {
  await page.goto('./');
  await openWithButton(page, 'a', file('old.txt', [0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x71, 0x94, 0x0a]));
  await expect(page.locator('#text-a')).toHaveValue('café \u201cq\u201d\n');
  await expect(page.locator('#source-a')).toHaveText('old.txt');
  await expect(page.locator('#file-info-a .file-name')).toHaveText('9 bytes \u00b7 Windows-1252');
  await expect(page.locator('#file-note-a')).toHaveText('Read as Windows-1252 because the file is not valid UTF-8.');
  await openWithButton(page, 'b', file('broken.txt', Buffer.concat([Buffer.from('Grüße aus Köln '), Buffer.from([0xff]), Buffer.from('\n')])));
  await expect(page.locator('#file-note-b')).toHaveText(/1 character could not be read and is shown as \ufffd\./);
  // UTF-16 with a byte order mark.
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('héllo\n', 'utf16le')]);
  await openWithButton(page, 'b', file('wide.txt', le));
  await expect(page.locator('#text-b')).toHaveValue('héllo\n');
  await expect(page.locator('#source-b')).toHaveText('wide.txt');
  await expect(page.locator('#file-info-b .file-name')).toHaveText('14 bytes \u00b7 UTF-16 LE with byte order mark');
});

test('binary files are refused and the box stays as it was', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('keep me\n');
  await openWithButton(page, 'a', file('photo.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 'image/png'));
  await expect(page.locator('#status')).toHaveText('photo.png looks like a PNG image, not a text file, so it was not opened.');
  await expect(page.locator('#text-a')).toHaveValue('keep me\n');
  await expect(page.locator('#file-info-a')).toBeHidden();
  // A ZIP archive is read as a document, which this one is not.
  await openWithButton(page, 'a', file('archive.zip', zip([{ name: 'photo.jpg', data: 'x' }]), 'application/zip'));
  await expect(page.locator('#status')).toHaveText('archive.zip is a ZIP archive, not a Word or OpenDocument text file, so it was not opened.');
  await expect(page.locator('#text-a')).toHaveValue('keep me\n');
});

test('a file dropped on a box opens there', async ({ page }) => {
  await page.goto('./');
  await dropFile(page, 'b', 'dropped.txt', Buffer.from('dropped text\n'));
  await expect(page.locator('#text-b')).toHaveValue('dropped text\n');
  await expect(page.locator('#source-b')).toHaveText('dropped.txt');
  await expect(page.locator('#file-info-b .file-name')).toHaveText('13 bytes \u00b7 UTF-8');
  await expect(page.locator('.panel.drop-target')).toHaveCount(0);
  await expect(page.locator('#text-a')).toHaveValue('');
});

test('a large file uses the in-memory card; swap and clear move the file info', async ({ page }) => {
  await page.goto('./');
  const big = Array.from({ length: 12000 }, (_, i) => `row ${i}`).join('\n') + '\n';
  await openWithButton(page, 'a', file('big.log', big));
  await expect(page.locator('#big-a')).toBeVisible();
  await expect(page.locator('#text-a')).toBeHidden();
  await expect(page.locator('#source-a')).toHaveText('big.log');
  await expect(page.locator('#file-info-a .file-name')).toHaveText(/^\d+ KB \u00b7 UTF-8$/);
  await page.getByRole('button', { name: 'Swap sides' }).click();
  await expect(page.locator('#source-b')).toHaveText('big.log');
  await expect(page.locator('#file-info-a')).toBeHidden();
  await page.getByRole('button', { name: 'Clear both' }).click();
  await expect(page.locator('#file-info-b')).toBeHidden();
});

test('an opened file keeps its exact line endings, which the text box would lose', async ({ page }) => {
  await page.goto('./');
  await openWithButton(page, 'a', file('windows.txt', 'one\r\ntwo\r\n'));
  await openWithButton(page, 'b', file('mac.txt', 'one\rtwo\r'));
  await compareThenEdit(page);
  await expect(page.locator('#summary')).toHaveText('The texts are identical except for ignored differences');
  expect(await page.evaluate(() => App.state().compared)).toEqual({ a: 'one\r\ntwo\r\n', b: 'one\rtwo\r' });
  // Typing replaces the kept text with what the box holds.
  await page.locator('#text-a').press('Control+End');
  await page.locator('#text-a').type('x');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect.poll(() => page.evaluate(() => App.state().compared.a)).toBe('one\ntwo\nx');
});

test('Reopen as decodes the same file in another encoding and compares again', async ({ page }) => {
  await page.goto('./');
  // UTF-8 bytes for "café" that are read correctly at first.
  await openWithButton(page, 'a', file('menu.txt', Buffer.from('caf\u00e9 au lait\n', 'utf8')));
  await page.locator('#text-b').fill('caf\u00e9 au lait\n');
  await compareThenEdit(page);
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  const choice = page.getByLabel('Reopen the original file as');
  await expect(choice).toHaveValue('UTF-8');
  await choice.selectOption('Windows-1252');
  await expect(page.locator('#text-a')).toHaveValue('caf\u00c3\u00a9 au lait\n');
  await expect(page.locator('#source-a')).toHaveText('menu.txt');
  await expect(page.locator('#file-info-a .file-name')).toHaveText('14 bytes \u00b7 Windows-1252');
  await expect(page.locator('#file-note-a')).toHaveText('Reopened as Windows-1252.');
  await expect(page.locator('#summary')).toHaveText('1 changed');
  await choice.selectOption('UTF-8');
  await expect(page.locator('#text-a')).toHaveValue('caf\u00e9 au lait\n');
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  // The choice belongs to this file only and is not saved.
  expect(await page.evaluate(() => localStorage.getItem('text-diff.settings') || '')).not.toContain('UTF');
});
