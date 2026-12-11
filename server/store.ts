import fs from 'fs';
import path from 'path';
import { DATA_DIR } from './config';

export type SourceType = 'm3u' | 'xtream';

export interface Source {
  id: string;
  name: string;
  type: SourceType;
  /** Accès chiffrés (JSON { url } ou { server, username, password }) */
  secret: string;
  /** Hôte affiché, sans identifiants */
  host: string;
  /** Groupes gardés : ceux qui commencent par l'un de ces préfixes (vide = tout garder) */
  tags: string[];
  active: boolean;
  channelCount: number;
  totalCount: number;
  updatedAt: string | null;
  error: string | null;
  /** Films (VOD) importés aussi */
  movies?: boolean;
  movieCount?: number;
  /** Séries importées aussi */
  series?: boolean;
  seriesCount?: number;
}

export interface Channel {
  id: string;
  name: string;
  group: string;
  logo: string;
  /** URL du flux, chiffrée */
  url: string;
}

export interface Movie {
  id: string;
  name: string;
  group: string;
  poster: string;
  year: string;
  rating: string;
  /** URL du fichier, chiffrée */
  url: string;
  vodId?: number;
  /** Ajout chez le fournisseur (secondes Unix, Xtream) */
  added?: number;
}

export interface Episode {
  season: number;
  episode: number;
  title: string;
  /** URL chiffrée */
  url: string;
}

export interface Series {
  id: string;
  name: string;
  group: string;
  poster: string;
  year: string;
  rating: string;
  seriesId?: number;
  episodes?: Episode[];
  /** Dernière mise à jour chez le fournisseur (secondes Unix, Xtream) */
  added?: number;
}

export interface Device {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: string;
  lastSeen: string;
  expiresAt: string;
  pinFailures: number;
}

export interface AdminSession {
  tokenHash: string;
  expiresAt: string;
}

export interface Pairing {
  id: string;
  code: string;
  name: string;
  expiresAt: string;
  /** Rempli à l'approbation : jeton de l'appareil, remis une seule fois à la voiture */
  deviceToken?: string;
}

interface StoreData {
  version: 1;
  sources: Source[];
  devices: Device[];
  admins: AdminSession[];
}

const empty = (): StoreData => ({ version: 1, sources: [], devices: [], admins: [] });

const storeFile = () => path.join(DATA_DIR, 'store.json');
const channelsFile = (sourceId: string) => path.join(DATA_DIR, 'channels', `${sourceId}.json`);

// Écriture atomique : fichier temporaire puis renommage
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

let cache: StoreData | undefined;
let cacheFile: string | undefined;

export function load(): StoreData {
  if (cache && cacheFile === storeFile()) return cache;
  try {
    cache = { ...empty(), ...JSON.parse(fs.readFileSync(storeFile(), 'utf-8')) };
  } catch {
    cache = empty();
  }
  cacheFile = storeFile();
  return cache!;
}

export function save() {
  writeJson(storeFile(), load());
}

export function getChannels(sourceId: string): Channel[] {
  try {
    return JSON.parse(fs.readFileSync(channelsFile(sourceId), 'utf-8'));
  } catch {
    return [];
  }
}

export function setChannels(sourceId: string, channels: Channel[]) {
  writeJson(channelsFile(sourceId), channels);
}

export function deleteChannels(sourceId: string) {
  fs.rmSync(channelsFile(sourceId), { force: true });
  deleteMovies(sourceId);
  deleteSeries(sourceId);
}

// Catalogues (films, séries) : souvent plusieurs milliers d'entrées, gardés en mémoire après la première lecture
const catalogCaches: Map<string, unknown[]>[] = [];

function catalog<T>(dir: string) {
  const cache = new Map<string, T[]>();
  catalogCaches.push(cache as Map<string, unknown[]>);
  const file = (sourceId: string) => path.join(DATA_DIR, dir, `${sourceId}.json`);
  return {
    get(sourceId: string): T[] {
      const cached = cache.get(sourceId);
      if (cached) return cached;
      let items: T[] = [];
      try {
        items = JSON.parse(fs.readFileSync(file(sourceId), 'utf-8'));
      } catch {
        /* catalogue vide */
      }
      cache.set(sourceId, items);
      return items;
    },
    set(sourceId: string, items: T[]) {
      writeJson(file(sourceId), items);
      cache.set(sourceId, items);
    },
    remove(sourceId: string) {
      fs.rmSync(file(sourceId), { force: true });
      cache.delete(sourceId);
    },
  };
}

const movies = catalog<Movie>('movies');
const series = catalog<Series>('series');
export const getMovies = movies.get;
export const setMovies = movies.set;
export const deleteMovies = movies.remove;
export const getSeries = series.get;
export const setSeries = series.set;
export const deleteSeries = series.remove;

// Jumelages en cours : en mémoire seulement (5 minutes de validité)
export const pairings = new Map<string, Pairing>();

/** Pour les tests : oublie le cache (nouveau DATA_DIR) */
export function resetCache() {
  cache = undefined;
  pairings.clear();
  for (const c of catalogCaches) c.clear();
}
