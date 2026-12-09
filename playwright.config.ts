import { defineConfig } from '@playwright/test';
const external = process.env.WEBDECK_TEST_BASE_URL;
if (external && !['127.0.0.1', 'localhost'].includes(new URL(external).hostname)) throw new Error('Browser tests require a local server.');
export default defineConfig({
  testDir: './tests/browser', fullyParallel: false, workers: 1,
  use: { baseURL: external ?? 'http://127.0.0.1:4177', trace: 'retain-on-failure' },
  projects: [{ name: 'chrome-installed', use: { channel: 'chrome' } }],
  webServer: external ? undefined : { command: 'pnpm exec vite preview --host 127.0.0.1 --port 4177 --strictPort', url: 'http://127.0.0.1:4177', reuseExistingServer: false }
});
