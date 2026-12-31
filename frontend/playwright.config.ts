import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'
import { FIRST_PORT, WORKERS } from './e2e/fixtures'

const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const desktop = { viewport: { width: 1280, height: 800 } }

/** Image comparison, once per theme and width. Only run it with `npm run test:visual`. */
function visual(name: string, use: PlaywrightTestConfig['use']) {
  return { name: `visual-${name}`, testMatch: 'visual.e2e.ts', use }
}

export default defineConfig({
  testDir: 'e2e',
  // *.e2e.ts, so that Vitest (*.test.ts) does not pick these files up
  testMatch: '*.e2e.ts',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: WORKERS,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    ...desktop,
    locale: 'en-GB',
    timezoneId: 'UTC',
    // The service worker would answer from its cache and hide requests
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  expect: {
    // Always the same browser on the same system (see scripts/visual-tests.sh),
    // so even a slightly different grey counts. Rounded corners vary by one or
    // two pixels between runs; 20 leaves room for that.
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      threshold: 0,
      maxDiffPixels: 20,
    },
  },
  snapshotPathTemplate: 'e2e/screenshots/{projectName}/{arg}{ext}',
  projects: [
    { name: 'behavior', testIgnore: 'visual.e2e.ts' },
    visual('desktop-light', { ...desktop, colorScheme: 'light' }),
    visual('desktop-dark', { ...desktop, colorScheme: 'dark' }),
    visual('mobile-light', { ...mobile, colorScheme: 'light' }),
    visual('mobile-dark', { ...mobile, colorScheme: 'dark' }),
  ],
  // One Scio with its own database per worker, so tests can run in parallel
  webServer: Array.from({ length: WORKERS }, (_, worker) => {
    const port = FIRST_PORT + worker
    return {
      command: `uv run --locked --project ../backend python ../backend/tests/e2e_server.py ${port}`,
      url: `http://127.0.0.1:${port}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Without this, Playwright sends SIGKILL and the server cannot remove its
      // temporary directory. SIGINT, because uvicorn raises the signal again
      // after shutting down: SIGTERM would end Python before the cleanup.
      gracefulShutdown: { signal: 'SIGINT' as const, timeout: 10_000 },
    }
  }),
})
