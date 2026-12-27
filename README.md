# Shortlister

![An Amazon search for cutting boards with Shortlister's popup open. Its bar shows 2 of 48 results at 4.7 stars and 7,836 ratings or more, and with Show hidden on, two kept results sit beside greyed-out removed ones, one labelled "4.5★, under 4.7★ · Ratings: 4,236, under 7,836"](.github/readme.png)

Amazon search, cut to the best. Shortlister hides poorly rated and sponsored Amazon search results in Chrome, Edge and Firefox, and in Safari if you build it yourself. It uses the first page of each search to set cutoffs for stars and number of ratings. By default, it keeps at least 3 rated results when available. Hidden sponsored results don't count.

The extension is a work in progress. See [#1](https://github.com/kamui/shortlister/issues/1) for the v1 spec.

Shortlister collects no data. See the [privacy policy](PRIVACY.md). It is not affiliated with or endorsed by Amazon.

## Install

- **Chrome:** [Chrome Web Store](https://chromewebstore.google.com/detail/shortlister-amazon-search/ojcidpdcbnbbongnhenlnmgjjlagfnag)
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/addon/shortlister/)
- **Safari** on a Mac, iPhone or iPad: for now, a [local build](#safari)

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

The canary loads the built extension on live Amazon searches. Amazon blocks GitHub's runners, so the workflow, `.github/workflows/canary.yml`, runs only when started by hand; schedule the canary on your own machine instead (see below). A live workflow run opens a `canary` issue when Amazon's markup stops parsing. When Amazon blocks GitHub's runners three runs in a row, it opens a `canary-blocked` issue instead. A run with `target: fixtures` is a drill: it writes only `(drill)` issues labelled `canary-drill`, and it doesn't count toward the live blocked streak.

Run the same checks from your own machine:

```sh
bun run build:chrome           # the canary loads dist/chrome
bun run canary                 # Chrome, headless, every store
bun run canary --headed        # in a visible window
bun run canary --stores com,co.jp
bun run build:firefox && bun run canary --browser firefox
bun run canary --target fixtures --simulate fail   # a drill against the e2e fixture server: fail, blocked or checkpoint
```

It prints a table of each store's checks and a verdict, and exits with 1 when a page fails. Reports, screenshots and the HTML of cards that didn't parse go to `.canary/`; `--screenshots <dir>` writes the screenshots somewhere else. A run loads each search page once and retries a page at most once. On live Amazon it waits at least 10 s between loads, so it takes a few minutes.

CI runs `bun run canary --target fixtures --strict` in Chrome and Firefox, so a change to Shortlister can't break the canary unnoticed. With `--strict`, a page that couldn't be checked fails the run too.

To keep a weekly check, schedule it on a machine Amazon doesn't block, from a dedicated clone. For example, a crontab entry (cron's `PATH` must include `bun` and the browser):

```sh
17 14 * * 1  { cd ~/shortlister-canary && git pull --ff-only && bun install --frozen-lockfile && bun run build:chrome && bun run canary; } >> ~/shortlister-canary.log 2>&1
```

A local run opens no issues. Without `--strict`, it exits with 1 only when a page fails, and with 0 when Amazon blocks it, so read the verdict in the log as well as alerting on the exit status.

## Build

```sh
bun run build          # every browser
bun run build:chrome   # dist/chrome, also used for Edge
bun run build:firefox  # dist/firefox
bun run build:safari   # dist/safari, which bun run safari wraps in an app
bun run lint:firefox   # needs build:firefox
bun run zip            # unversioned zips for testing, in dist/
bun run zip:chrome     # dist/shortlister-chrome.zip, also used for Edge
bun run zip:firefox    # dist/shortlister-firefox.zip and dist/shortlister-sources.zip
bun run size           # checks the size ceilings; needs build:chrome, build:firefox, build:safari and both zips
bun run package        # the versioned release zips, in release/
```

### Size

CI checks size in two ways, in `.github/workflows/size.yml`:

- **Growth:** a pull request can add up to 5% or 512 bytes, whichever is larger, to each of the content script, the content CSS and the popup. If one needs more, explain the growth in the pull request and add the `size-approved` label. The check runs again when the label changes.
- **Ceilings:** every build has to stay under the loose limits in `scripts/check-size.ts`, with or without the label. If one goes over, look at what's using the space before raising the limit.

`bun run size` checks only the ceilings. To measure growth as well, build the base commit in another worktree and pass its Chrome build:

```sh
git worktree add --detach ../shortlister-base "$(git merge-base origin/main HEAD)"
(cd ../shortlister-base && bun install --frozen-lockfile && bun run build:chrome)
bun run size --baseline ../shortlister-base/dist/chrome
git worktree remove --force ../shortlister-base
```

## Safari

Safari extensions ship inside a Mac or iOS app. `bun run safari` builds `dist/safari`, turns it into an Xcode project with Mac and iOS targets using Apple's `safari-web-extension-converter`, and builds the app. It needs a Mac with Xcode, not just the Command Line Tools; open Xcode once after installing it, and point the developer tools at it:

```sh
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
```

None of this needs a paid Apple Developer Program membership. The project goes to `dist/xcode/Shortlister/Shortlister.xcodeproj` and is made again on every run, so don't edit it by hand: anything you change there, including the signing team, is lost the next time. The app is named Shortlister, its bundle identifier is `io.github.kamui.shortlister` (the extension's adds `.Extension`), and its icon is drawn from `assets/icon.svg`.

There's no Safari zip: Safari installs the app, not a zip, so `bun run zip` and `bun run package` stay Chrome and Firefox only.

### On a Mac

```sh
bun run safari   # dist/xcode/build/Build/Products/Debug/Shortlister.app, ad-hoc signed
```

1. Open `Shortlister.app` once, so Safari finds the extension.
2. In Safari, turn on **Settings > Advanced > Show features for web developers**.
3. Turn on **Settings > Developer > Allow unsigned extensions**. Safari asks for your password, and turns this off again each time it quits.
4. Turn on Shortlister in **Settings > Extensions**, and allow it on Amazon. Until you do, it does nothing on the page.

### On an iPhone or iPad

A free personal team signs the app for your own devices. Add your Apple ID in **Xcode > Settings > Accounts**. A personal team can't use a bundle identifier that another account has registered, so pick your own if `io.github.kamui.shortlister` is taken:

```sh
bun run safari --ios --bundle-id com.example.shortlister   # also builds the app for the Simulator
open dist/xcode/Shortlister/Shortlister.xcodeproj
```

1. In Xcode, choose your personal team under **Signing & Capabilities** for both iOS targets, the app and its extension.
2. Connect the device, pick it and the **Shortlister (iOS)** scheme, and choose **Product > Run**. The first time, turn on **Developer Mode** in the device's **Settings > Privacy & Security**, and trust your certificate in **Settings > General > VPN & Device Management**.
3. On the device, turn on Shortlister in **Settings > Apps > Safari > Extensions**, and allow it on Amazon.

Once the device is registered with your team, the command line can sign and install the app too. Your team ID is the `DEVELOPMENT_TEAM` that Xcode shows in the targets' build settings once you've picked the team:

```sh
bun run safari --ios --team <team ID> --bundle-id com.example.shortlister
xcrun devicectl device install app --device <device name or UDID> dist/xcode/build/Build/Products/Debug-iphoneos/Shortlister.app
```

Apps signed with a personal team stop opening after 7 days; build and install again to renew them.

For the Simulator, `bun run safari --ios` is enough: boot a device in Simulator.app, then run `xcrun simctl install booted dist/xcode/build/Build/Products/Debug-iphonesimulator/Shortlister.app`.

### How Safari differs

- **Settings stay on each device.** Safari keeps `storage.sync` on the device and doesn't sync it, unlike Chrome, Edge and Firefox.
- **iPhones get Amazon's mobile site**, which Shortlister reads as well as the desktop one. iPads ask for the desktop site.
- **No automated browser tests.** Puppeteer can't drive Safari, and `safaridriver` has no way to install an extension, so the e2e suite skips Safari and it is tested by hand.

## Release

Build the store packages from a clean checkout of the release commit, because the sources zip picks up stray files in the directory, including ones Git ignores, and `bun run package` stops when it finds one.

```sh
bun install --frozen-lockfile
bun run package
bun run build:safari  # bun run size checks Safari too, and package doesn't build it
bun run size
```

`bun run package` builds every zip again and writes the versioned copies to `release/`, replacing what's there. It refuses to run under a Bun other than the one `.bun-version` pins, with uncommitted changes, when the sources zip holds a file Git doesn't track, when building Firefox twice gives different files, or when a zip's manifest version differs from `package.json`.

| Store | Upload from `release/` |
|---|---|
| Chrome Web Store | `shortlister-<version>-chrome.zip` |
| Microsoft Edge Add-ons | the same `shortlister-<version>-chrome.zip` |
| Firefox Add-ons (AMO) | `shortlister-<version>-firefox.zip`, with `shortlister-<version>-sources.zip` as the source code |

The listing text, privacy answers, reviewer notes and screenshots for each store are in [store/](store/README.md): [Chrome](store/chrome.md), [Edge](store/edge.md) and [Firefox](store/firefox.md).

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

The package is `dist/shortlister-firefox.zip`, and its unpacked files are in `dist/firefox/`.

## License

[MIT](LICENSE)
