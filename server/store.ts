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
const moviesFile = (sourceId: string) => path.join(DATA_DIR, 'movies', `${sourceId}.json`);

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
}

// Catalogue de films : souvent plusieurs milliers d'entrées, gardé en mémoire après la première lecture
const moviesCache = new Map<string, Movie[]>();

export function getMovies(sourceId: string): Movie[] {
  const cached = moviesCache.get(sourceId);
  if (cached) return cached;
  let movies: Movie[] = [];
  try {
    movies = JSON.parse(fs.readFileSync(moviesFile(sourceId), 'utf-8'));
  } catch {
    /* pas de films */
  }
  moviesCache.set(sourceId, movies);
  return movies;
}

export function setMovies(sourceId: string, movies: Movie[]) {
  writeJson(moviesFile(sourceId), movies);
  moviesCache.set(sourceId, movies);
}

export function deleteMovies(sourceId: string) {
  fs.rmSync(moviesFile(sourceId), { force: true });
  moviesCache.delete(sourceId);
}

// Jumelages en cours : en mémoire seulement (5 minutes de validité)
export const pairings = new Map<string, Pairing>();

/** Pour les tests : oublie le cache (nouveau DATA_DIR) */
export function resetCache() {
  cache = undefined;
  pairings.clear();
  moviesCache.clear();
}
