# Firefox Add-ons (AMO)

Listing: `https://addons.mozilla.org/firefox/addon/…`, pending review

Upload `release/shortlister-<version>-firefox.zip`, with `release/shortlister-<version>-sources.zip` as the source code. Text shared with the other stores is in [README.md](README.md).

## Listing

| Field | Value |
|---|---|
| Name | From the package. See [Name](README.md#name). |
| Add-on URL | `shortlister`, for `https://addons.mozilla.org/firefox/addon/shortlister/`. AMO suggests one built from the name, which is 41 characters, but allows at most 30, so click Edit and change it. |
| Summary | Quoted below |
| Description | The [long description](README.md#long-description) |
| Category | Shopping |
| License | MIT |
| Platforms | Firefox for desktop only. Leave Firefox for Android unchecked. |
| Screenshots | The four in [Screenshots](README.md#screenshots), in order |
| Website | `https://github.com/kamui/shortlister` |
| Support | `https://github.com/kamui/shortlister/issues` |

The summary is 237 characters. AMO limits it to [250](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/):

> Hides poorly rated and sponsored Amazon search results. Star and rating-count thresholds adapt to each search, a minimum number of results stays visible, and filters, on by default, check the share of 5★ and 1★ ratings. Collects no data.

## Privacy

- The manifest declares `browser_specific_settings.gecko.data_collection_permissions: { required: ["none"] }`, so Firefox's [data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) shows that Shortlister collects no data. Nothing goes to the developer or to any service other than the Amazon store being browsed. The rating popup requests are explained in the reviewer notes. See [What Shortlister does with data](README.md#what-shortlister-does-with-data).
- **Privacy policy:** paste the text of [`PRIVACY.md`](../PRIVACY.md). It has no tables or relative links, so it survives a plain-text field.

## Notes to reviewers

Paste the [reviewer notes](README.md#reviewer-notes), then this:

```text
Source code: shortlister-<version>-sources.zip is attached. Its README.md, under "Build from the sources zip", has the full steps. With the Bun version pinned in .bun-version and Node.js 22.12 or later:
  bun install --frozen-lockfile
  bun run zip:firefox
The package is dist/shortlister-firefox.zip. Bun is not part of the default review environment; install it from the unpacked source directory with:
  curl -fsSL https://bun.sh/install | bash -s "bun-v$(cat .bun-version)"

Expected linter warnings:
- UNSAFE_VAR_ASSIGNMENT (innerHTML) in the popup chunk: SolidJS creates its compiled, static templates this way. No page or user data goes into it.
- KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION: Firefox for Android is not supported.

The popup chunk's one fetch call is the bundler's module-preload fallback for the extension's own files.
```
