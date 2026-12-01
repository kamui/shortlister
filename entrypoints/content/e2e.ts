import { saveSettings } from '../../lib/settings';
import type { Settings } from '../../lib/settings-model';

// WebDriver BiDi can't open Firefox's popup, so e2e builds let the test page write settings.
// The detail is a JSON string because Firefox's Xray wrappers hide a page object's properties from content scripts.
export function listenForE2eSettings(): void {
  document.addEventListener('shortlister:e2e-set', (event) => {
    const settings: Settings = JSON.parse(String((event as CustomEvent<unknown>).detail));
    void saveSettings(settings).then(() => document.dispatchEvent(new CustomEvent('shortlister:e2e-done')));
  });
}
