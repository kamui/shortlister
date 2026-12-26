# Changelog

All notable changes to Shortlister are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Rating bars: a small copy of Amazon's 5★ to 1★ breakdown beside a result's number of ratings. They're on by default, with a "Show rating bars" switch under Rating breakdown.
- A page order menu in the Shortlister bar: Score, Lowest price, Most ratings or Amazon order. It reorders the results on that page at once and leaves your settings and the cutoffs alone. Results it brings near the screen have their rating breakdowns checked as usual, within the same limit, and can then be hidden. "Best available" and then unrated results still follow the ones that pass, except in Amazon order. Results without one clear price go last under Lowest price. On any Amazon sort but Featured, the bar says "Using Amazon's order" instead ([#88](https://github.com/kamui/shortlister/issues/88)).

### Changed

- Shortlister now requests Amazon's rating popups while the rating bars are on, even with both the 5★ and 1★ filters off. The same limits apply. Turn the filters and the bars all off to stop scheduling checks and delete the stored rating breakdowns. Checks already queued can still run.
- "Sort each page by" replaces "Sort by score" under Display, with the same four orders. It sets the default for every search. "Sort by score" on becomes Score and off becomes Amazon order. Amazon order now keeps every result where Amazon put it. Before, turning "Sort by score" off still moved "Best available" and unrated results to the end ([#88](https://github.com/kamui/shortlister/issues/88)).
- The score order now uses the 1★ share to order results with close scores. A product with a smaller share than is typical for its rating moves up a little, and one with a larger share moves down. It only uses breakdowns the 5★ and 1★ filters or the rating bars have already checked, and sends no extra requests. New breakdowns don't reorder the page as they arrive. They count when you load a search, change its sort or filters on Amazon, resume after a pause, or pick another order and then Score again ([#87](https://github.com/kamui/shortlister/issues/87)).
- Breakdowns checked in the last 24 hours now apply as soon as a search loads, instead of when you scroll near each result.

### Fixed

- Editing one setting in the popup now keeps changes synced from another browser, including switches you turned off. A failed save can retry after you close the popup ([#89](https://github.com/kamui/shortlister/issues/89)). Updated browsers still pick up changes made in 0.2.1. It can't see theirs, so update Shortlister on all your browsers.
- Picking a sort on Amazon, such as "Price: Low to High", now keeps Amazon's order. Before, Shortlister sorted those results by score again and moved "Best available" and unrated results to the end. Shortlister's own order applies only to Amazon's Featured sort ([#85](https://github.com/kamui/shortlister/issues/85)).
- After you change the sort or a filter on Amazon, the cutoffs now update as results arrive and lock once the list has been stable for half a second. Before, they came from the first few to arrive and stayed that way, so too many or too few results were hidden ([#92](https://github.com/kamui/shortlister/issues/92)).

## [0.2.1] - 2026-12-06

Fixes and refinements: Amazon's page sees less of Shortlister, the settings menu on the page behaves better, and the 5★ and 1★ filters do less work and no longer leave stored ratings behind.

### Changed

- Search pages with the 5★ or 1★ filter on do less work: Shortlister tidies its stored rating breakdowns at most once an hour, re-filters the page at most every 100 ms while breakdowns arrive, and reads each rating popup once.
- Results still being checked against their rating breakdown fade less, so they stay readable.
- Rating breakdowns are checked when a result is within a screen's height of view, rather than 300 pixels, so fewer results disappear while you're looking at them.
- The settings page lays out right to left for a right-to-left translation.
- With Shortlister switched off, the settings below the switch are greyed out and can't be changed, since none of them apply.

### Fixed

- Turning both the 5★ and 1★ filters off now deletes the stored rating breakdowns. Before, they stayed until you removed Shortlister.
- On a search page slow to finish loading, results no longer appear unfiltered for a moment and then disappear. They stay hidden until Shortlister has filtered them: at most 1.5 seconds after the page's HTML finishes loading, and at most 5 seconds before it does.
- A script on Amazon's page can no longer switch Shortlister off for that page.
- Opening the settings menu on the page no longer shows Amazon's scripts the extension's address, which in Firefox is unique to your browser profile.
- `bun run package` stops when the sources zip would include files Git doesn't track, such as logs.
- The settings menu no longer opens blank after Amazon's page moves the Shortlister bar.
- Amazon's scripts can no longer see Shortlister's timing entries in the page's performance timeline, or the message it posted to the page on start-up.
- With "Show hidden" on, the reason a result is hidden stays at full contrast while the rest of the result fades.
- The settings menu on the page closes when you tab out of it, and screen readers announce the gear as opening a dialog.
- A result hidden for too few ratings says "Ratings: 1, under 650" instead of "1 ratings, under 650".
- On a search with no results, the Shortlister bar says "No results to filter" instead of "Showing 0 of 0".

## [0.2.0] - 2026-12-02

Settings now open from the search page itself, so you no longer need to pin Shortlister to the toolbar.

### Added

- A settings gear at the end of the Shortlister bar, which opens the same settings as the toolbar icon in a menu on the page ([#72](https://github.com/kamui/shortlister/issues/72)).
- A slim "Off" line with the gear when Shortlister is switched off, so you can switch it back on from the page.

### Changed

- The extension's description says "poorly rated" instead of "weak" results.
- The Chrome package is now named `shortlister-<version>-chrome.zip`.

### Known limits

- On a store Shortlister has no access to, there is no bar and no gear. Use the toolbar icon to grant access.
- In Firefox, the menu on the page doesn't show the "Grant access to Amazon" banner. The toolbar popup does.
- The settings gear hasn't been tried in Safari ([#54](https://github.com/kamui/shortlister/issues/54)).

## [0.1.0] - 2026-12-01

The first release of Shortlister, a browser extension that hides weak and sponsored Amazon search results.

### Added

- Hiding of weak and sponsored Amazon search results, with thresholds that adapt to each search and always show at least a few results.
- Support for Chrome, Edge and Firefox, and for Safari on macOS, iOS and iPadOS through a [local build](https://github.com/kamui/shortlister/blob/v0.1.0/README.md#safari).
- A [privacy policy](https://github.com/kamui/shortlister/blob/v0.1.0/PRIVACY.md): Shortlister collects no data.

### Known limits

- There is no Safari package, and Safari hasn't been tested on a device ([#54](https://github.com/kamui/shortlister/issues/54)).

[Unreleased]: https://github.com/kamui/shortlister/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/kamui/shortlister/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/kamui/shortlister/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kamui/shortlister/releases/tag/v0.1.0
