# Shortlister

Amazon search, cut to the best. Shortlister is a browser extension for Chrome, Edge and Firefox that hides weak and sponsored Amazon search results. Its thresholds adapt to each search, and it always shows at least a few results.

Work in progress; see [#1](https://github.com/kamui/shortlister/issues/1) for the v1 spec.

Shortlister collects no data; see the [privacy policy](PRIVACY.md). It is not affiliated with or endorsed by Amazon.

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

## Live Amazon canary

A scheduled workflow, `.github/workflows/canary.yml`, loads the built extension on live Amazon searches every Monday. It opens a `canary` issue when Amazon's markup stops parsing. When Amazon blocks GitHub's runners three runs in a row, it opens a `canary-blocked` issue instead. A `workflow_dispatch` run with `target: fixtures` is a drill: it writes only `(drill)` issues labelled `canary-drill`, and it doesn't count toward the live blocked streak.

If GitHub's runners are blocked, run the same checks from your own machine:

```sh
bun run build:chrome           # the canary loads .output/chrome-mv3
bun run canary                 # Chrome, headless, every store
bun run canary --headed        # in a visible window
bun run canary --stores com,co.jp
bun run build:firefox && bun run canary --browser firefox
bun run canary --target fixtures --simulate fail   # a drill against the e2e fixture server: fail, blocked or checkpoint
```

It prints a table of each store's checks and a verdict, and exits with 1 when a page fails. Reports, screenshots and the HTML of cards that didn't parse go to `.canary/`; `--screenshots <dir>` writes the screenshots somewhere else. A run loads each search page once, retries a page at most once, and waits at least 10 s between loads, so it takes a few minutes.

## Build

```sh
bun run build          # every browser
bun run build:chrome   # .output/chrome-mv3, also used for Edge
bun run build:firefox  # .output/firefox-mv3
bun run lint:firefox   # needs build:firefox
bun run zip            # store packages for every browser, in .output/
bun run zip:chrome
bun run zip:firefox
bun run size           # checks the size budget; needs both zips
```

## Release

Build the store packages from a clean checkout of the release commit, because the sources zip picks up stray files in the directory, including ones Git ignores.

```sh
bun install --frozen-lockfile
bun run zip
bun run size
```

| Store | Upload from `.output/` |
|---|---|
| Chrome Web Store | `shortlister-<version>-chrome.zip` |
| Microsoft Edge Add-ons | the same `shortlister-<version>-chrome.zip` |
| Firefox Add-ons (AMO) | `shortlister-<version>-firefox.zip`, with `shortlister-<version>-sources.zip` as the source code |

The listing text, permission justifications, data-use answers, reviewer notes and screenshot list are in [store/listing.md](store/listing.md).

## Build from the sources zip

These steps rebuild the Firefox package from `shortlister-<version>-sources.zip`. You need:

- Linux or macOS;
- [Bun](https://bun.sh), the version pinned in `.bun-version`;
- Node.js 22.12 or later, with `node` on `PATH`.

In a new directory that holds only the zip:

```sh
unzip shortlister-*-sources.zip -d shortlister-source
cd shortlister-source
curl -fsSL https://bun.sh/install | bash -s "bun-v$(cat .bun-version)"  # skip if that Bun is installed
bun --version                  # matches .bun-version
bun install --frozen-lockfile  # downloads the dependencies pinned in bun.lock
bun run zip:firefox
```

The package is `.output/shortlister-<version>-firefox.zip`, and its unpacked files are in `.output/firefox-mv3/`.

## License

[MIT](LICENSE)
