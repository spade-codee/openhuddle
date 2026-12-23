import { defineConfig, devices } from '@playwright/test';

// End-to-end tests against the real app server. Most need no LiveKit (they cover everything up to
// connecting to media); e2e/call.spec.ts runs real calls when E2E_LIVEKIT=1. Run: npx playwright install chromium && npm run e2e
const PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    permissions: ['camera', 'microphone'],
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'],
      // Use a system Chrome if you don't want Playwright's download: CHROME_PATH=/path/to/chrome
      executablePath: process.env.CHROME_PATH || undefined,
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build -w web && node server/src/index.js',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    // With a real LiveKit server (E2E_LIVEKIT=1, e.g. `livekit-server --dev`), use its dev keys.
    env: process.env.E2E_LIVEKIT
      ? { PORT: String(PORT), LIVEKIT_API_KEY: 'devkey', LIVEKIT_API_SECRET: 'secret' }
      : { PORT: String(PORT), LIVEKIT_API_KEY: 'e2ekey', LIVEKIT_API_SECRET: 'e2e-secret-that-is-long-enough' },
    timeout: 120_000,
  },
});
