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
