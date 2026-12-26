# Shortlister privacy policy

Last updated: 26 December 2026

This policy covers Shortlister - Amazon Search, Cut to the Best, a browser extension by Jack Chu.

**Shortlister collects no data.** It has no analytics and no servers of our own, and nothing is sent to its developer. It works inside your browser. Its only requests go to the Amazon store you're on, for the 5★ and 1★ filters and the rating bars. All three are on by default.

## What Shortlister reads

On the search results pages of the [Amazon stores it supports](https://github.com/kamui/shortlister/blob/main/lib/amazon-domains.ts), Shortlister reads:

- the page address, to recognise a search page and to tell one search from another;
- for each result, its product ID (ASIN), star rating, number of ratings, whether it's sponsored, and the address of Amazon's rating popup;
- each result's price, only while a page is sorted by lowest price;
- sponsored blocks among the results.

## What Shortlister stores

- **Your settings**, in the browser's sync storage, until you change them. Shortlister saves pending edits in local extension storage, with the time of each edit and a random label for the popup, so it can retry if you close the popup. It uses browser alarms to retry and removes pending edits after they sync or a newer change replaces them. After an interrupted save, it can keep the affected values and a random write label locally to correct a late write. This record expires after five minutes and is removed when the extension next runs. Sync storage includes random labels for Shortlister's popup or background script, the last write to each setting and the last time you turned off Shortlister, either rating filter or the bars. Each write also notes that setting's value in the format 0.2.1 used, or its default. These help Shortlister recognise its own changes, pick up changes made in 0.2.1 and ignore older requests to turn those switches on. If browser sync is on, your browser may copy them to your other devices through your browser maker's sync service, which may keep a copy after you remove Shortlister.
- **Rating breakdowns**, only for the 5★/1★ filters and the rating bars: store, product ID, percentage of ratings at each star level, and the time checked. While any of these is on, the score order uses them too. These are kept in local extension storage and used for 24 hours. At most once an hour, when Shortlister checks a rating breakdown, it deletes older entries, trims the list to about 2,000 entries, and stores the time it did so. Turning both filters and the rating bars off clears this cache. If queued checks add entries afterwards, Shortlister clears them at the next browser start if all three are still off.
- **If Amazon limits requests:** the time until which rating breakdown checks are on hold (30 minutes ahead), in local extension storage, until replaced or until you remove Shortlister.
- **For each search in a tab:** the star and rating thresholds in use, the settings they came from, and whether you paused Shortlister. These are filed under the search page's address, which includes your search words, in the tab's session storage for that Amazon site, until your browser ends the tab's session, usually when you close the tab.

Session storage belongs to the Amazon site, so scripts on Amazon's pages in that tab could read those entries. They can also see the bar, labels and other changes Shortlister makes to the page.

## Requests to Amazon

The 5★ and 1★ filters and the rating bars are on by default. Turning all three off stops Shortlister from scheduling new checks. Checks already queued can still send requests and finish.

With any of them on, Shortlister requests Amazon's own rating popup for some results, to read the share of ratings at each star level:

- The request goes to the same Amazon store you're browsing, using your Amazon session (its cookies), so Amazon can tell which products were looked up.
- Only results that pass the star and rating-count thresholds are checked, once they're near the screen, with at most 20 requests per page load.
- A checked result is cached for 24 hours.
- If Amazon limits requests, Shortlister stops checking for 30 minutes.

## Sharing

Shortlister doesn't sell your data or send it to its developer. Others can receive it only in these ways:

- **Amazon**, through the requests above, and through the session storage and page changes its pages can see;
- **your browser maker**, if you have turned on browser sync, for your settings.

Their own privacy policies cover what they do with it.

## Your choices

- Turn the 5★ and 1★ filters and the rating bars off to stop scheduling new checks.
- Turning all three off also deletes the stored rating breakdowns. If all three stay off, the next browser start clears any breakdowns saved afterwards.
- Pause Shortlister for one search in one tab, or switch it off in the popup, to stop filtering and the checking of further results. Checks already queued still finish.
- Remove Shortlister to delete its local extension storage. Synced settings follow your browser's sync service. Close your Amazon tabs, or clear Amazon's site data, to delete the session storage entries.

## Limited Use

Shortlister's use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including the Limited Use requirements: it uses what it reads only to filter and sort your search results and show their rating bars.

## Changes and contact

Changes to this policy are made in this file, and its [history](https://github.com/kamui/shortlister/commits/main/PRIVACY.md) is public. Questions go to [GitHub issues](https://github.com/kamui/shortlister/issues).

Shortlister is not affiliated with or endorsed by Amazon.
