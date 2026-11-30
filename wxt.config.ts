import { defineConfig } from 'wxt';
import { hostPermissions } from './lib/amazon-domains';

export default defineConfig({
  imports: false,
  modules: ['@wxt-dev/module-solid'],
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage'],
    host_permissions: hostPermissions(),
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'sifter@kamui.github.io',
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});
