# Text Diff

Compare two texts or documents in your browser and see what was added, removed, changed and moved — nothing leaves your device.

Try it at https://xitas.github.io/text-diff/.

## Screenshots

![Results side by side in the dark theme: counters, view and detail choices, a moved block and the change map](docs/images/results-dark.png)

![The start screen in the light theme: two editor panes with drop areas and the Compare bar](docs/images/start-light.png)

![Two Word files in the Document layout, dark theme: the summary card and list of changes beside the Redline view, with headings, list items and table cells](docs/images/document-dark.png)

![Merge mode in the dark theme: Keep original, Use changed and Use both on each change, with the merged result beside the changes](docs/images/merge-dark.png)

![Two Urdu PDFs compared: the text reads right to left and one changed word is marked](docs/images/document-rtl-dark.png)

<img src="docs/images/phone-results-dark.png" width="300" alt="Results on a phone in the dark theme, with the Original, Changed and Result tabs and the bottom navigation bar">

## Features

- **Four views:** Side by side, Inline, Changes only, and Redline (one readable column, words struck through and underlined), with line, word or character detail.
- **Moves and navigation:** moved blocks are found and linked at both ends; step through changes, or click the change map.
- **Options:** ignore whitespace, case and blank lines; line endings and Unicode forms are treated the same unless you say otherwise. Invisible differences (byte order marks, special spaces, look-alike letters) are explained.
- **Documents:** Word, OpenDocument and PDF files in a Document layout with a summary and a list of changes, by page or heading.
- **Merge:** keep the original, use the changed text or both, for each change; edit the result; download it as a file like the changed one.
- **Share and export:** a link that holds both texts, a standard patch, or a self-contained HTML report for reading or printing.
- **Everywhere:** light and dark themes, phones, keyboard and screen readers, right-to-left text, installable, and offline.

## Supported files

- **Text:** .txt, .md, .csv, .json, .xml, .html, logs and code, in UTF-8, UTF-16 or Windows-1252 (detected, with **Reopen as** to choose).
- **Word (.docx) and OpenDocument (.odt):** headings, lists, tables and notes; tracked changes read as accepted; comments, headers and footers left out.
- **PDF:** text PDFs, in reading order, including two columns, right-to-left text and Chinese, Japanese and Korean.
- **Not supported:** old .doc and .xls files, password-protected files, and scanned PDFs without a text layer. The page says why.

## Privacy

Nothing leaves your device, and nothing you compare is stored.

- The page's Content-Security-Policy forbids every network connection (`connect-src 'none'`) and any outside script, style, image or frame; it can only load its own files. A browser test checks that comparing text, a Word file and a PDF and exporting a report makes no request outside the app's own files.
- Only your settings are kept, in your browser (keys starting `text-diff.`).
- A share link is made only when you ask, after a note that anyone with it can read both texts. The texts are inside the link, after the `#`, which browsers never send to a server.
- Offline use saves only the app's own files, never what you compare.

## Install and offline

On GitHub Pages, Text Diff can be installed as an app (from your browser, or **Install app** in the header or the ⋯ menu when the browser offers it) and works offline after the first visit:

- The app itself (about 420 KB) is saved when you first open it.
- PDF reading (pdf.js, about 1.8 MB) is saved the first time you open a PDF, or right away with **Make PDF reading available offline** in the ⋯ menu. Character maps for Chinese, Japanese and Korean PDFs are saved as they're needed.
- When a new version is out, a quiet bar says **A new version is ready · Reload**. It never reloads by itself, and it waits while you merge or while a document is being read.
- On Chromium desktop browsers, the installed app can open text, code, Word, OpenDocument and PDF files: the first file goes to Original, the second to Changed.
- Opened directly as a file, the page works as before, without installing or offline caching.

## Keyboard shortcuts

| Action | Windows and Linux | Mac |
|---|---|---|
| Compare | Ctrl + Enter | ⌘ + Enter |
| Previous or next change | Alt + ↑ or ↓ | ⌥ + ↑ or ↓ |
| Side by side, Inline, Changes only, Redline | Alt + 1 to 4 | ⌥ + 1 to 4 |
| New comparison | Alt + N | ⌥ + N |
| Merge mode | M | M |
| Undo or redo while merging | Ctrl + Z, Ctrl + Shift + Z | ⌘ + Z, ⌘ + Shift + Z |
| The list of shortcuts | ? | ? |
| Close a dialog or menu | Esc | Esc |

## Limits

- Files up to 200 MB. Word and OpenDocument files may unpack to at most 200 MB and 10,000 parts.
- Typed or pasted texts over 2,000 lines are kept out of the text box (so the page stays fast) and can still be compared. Above 200,000 characters, comparing waits for **Compare** instead of following your typing.
- Very large, very different texts get a fast approximate comparison, marked as such.
- Share links hold at most 32,000 characters; use **Download patch** or **Export report** for more.
- PDF headings are found by text size, and PDF tables are read as lines.

## Performance

On a laptop. Reading a 50-page document (25,000 words), in Node:

| File | Read |
|---|---|
| Word (.docx) | 0.12 s |
| OpenDocument (.odt) | 0.02 s |
| Text PDF | 0.13 s |

Comparing (in Node), and the first result on screen side by side (in Chromium):

| Texts | Compare | First result |
|---|---|---|
| 50-page document, scattered edits | 0.04 s | 0.10 s |
| 10,000 lines, many changes | 0.08 s | 0.23 s |
| 100,000 lines, a few changes | 0.17 s | 0.66 s |

The app (about 130 KB gzipped) is usable in about 1.4 s on a throttled "Slow 4G" connection, and at once from the offline cache.

## Third-party code

PDFs are read with [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 by Mozilla, under the Apache License 2.0 (in [assets/vendor/pdfjs/LICENSE](assets/vendor/pdfjs/LICENSE)). It is kept in the repository and loaded only when a PDF is opened, never from another site.

Since pdf.js ships only as ES modules, which browsers won't load from a page opened as a file, `tools/vendor-pdfjs.js` turns its legacy build into one plain script with three mechanical edits: the final `export {…}` becomes a `return {…}`, `import.meta.url` (used only by Node code and optional image decoders) becomes `""`, and pdf.js's worker global stays inside the script. Each of its character maps (for Chinese, Japanese and Korean PDFs) becomes a small script of its own, loaded only when a PDF needs it.

To update pdf.js:

```sh
npm install --save-dev --save-exact pdfjs-dist@<version>
node tools/vendor-pdfjs.js
npm test
```

A unit test checks that the vendored files match what the tool makes from the pinned version, and the CI runs `npm audit` so a new pdf.js advisory fails the build. The tests also use [axe-core](https://github.com/dequelabs/axe-core) (MPL-2.0) to check accessibility; it never reaches the page.

## Development

No build step. Open `index.html` directly, or serve it the way GitHub Pages does:

```sh
npm ci
npm run serve                   # http://127.0.0.1:8173/text-diff/
npm test                        # unit tests
npm run test:slow               # large generated tests and fuzzing
npm run test:browser            # Chromium and Firefox
npm run test:a11y               # the accessibility audit (axe, Chromium)
npm run test:browser:chromium   # one browser (also test:browser:firefox, and
                                # test:browser:webkit: a small Safari smoke suite)
npm run perf                    # time to first result and scrolling
npm run screenshots             # the screenshots above, from Playwright's own browser
```

After changing any of the app's own files, run `node tools/sw-version.js`; a unit test reminds you. Other tools: `make-icons.js` (the icons, from `assets/icons/icon.svg`), `make-social.js` (the social preview image), `make-fixtures.js` and `make-pdf-fixtures.js` (test files). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Text Diff is free to use, copy and change for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
