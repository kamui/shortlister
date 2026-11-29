# Sifter

Smarter Amazon product filtering. Sifter is a browser extension for Chrome, Edge and Firefox that hides weak and sponsored Amazon search results. Its thresholds adapt to each search, and it always shows at least a few results.

Work in progress; see [#1](https://github.com/kamui/sifter/issues/1) for the v1 spec.

## Develop

You need [Bun](https://bun.sh) and Node.js 22.12 or later.

```sh
bun install
bun run dev          # Chrome
bun run dev:firefox  # Firefox
```

Both commands open a browser with the extension loaded and reload it as you edit.

## Test

```sh
bun run compile  # type-check
bun run test     # unit tests
```

## Build

```sh
bun run build          # .output/chrome-mv3, also used for Edge
bun run build:firefox  # .output/firefox-mv3
bun run lint:firefox   # needs build:firefox
bun run zip            # store packages in .output/
bun run zip:firefox
bun run size           # checks the size budget; needs both zips
```

## License

[MIT](LICENSE)
