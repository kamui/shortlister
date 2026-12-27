# Firefox Add-ons (AMO)

Listing: <https://addons.mozilla.org/addon/shortlister/>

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
| Screenshots | All of the [Screenshots](README.md#screenshots), in order |
| Website | `https://github.com/kamui/shortlister` |
| Support | `https://github.com/kamui/shortlister/issues` |

The summary is 240 characters. AMO limits it to [250](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/):

> Hide poorly rated and sponsored Amazon results. Cutoffs for stars and number of ratings adapt to each search. Sort by score, price or number of ratings. By default, filters check the share of 5★ and 1★ ratings. Shortlister collects no data.

## Privacy

- The manifest declares `browser_specific_settings.gecko.data_collection_permissions: { required: ["none"] }`, so Firefox's [data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) shows that Shortlister collects no data. Nothing goes to the developer or to any service other than the Amazon store being browsed. The rating popup requests are explained in the reviewer notes. See [What Shortlister does with data](README.md#what-shortlister-does-with-data).
- **Privacy policy:** paste the text of [`PRIVACY.md`](../PRIVACY.md). It has no tables or relative links, so it survives a plain-text field.

## Release notes

For the version after 0.2.1:

```text
New
• Rating bars show Amazon's 5★ to 1★ breakdown beside the number of ratings on results that meet the cutoffs, once their breakdown is checked. To hide them, turn off "Show rating bars".
• When Amazon's sort is Featured, use the Shortlister bar to sort one page by score, lowest price or most ratings, or keep Amazon's order. To set your default, use "Sort each page by" in the settings. It replaces "Sort by score".

Changed
• When scores are close, a product can move up if its share of 1★ ratings is lower than usual for its star rating, or down if it's higher.
• If you had "Sort by score" off, your default is now "Amazon order". It leaves every result where Amazon put it.
• Rating bars are on by default and use Amazon's rating popups. If you turned off both the 5★ and 1★ filters to avoid those requests, turn off "Show rating bars" too.

Fixed
• Shortlister now keeps Amazon's order when you choose a sort other than Featured, such as "Price: Low to High".
• Cutoffs now update as results arrive after you change the sort or a filter on Amazon.
• Editing a setting no longer undoes changes synced from another browser. Update Shortlister on all your browsers. Version 0.2.1 can't read changes you make in this version.
```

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
