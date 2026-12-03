// End-to-end tests: a real browser against the real app (Vite client + Python
// server on its own port and throwaway data dir). Run: npm run test:e2e
import { defineConfig, devices } from '@playwright/test';

const WS_PORT = process.env.E2E_WS_PORT || '8181';
const WEB_PORT = process.env.E2E_WEB_PORT || '3100';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false, // tests share one server; each uses its own room
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/start-server.mjs',
      port: Number(WS_PORT),
      env: { E2E_WS_PORT: WS_PORT },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      port: Number(WEB_PORT),
      env: { VITE_WS_URL: `ws://127.0.0.1:${WS_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
