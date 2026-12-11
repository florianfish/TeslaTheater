import { channelName } from './api';

// Qualité d'une chaîne, d'après son nom puis son groupe : RAW (flux de secours), 4K, sinon HD (qualité normale)
export type Quality = 'hd' | '4k' | 'raw';

export const QUALITIES: { id: Quality; label: string; hint: string }[] = [
  { id: 'hd', label: 'HD', hint: 'Qualité normale' },
  { id: '4k', label: '4K', hint: 'Connexion rapide (fibre)' },
  { id: 'raw', label: 'RAW', hint: 'Flux de secours' },
];

const tagOf = (text: string): Quality | null => {
  const t = text.normalize('NFKC').toUpperCase();
  if (/(^|[^A-Z0-9])RAW([^A-Z0-9]|$)/.test(t)) return 'raw';
  if (/(^|[^A-Z0-9])(HD|FHD|SD|720P?|1080P?)([^A-Z0-9]|$)/.test(t)) return 'hd';
  if (/(^|[^A-Z0-9])(4K|UHD|2160P?)([^A-Z0-9]|$)/.test(t)) return '4k';
  return null;
};

/** Le nom de la chaîne prime (« TF1 4K » dans un groupe « HD/4K ») ; sans indication : HD */
export const qualityOf = (name: string, group: string): Quality => tagOf(name) ?? tagOf(group) ?? 'hd';

const KEY = 'tiptv:quality';

/** Qualités affichées sur cet appareil : HD seule par défaut */
export function getQualities(): Quality[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '["hd"]');
    const ok = Array.isArray(v) ? v.filter((q): q is Quality => q === 'hd' || q === '4k' || q === 'raw') : [];
    return ok.length ? ok : ['hd'];
  } catch {
    return ['hd'];
  }
}

export const setQualities = (q: Quality[]) => localStorage.setItem(KEY, JSON.stringify(q));

// --- Secours : autres versions d'une même chaîne (« TF1 HD », « TF1 4K », « VIP: TF1 ᴿᴬᵂ ») ---

const QUALITY_TOKENS = /(^| )(raw|hd|fhd|uhd|sd|4k|8k|hevc|h ?26[45]|x26[45]|\d{3,4}p|\d{2,3} ?fps|backup|secours)(?= |$)/g;

/** Nom de la chaîne sans préfixe, accents ni indication de qualité : identique pour toutes ses versions */
export function channelKey(name: string): string {
  let key = channelName(name.normalize('NFKC'))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();
  // Deux passes : les indications peuvent se suivre (« HD HEVC »)
  for (let i = 0; i < 2; i++) key = key.replace(QUALITY_TOKENS, '$1').replace(/\s+/g, ' ').trim();
  return key;
}

const ORDER: Record<Quality, Quality[]> = { hd: ['hd', '4k', 'raw'], '4k': ['4k', 'hd', 'raw'], raw: ['raw', 'hd', '4k'] };

/**
 * Autres versions de la chaîne, toutes catégories confondues : même qualité d'abord, puis la plus
 * proche (HD → 4K → RAW ; 4K → HD → RAW)
 */
export function alternatives<T extends { id: string; name: string; group: string }>(channel: T, all: T[]): T[] {
  const key = channelKey(channel.name);
  if (!key) return [];
  const order = ORDER[qualityOf(channel.name, channel.group)];
  return all
    .filter((c) => c.id !== channel.id && channelKey(c.name) === key)
    .sort((a, b) => order.indexOf(qualityOf(a.name, a.group)) - order.indexOf(qualityOf(b.name, b.group)));
}
