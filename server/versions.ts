// Versions d'un même film chez le fournisseur (« Dune 4K », « Dune VOSTFR », « FR - Dune (2021) HDR ») :
// regroupées sous une seule affiche ; la fiche propose de choisir la version.

/** Indications de version, retirées du titre et gardées pour le libellé (dans cet ordre) */
const TAGS: [RegExp, string][] = [
  [/^(4k|uhd|2160p)$/, '4K'],
  [/^(fhd|1080p?)$/, '1080p'],
  [/^(hd|720p?)$/, 'HD'],
  [/^sd$/, 'SD'],
  [/^(hdr|hdr10|hdr10\+)$/, 'HDR'],
  [/^(dv|dolby ?vision)$/, 'Dolby Vision'],
  [/^3d$/, '3D'],
  [/^(vostfr|vost|subfrench)$/, 'VOSTFR'],
  [/^(vff|truefrench)$/, 'VFF'],
  [/^vfq$/, 'VFQ'],
  [/^(vf|vfi|french)$/, 'VF'],
  [/^vo$/, 'VO'],
  [/^multi$/, 'MULTI'],
  [/^(hevc|x265|h265)$/, 'HEVC'],
  [/^(x264|h264|avc)$/, ''],
  [/^(10bit|remux|bluray|bdrip|web|webrip|webdl|imax)$/, ''],
];

function tokens(name: string): string[] {
  return name
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // Préfixe de pays du fournisseur (« FR - », « FR| »)
    .replace(/^\s*[a-z]{2,4}\s*[|:-]\s+/, '')
    .replace(/web-dl/g, 'webdl')
    .replace(/hdr10\+/g, 'hdr10')
    .replace(/dolby vision/g, 'dv')
    .split(/[^a-z0-9+]+/)
    .filter(Boolean);
}

const tagOf = (t: string) => TAGS.find(([re]) => re.test(t));

/** Titre sans accents, préfixe ni indication de version ; même clé = même film */
export const versionKey = (name: string, year = '') => {
  const words = tokens(name).filter((t) => !tagOf(t));
  return words.length ? `${words.join(' ')}|${year}` : '';
};

/** « 4K · HDR · VOSTFR », d'après le nom, sinon la catégorie */
export function versionLabel(name: string, group: string): string {
  const found = (text: string) => {
    const labels = tokens(text).map((t) => tagOf(t)?.[1]).filter((l): l is string => Boolean(l));
    return [...new Set(labels)].sort((a, b) => TAGS.findIndex(([, l]) => l === a) - TAGS.findIndex(([, l]) => l === b));
  };
  const own = found(name);
  return (own.length ? own : found(group)).join(' · ');
}

interface Versioned {
  id: string;
  name: string;
  year: string;
}

interface VersionIndex {
  /** Clé → identifiants des films de cette clé, dans l'ordre du catalogue */
  groups: Map<string, string[]>;
  /** Identifiant → clé */
  keyOf: Map<string, string>;
}

// Regroupements calculés une fois par catalogue chargé (le tableau change à chaque actualisation)
const cache = new WeakMap<object, VersionIndex>();

export function versionIndex(all: Versioned[]): VersionIndex {
  let index = cache.get(all);
  if (!index) {
    index = { groups: new Map(), keyOf: new Map() };
    for (const m of all) {
      const key = versionKey(m.name, m.year) || `#${m.id}`;
      index.keyOf.set(m.id, key);
      const list = index.groups.get(key);
      if (list) list.push(m.id);
      else index.groups.set(key, [m.id]);
    }
    cache.set(all, index);
  }
  return index;
}

export const versionGroups = (all: Versioned[]) => versionIndex(all).groups;
