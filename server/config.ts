import fs from 'fs';
import path from 'path';

// Données persistantes : /data dans l'add-on Home Assistant (sauvegardé par HA), ./data sinon
export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');

// Options de l'add-on Home Assistant (écrites par le Supervisor dans /data/options.json)
const OPTIONS_FILE = path.join(DATA_DIR, 'options.json');

const readOptions = (): Record<string, unknown> => {
  try {
    return JSON.parse(fs.readFileSync(OPTIONS_FILE, 'utf-8'));
  } catch {
    return {};
  }
};

// Réglage : variable d'environnement, sinon option de l'add-on. Relu à chaque appel (options modifiables sans rebuild).
const setting = (env: string, option: string): string => {
  const fromEnv = process.env[env];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  const value = readOptions()[option];
  return value === undefined || value === null ? '' : String(value);
};

const intSetting = (env: string, option: string, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(setting(env, option), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export type TrustedProxy = 'none' | 'zoraxy' | 'cloudflare';
const PROXIES: TrustedProxy[] = ['none', 'zoraxy', 'cloudflare'];

export const config = {
  /** Lecture directe : le navigateur reçoit aussi l'adresse du fournisseur et la tente avant le relais */
  directPlay: () => /^(true|1|yes|on)$/i.test(setting('DIRECT_PLAY', 'direct_play')),
  /** Proxy HTTPS devant l'add-on : seul lui décide des en-têtes d'IP client et d'adresse transmise */
  trustedProxy: (): TrustedProxy => {
    const v = setting('TRUSTED_PROXY', 'trusted_proxy').trim().toLowerCase() as TrustedProxy;
    return PROXIES.includes(v) ? v : 'zoraxy';
  },
  /** Mot de passe administrateur (téléphone) ; vide = administration seulement depuis Home Assistant */
  adminPassword: () => setting('ADMIN_PASSWORD', 'admin_password'),
  /** Code PIN des appareils jumelés (4 à 8 chiffres) ; vide = pas de code */
  pinCode: () => setting('PIN_CODE', 'pin_code').replace(/\D/g, ''),
  /** Adresse publique (ex. https://tv.exemple.fr), utilisée dans le QR code de jumelage */
  publicUrl: () => setting('PUBLIC_URL', 'public_url').replace(/\/+$/, ''),
  /** Durée de validité d'un appareil jumelé */
  sessionDays: () => intSetting('SESSION_DAYS', 'session_days', 90, 1, 365),
  /** Verrouillage (code PIN redemandé) après N minutes d'inactivité */
  lockMinutes: () => intSetting('LOCK_MINUTES', 'lock_minutes', 30, 1, 1440),
  /** Actualisation automatique des sources (heures), 0 = désactivée */
  refreshHours: () => intSetting('REFRESH_HOURS', 'refresh_hours', 12, 0, 168),
};

export const MAX_PIN_ATTEMPTS = 5;
