import type { NextFunction, Request, Response } from 'express';
import { config, MAX_PIN_ATTEMPTS } from './config';
import { hashToken, pairingCode, randomId, randomToken, safeEqual } from './crypto';
import { load, pairings, save, type Device } from './store';

export const DEVICE_COOKIE = 'tiptv_device';
export const ADMIN_COOKIE = 'tiptv_admin';
const ADMIN_DAYS = 30;
const PAIRING_MINUTES = 5;

// Proxy Ingress du Supervisor Home Assistant : requêtes déjà authentifiées par HA (administrateur)
const INGRESS_PROXY = new Set(['172.30.32.2', '::ffff:172.30.32.2']);
export const isIngress = (req: Request) =>
  INGRESS_PROXY.has(req.socket.remoteAddress || '') && process.env.DISABLE_INGRESS_TRUST !== '1';

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const firstHeader = (v: string | string[] | undefined) => String(Array.isArray(v) ? v[0] : (v ?? '')).split(',')[0].trim();

/** Schéma vu par le navigateur : x-forwarded-proto du proxy (Zoraxy, Cloudflare), sinon la connexion elle-même */
export const forwardedProto = (req: Request) =>
  (config.trustedProxy() !== 'none' && firstHeader(req.headers['x-forwarded-proto'])) || (req.secure ? 'https' : req.protocol);

/** Hôte vu par le navigateur : x-forwarded-host du proxy, sinon Host */
export const forwardedHost = (req: Request) =>
  (config.trustedProxy() !== 'none' && firstHeader(req.headers['x-forwarded-host'])) || firstHeader(req.headers.host) || 'localhost';

const isHttps = (req: Request) => forwardedProto(req) === 'https';

export function setCookie(req: Request, res: Response, name: string, value: string, maxAgeSec: number) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export const clearCookie = (req: Request, res: Response, name: string) => setCookie(req, res, name, '', 0);

// --- Limitation des essais (mot de passe, jumelage) par adresse IP ---
const attempts = new Map<string, { count: number; until: number }>();
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.until < now) {
    attempts.set(key, { count: 1, until: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}
/**
 * Adresse du client pour les limites d'essais. Un en-tête n'est cru que s'il vient du proxy choisi (option trusted_proxy) :
 * - cloudflare : cf-connecting-ip, puis la première adresse de x-forwarded-for ;
 * - zoraxy : la dernière adresse de x-forwarded-for (celle qu'ajoute Zoraxy ; les précédentes peuvent être forgées), ou x-real-ip ;
 *   cf-connecting-ip est ignoré (sans Cloudflare devant, n'importe qui peut l'envoyer) ;
 * - none : l'adresse de la connexion seulement.
 */
export function clientIp(req: Request): string {
  const socket = req.socket.remoteAddress ?? '';
  const xff = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  switch (config.trustedProxy()) {
    case 'cloudflare':
      return firstHeader(req.headers['cf-connecting-ip']) || xff[0] || socket;
    case 'zoraxy':
      return xff[xff.length - 1] || firstHeader(req.headers['x-real-ip']) || socket;
    default:
      return socket;
  }
}

// --- Sessions ---

// Activité des appareils déverrouillés par le code PIN (en mémoire : un redémarrage redemande le code)
const unlockedAt = new Map<string, number>();

export interface Viewer {
  role: 'admin' | 'device' | 'none';
  device?: Device;
  /** Appareil jumelé mais code PIN à saisir */
  locked: boolean;
}

function findDevice(req: Request): Device | undefined {
  const token = parseCookies(req)[DEVICE_COOKIE];
  if (!token) return undefined;
  const hash = hashToken(token);
  const device = load().devices.find((d) => d.tokenHash === hash);
  if (!device || Date.parse(device.expiresAt) < Date.now()) return undefined;
  return device;
}

function isAdminSession(req: Request): boolean {
  const token = parseCookies(req)[ADMIN_COOKIE];
  if (!token || !config.adminPassword()) return false;
  const hash = hashToken(token);
  return load().admins.some((a) => a.tokenHash === hash && Date.parse(a.expiresAt) > Date.now());
}

export function viewerOf(req: Request): Viewer {
  if (isIngress(req) || isAdminSession(req)) return { role: 'admin', locked: false };
  const device = findDevice(req);
  if (!device) return { role: 'none', locked: false };
  const now = Date.now();
  // Enregistré au plus une fois par minute
  if (now - Date.parse(device.lastSeen) > 60_000) {
    device.lastSeen = new Date(now).toISOString();
    save();
  }
  if (!config.pinCode()) return { role: 'device', device, locked: false };
  const last = unlockedAt.get(device.id);
  if (last === undefined || now - last > config.lockMinutes() * 60_000) {
    unlockedAt.delete(device.id);
    return { role: 'device', device, locked: true };
  }
  return { role: 'device', device, locked: false };
}

/** Marque l'activité (verrouillage glissant) */
export const touch = (v: Viewer) => {
  if (v.device && !v.locked && unlockedAt.has(v.device.id)) unlockedAt.set(v.device.id, Date.now());
};

declare module 'express-serve-static-core' {
  interface Request {
    viewer?: Viewer;
  }
}

/** Appareil déverrouillé ou administrateur */
export function requireViewer(req: Request, res: Response, next: NextFunction) {
  const v = viewerOf(req);
  if (v.role === 'none') return res.status(401).json({ error: 'Appareil non jumelé' });
  if (v.locked) return res.status(423).json({ error: 'Code PIN requis' });
  touch(v);
  req.viewer = v;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const v = viewerOf(req);
  if (v.role !== 'admin') return res.status(401).json({ error: 'Connexion administrateur requise' });
  req.viewer = v;
  next();
}

export function adminLogin(req: Request, res: Response, password: string): boolean {
  const expected = config.adminPassword();
  if (!expected || !safeEqual(password, expected)) return false;
  const token = randomToken();
  const db = load();
  db.admins = db.admins.filter((a) => Date.parse(a.expiresAt) > Date.now());
  db.admins.push({ tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ADMIN_DAYS * 86_400_000).toISOString() });
  save();
  setCookie(req, res, ADMIN_COOKIE, token, ADMIN_DAYS * 86_400);
  return true;
}

export function adminLogout(req: Request, res: Response) {
  const token = parseCookies(req)[ADMIN_COOKIE];
  if (token) {
    const db = load();
    const hash = hashToken(token);
    db.admins = db.admins.filter((a) => a.tokenHash !== hash);
    save();
  }
  clearCookie(req, res, ADMIN_COOKIE);
}

// --- Code PIN ---

export type UnlockResult = { ok: true } | { ok: false; attemptsLeft: number; revoked: boolean };

export function unlock(device: Device, pin: string): UnlockResult {
  const expected = config.pinCode();
  if (!expected || safeEqual(pin.replace(/\D/g, ''), expected)) {
    device.pinFailures = 0;
    save();
    unlockedAt.set(device.id, Date.now());
    return { ok: true };
  }
  device.pinFailures += 1;
  const revoked = device.pinFailures >= MAX_PIN_ATTEMPTS;
  if (revoked) revokeDevice(device.id);
  else save();
  return { ok: false, attemptsLeft: Math.max(0, MAX_PIN_ATTEMPTS - device.pinFailures), revoked };
}

export const lock = (device: Device) => unlockedAt.delete(device.id);

// --- Appareils ---

export function revokeDevice(id: string): boolean {
  const db = load();
  const before = db.devices.length;
  db.devices = db.devices.filter((d) => d.id !== id);
  unlockedAt.delete(id);
  save();
  return db.devices.length < before;
}

export function revokeAllDevices() {
  const db = load();
  db.devices = [];
  unlockedAt.clear();
  save();
}

export const publicDevice = (d: Device, current?: Device) => ({
  id: d.id,
  name: d.name,
  createdAt: d.createdAt,
  lastSeen: d.lastSeen,
  expiresAt: d.expiresAt,
  current: current?.id === d.id,
});

// --- Jumelage ---

export function startPairing(name: string) {
  const now = Date.now();
  for (const [id, p] of pairings) if (Date.parse(p.expiresAt) < now) pairings.delete(id);
  if (pairings.size > 50) throw new Error('Trop de jumelages en cours');
  const pairing = {
    id: randomToken(18),
    code: pairingCode(),
    name: name.trim().slice(0, 40) || 'Tesla',
    expiresAt: new Date(now + PAIRING_MINUTES * 60_000).toISOString(),
  };
  pairings.set(pairing.id, pairing);
  return pairing;
}

export const findPairingByCode = (code: string) => {
  const wanted = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return [...pairings.values()].find(
    (p) => p.code.replace('-', '') === wanted && Date.parse(p.expiresAt) > Date.now() && !p.deviceToken,
  );
};

/** Approuvé par l'administrateur : crée l'appareil ; son jeton attend que la voiture vienne le chercher */
export function approvePairing(code: string, name?: string): Device | null {
  const pairing = findPairingByCode(code);
  if (!pairing) return null;
  const token = randomToken();
  const now = new Date();
  const device: Device = {
    id: randomId(),
    name: (name ?? '').trim().slice(0, 40) || pairing.name,
    tokenHash: hashToken(token),
    createdAt: now.toISOString(),
    lastSeen: now.toISOString(),
    expiresAt: new Date(now.getTime() + config.sessionDays() * 86_400_000).toISOString(),
    pinFailures: 0,
  };
  const db = load();
  db.devices.push(device);
  save();
  pairing.deviceToken = token;
  return device;
}

/** Interrogé par la voiture : remet le cookie une seule fois après approbation */
export function collectPairing(req: Request, res: Response, id: string): 'pending' | 'approved' | 'expired' {
  const pairing = pairings.get(id);
  if (!pairing || Date.parse(pairing.expiresAt) < Date.now()) {
    pairings.delete(id);
    return 'expired';
  }
  if (!pairing.deviceToken) return 'pending';
  setCookie(req, res, DEVICE_COOKIE, pairing.deviceToken, config.sessionDays() * 86_400);
  pairings.delete(id);
  return 'approved';
}
