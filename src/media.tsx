import { useEffect, useState } from 'react';
import { Captions, Film, TriangleAlert, Volume2 } from 'lucide-react';
import { api } from './api';

/** Détail son / vidéo d'un film ou d'un épisode (/media) */
export interface MediaView {
  known: boolean;
  video?: { codec: string; width?: number; height?: number };
  audio?: { codec: string; channels?: number; language?: string; title?: string }[];
  /** Sous-titres en texte (index : 0:s:N côté serveur) */
  subtitles?: { index: number; codec: string; language?: string; title?: string; forced?: boolean }[];
  duration?: number;
  videoOk?: boolean;
  audioOk?: boolean;
  /** Son illisible par le navigateur, converti par le serveur à la lecture */
  convert: boolean;
  /** Conversion possible (ffmpeg présent sur le serveur) */
  canConvert: boolean;
}

const VIDEO: Record<string, string> = { h264: 'H.264', hevc: 'HEVC (H.265)', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2' };
const AUDIO: Record<string, string> = {
  aac: 'AAC',
  mp3: 'MP3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  ac3: 'Dolby Digital (AC3)',
  eac3: 'Dolby Digital Plus (E-AC3)',
  dts: 'DTS',
  truehd: 'Dolby TrueHD',
};
const LANG: Record<string, string> = {
  fre: 'français', fra: 'français', fr: 'français',
  eng: 'anglais', en: 'anglais',
  spa: 'espagnol', es: 'espagnol',
  ger: 'allemand', deu: 'allemand', de: 'allemand',
  ita: 'italien', it: 'italien',
  ara: 'arabe', ar: 'arabe',
  por: 'portugais', pt: 'portugais',
};
const CHANNELS: Record<number, string> = { 1: 'mono', 2: 'stéréo', 6: '5.1', 7: '6.1', 8: '7.1' };

export function resolution(height?: number, width?: number) {
  if (!height) return '';
  if (height >= 1800 || (width ?? 0) >= 3200) return '4K';
  if (height >= 1000 || (width ?? 0) >= 1900) return '1080p';
  if (height >= 700 || (width ?? 0) >= 1200) return '720p';
  return `${height}p`;
}

export const videoLabel = (v: NonNullable<MediaView['video']>) => [resolution(v.height, v.width), VIDEO[v.codec] ?? v.codec.toUpperCase()].filter(Boolean).join(' · ');

export const langLabel = (l?: string) => (l ? (LANG[l.toLowerCase()] ?? l.toUpperCase()) : '');

export const audioLabel = (a: NonNullable<MediaView['audio']>[number]) =>
  [AUDIO[a.codec] ?? a.codec.toUpperCase(), a.channels && (CHANNELS[a.channels] ?? `${a.channels} canaux`), langLabel(a.language), a.title && `« ${a.title} »`]
    .filter(Boolean)
    .join(' · ');

/** Libellé court d'une piste dans le menu du lecteur (« Français · VFF · 5.1 ») */
export const trackLabel = (a: { language?: string; title?: string; channels?: number; codec?: string }, i: number) => {
  const l = langLabel(a.language);
  const parts = [l ? l[0].toUpperCase() + l.slice(1) : `Piste ${i + 1}`, a.title && a.title !== l ? a.title : '', a.channels && (CHANNELS[a.channels] ?? `${a.channels} canaux`)];
  return parts.filter(Boolean).join(' · ');
};

// Une analyse à la fois : beaucoup de fournisseurs limitent le nombre de connexions simultanées
let queue: Promise<unknown> = Promise.resolve();
const queued = <T,>(path: string): Promise<T> => {
  const run = queue.then(() => api<T>(path));
  queue = run.catch(() => {});
  return run;
};

/** Lit /media (l'analyse du fichier peut prendre quelques secondes) */
export function useMedia(path: string | null) {
  const [media, setMedia] = useState<MediaView | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setMedia(null);
    if (!path) return;
    let cancelled = false;
    setLoading(true);
    queued<MediaView>(path)
      .then((m) => !cancelled && setMedia(m))
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [path]);
  return { media, loading };
}

/** Résumé d'une ligne (« 4K · HEVC · français, anglais · sous-titres ») pour la liste des versions */
export function mediaSummary(m: MediaView | null): string {
  if (!m?.known) return '';
  const langs = [...new Set((m.audio ?? []).map((a) => langLabel(a.language)).filter(Boolean))];
  return [m.video && videoLabel(m.video), langs.join(', '), m.subtitles?.length && 'sous-titres'].filter(Boolean).join(' · ');
}

/** Lignes « Vidéo » et « Son » d'une fiche */
export function MediaFacts({ media, loading, title }: { media: MediaView | null; loading: boolean; title?: string }) {
  if (loading) return <p className="m-0 text-base text-muted">Analyse du fichier…</p>;
  if (!media?.known || (!media.video && !media.audio?.length)) return null;
  const warn = 'inline-flex items-center gap-1.5 rounded-full bg-[#5C3A0A] px-3 py-1 text-[14px] font-semibold text-[#FFD8A8]';
  const note = 'inline-flex items-center gap-1.5 rounded-full bg-line px-3 py-1 text-[14px] font-semibold text-soft';
  return (
    <div className="flex flex-col gap-2 text-base text-soft" aria-label={title ?? 'Son et vidéo'}>
      {title && <span className="text-[14px] font-semibold tracking-wide text-muted uppercase">{title}</span>}
      {media.video && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Film size={20} className="shrink-0 text-muted" aria-hidden="true" />
          <span>
            <span className="sr-only">Vidéo : </span>
            {videoLabel(media.video)}
          </span>
          {media.videoOk === false && (
            <span className={warn}>
              <TriangleAlert size={16} aria-hidden="true" /> Image peut-être illisible par le navigateur
            </span>
          )}
        </p>
      )}
      {media.audio && media.audio.length > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Volume2 size={20} className="shrink-0 text-muted" aria-hidden="true" />
          <span>
            <span className="sr-only">Son : </span>
            {media.audio.map(audioLabel).join(' / ')}
          </span>
          {media.convert ? (
            <span className={note}>Son converti en AAC stéréo à la lecture</span>
          ) : (
            media.audioOk === false && (
              <span className={warn}>
                <TriangleAlert size={16} aria-hidden="true" /> Son non lu par le navigateur
              </span>
            )
          )}
        </p>
      )}
      {media.subtitles && media.subtitles.length > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Captions size={20} className="shrink-0 text-muted" aria-hidden="true" />
          <span>
            <span className="sr-only">Sous-titres : </span>
            {media.subtitles.map((t, i) => [langLabel(t.language) || `piste ${i + 1}`, t.title && `« ${t.title} »`, t.forced && 'forcés'].filter(Boolean).join(' ')).join(' / ')}
          </span>
          {media.canConvert && <span className={note}>Sous-titres disponibles dans le lecteur</span>}
        </p>
      )}
    </div>
  );
}
