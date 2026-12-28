# Changelog

All notable changes to Text Diff. Versions follow [semantic versioning](https://semver.org/).

## 1.0.1 — 2026-12-28

- The theme switch icons match the other apps: a fuller moon, a sun with longer rays and a slightly smaller monitor, all with the same visual weight.
- Word, OpenDocument and PDF files opened from a file on disk are now tested in Safari's engine too.

## 1.0.0 — 2026-12-25

A careful final pass: no new features.

- Safari's engine (WebKit) is now tested too, with a smoke suite of the main paths, as a third browser in CI.
- Accessibility audit with axe on every screen, view, dialog and layout, in both themes: no serious or critical problems. Fixed: merge choices are now proper table cells; "View extracted text" and the list of changes are named by their visible text; focus lands on the merge count when merging starts and returns to the menu button after the shortcuts list.
- Starts about four times sooner on slow connections: every script is fetched at once (about 1.4 s to be usable on a throttled "Slow 4G" connection, from 5.5 s).
- Longer fuzz runs for every reader of untrusted input (ZIP, XML, Word, OpenDocument, PDF, share links), and a test that no request ever leaves the page.
- Security: workers keep the page's no-network policy and lock themselves away from the network; the page won't run inside another site's frame; the Content-Security-Policy is narrower (no data: images, no font-src).
- The invisible-differences notes say "the original" and "the changed text", like the rest of the page; dead code removed.
- The app shows its version in the list of keyboard shortcuts.
- Fixed: the change map right after Compare at fractional zoom or display scaling.

## 0.7.0 — 2026-12-25

Installable app and offline use.

- An app icon made from the header's mark, with a favicon that follows the theme.
- A web app manifest: install Text Diff as an app; on Chromium desktop browsers it opens text, code, Word, OpenDocument and PDF files.
- A service worker saves the app for offline use; PDF reading is saved on first use or on request. New versions wait for "Reload" and never interrupt a merge or a read.
- "Install app" in the header and the ⋯ menu when the browser offers it.

## 0.6.0 — 2026-12-25

Merge, share, export and shortcuts.

- Merge mode: keep the original, use the changed text, or both, for each change; edit the result by hand; undo and redo; download it with the changed file's encoding and line endings.
- Share links that carry both texts inside the link (after the `#`), with a clear privacy note first.
- Export report: one self-contained HTML file of the comparison, for screen and print.
- A list of keyboard shortcuts (?), and Alt+1 to 4 for the views.
- Documents: paragraphs that only changed kind (now a heading, no longer a list item) are shown as changes.

## 0.5.0 — 2026-12-24

Documents.

- Word (.docx), OpenDocument (.odt) and PDF files, read in the browser: headings, lists, tables, notes, tracked changes read as accepted, and page numbers where known.
- The Document layout: Redline with a summary card and a list of changes, and a Changes sheet on phones.
- PDF reading with pdf.js (vendored), including right-to-left text and Chinese, Japanese and Korean character maps.

## 0.4.0 — 2026-12-24

The redesign.

- An editor-style start screen with line numbers, drop areas and an example; a results screen with a file bar, counters, a change map and a status bar.
- The Redline view, a text font setting, a phone layout with tabs, and New comparison.

## 0.3.0 — 2026-12-24

Files, background work and patches.

- Open or drop text files, with encoding detection and "Reopen as".
- Comparisons run in a Web Worker, with progress and Cancel.
- Copy or download a standard patch; notes on invisible differences (line endings, spaces, look-alike letters).

## 0.2.0 — 2026-12-24

The results.

- Side by side, Inline and Changes only views, word and character detail, moved blocks, navigation between changes, and comparison options.

## 0.1.0 — 2026-12-23

The start.

- The project, its page, the theme switch, the Content-Security-Policy, and the tests and CI.
- The diff engine: fast line comparison, word and character detail, moved blocks and options, all in the browser.
