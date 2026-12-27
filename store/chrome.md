# Chrome Web Store

Listing: https://chromewebstore.google.com/detail/shortlister-amazon-search/ojcidpdcbnbbongnhenlnmgjjlagfnag

Upload `release/shortlister-<version>-chrome.zip`. Text shared with the other stores is in [README.md](README.md).

## Store listing

| Field | Value |
|---|---|
| Title | From the package. See [Name](README.md#name). |
| Summary | From the package: `extDescription` in `public/_locales/en/messages.json`, quoted below. |
| Description | The [long description](README.md#long-description) |
| Category | Shopping |
| Language | English |
| Store icon | `store-icon-128.png` ([128×128](https://developer.chrome.com/docs/webstore/images)), the same image as `public/icon/128.png` in the zip |
| Screenshots | All of the [Screenshots](README.md#screenshots), in order |
| Small promo tile | `promo-small-440x280.png` ([440×280](https://developer.chrome.com/docs/webstore/images)), a 24-bit PNG with no alpha |
| Website | `https://github.com/kamui/shortlister` |
| Support | `https://github.com/kamui/shortlister/issues` |

The summary is 127 characters. Chrome limits it to [132](https://developer.chrome.com/docs/extensions/reference/manifest/description):

> Hide poorly rated and sponsored Amazon results. Rating cutoffs adapt to each search. Sort by score, price or number of ratings.

## Privacy

Google requires disclosure of [data that is only handled locally](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), so these answers cover what Shortlister handles, not only what leaves the browser. See [What Shortlister does with data](README.md#what-shortlister-does-with-data). Everything below is on the [Privacy tab](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy).

### Single purpose

> Filter Amazon search results: hide poorly rated and sponsored results and keep the well-rated ones, using star and rating-count cutoffs that adapt to each search, and put what's left in the order the user picks.

### Permission justifications

**`storage`**

> Saves the user's settings in sync storage and applies changes to open search tabs. Keeps settings edits in local storage until they save, so they can be retried after the popup closes, and a record of an interrupted save, which expires five minutes after the extension next starts. Keeps each checked breakdown (store, product ID, percentages, time) in local storage for use over 24 hours. Turning off both filters and the rating bars clears the cache. If they stay off, the next browser start clears any entries added by queued checks. Also stores the time until which checks are on hold after Amazon limits requests.

**`alarms`**

> Wakes the background script to retry a settings save that failed, after the popup has closed and the script has stopped, and to expire its record of an interrupted save. Alarms are only set while there is something to retry or expire.

**Host access to Amazon**

> Lets Shortlister's content script run on Amazon search results pages. It reads each result (product ID, star rating, number of ratings, sponsored markers, rating popup address, and price while a page is sorted by it) and hides, reorders and labels results in the page, and draws small rating bars on them. While a 5★ or 1★ filter or the rating bars are on (all three are on by default), it schedules checks of Amazon's rating popup for some results, from the same store, with the user's session. Checks already queued can still send requests after all three are turned off. The popup uses the same list to check for this access and ask for it, since Firefox users can withhold it. No other sites are accessed.

The hosts are the 23 stores in [`lib/amazon-domains.ts`](../lib/amazon-domains.ts), each with its subdomains: amazon.com, .ca, .com.mx, .com.br, .co.uk, .ie, .de, .fr, .it, .es, .nl, .com.be, .pl, .se, .com.tr, .ae, .sa, .eg, .in, .co.jp, .sg, .com.au and .co.za. Host access is granted per site; the content script is registered for paths matching `/s*` and `/*/s*`, and exits at once unless the path is a search path (`/s` or `/<locale>/s`).

### Remote code

> No, I am not using remote code.

### Data usage

"What user data do you plan to collect from users now or in the future?"

| Checkbox | Answer |
|---|---|
| Personally identifiable information | Leave blank |
| Health information | Leave blank |
| Financial and payment information | Leave blank |
| Authentication information | Leave blank |
| Personal communications | Leave blank |
| Location | Leave blank |
| **Web history** | **Tick.** Shortlister files each tab's cutoffs and pause state under the search page's address, which includes the search words. Google counts URLs the browser visits as web browsing activity even when they stay on the device. |
| User activity | Leave blank |
| **Website content** | **Tick.** Shortlister reads product listings on search pages and caches rating percentages. |

Tick all three certifications. Data isn't sold or transferred to third parties, isn't used for anything but the single purpose, and isn't used for creditworthiness or lending.

### Privacy policy

`https://github.com/kamui/shortlister/blob/main/PRIVACY.md`

## Distribution

Free.

## Test instructions

This is a short version of the [reviewer notes](README.md#reviewer-notes). Keep it under 500 characters, since Chrome's box may not take the full text:

```text
You don't need an account. Search on Amazon, for example https://www.amazon.com/s?k=usb+c+cable. In the bar above the results, "Show hidden" shows what was hidden and why, "This page" sorts, and the gear opens settings.

New since 0.2.1: rating bars, the sort menu and the alarms permission, which is used only to retry settings saves and delete the record of an interrupted one. Rating checks request Amazon's rating popup from the same store, at most 20 per page load. No remote code.
```
