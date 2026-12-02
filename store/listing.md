# Store listing

Text and answers for the Chrome Web Store, Microsoft Edge Add-ons and Firefox Add-ons (AMO). Edge takes the same zip as Chrome. See [Release](../README.md#release) for the packages.

## Name

> Shortlister - Amazon Search, Cut to the Best

44 characters. The limit is 75 for Chrome's [manifest `name`](https://developer.chrome.com/docs/extensions/reference/manifest/name), and 45 for AMO and Edge [according to MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/name) (as of February 2024).

If a store rejects it, use the [fallback title](#if-a-store-rejects-amazon-in-the-title).

## Short description

**Chrome Web Store and Edge Add-ons.** Both show the manifest description, `extDescription` in `public/_locales/en/messages.json`. Chrome limits it to [132 characters](https://developer.chrome.com/docs/extensions/reference/manifest/description); Edge [reads it from the manifest](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) and documents no separate limit. It is 90 characters:

> Hide poorly rated and sponsored Amazon results, with thresholds that adapt to each search.

**AMO summary.** Limited to [250 characters](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/). This one is 237:

> Hides poorly rated and sponsored Amazon search results. Star and rating-count thresholds adapt to each search, a minimum number of results stays visible, and filters, on by default, check the share of 5★ and 1★ ratings. Collects no data.

## Long description

Use it in all three stores. Edge requires [250 to 10,000 characters](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension); the [Chrome](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) and [AMO](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/) listing guides state no limit.

```text
Shortlister hides the poorly rated and sponsored results on Amazon search pages, so the tried-and-true ones are easier to find.

WHAT'S DIFFERENT

• Thresholds that adapt to each search. A fixed rule such as "4.5 stars and 1,000 ratings" is too strict for a niche search and too loose for a popular one. On the first page of each search, Shortlister ranks the results by stars and number of ratings together, then raises the cutoffs until a shortlist of the best ones pass, about 10 by default. The cutoffs never drop below the minimums you set, and they stay the same as you page through that search. Turn Shortlist off to see everything that meets your minimums.

• A guaranteed minimum. If fewer than 3 results pass, Shortlister adds the best of the rest and marks them "Best available". You choose the minimum. It holds whenever the page has that many rated results to pick from; hidden sponsored results don't count.

• 5★ and 1★ filters. Ask for a minimum share of 5-star ratings, or limit the share of 1-star ratings. Both are on by default, and you can turn either off. A result Shortlister can't check stays, marked "Breakdown not checked".

• Sponsored results hidden. Sponsored listings and sponsored brand rows are folded away. You can turn this off.

YOU STAY IN CONTROL

• A bar above the results shows how many you're seeing and the thresholds in use.
• "Show hidden" brings hidden results back, each labelled with why it was hidden, such as "4.3★, under 4.5★" or "Sponsored".
• Pause Shortlister for one search in one tab, or switch it off in the toolbar popup.
• Set the minimum star rating and number of ratings, the shortlist size (or no shortlist), the minimum number of results, whether unrated results show, and whether to sort by score. Changes apply right away.

PRIVACY

• Shortlister collects no data. It has no account, no analytics and no servers of its own, and nothing is sent to its developer.
• It reads the results on Amazon search pages to filter them, inside your browser.
• Your settings are saved in your browser's sync storage.
• While a 5★ or 1★ filter is on, Shortlister requests Amazon's rating popup for some results, from the Amazon store you're on and with your Amazon session, and keeps the two percentages for 24 hours. Both filters are on by default; turn both off to stop these requests.

WHERE IT WORKS

• Search results pages on 23 Amazon stores, including amazon.com, amazon.ca, amazon.co.uk, amazon.de and amazon.co.jp.
• Pages in any language. Shortlister's own text is in English.
• Desktop Chrome, Edge and Firefox 140 or later.

Free and open source (MIT) by Jack Chu, with no ads and no affiliate links: https://github.com/kamui/shortlister

Shortlister is not affiliated with or endorsed by Amazon.
```

## Single purpose

> Filter Amazon search results: hide poorly rated and sponsored results and keep the well-rated ones, using star and rating-count thresholds that adapt to each search.

## Permission justifications

**`storage`**

> Saves the user's settings in sync storage and applies changes to open search tabs. When a 5★ or 1★ filter is on, also keeps each checked breakdown (store, product ID, two percentages, time) in local storage, used for 24 hours, and the time until which checks are on hold after Amazon limits requests.

**Host access to Amazon**

> Lets Shortlister's content script run on Amazon search results pages. It reads each result (product ID, star rating, number of ratings, sponsored markers, rating popup address) and hides, reorders and labels results in the page. While a 5★ or 1★ filter is on (both are on by default), it also requests Amazon's rating popup for some results, from the same store, with the user's session. The popup uses the same list to check for this access and ask for it, since Firefox users can withhold it. No other sites are accessed.

The hosts are the 23 stores in [`lib/amazon-domains.ts`](../lib/amazon-domains.ts), each with its subdomains: amazon.com, .ca, .com.mx, .com.br, .co.uk, .ie, .de, .fr, .it, .es, .nl, .com.be, .pl, .se, .com.tr, .ae, .sa, .eg, .in, .co.jp, .sg, .com.au and .co.za. Host access is granted per site; the content script is registered for paths matching `/s*` and `/*/s*`, and exits at once unless the path is a search path (`/s` or `/<locale>/s`).

**Remote code**

> No, I am not using remote code.

## Data-use disclosures

What the code does, behind every answer below:

| Data | Handling | Leaves the browser? |
|---|---|---|
| Search results: product ID, rating, rating count, sponsored markers, rating popup address | Read in the page to filter it | The popup address is requested from the same Amazon store, only with a 5★ or 1★ filter on |
| 5★ and 1★ percentages, with store, product ID and time | Local extension storage, used for 24 hours | No |
| Thresholds, the settings they came from, and pause state, filed under the search page's address | The Amazon site's session storage in that tab, where the site's scripts can read it | Not sent by Shortlister |
| Settings | Sync storage | Only through the browser's own sync, if the user has it on |

Shortlister sends nothing to its developer, and has no analytics, ads or servers.

**Privacy policy URL:** `https://github.com/kamui/shortlister/blob/main/PRIVACY.md`

### Chrome Web Store

Google requires disclosure of [data that is only handled locally](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), so answer for what Shortlister handles, not only for what leaves the browser. On the [Privacy tab](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy):

- **Data usage:** check **Website content** and **Web history**. Shortlister reads product listings on search pages and caches rating percentages, and it files each tab's thresholds and pause state under the search page's address, which includes the search words; Google counts URLs the browser visits as web browsing activity even when they stay on the device. Leave personally identifiable, health, financial and authentication information, personal communications, location and user activity unchecked.
- **Certifications:** certify all of them. Data isn't sold or transferred to third parties, isn't used for anything but the single purpose, and isn't used for creditworthiness or lending.
- **Privacy policy:** the URL above.

The category names come from the dashboard form, which Google's pages show only as screenshots. Check them against the live form.

### Microsoft Edge Add-ons

On the [Privacy page](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension), give the same answers as for Chrome: **Website content** and **Web history**, every certification, no remote code, and the privacy policy URL. Nothing is collected by the developer; the disclosure covers what the extension reads and caches on the device.

### Firefox Add-ons (AMO)

- The manifest declares `browser_specific_settings.gecko.data_collection_permissions: { required: ["none"] }`, so Firefox's [data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) shows that Shortlister collects no data. Nothing goes to the developer or to any service other than the Amazon store being browsed. The rating popup requests are explained in the reviewer notes.
- **Privacy policy:** paste the text of [`PRIVACY.md`](../PRIVACY.md). It has no tables or relative links, so it survives a plain-text field.

## Reviewer notes

Paste into Chrome's test instructions, Edge's notes for certification and AMO's notes to reviewers. Add the Firefox part for AMO only.

```text
Testing: no account is needed. Search on any supported store, for example https://www.amazon.com/s?k=usb+c+cable. A Shortlister bar appears above the results. "Show hidden" reveals hidden results with their reasons. The toolbar popup holds every setting.

Why Shortlister requests Amazon's rating popup: search results show only the average rating and the number of ratings. The share of 5★ and 1★ ratings is in the popup Amazon links from each result. Shortlister requests it only while a 5★ or 1★ filter is on (both are on by default; turning both off stops these requests):
- the address comes from the result itself and must be on the same origin as the page;
- the request is sent with the user's session, as the page's own requests are;
- only for results that pass the star and rating-count thresholds, as they near the viewport;
- at most 20 per page load, 3 at a time;
- results are cached for 24 hours;
- after a 429, a 503 or a captcha page, checks stop for 30 minutes.
The response is parsed with DOMParser to read two numbers. It is not inserted into the page, and nothing in it runs.

There is no background script, no remote code, no analytics and no server of our own. Source: https://github.com/kamui/shortlister
```

AMO also gets:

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

### If a store rejects "Amazon" in the title

Use this title (37 characters), and keep Amazon in the short and long descriptions, which already name it:

> Shortlister - Search, Cut to the Best

Chrome and Edge take the title from the package, so change `extName` in `public/_locales/en/messages.json`, rebuild and upload again. Rebuild the Firefox package and sources zip from the same change, so every store carries the same name.

## Listing fields

| Field | Value |
|---|---|
| Category | Shopping |
| Language | English |
| Price | Free |
| Website | `https://github.com/kamui/shortlister` |
| Support | `https://github.com/kamui/shortlister/issues` |
| License (AMO) | MIT |
| Platforms (AMO) | Firefox for desktop only. Leave Firefox for Android unchecked. |

## Images

`bun run icons` draws these from `assets/icon.svg` and `assets/promo-small.svg`.

| File | Where it goes |
|---|---|
| `store-icon-128.png` | Chrome's "Store icon" ([128×128](https://developer.chrome.com/docs/webstore/images)). The same image is `public/icon/128.png`, the 128 px icon inside the zip. |
| `promo-small-440x280.png` | Chrome's "Small promo tile" ([440×280](https://developer.chrome.com/docs/webstore/images)). 24-bit PNG, no alpha. |
| `logo-300.png` | Edge's "Extension Store logo" ([300×300 recommended](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)). |

## Screenshots

1280×800 PNGs in this folder, captured from live amazon.com with the Chrome build. They show only physical products, so no book covers or other cover art. [Chrome](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) takes up to 5, [Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) up to 6, and [AMO](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/) recommends this size. Upload them in this order:

| File | Shows | Caption | Source |
|---|---|---|---|
| `shortlister-1-overview.png` | A "kitchen scale" search with "Show hidden" on: two kept results beside greyed-out removed ones labelled "4.6★, under 4.7★", under the bar, with the toolbar popup open | Keep the best results, and see what was hidden and why | Popup capture placed where Chrome opens it, over the filtered page cropped to the results and zoomed to 125% |
| `shortlister-2-adapts.png` | The bar on a popular search ("cast iron skillet", ≥4.7★ · 4,970+ ratings) above a niche one ("bread lame", ≥4.6★ · 31+ ratings) | Cutoffs that adapt to each search | The top of two filtered pages, on a plain canvas |
| `shortlister-3-settings.png` | The popup, light and dark, with one explanation open | Set your cutoffs, minimum results and filters | Popup capture on a plain canvas |
| `shortlister-4-paused.png` | Paused, with Amazon's own page back | Pause for one search whenever you like | Extra capture after "Pause" |

The first shot shows what Shortlister does, the second what sets it apart, the third how to tune it and the fourth how to step out of it. Chrome's limit leaves room for one more.

To capture them again:

1. `bun run build:chrome`, then load `dist/chrome` in Chrome with a 1280×800 window.
2. Scroll each search to the end and back before capturing, so the rating breakdowns finish and the bar shows no "Checking" count.
3. For shot 1, set "Shortlist the top" and "Minimum results" to 2 in the popup, so that removed results reach the first row: revealed results always follow the kept ones. Turn on "Show hidden", capture the page from just left of the results at 125%, and place the light popup capture at its top right, where Chrome opens it. `.github/readme.png` is the same composite at 2×, cropped at the bottom.
4. For shot 2, keep the default settings and capture the bar and the top of the first row on each search.
5. Capture the popup (`popup.html`) in light and dark mode separately, and place them side by side on a plain canvas.
6. Look at each image before uploading. Amazon's header shows a delivery location guessed from your IP address, and a sign-in pop-up: hide both. Pick searches for plain physical products, without book, film or game cover art, packaging artwork or brand banner ads.
