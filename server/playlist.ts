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
