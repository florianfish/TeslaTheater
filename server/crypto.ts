import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from './config';

// Clé propre à l'instance, créée au premier démarrage dans le dossier persistant (jamais dans le dépôt)
let cachedKey: Buffer | undefined;
let cachedFor: string | undefined;

const masterKey = (): Buffer => {
  const file = path.join(DATA_DIR, 'secret.key');
  if (cachedKey && cachedFor === file) return cachedKey;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
  }
  const key = Buffer.from(fs.readFileSync(file, 'utf-8').trim(), 'base64');
  if (key.length !== 32) throw new Error(`Clé invalide dans ${file}`);
  cachedKey = key;
  cachedFor = file;
  return key;
};

/** Crée la clé au démarrage (sinon au premier chiffrement) */
export const ensureKey = () => void masterKey();

const subKey = (purpose: string) => crypto.createHmac('sha256', masterKey()).update(purpose).digest();

/** Chiffre un texte (AES-256-GCM) → base64url : iv(12) + tag(16) + données */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', subKey('enc'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

/** Déchiffre ; null si le texte a été modifié ou vient d'une autre instance */
export function decrypt(token: string): string | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', subKey('enc'), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf-8');
  } catch {
    return null;
  }
}

/** Jeton signé (HMAC-SHA256) portant un objet JSON */
export function sign(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', subKey('sign')).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verify<T>(token: string): T | null {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', subKey('sign')).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as T;
  } catch {
    return null;
  }
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
export const randomId = () => crypto.randomBytes(8).toString('hex');

/** Comparaison à temps constant de deux secrets texte */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

/** Code de jumelage lisible : 3 + 3 caractères sans ambiguïté (pas de 0/O, 1/I) */
export function pairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 3).join('')}-${chars.slice(3).join('')}`;
}
