import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';
import {
  adminLogin,
  adminLogout,
  approvePairing,
  clientIp,
  collectPairing,
  forwardedHost,
  forwardedProto,
  lock,
  publicDevice,
  rateLimited,
  requireAdmin,
  requireViewer,
  revokeAllDevices,
  revokeDevice,
  startPairing,
  unlock,
  viewerOf,
} from './auth';
import { config, MAX_PIN_ATTEMPTS } from './config';
import { decrypt } from './crypto';
import { handleLogo, handleStream, logoPath, playPath, streamToken } from './proxy';
import { handleAudio, handleSubtitles, handleTranscode, handleTranscodeStart, hasFfmpeg, mediaView } from './media';
import {
  activate,
  addSource,
  episodeMedia,
  movieInfo,
  movieMedia,
  preview,
  publicSource,
  refresh,
  removeSource,
  episodeUrl,
  seriesInfo,
  setCatalogEnabled,
  SourceError,
  updateTags,
  type SourceInput,
} from './sources';
import { isSeparator } from './playlist';
import { versionIndex, versionLabel } from './versions';
import { getChannels, getMovies, getSeries, load, pairings, type Movie, type Series } from './store';

export interface AppOptions {
  /** Version affichée (config.yaml de l'add-on) */
  version?: string;
}

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

const sourceInput = (body: Record<string, unknown>): SourceInput => ({
  type: body.type === 'xtream' ? 'xtream' : 'm3u',
  name: str(body.name, 60),
  url: str(body.url),
  server: str(body.server, 300),
  username: str(body.username, 200),
  password: str(body.password, 200),
  tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string').slice(0, 20) : [],
  movies: body.movies === true,
  series: body.series === true,
});

/** Format de lecture d'après l'extension : HLS, MPEG-TS, ou fichier (mp4, mkv… lu directement par <video>) */
function kindOf(url: string, fallback: 'auto' | 'file') {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* garde l'URL brute */
  }
  return /\.m3u8?$/i.test(pathname) ? 'hls' : /\.(ts|flv)$/i.test(pathname) ? 'mpegts' : fallback;
}

// Recherche sans accents ni majuscules (« eté » trouve « Été »)
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Lien de lecture : toujours le relais (url), et l'adresse du fournisseur (direct) seulement si l'option
 * direct_play est activée. Sans elle, aucune URL du fournisseur ne sort vers le navigateur.
 */
function playInfo(req: Request, url: string, fallback: 'auto' | 'file') {
  const token = streamToken(req.viewer?.device?.id ?? 'admin');
  return { url: playPath(token, url), kind: kindOf(url, fallback), ...(config.directPlay() ? { direct: url } : {}) };
}

const publicMovie = (m: Movie) => ({ id: m.id, name: m.name, group: m.group, poster: logoPath(m.poster), year: m.year, rating: m.rating });

const publicSeries = (s: Series) => ({ id: s.id, name: s.name, group: s.group, poster: logoPath(s.poster), year: s.year, rating: s.rating });

/** Page d'un catalogue (films ou séries) de la source active : catégories, recherche, pagination */
function catalogPage<T extends { id: string; name: string; group: string; year: string; added?: number }>(
  req: Request,
  res: Response,
  get: (sourceId: string) => T[],
  view: (item: T) => object,
  key: 'movies' | 'series',
) {
  const source = load().sources.find((s) => s.active);
  if (!source) return res.json({ source: null, groups: [], total: 0, [key]: [] });
  const catalog = get(source.id);
  // Films : une seule affiche par film, quelle que soit le nombre de versions (4K, VOSTFR…)
  const index = key === 'movies' ? versionIndex(catalog) : null;
  const versionKeyOf = (m: T) => index?.keyOf.get(m.id) ?? m.id;
  const firstOnly = (items: T[]) => {
    if (!index) return items;
    const seen = new Set<string>();
    return items.filter((m) => {
      const k = versionKeyOf(m);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const all = catalog.filter((m) => !isSeparator(m.name));
  const counts = new Map<string, Set<string>>();
  for (const m of all) {
    if (!counts.has(m.group)) counts.set(m.group, new Set());
    counts.get(m.group)!.add(versionKeyOf(m));
  }
  const group = str(req.query.group, 200);
  const q = fold(str(req.query.q, 100).trim());
  // sort=recent : les plus récents chez le fournisseur (Xtream seulement : les M3U n'ont pas de date)
  const recent = req.query.sort === 'recent';
  const filtered = all.filter((m) => (q ? fold(m.name).includes(q) : !group || m.group === group));
  const list = firstOnly(recent ? filtered.filter((m) => m.added).sort((a, b) => b.added! - a.added!) : filtered);
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 60));
  res.json({
    source: publicSource(source),
    groups: [...counts.entries()].map(([name, keys]) => ({ name, count: keys.size })),
    hasRecent: all.some((m) => m.added),
    total: list.length,
    [key]: list.slice(offset, offset + limit).map((m) => {
      const versions = index?.groups.get(versionKeyOf(m))?.length ?? 1;
      return versions > 1 ? { ...view(m), versions } : view(m);
    }),
  });
}

function findSeries(id: string) {
  const source = load().sources.find((s) => id.startsWith(`${s.id}-s`));
  const series = source && getSeries(source.id).find((m) => m.id === id);
  return source && series ? { source, series } : null;
}

function findMovie(id: string) {
  const source = load().sources.find((s) => id.startsWith(`${s.id}-m`));
  const movie = source && getMovies(source.id).find((m) => m.id === id);
  return source && movie ? { source, movie } : null;
}

const sendError = (res: Response, e: unknown) => {
  if (e instanceof SourceError) return res.status(422).json({ error: e.message });
  console.error(e);
  return res.status(500).json({ error: 'Erreur interne' });
};

/** Adresse publique pour le QR code : option, sinon l'hôte de la requête */
function publicBase(req: Request): string {
  const configured = config.publicUrl();
  if (configured) return configured;
  return `${forwardedProto(req)}://${forwardedHost(req)}`;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Instance privée : rien n'est indexé ni intégré ailleurs
  app.use((_req, res, next) => {
    res.set({
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok', version: options.version ?? 'dev' }));

  // --- Session ---
  app.get('/api/me', (req, res) => {
    const v = viewerOf(req);
    res.json({
      role: v.role,
      locked: v.locked,
      device: v.device ? publicDevice(v.device, v.device) : null,
      pinEnabled: Boolean(config.pinCode()),
      pinLength: config.pinCode().length || 4,
      adminLogin: Boolean(config.adminPassword()),
      version: options.version ?? 'dev',
    });
  });

  app.post('/api/admin/login', (req, res) => {
    if (rateLimited(`login:${clientIp(req)}`, 5, 15 * 60_000) || rateLimited('login', 30, 15 * 60_000)) {
      return res.status(429).json({ error: 'Trop d’essais, réessayer dans 15 minutes' });
    }
    if (!config.adminPassword()) return res.status(403).json({ error: 'Mot de passe administrateur non défini dans l’add-on' });
    if (!adminLogin(req, res, str(req.body?.password, 200))) return res.status(401).json({ error: 'Mot de passe incorrect' });
    res.json({ ok: true });
  });

  app.post('/api/logout', (req, res) => {
    adminLogout(req, res);
    res.json({ ok: true });
  });

  // --- Jumelage ---
  app.post('/api/pair/start', (req, res) => {
    if (rateLimited(`pair:${clientIp(req)}`, 20, 15 * 60_000)) return res.status(429).json({ error: 'Trop de demandes' });
    try {
      const p = startPairing(str(req.body?.name, 40));
      res.json({ id: p.id, code: p.code, expiresAt: p.expiresAt, approveUrl: `${publicBase(req)}/#/approuver?code=${p.code}` });
    } catch (e) {
      res.status(429).json({ error: (e as Error).message });
    }
  });

  app.get('/api/pair/:id/qr.svg', async (req, res) => {
    const p = pairings.get(String(req.params.id));
    if (!p) return res.status(404).end();
    const svg = await QRCode.toString(`${publicBase(req)}/#/approuver?code=${p.code}`, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0E0F12', light: '#F2F3F5' },
    });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  });

  app.get('/api/pair/:id', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ status: collectPairing(req, res, String(req.params.id)) });
  });

  app.post('/api/pair/approve', requireAdmin, (req, res) => {
    const device = approvePairing(str(req.body?.code, 20), str(req.body?.name, 40));
    if (!device) return res.status(404).json({ error: 'Code inconnu ou expiré' });
    res.json({ device: publicDevice(device) });
  });

  // --- Code PIN ---
  app.post('/api/unlock', (req, res) => {
    const v = viewerOf(req);
    if (!v.device) return res.status(401).json({ error: 'Appareil non jumelé' });
    const result = unlock(v.device, str(req.body?.pin, 12));
    if (!result.ok) return res.status(result.revoked ? 401 : 403).json({ ...result, error: 'Code incorrect' });
    res.json(result);
  });

  app.post('/api/lock', (req, res) => {
    const v = viewerOf(req);
    if (v.device) lock(v.device);
    res.json({ ok: true });
  });

  // --- Chaînes ---
  app.get('/api/channels', requireViewer, (_req, res) => {
    const source = load().sources.find((s) => s.active);
    if (!source) return res.json({ source: null, channels: [] });
    res.json({
      source: publicSource(source),
      // Filtre aussi à la lecture : les listes importées avant une version plus stricte restent propres
      channels: getChannels(source.id)
        .filter((c) => !isSeparator(c.name))
        .map((c) => ({ id: c.id, name: c.name, group: c.group, logo: logoPath(c.logo) })),
    });
  });

  app.get('/api/channels/:id/play', requireViewer, (req, res) => {
    const id = String(req.params.id);
    const source = load().sources.find((s) => id.startsWith(`${s.id}-`));
    const channel = source && getChannels(source.id).find((c) => c.id === id);
    const url = channel && decrypt(channel.url);
    if (!channel || !url) return res.status(404).json({ error: 'Chaîne introuvable' });
    // audioOnly : le serveur sait ne garder que le son (ffmpeg présent)
    res.json({ ...playInfo(req, url, 'auto'), audioOnly: hasFfmpeg() });
  });

  // --- Recherche globale : chaînes, films (une affiche par film) et séries de la source active ---
  app.get('/api/search', requireViewer, (req, res) => {
    const q = fold(str(req.query.q, 100).trim());
    const source = load().sources.find((s) => s.active);
    if (!source || q.length < 2) return res.json({ channels: [], movies: [], series: [] });
    const LIMIT = 40;
    const match = (m: { name: string }) => !isSeparator(m.name) && fold(m.name).includes(q);
    // Les titres qui commencent par la recherche d'abord
    const rank = <T extends { name: string }>(items: T[]) =>
      items.map((m, i) => ({ m, i, starts: fold(m.name).startsWith(q) ? 0 : 1 })).sort((a, b) => a.starts - b.starts || a.i - b.i).map((x) => x.m);
    const catalog = getMovies(source.id);
    const index = versionIndex(catalog);
    const seen = new Set<string>();
    const movies = rank(catalog.filter(match)).filter((m) => {
      const k = index.keyOf.get(m.id) ?? m.id;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    res.json({
      channels: rank(getChannels(source.id).filter(match))
        .slice(0, LIMIT)
        .map((c) => ({ id: c.id, name: c.name, group: c.group, logo: logoPath(c.logo) })),
      movies: movies.slice(0, LIMIT).map((m) => {
        const versions = index.groups.get(index.keyOf.get(m.id) ?? '')?.length ?? 1;
        return versions > 1 ? { ...publicMovie(m), versions } : publicMovie(m);
      }),
      series: rank(getSeries(source.id).filter(match)).slice(0, LIMIT).map(publicSeries),
    });
  });

  // --- Films ---
  app.get('/api/movies', requireViewer, (req, res) => catalogPage(req, res, getMovies, publicMovie, 'movies'));

  app.get('/api/movies/:id', requireViewer, async (req, res) => {
    const found = findMovie(String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Film introuvable' });
    const full = await movieInfo(found.source, found.movie);
    const { media: _media, ...info } = full ?? {};
    // Autres versions du même film (4K, VOSTFR…), dans l'ordre du catalogue
    const catalog = getMovies(found.source.id);
    const index = versionIndex(catalog);
    const ids = index.groups.get(index.keyOf.get(found.movie.id) ?? '') ?? [found.movie.id];
    const versions =
      ids.length > 1
        ? ids
            .map((vid) => catalog.find((m) => m.id === vid))
            .filter((m): m is Movie => Boolean(m))
            .map((m) => ({ id: m.id, name: m.name, group: m.group, label: versionLabel(m.name, m.group) }))
        : [];
    res.json({
      ...publicMovie(found.movie),
      versions,
      ...(full ? { ...info, backdrop: logoPath(full.backdrop), poster: logoPath(full.poster) || logoPath(found.movie.poster) } : {}),
    });
  });

  // Détail son / vidéo ; ?probe=0 : seulement s'il est déjà connu (le lecteur ne lance pas d'analyse en pleine lecture)
  app.get('/api/movies/:id/media', requireViewer, async (req, res) => {
    const found = findMovie(String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Film introuvable' });
    res.json(mediaView(await movieMedia(found.source, found.movie, req.query.probe !== '0')));
  });

  app.get('/api/movies/:id/play', requireViewer, (req, res) => {
    const found = findMovie(String(req.params.id));
    const url = found && decrypt(found.movie.url);
    if (!url) return res.status(404).json({ error: 'Film introuvable' });
    res.json(playInfo(req, url, 'file'));
  });

  // --- Séries ---
  app.get('/api/series', requireViewer, (req, res) => catalogPage(req, res, getSeries, publicSeries, 'series'));

  app.get('/api/series/:id', requireViewer, async (req, res) => {
    const found = findSeries(String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Série introuvable' });
    try {
      const info = await seriesInfo(found.source, found.series);
      res.json({
        ...publicSeries(found.series),
        ...info,
        backdrop: logoPath(info.backdrop),
        poster: logoPath(info.poster) || logoPath(found.series.poster),
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/series/:id/episodes/:ep/play', requireViewer, async (req, res) => {
    const found = findSeries(String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Série introuvable' });
    try {
      const url = await episodeUrl(found.source, found.series, str(req.params.ep, 40));
      if (!url) return res.status(404).json({ error: 'Épisode introuvable' });
      res.json(playInfo(req, url, 'file'));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/api/series/:id/episodes/:ep/media', requireViewer, async (req, res) => {
    const found = findSeries(String(req.params.id));
    if (!found) return res.status(404).json({ error: 'Série introuvable' });
    try {
      res.json(mediaView(await episodeMedia(found.source, found.series, str(req.params.ep, 40), req.query.probe !== '0')));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.get('/stream/:token/:ref', handleStream);
  app.get('/transcode/:token/:ref', handleTranscode);
  app.get('/transcode/:token/:ref/start', handleTranscodeStart);
  app.get('/subtitles/:token/:sid', handleSubtitles);
  app.get('/audio/:token/:ref', handleAudio);
  app.get('/logo/:ref', requireViewer, handleLogo);

  // --- Sources ---
  app.get('/api/sources', requireViewer, (_req, res) => res.json(load().sources.map(publicSource)));

  app.post('/api/sources/preview', requireViewer, async (req, res) => {
    try {
      res.json(await preview(sourceInput(req.body ?? {})));
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post('/api/sources', requireViewer, async (req, res) => {
    try {
      res.status(201).json(publicSource(await addSource(sourceInput(req.body ?? {}))));
    } catch (e) {
      sendError(res, e);
    }
  });

  const findSource = (req: Request) => load().sources.find((s) => s.id === req.params.id);

  app.post('/api/sources/:id/refresh', requireViewer, async (req, res) => {
    const source = findSource(req);
    if (!source) return res.status(404).json({ error: 'Source introuvable' });
    res.json(publicSource(await refresh(source)));
  });

  app.put('/api/sources/:id/tags', requireViewer, async (req, res) => {
    const source = findSource(req);
    if (!source) return res.status(404).json({ error: 'Source introuvable' });
    updateTags(source, sourceInput({ tags: req.body?.tags }).tags ?? []);
    res.json(publicSource(await refresh(source)));
  });

  for (const kind of ['movies', 'series'] as const) {
    app.put(`/api/sources/:id/${kind}`, requireViewer, async (req, res) => {
      const source = findSource(req);
      if (!source) return res.status(404).json({ error: 'Source introuvable' });
      setCatalogEnabled(source, kind, req.body?.enabled === true);
      res.json(publicSource(await refresh(source)));
    });
  }

  app.post('/api/sources/:id/activate', requireViewer, (req, res) => {
    if (!activate(String(req.params.id))) return res.status(404).json({ error: 'Source introuvable' });
    res.json({ ok: true });
  });

  app.delete('/api/sources/:id', requireViewer, (req, res) => {
    if (!removeSource(String(req.params.id))) return res.status(404).json({ error: 'Source introuvable' });
    res.json({ ok: true });
  });

  // --- Appareils et sécurité ---
  app.get('/api/devices', requireViewer, (req, res) => {
    res.json({
      devices: load().devices.map((d) => publicDevice(d, req.viewer?.device)),
      settings: {
        pinEnabled: Boolean(config.pinCode()),
        pinLength: config.pinCode().length,
        lockMinutes: config.lockMinutes(),
        sessionDays: config.sessionDays(),
        maxPinAttempts: MAX_PIN_ATTEMPTS,
        adminLogin: Boolean(config.adminPassword()),
        refreshHours: config.refreshHours(),
        directPlay: config.directPlay(),
        trustedProxy: config.trustedProxy(),
      },
    });
  });

  app.delete('/api/devices/:id', requireViewer, (req, res) => {
    if (!revokeDevice(String(req.params.id))) return res.status(404).json({ error: 'Appareil introuvable' });
    res.json({ ok: true });
  });

  app.post('/api/devices/revoke-all', requireAdmin, (_req, res) => {
    revokeAllDevices();
    res.json({ ok: true });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Route inconnue' }));

  return app;
}
