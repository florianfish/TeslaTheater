// Lecture directe (option direct_play) : le navigateur tente l'adresse du fournisseur, puis le relais en cas d'échec.
// Les hôtes qui échouent sont retenus pour la session de l'onglet : pas de nouvel essai à chaque zapping.

const KEY = 'tiptv:direct-fail';
/** Délai sans image avant d'abandonner la lecture directe */
export const DIRECT_TIMEOUT_MS = 8000;

const failed = (): string[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

/**
 * Adresse directe à tenter, ou null (option désactivée, hôte déjà en échec).
 * Page en HTTPS et fournisseur en http : la même adresse en https (le navigateur bloque le contenu mixte).
 */
export function directCandidate(direct: string | undefined): string | null {
  if (!direct) return null;
  let url = direct;
  if (window.location.protocol === 'https:' && url.startsWith('http://')) url = `https://${url.slice(7)}`;
  return failed().includes(hostOf(url)) ? null : url;
}

export function markDirectFailed(url: string) {
  const host = hostOf(url);
  if (host && !failed().includes(host)) sessionStorage.setItem(KEY, JSON.stringify([...failed(), host]));
}

export type Via = 'direct' | 'relay';
export const viaLabel = (via: Via) => (via === 'direct' ? 'Directe' : 'Via le serveur');
