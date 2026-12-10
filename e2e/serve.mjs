// Serveur de production (dist/) sur un dossier de données neuf, pour les tests Playwright.
// Prérequis : npm run build
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const root = path.join(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tesla-iptv-e2e-'));
fs.writeFileSync(path.join(dataDir, 'options.json'), JSON.stringify({ admin_password: process.env.E2E_ADMIN_PASSWORD, pin_code: '1357' }));

Object.assign(process.env, {
  NODE_ENV: 'production',
  DATA_DIR: dataDir,
  REFRESH_HOURS: '0',
  PORT: process.env.PORT || '3199',
});
process.chdir(root);
createRequire(import.meta.url)(path.join(root, 'dist', 'server.cjs'));
