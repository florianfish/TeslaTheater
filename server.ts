import express from 'express';
import fs from 'fs';
import path from 'path';
import { createApp } from './server/app';
import { config, DATA_DIR } from './server/config';
import { ensureKey } from './server/crypto';
import { refreshAll } from './server/sources';

const PORT = Number(process.env.PORT) || 3000;

// Version de l'add-on (tesla-iptv/config.yaml), affichée dans l'interface et /api/health
const version =
  (() => {
    try {
      return fs.readFileSync(path.join(process.cwd(), 'tesla-iptv', 'config.yaml'), 'utf-8').match(/^version:\s*"?([^"\s]+)"?/m)?.[1];
    } catch {
      return undefined;
    }
  })() ?? 'dev';

async function start() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  ensureKey();
  const app = createApp({ version });
  const distPath = path.join(process.cwd(), 'dist');

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath, { index: 'index.html' }));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  // Sans hôte explicite : IPv4 et IPv6 (le proxy Nginx de Home Assistant joint les add-ons en IPv6)
  app.listen(PORT, () => console.log(`Tesla IPTV ${version} : http://0.0.0.0:${PORT} (données : ${DATA_DIR})`));

  if (!config.adminPassword()) {
    console.log('Aucun mot de passe administrateur : jumelage et réglages seulement depuis la barre latérale Home Assistant.');
  }
  if (!config.pinCode()) console.warn('Aucun code PIN : les appareils jumelés ne sont jamais verrouillés.');

  // Actualisation automatique des sources
  const hours = config.refreshHours();
  if (hours > 0) {
    // Une première relecture peu après le démarrage (après une mise à jour : nouveaux filtres appliqués)
    setTimeout(() => refreshAll().catch((e) => console.error('Actualisation des sources', e)), 60_000);
    setInterval(() => refreshAll().catch((e) => console.error('Actualisation des sources', e)), hours * 3_600_000);
  }
}

start();
