// Films en cours : position de lecture propre à chaque appareil (stockage local du navigateur)
export interface ResumeEntry {
  id: string;
  name: string;
  poster: string;
  /** Position et durée, en secondes */
  t: number;
  d: number;
  at: number;
  /** Page à rouvrir (épisode : #/serie/…/…) ; film : sa fiche */
  href?: string;
  /** Épisode : id de la série, et « S1 · E2 — Titre » */
  series?: string;
  label?: string;
}

const KEY = 'tiptv:resume';
const MAX = 20;

function readAll(): ResumeEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.id === 'string' && typeof e.t === 'number') : [];
  } catch {
    return [];
  }
}

export const getResume = (): ResumeEntry[] => readAll().sort((a, b) => b.at - a.at);
export const resumeOf = (id: string) => readAll().find((e) => e.id === id);

/** Enregistre la position ; un film presque fini (ou à peine commencé) est retiré de la liste */
export function saveResume(entry: Omit<ResumeEntry, 'at'>) {
  const others = readAll().filter((e) => e.id !== entry.id);
  const done = entry.d > 0 && entry.t > entry.d * 0.95;
  const next = done || entry.t < 30 ? others : [{ ...entry, at: Date.now() }, ...others];
  localStorage.setItem(KEY, JSON.stringify(next.slice(0, MAX)));
}

export const clearResume = (id: string) => localStorage.setItem(KEY, JSON.stringify(readAll().filter((e) => e.id !== id)));
