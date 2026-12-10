import { decrypt, encrypt, randomId } from './crypto';
import {
  filterChannels,
  normalizeTags,
  parseM3u,
  xtreamApiUrl,
  xtreamBase,
  xtreamChannels,
  type FilterResult,
  type RawChannel,
  type XtreamAccess,
} from './playlist';
import { deleteChannels, load, save, setChannels, type Channel, type Source, type SourceType } from './store';

export interface SourceInput {
  name?: string;
  type: SourceType;
  url?: string;
  server?: string;
  username?: string;
  password?: string;
  tags?: string[];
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
}

export async function preview(input: SourceInput): Promise<Preview> {
  const access = accessFromInput(input);
  const result = filterChannels(await fetchRaw(input.type, access), normalizeTags(input.tags ?? []));
  return { ...result, kept: result.kept.length, sample: result.kept.slice(0, 12).map((c) => c.name) };
}

const toChannels = (sourceId: string, raw: RawChannel[]): Channel[] =>
  raw.map((c, i) => ({
    id: `${sourceId}-${i}`,
    name: c.name,
    group: c.group,
    logo: c.logo,
    url: encrypt(c.url),
  }));

export const accessOf = (source: Source): Access => JSON.parse(decrypt(source.secret) ?? '{}');

/** Relit la source chez le fournisseur et remplace ses chaînes */
export async function refresh(source: Source): Promise<Source> {
  try {
    const result = filterChannels(await fetchRaw(source.type, accessOf(source)), source.tags);
    setChannels(source.id, toChannels(source.id, result.kept));
    Object.assign(source, {
      channelCount: result.kept.length,
      totalCount: result.total,
      updatedAt: new Date().toISOString(),
      error: null,
    });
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
  };
  // Les chaînes sont lues avant l'enregistrement : une source qui ne répond pas n'est pas ajoutée
  const result = filterChannels(await fetchRaw(source.type, access), source.tags);
  setChannels(source.id, toChannels(source.id, result.kept));
  Object.assign(source, { channelCount: result.kept.length, totalCount: result.total, updatedAt: new Date().toISOString() });
  db.sources.push(source);
  save();
  return source;
}

export function updateTags(source: Source, tags: string[]) {
  source.tags = normalizeTags(tags);
  save();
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
  updatedAt: s.updatedAt,
  error: s.error,
});

export async function refreshAll() {
  for (const source of load().sources) await refresh(source);
}
