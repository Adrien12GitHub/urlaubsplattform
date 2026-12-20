import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env['E2E_PORT'] ?? 3100);
const isCI = Boolean(process.env['CI']);

/**
 * E2E gegen die echte API mit gebautem Frontend und eigener Datenbank (siehe apps/api/scripts/e2e-server.ts).
 * Mobil zuerst: jeder Test läuft auf einem Smartphone- und einem Desktop-Profil.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'pnpm --filter @urlaub/web build && pnpm --filter @urlaub/api e2e:server',
    cwd: '../..',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: { E2E_PORT: String(PORT) },
  },
});
