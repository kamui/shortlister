import { defineContentScript } from '#imports';
import { isSearchPath } from '../../lib/amazon';
import { contentScriptMatches } from '../../lib/amazon-domains';
import { startSifter } from './sifter';
import { listenForE2eSettings } from './e2e';
import './style.css';

export default defineContentScript({
  matches: contentScriptMatches(),
  runAt: 'document_start',
  main(ctx) {
    if (!isSearchPath(location.pathname)) return;
    if (__SIFTER_E2E__) listenForE2eSettings();
    startSifter(ctx);
  },
});
