// Lecture des playlists IPTV (M3U et Xtream Codes), filtre « TV en direct » et filtre par groupe (pays)

export interface RawChannel {
  name: string;
  group: string;
  logo: string;
  url: string;
}

const attr = (line: string, name: string) => {
  const m = line.match(new RegExp(`${name}="([^"]*)"`, 'i'));
  return m ? m[1].trim() : '';
};

/** Parse une playlist M3U étendue (#EXTINF … group-title="…",Nom puis l'URL) */
export function parseM3u(text: string): RawChannel[] {
  const out: RawChannel[] = [];
  let pending: Omit<RawChannel, 'url'> | null = null;
  let extgrp = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const comma = findTitleComma(line);
      const name = (comma >= 0 ? line.slice(comma + 1) : '').trim() || attr(line, 'tvg-name');
      pending = { name, group: attr(line, 'group-title'), logo: attr(line, 'tvg-logo') };
      extgrp = '';
    } else if (line.startsWith('#EXTGRP:')) {
      extgrp = line.slice(8).trim();
    } else if (!line.startsWith('#')) {
      if (pending && /^https?:\/\//i.test(line)) {
        out.push({ ...pending, group: pending.group || extgrp, url: line });
      }
      pending = null;
    }
  }
  return out;
}

// La virgule qui sépare les attributs du nom : la première hors guillemets
function findTitleComma(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ',' && !quoted) return i;
  }
  return -1;
}

const VOD_EXT = /\.(mp4|mkv|avi|mov|wmv|flv|m4v|webm)(\?|$)/i;

/** Chaîne TV en direct : ni film ni série (chemins Xtream /movie/ /series/, fichiers vidéo) */
export function isLive(url: string): boolean {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* URL relative ou invalide : on teste la chaîne brute */
  }
  if (/\/(movies?|series|vod)\//i.test(pathname)) return false;
  return !VOD_EXT.test(pathname);
}

/** Film : chemin Xtream /movie/ ou fichier vidéo, hors séries */
export function isMovie(url: string): boolean {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* URL brute */
  }
  if (/\/series\//i.test(pathname)) return false;
  return /\/(movies?|vod)\//i.test(pathname) || VOD_EXT.test(pathname);
}

/** Année entre parenthèses ou en fin de titre (« Le Film (2019) », « Le Film - 2019 ») */
export function splitYear(title: string): { title: string; year: string } {
  // Sans parenthèses ni tiret, le nombre fait partie du titre (« Blade Runner 2049 »)
  const m = title.match(/^(.*?)\s*(?:\(((?:19|20)\d{2})\)|\[((?:19|20)\d{2})\]|[-–]\s*((?:19|20)\d{2}))\s*$/);
  return m && m[1].trim() ? { title: m[1].trim(), year: m[2] ?? m[3] ?? m[4] } : { title: title.trim(), year: '' };
}

/** Fausse chaîne servant de titre dans les playlists (« #### FRANCE VIP ####», « ===== SPORT ===== ») */
const DECOR = '#=*~_\\-–—•|★☆►◄▶◀▬━─═<>';
const SEPARATOR_START = new RegExp(`^[\\s${DECOR}]*[${DECOR}]{2,}`);
const SEPARATOR_END = new RegExp(`[${DECOR}]{2,}[\\s${DECOR}]*$`);
export const isSeparator = (name: string) => {
  const n = name.normalize('NFKC').trim();
  return !n || SEPARATOR_START.test(n) || SEPARATOR_END.test(n);
};

/** Majuscules, sans accents ni symboles de décoration en tête (« ★ |FR| Sport » → « FR| SPORT ») */
export function normalizeGroup(group: string): string {
  return group
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/^[^A-Z0-9]+/, '')
    .trim();
}

export function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => normalizeGroup(t).replace(/[^A-Z0-9 ]+$/, '').trim()).filter(Boolean))];
}

/** Le groupe commence-t-il par l'un des préfixes, suivi d'un séparateur (FR ≠ FRANCE, FR| SPORT = FR) ? */
export function matchesTags(group: string, tags: string[]): boolean {
  if (tags.length === 0) return true;
  const g = normalizeGroup(group);
  return tags.some((tag) => g.startsWith(tag) && !/[A-Z0-9]/.test(g.charAt(tag.length)));
}

export interface FilterResult {
  kept: RawChannel[];
  total: number;
  live: number;
  /** Groupes des chaînes en direct, avec leur nombre de chaînes et s'ils sont gardés */
  groups: { name: string; count: number; kept: boolean }[];
}

export function filterChannels(channels: RawChannel[], tags: string[]): FilterResult {
  const live = channels.filter((c) => isLive(c.url) && !isSeparator(c.name));
  const counts = new Map<string, number>();
  for (const c of live) counts.set(c.group, (counts.get(c.group) ?? 0) + 1);
  const kept = live.filter((c) => matchesTags(c.group, tags));
  const groups = [...counts.entries()]
    .map(([name, count]) => ({ name, count, kept: matchesTags(name, tags) }))
    .sort((a, b) => Number(b.kept) - Number(a.kept) || a.name.localeCompare(b.name, 'fr'));
  return { kept, total: channels.length, live: live.length, groups };
}

export interface RawMovie extends RawChannel {
  year: string;
  rating: string;
  /** Identifiant Xtream (fiche détaillée via get_vod_info) */
  vodId?: number;
  /** Ajout chez le fournisseur (secondes Unix, Xtream) : rangée « Nouveautés » */
  added?: number;
}

/** Date Xtream (« 1712345678 », en secondes) → secondes, si plausible */
export const unixSeconds = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n > 946_684_800 && n < 4_102_444_800 ? Math.floor(n) : undefined;
};

/** Films ou séries gardés : même filtre par groupe que les chaînes, titres décoratifs exclus */
export function filterMovies<T extends { name: string; group: string }>(items: T[], tags: string[]) {
  const all = items.filter((m) => !isSeparator(m.name));
  return { kept: all.filter((m) => matchesTags(m.group, tags)), total: all.length };
}

// --- Séries ---

export interface RawEpisode {
  season: number;
  episode: number;
  title: string;
  url: string;
}

export interface RawSeries {
  name: string;
  group: string;
  logo: string;
  year: string;
  rating: string;
  /** Identifiant Xtream (épisodes lus à la demande via get_series_info) */
  seriesId?: number;
  /** Épisodes connus d'avance (playlist M3U) */
  episodes?: RawEpisode[];
  /** Dernière mise à jour chez le fournisseur (secondes Unix, Xtream) */
  added?: number;
}

export const isSeriesUrl = (url: string) => {
  try {
    return /\/series\//i.test(new URL(url).pathname);
  } catch {
    return /\/series\//i.test(url);
  }
};

/** « Le Bureau S02 E05 », « Le Bureau - S2E5 - Titre » → série, saison, épisode, titre */
export function parseEpisodeName(name: string) {
  const m = name.match(/^(.*?)[\s._\-–|]*S(\d{1,2})[\s._-]*E(\d{1,3})\b[\s._\-–:|]*(.*)$/i);
  if (!m || !m[1].trim()) return null;
  return { show: m[1].trim(), season: Number(m[2]), episode: Number(m[3]), title: m[4].trim() };
}

/** Séries d'une playlist M3U : épisodes regroupés par nom de série */
export function m3uSeries(channels: RawChannel[]): RawSeries[] {
  const shows = new Map<string, RawSeries>();
  for (const c of channels) {
    if (!isSeriesUrl(c.url)) continue;
    const ep = parseEpisodeName(c.name) ?? { show: c.name.trim(), season: 1, episode: 0, title: '' };
    const { title: show, year } = splitYear(ep.show);
    const key = `${c.group}\u0000${show.toLowerCase()}`;
    let s = shows.get(key);
    if (!s) shows.set(key, (s = { name: show, group: c.group, logo: c.logo, year, rating: '', episodes: [] }));
    s.episodes!.push({ season: ep.season, episode: ep.episode, title: ep.title, url: c.url });
  }
  for (const s of shows.values()) s.episodes!.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return [...shows.values()];
}

/** Films d'une playlist M3U (m3u_plus contient souvent tout le catalogue VOD) */
export const m3uMovies = (channels: RawChannel[]): RawMovie[] =>
  channels
    .filter((c) => isMovie(c.url))
    .map((c) => {
      const { title, year } = splitYear(c.name);
      return { ...c, name: title, year, rating: '' };
    });

// --- Xtream Codes ---

export interface XtreamAccess {
  server: string;
  username: string;
  password: string;
}

export function xtreamBase(server: string): string {
  const s = server.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(s) ? s : `http://${s}`;
}

export function xtreamApiUrl(a: XtreamAccess, action: string): string {
  const u = new URL(`${xtreamBase(a.server)}/player_api.php`);
  u.searchParams.set('username', a.username);
  u.searchParams.set('password', a.password);
  if (action) u.searchParams.set('action', action);
  return u.toString();
}

/** Flux HLS (.m3u8) : le seul format lu nativement par le navigateur via hls.js */
export function xtreamStreamUrl(a: XtreamAccess, streamId: number | string): string {
  return `${xtreamBase(a.server)}/live/${encodeURIComponent(a.username)}/${encodeURIComponent(a.password)}/${streamId}.m3u8`;
}

interface XtreamCategory {
  category_id: string | number;
  category_name: string;
}
interface XtreamStream {
  stream_id: number;
  name: string;
  stream_icon?: string;
  category_id: string | number | null;
}

/** Chaînes en direct d'un compte Xtream (films et séries ne sont jamais demandés) */
export function xtreamChannels(a: XtreamAccess, categories: XtreamCategory[], streams: XtreamStream[]): RawChannel[] {
  const names = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return streams.map((s) => ({
    name: s.name?.trim() || `Chaîne ${s.stream_id}`,
    group: names.get(String(s.category_id)) ?? '',
    logo: s.stream_icon || '',
    url: xtreamStreamUrl(a, s.stream_id),
  }));
}

interface XtreamVod {
  stream_id: number;
  name: string;
  stream_icon?: string;
  category_id: string | number | null;
  container_extension?: string;
  rating?: string | number;
  year?: string | number;
  added?: string | number;
}

export function xtreamMovieUrl(a: XtreamAccess, id: number | string, ext = 'mp4'): string {
  const e = /^[a-z0-9]{2,5}$/i.test(ext) ? ext : 'mp4';
  return `${xtreamBase(a.server)}/movie/${encodeURIComponent(a.username)}/${encodeURIComponent(a.password)}/${id}.${e}`;
}

export function xtreamMovies(a: XtreamAccess, categories: XtreamCategory[], vods: XtreamVod[]): RawMovie[] {
  const names = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return vods.map((v) => {
    const { title, year } = splitYear(v.name?.trim() || `Film ${v.stream_id}`);
    const rating = Number(v.rating);
    return {
      name: title,
      year: String(v.year ?? '').match(/\d{4}/)?.[0] ?? year,
      rating: rating > 0 ? rating.toFixed(1).replace('.0', '') : '',
      group: names.get(String(v.category_id)) ?? '',
      logo: v.stream_icon || '',
      url: xtreamMovieUrl(a, v.stream_id, v.container_extension),
      vodId: v.stream_id,
      added: unixSeconds(v.added),
    };
  });
}

interface XtreamSeriesItem {
  series_id: number;
  name: string;
  cover?: string;
  category_id: string | number | null;
  rating?: string | number;
  releaseDate?: string;
  release_date?: string;
  year?: string | number;
  last_modified?: string | number;
}

export function xtreamSeries(categories: XtreamCategory[], list: XtreamSeriesItem[]): RawSeries[] {
  const names = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return list.map((v) => {
    const { title, year } = splitYear(v.name?.trim() || `Série ${v.series_id}`);
    const rating = Number(v.rating);
    return {
      name: title,
      year: String(v.year ?? v.releaseDate ?? v.release_date ?? '').match(/\d{4}/)?.[0] ?? year,
      rating: rating > 0 ? rating.toFixed(1).replace('.0', '') : '',
      group: names.get(String(v.category_id)) ?? '',
      logo: v.cover || '',
      seriesId: v.series_id,
      added: unixSeconds(v.last_modified),
    };
  });
}

export function xtreamEpisodeUrl(a: XtreamAccess, id: number | string, ext = 'mp4'): string {
  const e = /^[a-z0-9]{2,5}$/i.test(ext) ? ext : 'mp4';
  return `${xtreamBase(a.server)}/series/${encodeURIComponent(a.username)}/${encodeURIComponent(a.password)}/${encodeURIComponent(String(id))}.${e}`;
}

// --- HLS ---

/** Réécrit les URI d'une playlist HLS (segments, sous-playlists, clés) avec `rewrite(urlAbsolue)` */
export function rewriteHls(text: string, baseUrl: string, rewrite: (absolute: string) => string): string {
  const abs = (uri: string) => {
    try {
      return rewrite(new URL(uri, baseUrl).toString());
    } catch {
      return uri;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => `URI="${abs(uri)}"`);
      return abs(t);
    })
    .join('\n');
}

export const isHlsPlaylist = (contentType: string | null, url: string, head: string) =>
  /mpegurl/i.test(contentType ?? '') || /\.m3u8?(\?|$)/i.test(url) || head.startsWith('#EXTM3U');
