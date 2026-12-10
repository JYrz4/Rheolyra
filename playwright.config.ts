import { defineConfig } from '@playwright/test';

const e2ePort = Number(process.env.OHMNIA_E2E_PORT || 4178);
const e2eUrl = `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: Boolean(process.env.CI),
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: e2eUrl,
    channel: 'chromium',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  // OHMNIA_E2E_EXTERNAL=1 tests an already running server, such as an extracted portable package.
  webServer: process.env.OHMNIA_E2E_EXTERNAL === '1' ? undefined : {
    command: 'node scripts/launcher-helper.mjs',
    env: { OHMNIA_TEST_MODE: '1', OHMNIA_TEST_PORT: String(e2ePort) },
    url: e2eUrl,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
