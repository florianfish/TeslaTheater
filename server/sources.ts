import { decrypt, encrypt, randomId } from './crypto';
import {
  filterChannels,
  filterMovies,
  m3uMovies,
  normalizeTags,
  parseM3u,
  xtreamApiUrl,
  xtreamBase,
  xtreamChannels,
  xtreamMovies,
  type FilterResult,
  type RawChannel,
  type RawMovie,
  type XtreamAccess,
} from './playlist';
import {
  deleteChannels,
  deleteMovies,
  load,
  save,
  setChannels,
  setMovies,
  type Channel,
  type Movie,
  type Source,
  type SourceType,
} from './store';

export interface SourceInput {
  name?: string;
  type: SourceType;
  url?: string;
  server?: string;
  username?: string;
  password?: string;
  tags?: string[];
  movies?: boolean;
}

type Access = { url: string } | XtreamAccess;

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const MAX_PLAYLIST_BYTES = 80 * 1024 * 1024;

export class SourceError extends Error {}

async function fetchText(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new SourceError(`Serveur injoignable (${(e as Error).message})`);
  }
  if (!res.ok) throw new SourceError(`Le serveur IPTV a répondu ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_PLAYLIST_BYTES) throw new SourceError('Playlist trop volumineuse');
  return res.text();
}

async function fetchJson<T>(url: string): Promise<T> {
  const text = await fetchText(url);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SourceError('Réponse Xtream illisible (identifiants ou adresse incorrects ?)');
  }
}

export function accessFromInput(input: SourceInput): Access {
  if (input.type === 'xtream') {
    const server = (input.server ?? '').trim();
    const username = (input.username ?? '').trim();
    const password = input.password ?? '';
    if (!server || !username || !password) throw new SourceError('Serveur, identifiant et mot de passe requis');
    try {
      new URL(xtreamBase(server));
    } catch {
      throw new SourceError('Adresse du serveur invalide');
    }
    return { server, username, password };
  }
  if (input.type === 'm3u') {
    const url = (input.url ?? '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) throw new SourceError('URL de playlist invalide (http:// ou https://)');
    return { url };
  }
  throw new SourceError('Type de source inconnu');
}

interface Fetched {
  channels: RawChannel[];
  /** null : films non demandés, ou catalogue injoignable (les films déjà importés sont gardés) */
  movies: RawMovie[] | null;
  movieError?: string;
}

/** Lit la source : chaînes, et films si demandé */
export async function fetchAll(type: SourceType, access: Access, withMovies: boolean): Promise<Fetched> {
  const channels = await fetchRaw(type, access);
  if (!withMovies) return { channels, movies: null };
  if (type === 'm3u') return { channels, movies: m3uMovies(channels) };
  const a = access as XtreamAccess;
  try {
    const [categories, vods] = await Promise.all([
      fetchJson<{ category_id: string; category_name: string }[]>(xtreamApiUrl(a, 'get_vod_categories')),
      fetchJson<Parameters<typeof xtreamMovies>[2]>(xtreamApiUrl(a, 'get_vod_streams')),
    ]);
    if (!Array.isArray(vods)) throw new SourceError('Liste des films Xtream illisible');
    return { channels, movies: xtreamMovies(a, Array.isArray(categories) ? categories : [], vods) };
  } catch (e) {
    return { channels, movies: null, movieError: e instanceof SourceError ? e.message : 'Films illisibles' };
  }
}

/** Récupère toutes les chaînes de la source (en direct seulement pour Xtream) */
export async function fetchRaw(type: SourceType, access: Access): Promise<RawChannel[]> {
  if (type === 'xtream') {
    const a = access as XtreamAccess;
    const auth = await fetchJson<{ user_info?: { auth?: number; status?: string } }>(xtreamApiUrl(a, ''));
    if (!auth?.user_info || auth.user_info.auth === 0) throw new SourceError('Identifiants Xtream refusés');
    const [categories, streams] = await Promise.all([
      fetchJson<{ category_id: string; category_name: string }[]>(xtreamApiUrl(a, 'get_live_categories')),
      fetchJson<{ stream_id: number; name: string; stream_icon?: string; category_id: string }[]>(
        xtreamApiUrl(a, 'get_live_streams'),
      ),
    ]);
    if (!Array.isArray(streams)) throw new SourceError('Liste des chaînes Xtream illisible');
    return xtreamChannels(a, Array.isArray(categories) ? categories : [], streams);
  }
  const text = await fetchText((access as { url: string }).url);
  if (!text.trimStart().startsWith('#EXTM3U') && !text.includes('#EXTINF')) {
    throw new SourceError("Ce n'est pas une playlist M3U");
  }
  return parseM3u(text);
}

export function hostOf(type: SourceType, access: Access): string {
  try {
    const u = new URL(type === 'xtream' ? xtreamBase((access as XtreamAccess).server) : (access as { url: string }).url);
    return type === 'xtream' ? `${u.host} · ${(access as XtreamAccess).username}` : u.host;
  } catch {
    return '';
  }
}

export interface Preview extends Omit<FilterResult, 'kept'> {
  kept: number;
  sample: string[];
  /** Films gardés / total (si demandés) */
  movies: { kept: number; total: number; error?: string } | null;
}

export async function preview(input: SourceInput): Promise<Preview> {
  const access = accessFromInput(input);
  const tags = normalizeTags(input.tags ?? []);
  const fetched = await fetchAll(input.type, access, Boolean(input.movies));
  const result = filterChannels(fetched.channels, tags);
  const movies = fetched.movies ? filterMovies(fetched.movies, tags) : null;
  return {
    ...result,
    kept: result.kept.length,
    sample: result.kept.slice(0, 12).map((c) => c.name),
    movies: movies
      ? { kept: movies.kept.length, total: movies.total }
      : input.movies
        ? { kept: 0, total: 0, error: fetched.movieError }
        : null,
  };
}

const toChannels = (sourceId: string, raw: RawChannel[]): Channel[] =>
  raw.map((c, i) => ({
    id: `${sourceId}-${i}`,
    name: c.name,
    group: c.group,
    logo: c.logo,
    url: encrypt(c.url),
  }));

const toMovies = (sourceId: string, raw: RawMovie[]): Movie[] =>
  raw.map((m, i) => ({
    id: `${sourceId}-m${i}`,
    name: m.name,
    group: m.group,
    poster: m.logo,
    year: m.year,
    rating: m.rating,
    url: encrypt(m.url),
    ...(m.vodId ? { vodId: m.vodId } : {}),
  }));

/** Enregistre chaînes et films lus chez le fournisseur */
function store(source: Source, fetched: Fetched) {
  const result = filterChannels(fetched.channels, source.tags);
  setChannels(source.id, toChannels(source.id, result.kept));
  Object.assign(source, { channelCount: result.kept.length, totalCount: result.total, updatedAt: new Date().toISOString(), error: null });
  if (!source.movies) {
    deleteMovies(source.id);
    source.movieCount = 0;
  } else if (fetched.movies) {
    const movies = filterMovies(fetched.movies, source.tags).kept;
    setMovies(source.id, toMovies(source.id, movies));
    source.movieCount = movies.length;
  } else {
    source.error = `Films non actualisés : ${fetched.movieError ?? 'catalogue injoignable'}`;
  }
}

export const accessOf = (source: Source): Access => JSON.parse(decrypt(source.secret) ?? '{}');

/** Relit la source chez le fournisseur et remplace ses chaînes */
export async function refresh(source: Source): Promise<Source> {
  try {
    store(source, await fetchAll(source.type, accessOf(source), Boolean(source.movies)));
  } catch (e) {
    source.error = e instanceof SourceError ? e.message : 'Erreur inattendue pendant l’actualisation';
    if (!(e instanceof SourceError)) console.error('Actualisation de la source', source.id, e);
  }
  save();
  return source;
}

export async function addSource(input: SourceInput): Promise<Source> {
  const access = accessFromInput(input);
  const db = load();
  const source: Source = {
    id: randomId(),
    name: (input.name ?? '').trim().slice(0, 60) || (input.type === 'xtream' ? 'Compte Xtream' : 'Playlist M3U'),
    type: input.type,
    secret: encrypt(JSON.stringify(access)),
    host: hostOf(input.type, access),
    tags: normalizeTags(input.tags ?? []),
    active: !db.sources.some((s) => s.active),
    channelCount: 0,
    totalCount: 0,
    updatedAt: null,
    error: null,
    movies: Boolean(input.movies),
    movieCount: 0,
  };
  // Les chaînes sont lues avant l'enregistrement : une source qui ne répond pas n'est pas ajoutée
  store(source, await fetchAll(source.type, access, Boolean(source.movies)));
  db.sources.push(source);
  save();
  return source;
}

export function updateTags(source: Source, tags: string[]) {
  source.tags = normalizeTags(tags);
  save();
}

export function setMoviesEnabled(source: Source, enabled: boolean) {
  source.movies = enabled;
  save();
}

export interface MovieInfo {
  plot: string;
  genre: string;
  duration: string;
  director: string;
  cast: string;
  backdrop: string;
  poster: string;
}

// Fiches détaillées Xtream : lues à la demande, gardées en mémoire (bornée)
const infoCache = new Map<string, MovieInfo>();
const firstString = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '');

export async function movieInfo(source: Source, movie: Movie): Promise<MovieInfo | null> {
  if (source.type !== 'xtream' || !movie.vodId) return null;
  const cached = infoCache.get(movie.id);
  if (cached) return cached;
  const url = new URL(xtreamApiUrl(accessOf(source) as XtreamAccess, 'get_vod_info'));
  url.searchParams.set('vod_id', String(movie.vodId));
  try {
    const data = await fetchJson<{ info?: Record<string, unknown> }>(url.toString());
    const i = data?.info ?? {};
    const info: MovieInfo = {
      plot: String(i.plot ?? i.description ?? '').trim().slice(0, 2000),
      genre: String(i.genre ?? '').trim(),
      duration: String(i.duration ?? '').trim(),
      director: String(i.director ?? '').trim().slice(0, 200),
      cast: String(i.cast ?? i.actors ?? '').trim().slice(0, 300),
      backdrop: firstString(i.backdrop_path),
      poster: String(i.movie_image ?? i.cover_big ?? ''),
    };
    if (infoCache.size > 500) infoCache.delete(infoCache.keys().next().value!);
    infoCache.set(movie.id, info);
    return info;
  } catch {
    return null;
  }
}

export function removeSource(id: string): boolean {
  const db = load();
  const index = db.sources.findIndex((s) => s.id === id);
  if (index < 0) return false;
  const [removed] = db.sources.splice(index, 1);
  deleteChannels(id);
  if (removed.active && db.sources[0]) db.sources[0].active = true;
  save();
  return true;
}

export function activate(id: string): boolean {
  const db = load();
  if (!db.sources.some((s) => s.id === id)) return false;
  for (const s of db.sources) s.active = s.id === id;
  save();
  return true;
}

/** Vue publique d'une source : jamais d'identifiants ni d'URL complète */
export const publicSource = (s: Source) => ({
  id: s.id,
  name: s.name,
  type: s.type,
  host: s.host,
  tags: s.tags,
  active: s.active,
  channelCount: s.channelCount,
  totalCount: s.totalCount,
  movies: Boolean(s.movies),
  movieCount: s.movieCount ?? 0,
  updatedAt: s.updatedAt,
  error: s.error,
});

export async function refreshAll() {
  for (const source of load().sources) await refresh(source);
}
