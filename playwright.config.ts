import { randomBytes } from 'crypto';
import { defineConfig, devices } from '@playwright/test';

// Mot de passe administrateur jetable : généré une fois, transmis au serveur de test et aux tests
process.env.E2E_ADMIN_PASSWORD ??= randomBytes(16).toString('hex');

const PORT = 3199;

// Tests navigateur sur le build de production (npm run build au préalable), à la taille de l'écran Tesla
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    // Chromium déjà installé ailleurs (facultatif)
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://localhost:${PORT}/api/health`,
    env: { PORT: String(PORT), E2E_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD },
    reuseExistingServer: !process.env.CI,
  },
});
