import { decrypt, encrypt, randomId } from './crypto';
import { probe, xtreamMedia, type MediaInfo } from './media';
import {
  filterChannels,
  filterMovies,
  m3uMovies,
  m3uSeries,
  xtreamEpisodeUrl,
  xtreamSeries,
  type RawSeries,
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
  setSeries,
  deleteSeries,
  type Channel,
  type Movie,
  type Series,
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
  series?: boolean;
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
  /** null : non demandés, ou catalogue injoignable (ce qui est déjà importé est gardé) */
  movies: RawMovie[] | null;
  movieError?: string;
  series: RawSeries[] | null;
  seriesError?: string;
}

export interface Wanted {
  movies: boolean;
  series: boolean;
}

type Category = { category_id: string; category_name: string };

/** Catalogue Xtream (films ou séries) : une erreur ne bloque pas les chaînes */
async function xtreamCatalog<T>(a: XtreamAccess, catAction: string, listAction: string, map: (cats: Category[], list: never[]) => T[]) {
  try {
    const [categories, list] = await Promise.all([
      fetchJson<Category[]>(xtreamApiUrl(a, catAction)),
      fetchJson<never[]>(xtreamApiUrl(a, listAction)),
    ]);
    if (!Array.isArray(list)) throw new SourceError('Catalogue Xtream illisible');
    return { items: map(Array.isArray(categories) ? categories : [], list) };
  } catch (e) {
    return { items: null, error: e instanceof SourceError ? e.message : 'Catalogue illisible' };
  }
}

/** Lit la source : chaînes, et films / séries si demandés */
export async function fetchAll(type: SourceType, access: Access, wanted: Wanted): Promise<Fetched> {
  const channels = await fetchRaw(type, access);
  const out: Fetched = { channels, movies: null, series: null };
  if (type === 'm3u') {
    if (wanted.movies) out.movies = m3uMovies(channels);
    if (wanted.series) out.series = m3uSeries(channels);
    return out;
  }
  const a = access as XtreamAccess;
  const [movies, series] = await Promise.all([
    wanted.movies ? xtreamCatalog(a, 'get_vod_categories', 'get_vod_streams', (c, l) => xtreamMovies(a, c, l)) : null,
    wanted.series ? xtreamCatalog(a, 'get_series_categories', 'get_series', (c, l) => xtreamSeries(c, l)) : null,
  ]);
  if (movies) Object.assign(out, { movies: movies.items, movieError: movies.error });
  if (series) Object.assign(out, { series: series.items, seriesError: series.error });
  return out;
}

const wantedOf = (s: { movies?: boolean; series?: boolean }): Wanted => ({ movies: Boolean(s.movies), series: Boolean(s.series) });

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
  /** Films / séries gardés sur le total (si demandés) */
  movies: { kept: number; total: number; error?: string } | null;
  series: { kept: number; total: number; error?: string } | null;
}

function catalogPreview<T extends { name: string; group: string }>(wanted: boolean | undefined, items: T[] | null, tags: string[], error?: string) {
  if (!wanted) return null;
  if (!items) return { kept: 0, total: 0, error };
  const r = filterMovies(items, tags);
  return { kept: r.kept.length, total: r.total };
}

export async function preview(input: SourceInput): Promise<Preview> {
  const access = accessFromInput(input);
  const tags = normalizeTags(input.tags ?? []);
  const fetched = await fetchAll(input.type, access, wantedOf(input));
  const result = filterChannels(fetched.channels, tags);
  return {
    ...result,
    kept: result.kept.length,
    sample: result.kept.slice(0, 12).map((c) => c.name),
    movies: catalogPreview(input.movies, fetched.movies, tags, fetched.movieError),
    series: catalogPreview(input.series, fetched.series, tags, fetched.seriesError),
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
    ...(m.added ? { added: m.added } : {}),
  }));

const toSeries = (sourceId: string, raw: RawSeries[]): Series[] =>
  raw.map((s, i) => ({
    id: `${sourceId}-s${i}`,
    name: s.name,
    group: s.group,
    poster: s.logo,
    year: s.year,
    rating: s.rating,
    ...(s.seriesId ? { seriesId: s.seriesId } : {}),
    ...(s.added ? { added: s.added } : {}),
    ...(s.episodes ? { episodes: s.episodes.map((e) => ({ ...e, url: encrypt(e.url) })) } : {}),
  }));

/** Enregistre chaînes, films et séries lus chez le fournisseur */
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
  if (!source.series) {
    deleteSeries(source.id);
    source.seriesCount = 0;
  } else if (fetched.series) {
    const series = filterMovies(fetched.series, source.tags).kept;
    setSeries(source.id, toSeries(source.id, series));
    source.seriesCount = series.length;
  } else {
    source.error = `${source.error ? `${source.error} · ` : ''}Séries non actualisées : ${fetched.seriesError ?? 'catalogue injoignable'}`;
  }
}

export const accessOf = (source: Source): Access => JSON.parse(decrypt(source.secret) ?? '{}');

/** Relit la source chez le fournisseur et remplace ses chaînes */
export async function refresh(source: Source): Promise<Source> {
  try {
    store(source, await fetchAll(source.type, accessOf(source), wantedOf(source)));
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
    series: Boolean(input.series),
    seriesCount: 0,
  };
  // Les chaînes sont lues avant l'enregistrement : une source qui ne répond pas n'est pas ajoutée
  store(source, await fetchAll(source.type, access, wantedOf(source)));
  db.sources.push(source);
  save();
  return source;
}

export function updateTags(source: Source, tags: string[]) {
  source.tags = normalizeTags(tags);
  save();
}

export function setCatalogEnabled(source: Source, kind: 'movies' | 'series', enabled: boolean) {
  source[kind] = enabled;
  save();
}

export interface EpisodeInfo {
  id: string;
  episode: number;
  title: string;
  duration: string;
  plot: string;
}

export interface SeriesInfo {
  plot: string;
  genre: string;
  backdrop: string;
  poster: string;
  seasons: { season: number; episodes: EpisodeInfo[] }[];
}

interface XtreamEpisode {
  id: string | number;
  episode_num?: string | number;
  title?: string;
  container_extension?: string;
  season?: string | number;
  info?: { duration?: string; plot?: string } & Record<string, unknown>;
}

// Fiches de séries Xtream : épisodes et extensions des fichiers, gardés en mémoire (bornée)
const seriesCache = new Map<string, { info: SeriesInfo; ext: Map<string, string>; media: Map<string, MediaInfo> }>();

function groupSeasons(eps: (EpisodeInfo & { season: number })[]) {
  const seasons = new Map<number, EpisodeInfo[]>();
  for (const { season, ...e } of eps) {
    if (!seasons.has(season)) seasons.set(season, []);
    seasons.get(season)!.push(e);
  }
  return [...seasons.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, episodes]) => ({ season, episodes: episodes.sort((a, b) => a.episode - b.episode) }));
}

async function xtreamSeriesInfo(source: Source, s: Series) {
  const cached = seriesCache.get(s.id);
  if (cached) return cached;
  const url = new URL(xtreamApiUrl(accessOf(source) as XtreamAccess, 'get_series_info'));
  url.searchParams.set('series_id', String(s.seriesId));
  const data = await fetchJson<{ info?: Record<string, unknown>; episodes?: Record<string, XtreamEpisode[]> | XtreamEpisode[][] }>(url.toString());
  const i = data?.info ?? {};
  const ext = new Map<string, string>();
  const media = new Map<string, MediaInfo>();
  const eps: (EpisodeInfo & { season: number })[] = [];
  for (const [key, list] of Object.entries(data?.episodes ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      const id = `x${String(e.id).replace(/[^\w-]/g, '')}`;
      ext.set(id, String(e.container_extension ?? 'mp4'));
      const m = xtreamMedia(e.info);
      if (m) media.set(id, m);
      eps.push({
        id,
        season: Number(e.season ?? key) || 1,
        episode: Number(e.episode_num) || 0,
        title: String(e.title ?? '').trim(),
        duration: String(e.info?.duration ?? ''),
        plot: String(e.info?.plot ?? '').trim().slice(0, 1000),
      });
    }
  }
  const entry = {
    info: {
      plot: String(i.plot ?? '').trim().slice(0, 2000),
      genre: String(i.genre ?? '').trim(),
      backdrop: firstString(i.backdrop_path),
      poster: String(i.cover ?? ''),
      seasons: groupSeasons(eps),
    },
    ext,
    media,
  };
  if (seriesCache.size > 200) seriesCache.delete(seriesCache.keys().next().value!);
  seriesCache.set(s.id, entry);
  return entry;
}

/** Saisons et épisodes d'une série (lus chez le fournisseur pour Xtream) */
export async function seriesInfo(source: Source, s: Series): Promise<SeriesInfo> {
  if (s.episodes) {
    const eps = s.episodes.map((e, i) => ({ id: `e${i}`, season: e.season, episode: e.episode, title: e.title, duration: '', plot: '' }));
    return { plot: '', genre: '', backdrop: '', poster: '', seasons: groupSeasons(eps) };
  }
  if (source.type !== 'xtream' || !s.seriesId) return { plot: '', genre: '', backdrop: '', poster: '', seasons: [] };
  return (await xtreamSeriesInfo(source, s)).info;
}

/** URL du fichier d'un épisode, ou null */
export async function episodeUrl(source: Source, s: Series, episodeId: string): Promise<string | null> {
  if (s.episodes) {
    const e = s.episodes[Number(episodeId.slice(1))];
    return episodeId.startsWith('e') && e ? decrypt(e.url) : null;
  }
  if (!s.seriesId) return null;
  const { ext } = await xtreamSeriesInfo(source, s);
  const e = ext.get(episodeId);
  return e ? xtreamEpisodeUrl(accessOf(source) as XtreamAccess, episodeId.slice(1), e) : null;
}

export interface MovieInfo {
  plot: string;
  genre: string;
  duration: string;
  director: string;
  cast: string;
  backdrop: string;
  poster: string;
  /** Pistes son / vidéo annoncées par le fournisseur */
  media?: MediaInfo;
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
      media: xtreamMedia(i),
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
  series: Boolean(s.series),
  seriesCount: s.seriesCount ?? 0,
  updatedAt: s.updatedAt,
  error: s.error,
});

export async function refreshAll() {
  for (const source of load().sources) await refresh(source);
}

// Pistes lues par ffprobe (sources sans ces infos) : gardées en mémoire, bornée
const probed = new Map<string, MediaInfo | null>();

async function probeOnce(key: string, url: string | null, allowProbe: boolean): Promise<MediaInfo | null> {
  if (probed.has(key)) return probed.get(key)!;
  if (!allowProbe || !url) return null;
  const m = await probe(url);
  if (probed.size > 500) probed.delete(probed.keys().next().value!);
  probed.set(key, m);
  return m;
}

/**
 * Pistes son / vidéo d'un film : lues par ffprobe (toutes les pistes audio, si allowProbe), sinon celles
 * annoncées par Xtream (première piste audio seulement)
 */
export async function movieMedia(source: Source, movie: Movie, allowProbe: boolean): Promise<MediaInfo | null> {
  const probedMedia = await probeOnce(movie.id, decrypt(movie.url), allowProbe);
  return probedMedia ?? (await movieInfo(source, movie))?.media ?? null;
}

/** Pistes son / vidéo d'un épisode */
export async function episodeMedia(source: Source, s: Series, episodeId: string, allowProbe: boolean): Promise<MediaInfo | null> {
  const key = `${s.id}/${episodeId}`;
  const probedMedia = probed.has(key) || !allowProbe ? (probed.get(key) ?? null) : await probeOnce(key, await episodeUrl(source, s, episodeId), true);
  if (probedMedia || s.episodes || !s.seriesId) return probedMedia;
  return (await xtreamSeriesInfo(source, s)).media.get(episodeId) ?? null;
}
