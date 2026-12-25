# Text Diff

Compare two texts or documents in your browser and see what was added, removed, changed and moved — nothing leaves your device.

Try it at https://xitas.github.io/text-diff/.

## Screenshots

![Results side by side in the dark theme: counters, view and detail choices, a moved block and the change map](docs/images/results-dark.png)

![The start screen in the light theme: two editor panes with drop areas and the Compare bar](docs/images/start-light.png)

![The Redline view in the dark theme: word changes inline, added and removed paragraphs in boxes, and a moved-block bar](docs/images/redline-dark.png)

<img src="docs/images/phone-results-dark.png" width="300" alt="Results on a phone in the dark theme, with the Original, Changed and Result tabs and the bottom navigation bar">

![Two Word files in the Document layout, dark theme: the summary card and list of changes beside the Redline view, with headings, list items and table cells](docs/images/document-dark.png)

![Two Urdu PDFs compared: the text reads right to left and one changed word is marked](docs/images/document-rtl-dark.png)

![Merge mode in the dark theme: Keep original, Use changed and Use both on each change, with the merged result beside the changes](docs/images/merge-dark.png)

## Merge, share and export

- **Merge** (from the ⋯ menu, or M): decide each change — keep the original, use the changed text, or both — and edit the merged result by hand; your edits stay when you decide other changes. Download it with the same encoding, byte order mark and line endings as the changed file.
- **Share link**: puts both texts and the options inside the link itself, after the `#`, which browsers never send to a server. Nothing is stored anywhere, but anyone with the link can read both texts, and the page says so before copying.
- **Export report**: one HTML file of the comparison, with no scripts and nothing to load, that reads well on screen, in print and in grayscale.
- **Keyboard**: press ? for the list of shortcuts.

## Install and offline

On GitHub Pages, Text Diff can be installed as an app (from your browser, or **Install app** in the ⋯ menu when the browser offers it) and works offline after the first visit:

- The app itself (about 420 KB) is saved when you first open it. Nothing you compare is ever saved.
- PDF reading (pdf.js, about 1.8 MB) is saved the first time you open a PDF, or right away with **Make PDF reading available offline** in the ⋯ menu. Character maps for Chinese, Japanese and Korean PDFs are saved as they're needed.
- When a new version is out, a quiet bar says **A new version is ready · Reload**. It never reloads by itself, and it waits while you merge or while a document is being read.
- On Chromium desktop browsers, the installed app can open text, code, Word, OpenDocument and PDF files: the first file goes to Original, the second to Changed.
- Opened directly as a file, the page works as before, without installing or offline caching.

After changing any of the app's own files, run `node tools/sw-version.js`; a unit test reminds you. The icons come from `assets/icons/icon.svg` via `node tools/make-icons.js`.

## Documents

Besides plain text, Text Diff reads PDF, Word (.docx) and OpenDocument (.odt) files, also in your browser. It compares their text paragraph by paragraph and shows where each change is: the page when it is known, otherwise the nearest heading. Headings, list items and table cells keep their kind, and right-to-left text (Arabic, Urdu, Hebrew) reads right to left. View extracted text shows exactly what was compared.

Tracked changes in Word files are read as accepted; comments, headers and footers are left out. Old .doc and .xls files, password-protected files and scanned PDFs without a text layer can't be compared, and the page says why.

## Development

No build step. Open `index.html` directly, or serve it the way GitHub Pages does:

```sh
npm ci
npm run serve          # http://127.0.0.1:8173/text-diff/
npm test               # unit tests
npm run test:slow      # large generated tests
npm run test:browser   # Chromium and Firefox
npm run test:browser:chromium   # one browser (also test:browser:firefox, and
                                # test:browser:webkit: a small Safari smoke suite)
npm run screenshots    # the screenshots above, from Playwright's own browser
node tools/make-fixtures.js       # the small Word and OpenDocument test files
node tools/make-pdf-fixtures.js   # the Urdu test PDFs (made once, then committed)
```

## Third-party code

PDFs are read with [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 by Mozilla, under the Apache License 2.0 (in [assets/vendor/pdfjs/LICENSE](assets/vendor/pdfjs/LICENSE)). It is kept in the repository and loaded only when a PDF is opened, never from another site.

Since pdf.js ships only as ES modules, which browsers won't load from a page opened as a file, `tools/vendor-pdfjs.js` turns its legacy build into one plain script with three mechanical edits: the final `export {…}` becomes a `return {…}`, `import.meta.url` (used only by Node code and optional image decoders) becomes `""`, and pdf.js's worker global stays inside the script. Each of its character maps (for Chinese, Japanese and Korean PDFs) becomes a small script of its own, loaded only when a PDF needs it.

To update pdf.js:

```sh
npm install --save-dev --save-exact pdfjs-dist@<version>
node tools/vendor-pdfjs.js
npm test
```

A unit test checks that the vendored files match what the tool makes from the pinned version, and the CI runs `npm audit` so a new pdf.js advisory fails the build.

## License

Text Diff is free to use, copy and change for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
