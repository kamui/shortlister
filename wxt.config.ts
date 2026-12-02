import { defineConfig } from 'wxt';
import { hostPermissions } from './lib/amazon-domains';

// End-to-end builds compile in test-only hooks, so they get their own output directory.
const e2e = process.env.SHORTLISTER_E2E === '1';

export default defineConfig({
  imports: false,
  modules: ['@wxt-dev/module-solid'],
  manifestVersion: 3,
  // The README's build-from-sources steps read the pinned Bun version, and WXT leaves hidden files out by default.
  zip: {
    artifactTemplate: '{{name}}-{{browser}}.zip',
    sourcesTemplate: '{{name}}-sources.zip',
    includeSources: ['**/*', '.bun-version'],
    excludeSources: ['release/**', 'store/*.png'],
  },
  outDir: e2e ? '.e2e/output' : 'dist',
  outDirTemplate: '{{browser}}{{modeSuffix}}',
  hooks: {
    // Edge takes the Chrome zip, so it drops the browser from its name, which one template can't express.
    'config:resolved': (wxt) => {
      if (wxt.config.browser === 'chrome') wxt.config.zip.artifactTemplate = '{{name}}.zip';
    },
  },
  vite: () => ({ define: { __SHORTLISTER_E2E__: JSON.stringify(e2e) } }),
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage'],
    host_permissions: hostPermissions(),
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'shortlister@kamui.github.io',
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});
