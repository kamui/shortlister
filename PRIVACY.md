# Shortlister privacy policy

Last updated: 26 December 2026

This policy covers Shortlister - Amazon Search, Cut to the Best, a browser extension by Jack Chu.

**Shortlister collects no data.** It works inside your browser. It has no analytics or servers of its own and sends nothing to its developer. Its only requests go to the Amazon store you're on, for the 5★ and 1★ filters and the rating bars. All three are on by default.

## What Shortlister reads

Shortlister reads information on search results pages in the [Amazon stores it supports](https://github.com/kamui/shortlister/blob/main/lib/amazon-domains.ts).

- It reads the page address to recognise a search page and tell one search from another. It also reads the addresses of the links to other result pages, to recognise a search whose spelling Amazon corrected.
- For each result, it reads the product ID Amazon calls the ASIN, the star rating and the number of ratings. It also checks whether the result is sponsored and reads the address of Amazon's rating popup.
- It reads each result's price only while the page is sorted by lowest price.
- It reads sponsored blocks among the results.

## What Shortlister stores

- **Your settings** stay in your browser's sync storage until you change them. Sync storage includes random labels for Shortlister's popup or background script and for the last write to each setting. It also includes a random label for the last time you turned off Shortlister, either rating filter or the rating bars. Each write also records the value that setting had in the settings version 0.2.1 saved, or its default. Shortlister uses these records to recognise its own changes, pick up changes made in 0.2.1 and ignore older requests to turn those switches back on.

  If browser sync is on, your browser may copy your settings and these records to your other devices through your browser maker's sync service. That service may keep a copy after you remove Shortlister.

  Shortlister saves pending edits in local extension storage with the time of each edit and a random label for the popup. It uses browser alarms to retry a save even after you close the popup. It removes pending edits once they sync or a newer change replaces them.

  If a save is interrupted, Shortlister may keep the affected values and a random label for that write in local extension storage. It uses this record to correct a write that finishes late. The record stays until Shortlister next starts and expires five minutes after that. If your browser closes first, Shortlister removes the expired record the next time it runs.

- **Rating breakdowns** stay in local extension storage. Shortlister saves them only for the 5★ and 1★ filters and the rating bars. It records the Amazon store, product ID, percentage of ratings at each star level and time of the check. It uses each breakdown for 24 hours. While either filter or the rating bars are on, Shortlister also uses these breakdowns to sort by score.

  At most once an hour, when Shortlister checks a rating breakdown, it deletes older entries, trims the cache to about 2,000 entries and records the time it did so. Turning off both filters and the rating bars clears the cache. Queued checks can add entries afterwards. If all three are still off the next time you start your browser, Shortlister clears those entries.

- **If Amazon limits requests**, Shortlister pauses rating breakdown checks for 30 minutes. It saves the time when checks can resume in local extension storage. That time stays there until Shortlister replaces it or you remove Shortlister.
- **For each search in a tab**, Shortlister stores the cutoffs for stars and number of ratings, the settings they came from and whether you paused Shortlister. It saves these entries under the search page's address, which includes your search words. If Amazon corrected your spelling, it also saves them under the address of the corrected search. They stay in that Amazon site's session storage for the tab until your browser ends the session, usually when you close the tab.

Session storage belongs to the Amazon site, so scripts on Amazon's pages in that tab can read those entries. They can also see the bar, labels and other changes Shortlister makes to the page.

## Requests to Amazon

The 5★ and 1★ filters and the rating bars are on by default. Turning all three off stops Shortlister from scheduling new checks. Checks already queued can still send requests and finish.

While any of the three is on, Shortlister requests Amazon's rating popup for some results to read the share of ratings at each star level.

- Each request goes to the Amazon store you're browsing and uses your Amazon session cookies. Amazon can tell which products Shortlister looked up.
- Shortlister requests a breakdown only when a result passes the cutoffs for stars and number of ratings and is near the screen. It sends at most 20 requests per page load.
- Shortlister caches each breakdown for 24 hours.
- If Amazon limits requests, Shortlister stops checking for 30 minutes.

## Sharing

Shortlister doesn't sell your data or send it to its developer. Only the following parties can receive it, and only as described here.

- **Amazon** receives the requests described above. Its pages can also read the session storage entries and see the changes Shortlister makes to the page.
- **Your browser maker** can receive your settings only if you turn on browser sync.

Their own privacy policies cover what they do with this information.

## Your choices

- Turn off the 5★ and 1★ filters and the rating bars to stop Shortlister from scheduling new checks.
- Turning all three off also deletes the stored rating breakdowns. If all three stay off, the next browser start clears any breakdowns saved afterwards.
- Pause Shortlister for one search in one tab, or switch it off in the popup, to stop filtering and checking further results. Checks already queued still finish.
- Remove Shortlister to delete its local extension storage. Your browser's sync service handles synced settings. Close your Amazon tabs or clear Amazon's site data to delete the session storage entries.

## Limited Use

Shortlister's use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including the Limited Use requirements. Shortlister uses what it reads only to filter and sort your search results and show their rating bars.

## Changes and contact

I publish changes to this policy in this file. Its [history](https://github.com/kamui/shortlister/commits/main/PRIVACY.md) is public. You can ask questions in [GitHub issues](https://github.com/kamui/shortlister/issues).

Shortlister is not affiliated with or endorsed by Amazon.
