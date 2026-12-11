// Appels relatifs (« api/… ») : l'application fonctionne aussi sous le préfixe de l'Ingress Home Assistant

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Session perdue (appareil révoqué, PIN expiré) : l'application revérifie l'état */
export const SESSION_EVENT = 'tiptv:session';

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    credentials: 'same-origin',
    headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    /* réponse vide */
  }
  if (!res.ok) {
    if ((res.status === 401 || res.status === 423) && !path.startsWith('api/admin') && !path.startsWith('api/unlock')) {
      window.dispatchEvent(new Event(SESSION_EVENT));
    }
    throw new ApiError(String(body.error ?? `Erreur ${res.status}`), res.status, body);
  }
  return body as T;
}

export interface Me {
  role: 'admin' | 'device' | 'none';
  locked: boolean;
  device: DeviceInfo | null;
  pinEnabled: boolean;
  pinLength: number;
  adminLogin: boolean;
  version: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeen: string;
  expiresAt: string;
  current: boolean;
}

export interface SourceInfo {
  id: string;
  name: string;
  type: 'm3u' | 'xtream';
  host: string;
  tags: string[];
  active: boolean;
  channelCount: number;
  totalCount: number;
  updatedAt: string | null;
  error: string | null;
  movies: boolean;
  movieCount: number;
  series: boolean;
  seriesCount: number;
}

export interface MovieSummary {
  id: string;
  name: string;
  group: string;
  poster: string;
  year: string;
  rating: string;
  /** Films : nombre de versions (4K, VOSTFR…) regroupées sous cette affiche */
  versions?: number;
}

export interface MovieVersion {
  id: string;
  name: string;
  group: string;
  /** « 4K · VOSTFR », vide si le nom n'indique rien */
  label: string;
}

export interface MovieDetail extends Omit<MovieSummary, 'versions'> {
  /** Toutes les versions du film (vide s'il n'y en a qu'une) */
  versions?: MovieVersion[];
  plot?: string;
  genre?: string;
  duration?: string;
  director?: string;
  cast?: string;
  backdrop?: string;
}

export interface EpisodeInfo {
  id: string;
  episode: number;
  title: string;
  duration: string;
  plot: string;
}

export interface SeriesDetail extends MovieSummary {
  plot: string;
  genre: string;
  backdrop: string;
  seasons: { season: number; episodes: EpisodeInfo[] }[];
}

/** Page de catalogue (films ou séries) */
export interface CatalogPage {
  source: SourceInfo | null;
  groups: { name: string; count: number }[];
  /** Dates d'ajout connues (Xtream) : catégorie « Nouveautés » possible */
  hasRecent?: boolean;
  total: number;
  movies?: MovieSummary[];
  series?: MovieSummary[];
}

/** « S1 · E2 — Titre » */
export const episodeLabel = (season: number, e: { episode: number; title: string }) =>
  `S${season} · E${e.episode || '?'}${e.title ? ` — ${e.title}` : ''}`;

export interface ChannelInfo {
  id: string;
  name: string;
  group: string;
  logo: string;
}

export interface PreviewResult {
  total: number;
  live: number;
  kept: number;
  sample: string[];
  groups: { name: string; count: number; kept: boolean }[];
  movies: { kept: number; total: number; error?: string } | null;
  series: { kept: number; total: number; error?: string } | null;
}

/** 5025 s → « 1:23:45 » */
export function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export const fmtCount = (n: number) => n.toLocaleString('fr-FR');

export function relative(iso: string | null): string {
  if (!iso) return 'jamais';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} jours`;
}

export const daysUntil = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

/** Nom affiché sans le préfixe répété du fournisseur (« VIP: FRANCE 2 » → « FRANCE 2 », « PRIME: CNN » → « CNN ») */
export function channelName(name: string): string {
  const m = name.match(/^\s*[A-Z0-9+]{2,8}\s*[:|]\s*(.+)$/);
  return m && /\p{L}|\d/u.test(m[1]) ? m[1].trim() : name.trim();
}

/** Initiales d'une chaîne quand le logo manque (« Info Continu » → « IC ») */
export function initials(name: string): string {
  const clean = channelName(name.normalize('NFKC'))
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^(VIP|FR|FRANCE|HD|FHD|UHD|4K)\s*[:|\-]\s*/i, '');
  const words = clean.split(/[\s|:._-]+/).filter((w) => w && !/^(RAW|HD|FHD|UHD|4K|SD)$/i.test(w));
  return (words.length > 1 ? words.slice(0, 3).map((w) => w[0]) : [(words[0] ?? clean).slice(0, 2)]).join('').toUpperCase();
}

const PALETTE = ['#3E6AE1', '#E8590C', '#12B886', '#7048E8', '#C2255C', '#1098AD', '#F08C00', '#495057'];
export const colorFor = (s: string) => PALETTE[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
