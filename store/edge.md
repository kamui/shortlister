# Microsoft Edge Add-ons

Upload the Chrome package, `release/shortlister-<version>-chrome.zip`. Text shared with the other stores is in [README.md](README.md).

## Store listing

| Field | Value |
|---|---|
| Name | From the package. See [Name](README.md#name). |
| Short description | From the package: `extDescription` in `public/_locales/en/messages.json`. Edge [reads it from the manifest](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) and documents no limit of its own. It's the same text as [Chrome's summary](chrome.md#store-listing). |
| Description | The [long description](README.md#long-description) |
| Category | Shopping |
| Language | English |
| Extension Store logo | `logo-300.png` ([300×300 recommended](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)) |
| Screenshots | The four in [Screenshots](README.md#screenshots), in order. Edge takes up to 6. |
| Website | `https://github.com/kamui/shortlister` |
| Support | `https://github.com/kamui/shortlister/issues` |

## Privacy

On the [Privacy page](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension), give the same answers as Chrome's [Data usage](chrome.md#data-usage):

- Tick **Website content** and **Web history**, and leave the others blank.
- Tick every certification.
- No remote code.
- Privacy policy: `https://github.com/kamui/shortlister/blob/main/PRIVACY.md`

Nothing is collected by the developer; the disclosure covers what the extension reads and caches on the device. See [What Shortlister does with data](README.md#what-shortlister-does-with-data).

## Notes for certification

Paste the [reviewer notes](README.md#reviewer-notes).
