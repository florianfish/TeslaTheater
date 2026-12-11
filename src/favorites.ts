// Favoris et dernières chaînes regardées : propres à chaque appareil (stockage local du navigateur)
const read = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const write = (key: string, v: string[]) => localStorage.setItem(key, JSON.stringify(v));

export const getFavorites = () => read('tiptv:favorites');
export const toggleFavorite = (id: string) => {
  const favs = getFavorites();
  write('tiptv:favorites', favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id]);
};
export const getRecent = () => read('tiptv:recent');
export const pushRecent = (id: string) => write('tiptv:recent', [id, ...getRecent().filter((r) => r !== id)].slice(0, 6));

// Films et séries favoris : on garde titre et affiche pour les afficher sans relire le catalogue
export type FavKind = 'movie' | 'series';
export interface FavItem {
  id: string;
  name: string;
  poster: string;
  year?: string;
}

const itemsKey = (kind: FavKind) => `tiptv:fav-${kind}`;

export function getFavItems(kind: FavKind): FavItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(itemsKey(kind)) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string') : [];
  } catch {
    return [];
  }
}

export const isFavItem = (kind: FavKind, id: string) => getFavItems(kind).some((f) => f.id === id);

/** Ajoute ou retire ; renvoie le nouvel état */
export function toggleFavItem(kind: FavKind, item: FavItem): boolean {
  const items = getFavItems(kind);
  const on = !items.some((f) => f.id === item.id);
  const next = on ? [{ id: item.id, name: item.name, poster: item.poster, year: item.year }, ...items] : items.filter((f) => f.id !== item.id);
  localStorage.setItem(itemsKey(kind), JSON.stringify(next.slice(0, 200)));
  return on;
}

// Page à rouvrir avec « Retour » depuis le lecteur de chaînes (Favoris ou Live TV)
export const setBackTarget = (hash: string) => sessionStorage.setItem('tiptv:back', hash);
export const backTarget = () => sessionStorage.getItem('tiptv:back') || '#/tv';
