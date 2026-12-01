import solid from 'vite-plugin-solid';
import { configDefaults, defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest(), solid()],
  define: { __SHORTLISTER_E2E__: 'false' },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./test/setup.ts'],
    exclude: [...configDefaults.exclude, 'test/e2e/!(canary)/**'],
  },
});
