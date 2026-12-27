# Changelog

All notable changes to Shortlister are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-26

Sort results from the Shortlister bar, and see Amazon's 5★ to 1★ breakdown beside each result that meets the cutoffs. Update Shortlister on all your browsers, since 0.2.1 can't read settings changed in this version.

### Added

- Rating bars show Amazon's 5★ to 1★ breakdown beside the number of ratings. They appear on results that meet the cutoffs, once their breakdown is checked. They're on by default. To hide them, turn off "Show rating bars" under "Rating breakdown".
- On Amazon's Featured sort, use the Shortlister bar to choose "Score", "Lowest price", "Most ratings" or "Amazon order" for one page. The order changes right away. Your settings and the cutoffs stay the same. Shortlister checks rating breakdowns as results move near the screen, subject to the same limit as before. The filters may then hide those results. On other Amazon sorts, the bar says "✓ Using Amazon's order" in place of the menu ([#88](https://github.com/kamui/shortlister/issues/88)).

  When Shortlister sorts the page, results that pass come first, followed by "Best available" and then unrated results. With "Lowest price", results without a single clear price come last in each group.

### Changed

- Shortlister now requests Amazon's rating popups when the rating bars are on, even if you turned off both the 5★ and 1★ filters. The same limits apply. Turn off both filters and "Show rating bars" to stop scheduling checks and delete stored breakdowns. Checks already queued can still run.
- Under "Display", "Sort each page by" replaces "Sort by score". You can set any of the four orders as your default. If you had "Sort by score" on, your searches default to "Score". If you had it off, they default to "Amazon order", which now leaves every result where Amazon put it. Previously, Shortlister still moved "Best available" and unrated results to the end ([#88](https://github.com/kamui/shortlister/issues/88)).
- When scores are close, the share of 1★ ratings can now change the order. Shortlister compares that share with what's typical for the product's star rating. A smaller share raises the score a little, and a larger share lowers it. Shortlister uses only breakdowns it already checked for either rating filter or the rating bars. It sends no extra requests ([#87](https://github.com/kamui/shortlister/issues/87)).

  New breakdowns don't reorder the page as they arrive. They count the next time you load a search, change the sort or a filter on Amazon, resume after a pause, or switch to another order and back to "Score".
- Shortlister now applies breakdowns it checked in the last 24 hours as soon as the search loads. You no longer have to scroll near each result first.
- The extension's description now mentions sorting.

### Fixed

- Editing one setting in the popup no longer undoes changes synced from another browser, including switches you turned off. If a save fails, Shortlister can retry after you close the popup ([#89](https://github.com/kamui/shortlister/issues/89)). Update Shortlister on all your browsers. This version can read changes made in 0.2.1, but 0.2.1 can't read changes made in this version.
- Shortlister now sorts results only when Amazon's sort is Featured. If you choose another sort on Amazon, such as "Price: Low to High", Shortlister keeps Amazon's order. Previously, it sorted those results by score and moved "Best available" and unrated results to the end ([#85](https://github.com/kamui/shortlister/issues/85)).
- After you change the sort or a filter on Amazon, Shortlister now updates the cutoffs as results arrive. The cutoffs lock once the list has been stable for half a second. Previously, it set the cutoffs based on the first few results to arrive, so it hid too many or too few ([#92](https://github.com/kamui/shortlister/issues/92)).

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

[Unreleased]: https://github.com/kamui/shortlister/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/kamui/shortlister/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/kamui/shortlister/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/kamui/shortlister/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kamui/shortlister/releases/tag/v0.1.0
