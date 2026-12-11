// Lecture au fil de l'eau d'un WebVTT envoyé par morceaux (sous-titres convertis par le serveur)

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** « 01:02:03.456 » ou « 02:03.456 » → secondes */
export function vttTime(s: string): number {
  const parts = s.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/**
 * Découpe le texte reçu en sous-titres complets (blocs terminés par une ligne vide) ;
 * rest : début d'un bloc pas encore terminé, à garder pour le prochain morceau
 */
export function parseVttChunk(text: string): { cues: Cue[]; rest: string } {
  const normalized = text.replace(/\r\n?/g, '\n');
  const end = normalized.lastIndexOf('\n\n');
  if (end < 0) return { cues: [], rest: normalized };
  const cues: Cue[] = [];
  for (const block of normalized.slice(0, end).split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = vttTime(a);
    const stop = vttTime(b.trim().split(/\s+/)[0]);
    const body = lines.slice(i + 1).join('\n');
    if (Number.isFinite(start) && Number.isFinite(stop) && body) cues.push({ start, end: stop, text: body });
  }
  return { cues, rest: normalized.slice(end + 2) };
}
