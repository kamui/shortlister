import { defineContentScript } from '#imports';
import { contentScriptMatches } from '../../lib/amazon-domains';

export default defineContentScript({
  matches: contentScriptMatches(),
  runAt: 'document_start',
  main() {},
});
