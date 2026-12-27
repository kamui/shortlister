# Store listings

Each store has its own file with every answer it asks for. Text that all three stores share, like the long description, reviewer notes and screenshots, is below, and each store file links to it. See [Release](../README.md#release) to build the packages.

| Store | File | Upload from `release/` |
|---|---|---|
| Chrome Web Store | [chrome.md](chrome.md) | `shortlister-<version>-chrome.zip` |
| Microsoft Edge Add-ons | [edge.md](edge.md) | the same `shortlister-<version>-chrome.zip` |
| Firefox Add-ons (AMO) | [firefox.md](firefox.md) | `shortlister-<version>-firefox.zip`, with `shortlister-<version>-sources.zip` as the source code |

## Name

Every store takes the name from the package: `extName` in `public/_locales/en/messages.json`.

> Shortlister - Amazon Search, Cut to the Best

44 characters. The limit is 75 for Chrome's [manifest `name`](https://developer.chrome.com/docs/extensions/reference/manifest/name), and 45 for AMO and Edge [according to MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/name) (as of February 2024).

### If a store rejects "Amazon" in the title

Use this title (37 characters), and keep Amazon in the short and long descriptions, which already name it:

> Shortlister - Search, Cut to the Best

Change `extName` in `public/_locales/en/messages.json`, rebuild and upload again to Chrome and Edge. Rebuild the Firefox package and sources zip from the same change, so every store carries the same name.

## Long description

Use it in all three stores. Edge requires [250 to 10,000 characters](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension); the [Chrome](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) and [AMO](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/) listing guides state no limit.

```text
Shortlister hides poorly rated and sponsored Amazon search results. It adjusts the rating cutoffs for each search. You can sort what's left by score, price or number of ratings.

WHAT'S DIFFERENT

• A fixed cutoff of 4.5 stars and 1,000 ratings can be too strict for a niche search and too loose for a popular one. Shortlister ranks the first page of results by star rating and number of ratings together. By default, it raises the cutoffs so about 10 results pass. It uses the same cutoffs on later pages of that search.

• The cutoffs never go below the minimums you set. Turn off "Shortlist the top" to use your minimums on every search. Your other filters still apply.

• By default, Shortlister keeps at least 3 rated results whenever the page has that many. Hidden sponsored results don't count. If too few results pass, Shortlister adds back the best of the rest and marks them "Best available". You can change the minimum.

• Set a minimum percentage of 5★ ratings or a maximum percentage of 1★ ratings. Both filters are on by default. You can turn either off. If Shortlister can't check a result's rating breakdown, it keeps the result and marks it "Breakdown not checked".

• Rating bars show Amazon's 5★ to 1★ breakdown beside the number of ratings, so you don't have to hover. They appear on results that meet the cutoffs, once Shortlister has checked their breakdown. To hide the bars, turn off "Show rating bars".

• When Amazon's sort is Featured, use the Shortlister bar to change the order for one page. Choose "Score", "Lowest price", "Most ratings" or "Amazon order". If you pick another sort on Amazon, such as "Price: Low to High", Shortlister keeps Amazon's order.

• Shortlister hides sponsored listings and sponsored brand rows. You can turn off "Hide sponsored results".

YOU STAY IN CONTROL

• The bar above the results shows how many results you're seeing and the cutoffs for this search.
• Select "Show hidden" to see what Shortlister hid and why. Labels include "4.3★, under 4.5★" and "Sponsored".
• Pause Shortlister for one search in one tab, or switch it off in the settings.
• The gear in the bar opens the settings on the page, so you don't need to pin Shortlister to the toolbar. The toolbar icon opens the same settings.
• Set the minimum star rating and number of ratings, the shortlist size and the minimum number of results. Choose whether to show unrated results and set the default order with "Sort each page by". Changes apply right away.

PRIVACY

• Shortlister collects no data. It has no accounts, analytics or servers of its own and sends nothing to its developer.
• Shortlister reads, filters and sorts Amazon search results in your browser.
• Shortlister saves your settings in your browser's sync storage.
• The 5★ and 1★ filters and the rating bars are on by default. While any of them is on, Shortlister requests Amazon's rating popup for some results. Requests go to the store you're browsing and use your Amazon session. Shortlister saves the rating percentages for use over the next 24 hours. Turn all three off to stop scheduling new checks. Checks already queued can still send requests.

WHERE IT WORKS

• Shortlister works on search results pages in 23 Amazon stores, including amazon.com, amazon.ca, amazon.co.uk, amazon.de and amazon.co.jp.
• The page can be in any language. Shortlister's own text is in English.
• On desktop, you can use Chrome, Edge or Firefox 140 or later.

Shortlister is a free, open source extension by Jack Chu. It has no ads or affiliate links. The source code is available under the MIT license.
https://github.com/kamui/shortlister

Shortlister is not affiliated with or endorsed by Amazon.
```

## What Shortlister does with data

What the code does, behind every store's privacy answers:

| Data | Handling | Leaves the browser? |
|---|---|---|
| Search results: product ID, rating, rating count, sponsored markers, rating popup address, and price while sorting by it | Read in the page to filter and sort it | Checks go to the same Amazon store. A 5★ or 1★ filter or the rating bars must be on to queue a check |
| The percentage of ratings at each star level, with store, product ID and time | Local extension storage, used for 24 hours | No |
| Cutoffs, the settings they came from, and pause state, filed under the search page's address and, when Amazon corrects the spelling, the corrected search's | The Amazon site's session storage in that tab, where the site's scripts can read it | Not sent by Shortlister |
| Settings, with random labels for the last writes and opt-outs | Sync storage | Only through the browser's own sync, if the user has it on |
| Settings edits waiting to save, with their times and a random label for the popup, and a short-lived record of an interrupted save | Local extension storage, until the edits save or are replaced. The record expires five minutes after the extension next starts, and is removed then or the next time it runs | No |

Shortlister sends nothing to its developer, and has no analytics, ads or servers.

**Privacy policy URL:** `https://github.com/kamui/shortlister/blob/main/PRIVACY.md`

## Reviewer notes

Paste into Chrome's test instructions, Edge's notes for certification and AMO's notes to reviewers. AMO gets [a second part](firefox.md#notes-to-reviewers) after it.

```text
Testing: no account is needed. Search on any supported store, for example https://www.amazon.com/s?k=usb+c+cable. A Shortlister bar appears above the results. "Show hidden" reveals hidden results with their reasons. The gear at the end of the bar opens every setting in a menu on the page. That menu is the extension's own popup.html in a frame, the same page the toolbar icon opens, which is why popup.html is a web-accessible resource, limited to the Amazon hosts.

Why Shortlister requests Amazon's rating popup: search results show only the average rating and the number of ratings. Amazon's rating popup gives the share at each star level. The 5★ and 1★ filters use it, and the rating bars draw it beside the number of ratings. While any of them is on, the score order also uses the 1★ share, without extra requests. All three are on by default. Turning them all off stops new checks. Checks already queued can still send requests.
- the address comes from the result's popup trigger. For a rated result without a trigger, as on mobile, Shortlister builds the address from the product ID. Either way, the address must be on the same origin as the page;
- the request is sent with the user's session, as the page's own requests are;
- only for results that pass the star and rating-count cutoffs, as they near the viewport;
- at most 20 per page load, 3 at a time;
- results are cached for 24 hours. Turning off both filters and the bars clears the cache. If they stay off, the next browser start clears any later entries from queued checks;
- after a 429, a 503 or a captcha page, checks stop for 30 minutes.
The response is parsed with DOMParser to read five numbers. It is not inserted into the page, and nothing in it runs.

The background script saves settings edits from the menu to sync storage, so a save can finish or retry after the menu closes. It uses alarms to wake up for a retry and to expire its record of an interrupted save. It also deletes that cache when the filters and the bars are all off. There is no remote code, no analytics and no server of our own. Source: https://github.com/kamui/shortlister
```

## Images

`bun run icons` draws `store-icon-128.png`, `logo-300.png` and `promo-small-440x280.png` from `assets/icon.svg` and `assets/promo-small.svg`. Each store file says which ones it takes.

## Screenshots

1280×800 PNGs in this folder, captured from live amazon.com with a Chrome build. They show only physical products, so no book covers or other cover art. [Chrome](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) takes up to 5, [Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) up to 6, and [AMO](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/) recommends this size. Upload them in this order:

| File | Shows | Caption | Source |
|---|---|---|---|
| `shortlister-1-overview.png` | A "cutting board" search with "Show hidden" on: two kept results beside greyed-out removed ones, one labelled "4.5★, under 4.7★ · Ratings: 4,236, under 7,836", under the bar, with the toolbar popup open | Use "Show hidden" to see why Shortlister hid each result | Popup capture placed where Chrome opens it, over the filtered page cropped to the results and zoomed to 125% |
| `shortlister-2-adapts.png` | The bar on a popular search ("cast iron skillet", ≥4.7★ · 4,976+ ratings) above a niche one ("bread lame", ≥4.6★ · 159+ ratings) | See how the cutoffs change between searches | The top of two filtered pages, on a plain canvas |
| `shortlister-3-sort.png` | A "colander" search with "This page" set to "Lowest price": the results that pass, cheapest first, with their rating bars | Sort the filtered results by lowest price | The filtered page, cropped to the results and zoomed to 125% |
| `shortlister-4-settings.png` | The popup, light and dark, with one explanation open | Set your minimums, filters and default order | Popup capture on a plain canvas |
| `shortlister-5-paused.png` | Paused, with Amazon's own page back | Pause Shortlister for one search in this tab | Extra capture after "Pause" |

The first shot shows what Shortlister does, the second what sets it apart, the third how to order what's left, the fourth how to tune it and the fifth how to step out of it. Five is Chrome's limit.

To capture them again:

1. `bun run build:chrome`, then load `dist/chrome` in Chrome with a 1280×800 window. The end-to-end build (`bun run build:e2e`) looks the same and is easier to script. The text is in Segoe UI, as on Windows. On Linux or a Mac, replace `system-ui` with `'Segoe UI'` in a copy of the build, with that font installed, so that every shot matches.
2. Scroll each search to the end and back before capturing, so the rating breakdowns finish and the bar shows no "Checking" count.
3. For shot 1, select Featured on Amazon and set "Shortlist the top" and "Minimum results" to 2 in the popup, so that removed results reach the first row: on Featured, in any order but Amazon's, revealed results follow the kept ones. Turn on "Show hidden", capture the page from just left of the results at 125%, and place the light popup capture at its top right, where Chrome opens it. Show the popup at 90%, so that it doesn't cover the third result's label. `.github/readme.png` is the same composite at 2×, cropped at the bottom.
4. For shot 2, keep the default settings and capture the bar and the top of the first row on each search.
5. For shot 3, keep the default settings, pick "Lowest price" in the bar, and capture from the bar down.
6. Capture the popup (`popup.html`) in light and dark mode separately, and place them side by side on a plain canvas.
7. For shot 5, pick a search without a brand banner ad above the results, since pausing brings those back. This one is "wooden spoon".
8. Look at each image before uploading. Amazon's header shows a delivery location guessed from your IP address, and a sign-in pop-up: hide both. Pick searches for plain physical products, without book, film or game cover art, results that mostly show packaging, or brand banner ads. A label or a small box in a product photo is fine.
