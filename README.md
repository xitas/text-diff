<p align="center"><img src="assets/icons/icon-192.png" width="96" height="96" alt=""></p>

<h1 align="center">Text Diff</h1>

<p align="center">Compare texts, Word files and PDFs in your browser: see what was added, removed, changed and moved, without anything leaving your device.</p>

<p align="center">
  <a href="https://xitas.github.io/text-diff/"><strong>Try it live</strong></a>
</p>

<p align="center">
  <a href="https://github.com/xitas/text-diff/actions/workflows/test.yml"><img src="https://github.com/xitas/text-diff/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-555555" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/hero-dark.png">
  <img src="media/hero-light.png" alt="Two versions of release notes side by side: removed lines in red with a minus sign, added lines in green with a plus sign, a changed date and timeout marked word by word, and a moved Known issues section outlined.">
</picture>

## See it in action

<p align="center"><img src="media/demo.gif" width="720" alt="Trying the example and comparing it, stepping through the changes, switching to Redline, opening two Word files in the Document layout, and exporting a report."></p>

## Features

**Views.** Side by side, Inline, Changes only and Redline, which shows one readable column with words struck through and underlined. Changes are marked by line, word or character.

**Moves and navigation.** Blocks that moved are found and linked at both places. Step through changes with the buttons or Alt + ↑ and ↓, or click the change map.

**Options and invisible differences.** Ignore whitespace, case and blank lines. Line endings and Unicode forms count as the same unless you say otherwise. Differences you can't see, such as byte order marks, special spaces and look-alike letters, are explained.

**Documents.** Word (.docx), OpenDocument (.odt) and PDF files open in a Document layout, with a summary and a list of changes by page or heading.

**Right-to-left and CJK.** Arabic, Urdu and other right-to-left text reads right to left, typed or from Word files and PDFs. Chinese, Japanese and Korean PDFs work too; their character maps load only when a PDF needs them.

**Merge.** For each change, keep the original, use the changed text, or keep both. Edit the result, then download it as a file like the changed one.

**Share links.** A link that holds both texts, made only when you ask, after a note that anyone with the link can read them.

**Reports.** Download a standard patch, or export one self-contained HTML file to read, send or print.

**Offline and install.** Works offline after the first visit and installs as an app. A new version waits until you reload.

**Themes and accessibility.** System, Light and Dark, in black, white and soft grays, with WCAG AA contrast, keyboard use, screen reader labels and a phone layout.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/document-dark.png">
  <img src="media/document-light.png" alt="Two Word files in the Document layout: a summary card and a list of changes by page beside the Redline view, with an added list item and changed words in a sentence and a table cell.">
</picture>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/phone-dark.png">
    <img src="media/phone-light.png" width="300" alt="The example on a phone: the Original, Changed and Result tabs, the counts and view choices, the inline view, and the change navigation at the bottom.">
  </picture>
</p>

## Supported files

- **Text:** .txt, .md, .csv, .json, .xml, .html, logs and code, in UTF-8, UTF-16 or Windows-1252 (detected, with **Reopen as** to choose).
- **Word (.docx) and OpenDocument (.odt):** headings, lists, tables and notes. Tracked changes are read as accepted. Comments, headers and footers are left out.
- **PDF:** text PDFs, in reading order, including two columns, right-to-left text and Chinese, Japanese and Korean.
- **Not supported:** old .doc and .xls files, password-protected files, and scanned PDFs without a text layer. The page says why.

## How comparing works

- **Lines first.** Lines are aligned with patience anchoring: lines that appear exactly once on each side are matched first, because those are the lines a person lines up by eye. The gaps between them are aligned with Myers' algorithm. If anchoring would cost more edits than the minimum, that part falls back to Myers, so the result is still minimal.
- **Then words and characters.** A removed line and an added line that are at least half the same become one changed line, with the changed words marked inside it. A short edit inside one word, such as a typo or a plural, is shown letter by letter. Letters are grapheme clusters, so an emoji or an accented letter is never split.
- **Moves.** A block removed in one place and added unchanged in another is marked as moved when it has real content: at least two lines with 24 visible characters, or one line with 64. Blank lines and lone brackets never start a move.
- **A budget.** Every step of the search is counted. When very large and very different texts use up the budget (40 million steps or 4 seconds), the rest is aligned by unique lines only, and the result says it is approximate.

Comparing runs in a Web Worker, so the page keeps responding. Long comparisons show progress and can be cancelled.

## Privacy

Nothing leaves your device, and nothing you compare is stored.

- The page's Content-Security-Policy forbids every network connection (`connect-src 'none'`) and any outside script, style, image or frame; it can only load its own files. A browser test checks that comparing text, a Word file and a PDF and exporting a report makes no request outside the app's own files.
- Only your settings are kept, in your browser (keys starting `text-diff.`).
- A share link is made only when you ask, after a note that anyone with it can read both texts. The texts are inside the link, after the `#`, which browsers never send to a server.
- Offline use saves only the app's own files, never what you compare.

## Limitations

- Files up to 200 MB. Word and OpenDocument files may unpack to at most 200 MB and 10,000 parts.
- Typed or pasted texts over 2,000 lines are kept out of the text box, so the page stays fast, and can still be compared. Above 200,000 characters, comparing waits for **Compare** instead of following your typing.
- Very large, very different texts get a fast approximate comparison, marked as such.
- Share links hold at most 32,000 characters. Use **Download patch** or **Export report** for more.
- PDF headings are found by text size, and PDF tables are read as lines.
- Scanned PDFs can't be read: there is no text recognition.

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

Firefox on Linux may use Alt + a digit to switch tabs; use the view buttons there.

## Browser support

Current versions of Chrome, Edge, Firefox and Safari, on computers and phones. The page needs CSS `:has()` and `deflate-raw` compression streams (for Word files and share links): Chrome and Edge 105+, Firefox 121+, Safari 16.4+. Every change is tested in Chromium and Firefox, and the main paths in WebKit, Safari's engine.

| | Chrome, Edge | Firefox | Safari |
| --- | --- | --- | --- |
| Everything else | Yes | Yes | Yes |
| Install app button | Yes | No | No; on iPhone and iPad, use Share, then Add to Home Screen |
| Open files with the installed app | Yes, on computers | No | No |

Opened from a file on disk, everything works except offline use and installing.

## Install and offline use

On GitHub Pages, Text Diff can be installed as an app (from your browser, or **Install app** in the header or the ⋯ menu when the browser offers it) and works offline after the first visit:

- The app itself (about 420 KB) is saved when you first open it.
- PDF reading (pdf.js, about 1.8 MB) is saved the first time you open a PDF, or right away with **Make PDF reading available offline** in the ⋯ menu. Character maps for Chinese, Japanese and Korean PDFs are saved as they're needed.
- When a new version is out, a quiet bar says **A new version is ready · Reload**. It never reloads by itself, and it waits while you merge or while a document is being read.
- On Chromium desktop browsers, the installed app can open text, code, Word, OpenDocument and PDF files: the first file goes to Original, the second to Changed.
- Opened directly as a file, the page works as before, without installing or offline caching.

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

## Development

No build step: open `index.html`, or serve the folder with `npm run serve` (http://127.0.0.1:8173/text-diff/). The dev dependencies are for tests and pictures only: Playwright, axe-core, jsdiff and pdfjs-dist (the source of the vendored pdf.js).

```bash
npm ci
npx playwright install chromium firefox webkit
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests in Node: the diff engine, options, patches, merging, share links, the file readers, the service worker, the page's policy and the license |
| `npm run test:slow` | Fuzzing of the engine and every file reader, patches checked with real `git apply`, timings, and a 100,000-line file and a slow comparison in Chromium and Firefox |
| `npm run test:browser` | Page tests in Chromium, then Firefox, over a local server, and the tests about loading, the policy and storage also from `file://` |
| `npm run test:browser:chromium` | The page tests in one browser (also `test:browser:firefox`) |
| `npm run test:browser:webkit` | A smoke suite of the main paths in WebKit |
| `npm run test:a11y` | The accessibility audit in Chromium: axe on every screen in both themes, a keyboard-only walk, focus after dialogs, and 200% zoom |
| `npm run serve` | The local server: the site under `/text-diff/`, wrong-case paths rejected like GitHub Pages |
| `npm run perf` | Time to first result and scrolling, in Chromium and Firefox |
| `npm run screenshots` | Screenshots of every screen in both themes, into `screenshots/` (not committed) |
| `npm run readme-media` | Makes the README's pictures and demo GIF in `media/` |

**After changing any file the page loads, run `node tools/sw-version.js`.** It gives installed copies the new version; `npm test` fails until you do.

**Time limits.** `npm test` stays under 15 seconds, each browser's suite on Windows under 2 minutes, `npm run test:slow` under 5 minutes, and each CI job under 5 minutes (every CI step has its own limit too). Tests that would break a limit are made faster first.

Changes are listed in [CHANGELOG.md](CHANGELOG.md).

### Docker (Linux browsers)

CI runs the browser tests in the official Playwright image. To run them the same way locally, use the image tag that matches the installed `@playwright/test` version (1.66.1). The second `-v` keeps the container's `node_modules` separate from yours.

```bash
docker run --rm --ipc=host -v "$PWD:/work" -v /work/node_modules -w /work \
  mcr.microsoft.com/playwright:v1.66.1-noble \
  bash -c "npm ci && npx playwright test"
```

In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front of `docker`. Otherwise Git Bash rewrites `/work` into a Windows path and Docker stops with "the working directory … is invalid":

```bash
MSYS_NO_PATHCONV=1 docker run --rm --ipc=host -v "$PWD:/work" -v /work/node_modules -w /work \
  mcr.microsoft.com/playwright:v1.66.1-noble \
  bash -c "npm ci && npx playwright test"
```

In PowerShell, on one line:

```powershell
docker run --rm --ipc=host -v "${PWD}:/work" -v /work/node_modules -w /work mcr.microsoft.com/playwright:v1.66.1-noble bash -c "npm ci && npx playwright test"
```

### Continuous integration

[`.github/workflows/test.yml`](.github/workflows/test.yml) runs on every push and pull request, as parallel jobs: unit tests on Node 22 and 24; the slow tests; the browser tests in Chromium, Firefox and WebKit, with the accessibility audit in the Chromium job; and `npm audit`. The slow and browser jobs run in the Playwright Docker image. When a browser test fails, its trace and screenshot are kept for 14 days. `npm test` checks that the workflow's Playwright image matches the installed version.

## Project structure

```
.
├── index.html               # Page markup, the theme script, then the scripts below in order
├── manifest.webmanifest     # Installing: name, colors, icons and file handlers
├── sw.js                    # Service worker: keeps the app's files for offline use
├── CHANGELOG.md
├── assets/
│   ├── css/style.css        # Styles: every color is a variable, light and dark
│   ├── icons/               # App icons, made by tools/make-icons.js
│   ├── js/
│   │   ├── settings.js      # Saving and loading settings (global: Settings)
│   │   ├── text-files.js    # Reading text files: encodings, byte order marks, line endings (global: TextFiles)
│   │   ├── theme.js         # The System, Light and Dark switch (global: Theme)
│   │   ├── diff-text.js     # Lines, options, and word and letter pieces (global: DiffText)
│   │   ├── diff-core.js     # Line alignment: patience anchoring, Myers and the budget (global: DiffCore)
│   │   ├── diff-inline.js   # Word and letter changes inside a line (global: DiffInline)
│   │   ├── diff-moves.js    # Moved blocks (global: DiffMoves)
│   │   ├── diff.js          # The diff engine: compare, and apply a result (global: Diff)
│   │   ├── xml.js           # A small, strict XML parser (global: Xml)
│   │   ├── zip.js           # Reading ZIP archives, with size and entry limits (global: Zip)
│   │   ├── docs.js          # The text of Word and OpenDocument files (global: Docs)
│   │   ├── pdf-text.js      # A PDF's text in reading order, from pdf.js (global: PdfText)
│   │   ├── jobs.js          # Comparison jobs, worker messages, and the worker's network lock (global: Jobs)
│   │   ├── patch.js         # Unified diffs (.patch) (global: Patch)
│   │   ├── invisible.js     # Differences that can't be seen (global: Invisible)
│   │   ├── rows.js          # The rows each view shows (global: Rows)
│   │   ├── outline.js       # The Document layout's summary and list of changes (global: Outline)
│   │   ├── merge.js         # The merged text, one decision per change (global: Merge)
│   │   ├── share.js         # Share links (global: Share)
│   │   ├── report.js        # The self-contained HTML report (global: Report)
│   │   ├── view.js          # Page UI: draws rows in a virtual scrolling list (global: DiffView)
│   │   ├── editor.js        # Page UI: line numbers beside a text box (global: Editor)
│   │   ├── runner.js        # Runs comparing and PDF reading in a worker, or on the page (global: Runner)
│   │   ├── sw-core.js       # What the service worker keeps and how it answers (global: SwCore)
│   │   ├── app.js           # Page UI only (global: App)
│   │   ├── diff-worker.js   # The worker file for comparing, if a Blob worker can't start
│   │   └── pdf-worker.js    # The worker file for reading PDFs, if a Blob worker can't start
│   └── vendor/pdfjs/        # pdf.js as one plain script (global: PdfjsFactory), its character maps
│                            # (global: PdfjsCMaps) and LICENSE, made by tools/vendor-pdfjs.js
├── media/                   # README pictures and the social preview (not kept offline)
├── tests/
│   ├── unit/                # Node tests (npm test)
│   ├── slow/                # Large generated tests (npm run test:slow)
│   ├── browser/             # Playwright tests (npm run test:browser, test:browser:webkit, test:a11y)
│   ├── fixtures/documents/  # Word, OpenDocument and PDF test files
│   └── helpers/             # Shared test code
├── tools/
│   ├── serve.js             # Local server that behaves like GitHub Pages
│   ├── sw-version.js        # Gives the service worker a new version from the app's files
│   ├── csp-hash.js          # Keeps the policy's hash of the theme script in step
│   ├── vendor-pdfjs.js      # Turns pdfjs-dist into the plain scripts in assets/vendor/pdfjs
│   ├── make-icons.js        # Makes the icons from assets/icons/icon.svg
│   ├── make-social.js       # Makes media/social-preview.png, the repository's social preview
│   ├── make-readme-media.js # Makes the README's pictures (with png.js and gif.js)
│   ├── make-fixtures.js     # Makes the Word and OpenDocument test files
│   ├── make-pdf-fixtures.js # Makes the PDF test files
│   ├── perf.js              # Measures time to first result and scrolling
│   └── screenshots.js       # Screenshots of every screen, for checking changes
├── .github/workflows/
│   └── test.yml             # CI
├── LICENSE
└── README.md
```

The scripts are plain (not modules) and load in order, so the page also works when opened from a file. Each defines a single global. Page UI lives in `app.js`, `view.js` and `editor.js`; every other script has no DOM code of its own and also loads in Node for testing. Comparing and PDF reading start in a Blob worker built from the scripts already loaded, so it inherits the page's policy.

## Credits

These parts are other people's work, under their own licenses.

| What | Used for | License |
| --- | --- | --- |
| [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438, by Mozilla | Reading PDFs. Kept in `assets/vendor/pdfjs` and loaded only when a PDF is opened, never from another site | [Apache-2.0](assets/vendor/pdfjs/LICENSE) |
| [axe-core](https://github.com/dequelabs/axe-core) 4.14.1, by Deque | The accessibility audit, in the tests only; it never reaches the page | MPL-2.0 |
| [jsdiff](https://github.com/kpdecker/jsdiff) 9.0.0 | An independent check of the diff engine, in the tests only | BSD-3-Clause |

pdf.js ships only as ES modules, which browsers won't load from a page opened as a file. So `tools/vendor-pdfjs.js` turns its legacy build into one plain script with three mechanical edits: the final `export {…}` becomes a `return {…}`, `import.meta.url` (used only by Node code and optional image decoders) becomes `""`, and pdf.js's worker global stays inside the script. Each of its character maps becomes a small script of its own, loaded only when a PDF needs it.

To update pdf.js:

```bash
npm install --save-dev --save-exact pdfjs-dist@<version>
node tools/vendor-pdfjs.js
npm test
```

A unit test checks that the vendored files match what the tool makes from the pinned version, and CI runs `npm audit`, so a new pdf.js advisory fails the build.

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.

## License

Free for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).
