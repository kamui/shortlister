import { browser, defineContentScript } from '#imports';
import { isSearchPath } from '../../lib/amazon';
import { startShortlister } from './shortlister';
import { listenForE2eSettings } from './e2e';
import './style.css';

export default defineContentScript({
  // wxt.config.ts fills these in, so the script doesn't ship the list of stores.
  matches: [],
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main(ctx) {
    if (!isSearchPath(location.pathname)) return;
    if (__SHORTLISTER_E2E__) listenForE2eSettings();
    startShortlister({
      // WXT also invalidates on a document event named after the extension, which any page script can forge. A real
      // replacement starts only after this script's extension context is gone, so only that one cleans up.
      onInvalidated: (cb) =>
        ctx.onInvalidated(() => {
          if (!browser.runtime?.id) cb();
        }),
    });
  },
});
