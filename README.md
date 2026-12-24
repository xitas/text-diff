# Text Diff

Compare two texts or documents in your browser and see what was added, removed, changed and moved — nothing leaves your device.

Try it at https://xitas.github.io/text-diff/.

## Screenshots

![Results side by side in the dark theme: counters, view and detail choices, a moved block and the change map](docs/images/results-dark.png)

![The start screen in the light theme: two editor panes with drop areas and the Compare bar](docs/images/start-light.png)

![The Redline view in the dark theme: word changes inline, added and removed paragraphs in boxes, and a moved-block bar](docs/images/redline-dark.png)

<img src="docs/images/phone-results-dark.png" width="300" alt="Results on a phone in the dark theme, with the Original, Changed and Result tabs and the bottom navigation bar">

## Development

No build step. Open `index.html` directly, or serve it the way GitHub Pages does:

```sh
npm ci
npm run serve          # http://127.0.0.1:8173/text-diff/
npm test               # unit tests
npm run test:slow      # large generated tests
npm run test:browser   # Chromium and Firefox
npm run screenshots    # the screenshots above, from Playwright's own browser
```

## License

Text Diff is free to use, copy and change for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
