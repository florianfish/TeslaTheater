import { Readable } from 'stream';
import type { Request, Response } from 'express';
import { decrypt, encrypt, sign, verify } from './crypto';
import { isHlsPlaylist, rewriteHls } from './playlist';
import { load } from './store';

// Relais des flux : la voiture ne parle qu'à ce serveur (HTTPS), jamais au fournisseur IPTV.
// Chaque URL relayée est chiffrée (impossible d'y glisser une autre adresse : pas de relais ouvert),
// et rattachée à un jeton signé qui expire et qui tombe si l'appareil est révoqué.

const TOKEN_HOURS = 8;
export const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

interface StreamToken {
  /** Appareil (id) ou « admin » */
  d: string;
  /** Expiration (ms) */
  e: number;
}

export function streamToken(deviceId: string): string {
  return sign({ d: deviceId, e: Date.now() + TOKEN_HOURS * 3_600_000 } satisfies StreamToken);
}

export function tokenValid(token: string): boolean {
  const t = verify<StreamToken>(token);
  if (!t || typeof t.e !== 'number' || t.e < Date.now()) return false;
  return t.d === 'admin' || load().devices.some((d) => d.id === t.d && Date.parse(d.expiresAt) > Date.now());
}

/** Chemin relatif (depuis la page) du flux d'une chaîne */
export const playPath = (token: string, upstreamUrl: string) => `stream/${token}/${encrypt(upstreamUrl)}`;

/** Logo relayé : beaucoup de fournisseurs servent leurs logos en http:// (bloqués en HTTPS) */
export const logoPath = (logoUrl: string) => (/^https?:\/\//i.test(logoUrl) ? `logo/${encrypt(logoUrl)}` : '');

// Journal des coupures côté fournisseur (hôte seulement : jamais d'identifiants), au plus une ligne par minute et par hôte
const lastLog = new Map<string, number>();
function logUpstream(upstream: string, what: string) {
  let host = '?';
  try {
    host = new URL(upstream).host;
  } catch {
    /* URL illisible */
  }
  const now = Date.now();
  if (now - (lastLog.get(host) ?? 0) < 60_000) return;
  lastLog.set(host, now);
  console.warn(`Relais : ${host} ${what}`);
}

async function pipe(req: Request, res: Response, upstream: string, rewrite?: (abs: string) => string) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  let up: globalThis.Response;
  try {
    up = await fetch(upstream, {
      headers: {
        'User-Agent': USER_AGENT,
        ...(req.headers.range ? { Range: String(req.headers.range) } : {}),
      },
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) return; // le lecteur a abandonné la requête (zapping)
    logUpstream(upstream, `injoignable (${(e as Error).message})`);
    if (!res.headersSent) res.status(502).json({ error: 'Serveur IPTV injoignable' });
    return;
  }
  if (!up.ok && up.status !== 206) {
    logUpstream(upstream, `a répondu ${up.status}`);
    res.status(up.status === 404 ? 404 : 502).json({ error: `Le serveur IPTV a répondu ${up.status}` });
    return;
  }
  const contentType = up.headers.get('content-type');
  const finalUrl = up.url || upstream;

  if (rewrite && isHlsPlaylist(contentType, finalUrl, '')) {
    const text = await up.text();
    if (text.trimStart().startsWith('#EXTM3U')) {
      res.set({ 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
      res.send(rewriteHls(text, finalUrl, rewrite));
      return;
    }
    // Pas une playlist malgré l'extension : renvoyée telle quelle
    res.set({ 'Content-Type': contentType ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.send(text);
    return;
  }

  res.status(up.status);
  res.set('Cache-Control', rewrite ? 'no-store' : 'public, max-age=86400');
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = up.headers.get(h);
    if (v) res.set(h, v);
  }
  // Films : beaucoup de fournisseurs servent leurs fichiers en application/octet-stream
  const ext = (() => {
    try {
      return new URL(finalUrl).pathname.match(/\.(mp4|m4v|mkv|webm|mov)$/i)?.[1].toLowerCase();
    } catch {
      return undefined;
    }
  })();
  if (ext && !/^video\//i.test(contentType ?? '')) {
    res.set('Content-Type', ext === 'mkv' || ext === 'webm' ? 'video/webm' : 'video/mp4');
  }
  if (!up.body) return res.end();
  Readable.fromWeb(up.body as never)
    .on('error', (e) => {
      if (!controller.signal.aborted) logUpstream(upstream, `coupure pendant l'envoi (${e.message})`);
      res.destroy();
    })
    .pipe(res);
}

export async function handleStream(req: Request, res: Response) {
  const token = String(req.params.token);
  if (!tokenValid(token)) return res.status(403).json({ error: 'Lien de lecture expiré' });
  const upstream = decrypt(String(req.params.ref));
  if (!upstream || !/^https?:\/\//i.test(upstream)) return res.status(400).json({ error: 'Lien invalide' });
  // Les URI réécrites restent relatives : /stream/<jeton>/<ref> (fonctionne aussi sous l'Ingress)
  await pipe(req, res, upstream, (abs) => encrypt(abs));
}

export async function handleLogo(req: Request, res: Response) {
  const upstream = decrypt(String(req.params.ref));
  if (!upstream || !/^https?:\/\//i.test(upstream)) return res.status(400).end();
  await pipe(req, res, upstream);
}
