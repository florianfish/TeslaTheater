import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ChevronLeft, Maximize, Pause, Play, RotateCcw, RotateCw, VolumeX } from 'lucide-react';
import { api, fmtTime, type MovieDetail } from '../api';
import { saveResume } from '../resume';

interface PlayInfo {
  url: string;
  kind: 'file' | 'hls' | 'mpegts';
}

export interface VodMeta {
  name: string;
  poster: string;
  /** Ligne sous le titre (« S1 · E2 — Titre ») */
  subtitle?: string;
  /** Lien de la page à rouvrir depuis « Reprendre » */
  href?: string;
  /** Série de l'épisode (rangée « Reprendre » des séries) */
  series?: string;
}

/** Film : fiche lue pour le titre et l'affiche */
export default function MoviePlayer({ id, start }: { id: string; start: number }) {
  const [meta, setMeta] = useState<VodMeta | null>(null);
  useEffect(() => {
    api<MovieDetail>(`api/movies/${encodeURIComponent(id)}`)
      .then((m) => setMeta({ name: m.name, poster: m.poster, href: `#/film/${encodeURIComponent(id)}` }))
      .catch(() => {});
  }, [id]);
  return <VodPlayer resumeId={id} playApi={`api/movies/${encodeURIComponent(id)}/play`} back={`#/film/${encodeURIComponent(id)}`} meta={meta} start={start} />;
}

/** Lecteur de fichiers (films, épisodes) : barre de position, sauts, reprise */
export function VodPlayer({
  resumeId,
  playApi,
  back,
  meta,
  start,
  next,
}: {
  resumeId: string;
  playApi: string;
  back: string;
  meta: VodMeta | null;
  start: number;
  /** Épisode suivant, lancé à la fin */
  next?: string;
}) {
  const id = resumeId;
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [overlay, setOverlay] = useState(true);
  const [noSound, setNoSound] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const movieRef = useRef<VodMeta | null>(meta);
  movieRef.current = meta;

  const showOverlay = useCallback(() => {
    setOverlay(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => !videoRef.current?.paused && setOverlay(false), 4000);
  }, []);

  const remember = useCallback(() => {
    const v = videoRef.current;
    const m = movieRef.current;
    if (!v || !m || !v.duration || !Number.isFinite(v.duration)) return;
    saveResume({ id, name: m.name, poster: m.poster, href: m.href, series: m.series, label: m.subtitle, t: v.currentTime, d: v.duration });
  }, [id]);

  useEffect(() => {
    const video = videoRef.current!;
    let stop = () => {};
    let cancelled = false;
    api<PlayInfo>(playApi)
      .then(async ({ url, kind }) => {
        if (cancelled) return;
        if (kind === 'hls' && Hls.isSupported()) {
          const hls = new Hls({ startPosition: start || -1 });
          hls.on(Hls.Events.ERROR, (_e, d) => d.fatal && setError('Lecture impossible : le serveur ne répond pas.'));
          hls.loadSource(url);
          hls.attachMedia(video);
          stop = () => hls.destroy();
        } else if (kind === 'mpegts') {
          const { default: mpegts } = await import('mpegts.js');
          const player = mpegts.createPlayer({ type: 'mpegts', isLive: false, url: new URL(url, window.location.href).toString() });
          player.attachMediaElement(video);
          player.load();
          stop = () => player.destroy();
        } else {
          // Fichier (mp4, mkv…) lu directement : le navigateur demande des plages, le relais les transmet
          video.src = url;
          stop = () => {
            video.removeAttribute('src');
            video.load();
          };
        }
        video.play().catch(() => setPaused(true));
      })
      .catch((e) => setError(e.message));

    const save = setInterval(remember, 5000);
    window.addEventListener('pagehide', remember);
    return () => {
      cancelled = true;
      remember();
      clearInterval(save);
      window.removeEventListener('pagehide', remember);
      stop();
    };
  }, [id, playApi, start, remember]);

  // Pistes audio AC3 / DTS : la vidéo défile mais le navigateur ne décode pas le son
  useEffect(() => {
    if (paused || waiting || noSound) return;
    const timer = setTimeout(() => {
      const v = videoRef.current as (HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) | null;
      if (v && v.webkitAudioDecodedByteCount === 0 && v.currentTime > 3) setNoSound(true);
    }, 6000);
    return () => clearTimeout(timer);
  }, [paused, waiting, noSound]);

  const video = () => videoRef.current!;
  const seek = (to: number) => {
    const v = video();
    v.currentTime = Math.max(0, Math.min(to, (v.duration || to) - 1));
    setTime(v.currentTime);
    showOverlay();
  };
  const togglePlay = () => {
    const v = video();
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    showOverlay();
  };
  const fullscreen = () => {
    const el = wrapRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
    else el?.webkitRequestFullscreen?.();
  };

  const glass = 'bg-white/12 text-[#F2F3F5] backdrop-blur';
  const round = `flex shrink-0 items-center justify-center rounded-full ${glass}`;

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-black" onPointerDown={showOverlay} onPointerMove={showOverlay}>
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-contain"
        playsInline
        onClick={togglePlay}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration);
          if (start > 0 && e.currentTarget.currentTime < 1) e.currentTarget.currentTime = start;
        }}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPaused(false)}
        onPause={() => {
          setPaused(true);
          setOverlay(true);
          remember();
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => {
          setWaiting(false);
          showOverlay();
        }}
        onCanPlay={() => setWaiting(false)}
        onEnded={() => {
          remember();
          window.location.hash = (next ?? back).slice(1);
        }}
        onError={() =>
          setError('Cette vidéo n’est pas lisible par le navigateur (format non pris en charge, souvent un MKV en HEVC). Essaie une autre version.')
        }
      />

      {(error || (waiting && !paused)) && (
        <p role={error ? 'alert' : 'status'} className="absolute top-1/2 left-1/2 m-0 max-w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-5 py-3 text-center text-base lg:text-lg">
          {error || 'Chargement…'}
        </p>
      )}

      <div className={`transition-opacity duration-300 ${overlay || paused ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="absolute inset-x-0 top-0 flex h-[72px] items-center gap-3 bg-gradient-to-b from-black/80 to-transparent px-3 lg:h-[110px] lg:gap-4 lg:px-7">
          <a href={back} aria-label="Retour" className={`h-12 w-12 lg:h-16 lg:w-16 ${round}`}>
            <ChevronLeft size={28} aria-hidden="true" />
          </a>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-lg font-bold lg:text-2xl">{meta?.name ?? ''}</span>
            {meta?.subtitle && <span className="truncate text-sm text-soft lg:text-base">{meta.subtitle}</span>}
          </span>
          <button type="button" aria-label="Plein écran" onClick={fullscreen} className={`h-12 w-12 lg:h-16 lg:w-16 ${round}`}>
            <Maximize size={26} aria-hidden="true" />
          </button>
        </div>

        {noSound && (
          <p role="status" className="absolute top-20 left-1/2 m-0 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-2xl bg-black/80 px-4 py-2.5 text-[15px] lg:top-32 lg:text-base">
            <VolumeX size={20} className="shrink-0" aria-hidden="true" /> Pas de son ? La piste audio de ce fichier (AC3/DTS) n’est pas lue par le navigateur.
          </p>
        )}

        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/90 to-transparent px-4 pt-10 pb-4 lg:gap-4 lg:px-8 lg:pb-7">
          <div className="flex items-center gap-3 text-[15px] font-semibold tabular-nums lg:text-lg">
            <span className="w-[4.5em] text-right">{fmtTime(time)}</span>
            <input
              type="range"
              aria-label="Position dans le film"
              min={0}
              max={duration || 0}
              step={1}
              value={Math.min(time, duration || 0)}
              onChange={(e) => seek(Number(e.target.value))}
              className="seek h-10 min-w-0 flex-1 cursor-pointer"
              style={{ '--progress': `${duration ? (time / duration) * 100 : 0}%` } as React.CSSProperties}
            />
            <span className="w-[4.5em] text-muted">-{fmtTime(Math.max(0, duration - time))}</span>
          </div>
          <div className="flex items-center justify-center gap-4 lg:gap-8">
            <button type="button" aria-label="Reculer de 10 secondes" onClick={() => seek(video().currentTime - 10)} className={`h-14 w-14 lg:h-[72px] lg:w-[72px] ${round}`}>
              <RotateCcw size={28} aria-hidden="true" />
              <span className="sr-only">10 s</span>
            </button>
            <button type="button" aria-label={paused ? 'Lecture' : 'Pause'} onClick={togglePlay} className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-white text-black lg:h-[88px] lg:w-[88px]">
              {paused ? <Play size={34} fill="currentColor" aria-hidden="true" /> : <Pause size={34} fill="currentColor" aria-hidden="true" />}
            </button>
            <button type="button" aria-label="Avancer de 30 secondes" onClick={() => seek(video().currentTime + 30)} className={`h-14 w-14 lg:h-[72px] lg:w-[72px] ${round}`}>
              <RotateCw size={28} aria-hidden="true" />
              <span className="sr-only">30 s</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
