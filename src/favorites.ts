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
