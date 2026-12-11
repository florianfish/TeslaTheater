import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Captions, Check, ChevronLeft, Languages, Maximize, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { api, fmtTime, type MovieDetail } from '../api';
import { saveResume } from '../resume';
import { fmtMbps, useBitrate } from '../bitrate';
import { DIRECT_TIMEOUT_MS, directCandidate, markDirectFailed, viaLabel, type Via } from '../direct';
import { trackLabel, type MediaView } from '../media';
import { parseVttChunk } from '../vtt';

interface PlayInfo {
  url: string;
  kind: 'file' | 'hls' | 'mpegts';
  /** Adresse du fournisseur (option lecture directe) */
  direct?: string;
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
  return <VodPlayer resumeId={id} playApi={`api/movies/${encodeURIComponent(id)}/play`} mediaApi={`api/movies/${encodeURIComponent(id)}/media`} back={`#/film/${encodeURIComponent(id)}`} meta={meta} start={start} />;
}

/**
 * Lecteur de fichiers (films, épisodes) : barre de position, sauts, reprise.
 * Son AC3/DTS (illisible par le navigateur) : le serveur peut le convertir en AAC à la volée (ffmpeg).
 * Le flux converti démarre à une position donnée (offset) : un déplacement relance la conversion.
 */
export function VodPlayer({
  resumeId,
  playApi,
  mediaApi,
  back,
  meta,
  start,
  next,
}: {
  resumeId: string;
  playApi: string;
  /** Détail son / vidéo (conversion du son d'emblée si la piste est illisible) */
  mediaApi: string;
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
  // Lecture directe ou via le relais (badge) ; repli vers le relais tant que l'essai direct est en cours
  const [via, setVia] = useState<Via | null>(null);
  const fallbackRef = useRef<(() => void) | null>(null);
  const loaded = useRef(false);
  const seekTo = useRef(start);
  const mbps = useBitrate(videoRef);
  const movieRef = useRef<VodMeta | null>(meta);
  movieRef.current = meta;
  // Conversion du son : position de départ du flux converti, durée totale (le flux converti ne la connaît pas)
  const [converting, setConverting] = useState(false);
  const [canConvert, setCanConvert] = useState(false);
  const convertRef = useRef(false);
  const offsetRef = useRef(0);
  const totalRef = useRef(0);
  const convertAt = useRef<((at: number, audio?: number, sub?: number | null) => void) | null>(null);
  const playOriginal = useRef<((at: number) => void) | null>(null);
  // Pistes du fichier (détail connu), piste audio en cours, menu ouvert
  const [media, setMedia] = useState<MediaView | null>(null);
  const [audio, setAudio] = useState(0);
  const audioRef = useRef(0);
  const [menu, setMenu] = useState<'audio' | 'subs' | null>(null);
  // Sous-titres : sortis par la conversion, relus par morceaux et ajoutés à une piste de texte
  const [sub, setSub] = useState<number | null>(null);
  const subRef = useRef<number | null>(null);
  const textTrack = useRef<TextTrack | null>(null);
  const seekTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pendingSeek = useRef(false);
  /** Position dans le film (le flux converti commence à offset) */
  const pos = () => offsetRef.current + (videoRef.current?.currentTime ?? 0);
  const total = () => (convertRef.current ? totalRef.current : videoRef.current?.duration) || 0;

  const showOverlay = useCallback(() => {
    setOverlay(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => !videoRef.current?.paused && setOverlay(false), 4000);
  }, []);

  const remember = useCallback(() => {
    const v = videoRef.current;
    const m = movieRef.current;
    const d = convertRef.current ? totalRef.current : v?.duration;
    if (!v || !m || !d || !Number.isFinite(d)) return;
    saveResume({ id, name: m.name, poster: m.poster, href: m.href, series: m.series, label: m.subtitle, t: offsetRef.current + v.currentTime, d });
  }, [id]);

  useEffect(() => {
    const video = videoRef.current!;
    let stop = () => {};
    let cancelled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    convertRef.current = false;
    offsetRef.current = 0;
    totalRef.current = 0;
    audioRef.current = 0;
    subRef.current = null;
    setSub(null);
    setConverting(false);
    setNoSound(false);
    setAudio(0);
    setMenu(null);
    setMedia(null);
    // Détail déjà connu seulement (?probe=0) : pas d'analyse du fichier pendant la lecture
    Promise.all([api<PlayInfo>(playApi), api<MediaView>(`${mediaApi}?probe=0`).catch(() => null)])
      .then(([{ url, kind, direct }, media]) => {
        if (cancelled) return;
        if (media?.duration) totalRef.current = media.duration;
        setMedia(media);
        const convertible = kind === 'file' && Boolean(media?.canConvert);
        setCanConvert(convertible);
        // src : adresse directe (option activée, hôte pas déjà en échec), sinon le relais du serveur
        const begin = async (src: string, isDirect: boolean, at: number) => {
          stop();
          clearTimeout(watchdog);
          loaded.current = false;
          seekTo.current = convertRef.current ? 0 : at;
          setVia(isDirect ? 'direct' : 'relay');
          let switched = false;
          // Échec en direct (contenu mixte, réseau, rien de lu) : relais à la même position, sans message
          const fallback = () => {
            if (switched || cancelled) return;
            switched = true;
            fallbackRef.current = null;
            markDirectFailed(src);
            const pos = video.currentTime > 1 ? video.currentTime : at;
            begin(url, false, pos);
          };
          fallbackRef.current = isDirect ? fallback : null;
          if (isDirect) watchdog = setTimeout(() => !loaded.current && fallback(), DIRECT_TIMEOUT_MS);
          if (kind === 'hls' && Hls.isSupported()) {
            const hls = new Hls({ startPosition: at || -1 });
            hls.on(Hls.Events.ERROR, (_e, d) => {
              if (!d.fatal) return;
              if (isDirect) fallback();
              else setError('Lecture impossible : le serveur ne répond pas.');
            });
            hls.loadSource(src);
            hls.attachMedia(video);
            stop = () => hls.destroy();
          } else if (kind === 'mpegts') {
            const { default: mpegts } = await import('mpegts.js');
            const player = mpegts.createPlayer({ type: 'mpegts', isLive: false, url: new URL(src, window.location.href).toString() });
            player.attachMediaElement(video);
            if (isDirect) player.on(mpegts.Events.ERROR, fallback);
            player.load();
            stop = () => player.destroy();
          } else {
            // Fichier (mp4, mkv…) : le navigateur demande des plages (Range), au fournisseur ou au relais
            video.src = src;
            stop = () => {
              video.removeAttribute('src');
              video.load();
            };
          }
          if (!switched) video.play().catch(() => setPaused(true));
        };
        let convertGen = 0;
        // Flux converti par le serveur (son AAC de la piste choisie), à partir de at
        convertAt.current = convertible
          ? async (at: number, track = audioRef.current, s = subRef.current) => {
              const gen = ++convertGen;
              convertRef.current = true;
              audioRef.current = track;
              subRef.current = s;
              pendingSeek.current = true;
              setConverting(true);
              setNoSound(false);
              setError('');
              // L'image est recopiée : la conversion démarre sur l'image clé qui précède (origine du flux)
              const base = url.replace(/^stream\//, 'transcode/');
              const want = Math.max(0, at);
              const startAt = want > 0 ? await api<{ start: number }>(`${base}/start?t=${want.toFixed(2)}`).then((r) => r.start).catch(() => want) : 0;
              if (gen !== convertGen || cancelled) return;
              offsetRef.current = startAt;
              pendingSeek.current = false;
              const sid = s === null ? '' : crypto.getRandomValues(new Uint32Array(3)).reduce((acc, n) => acc + n.toString(36), '');
              showSubtitles(s === null ? null : sid, startAt);
              begin(`${base}?t=${startAt.toFixed(3)}&a=${track}${s === null ? '' : `&s=${s}&sid=${sid}`}`, false, 0);
            }
          : null;
        // Sous-titres de la conversion en cours (sid), lus toutes les 1,5 s
        const token = url.split('/')[1];
        let subsGen = 0;
        const showSubtitles = (sid: string | null, origin = 0) => {
          const gen = ++subsGen;
          const tt = (textTrack.current ??= video.addTextTrack('subtitles', 'Sous-titres', 'fr'));
          for (const c of [...(tt.cues ?? [])]) tt.removeCue(c);
          tt.mode = sid ? 'showing' : 'disabled';
          if (!sid) return;
          let received = 0;
          let rest = '';
          const poll = async () => {
            if (gen !== subsGen || cancelled) return;
            try {
              const r = await api<{ text: string; done: boolean }>(`subtitles/${token}/${sid}?from=${received}`);
              if (gen !== subsGen || cancelled) return;
              received += r.text.length;
              const parsed = parseVttChunk(rest + r.text);
              rest = parsed.rest;
              // Sous-titres en temps du film ; le flux converti commence à origin
              for (const c of parsed.cues) if (c.end > origin) tt.addCue(new VTTCue(Math.max(0, c.start - origin), c.end - origin, c.text));
              if (r.done && !r.text) return;
            } catch {
              /* nouvel essai au prochain tour */
            }
            setTimeout(poll, 1500);
          };
          poll();
        };
        // Retour au fichier tel quel (première piste lisible par le navigateur)
        playOriginal.current = (at: number) => {
          convertGen++;
          convertRef.current = false;
          audioRef.current = 0;
          subRef.current = null;
          showSubtitles(null);
          offsetRef.current = 0;
          setConverting(false);
          begin(url, false, at);
        };
        if (media?.convert && convertAt.current) return convertAt.current(start);
        const candidate = directCandidate(direct);
        begin(candidate ?? url, Boolean(candidate), start);
      })
      .catch((e) => setError(e.message));

    const save = setInterval(remember, 5000);
    window.addEventListener('pagehide', remember);
    return () => {
      cancelled = true;
      clearTimeout(watchdog);
      clearTimeout(seekTimer.current);
      convertAt.current = null;
      playOriginal.current = null;
      fallbackRef.current = null;
      remember();
      clearInterval(save);
      window.removeEventListener('pagehide', remember);
      stop();
    };
  }, [id, playApi, mediaApi, start, remember]);

  // Pistes audio AC3 / DTS : la vidéo défile mais le navigateur ne décode pas le son
  useEffect(() => {
    if (paused || waiting || noSound || converting) return;
    const timer = setTimeout(() => {
      const v = videoRef.current as (HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) | null;
      if (v && v.webkitAudioDecodedByteCount === 0 && v.currentTime > 3) setNoSound(true);
    }, 6000);
    return () => clearTimeout(timer);
  }, [paused, waiting, noSound, converting]);

  const video = () => videoRef.current!;
  const tracks = canConvert && media?.audio && media.audio.length > 1 ? media.audio : null;
  const subtitles = canConvert && media?.subtitles?.length ? media.subtitles : null;
  const chooseSub = (i: number | null) => {
    setMenu(null);
    setSub(i);
    if (i === subRef.current) return;
    // Sans sous-titres et avec la première piste lisible : retour au fichier tel quel
    if (i === null && audioRef.current === 0 && media?.audioOk) playOriginal.current?.(pos());
    else convertAt.current?.(pos(), audioRef.current, i);
  };
  const chooseAudio = (i: number) => {
    setMenu(null);
    setAudio(i);
    if (i === audioRef.current && (convertRef.current || i === 0)) return;
    // Première piste lisible telle quelle : pas de conversion
    if (i === 0 && media?.audioOk && subRef.current === null) playOriginal.current?.(pos());
    else convertAt.current?.(pos(), i);
  };
  const seek = (to: number) => {
    const v = video();
    const target = Math.max(0, Math.min(to, (total() || to + 1) - 1));
    setTime(target);
    showOverlay();
    if (!convertRef.current) {
      v.currentTime = target;
      return;
    }
    // Flux converti : saut dans la partie déjà reçue, sinon nouvelle conversion à cette position
    const local = target - offsetRef.current;
    const b = v.buffered;
    for (let i = 0; i < b.length; i++) {
      if (local >= b.start(i) && local <= b.end(i) - 1) {
        v.currentTime = local;
        return;
      }
    }
    pendingSeek.current = true;
    clearTimeout(seekTimer.current);
    seekTimer.current = setTimeout(() => convertAt.current?.(target), 400);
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
          const d = e.currentTarget.duration;
          if (!convertRef.current && Number.isFinite(d)) totalRef.current = d;
          setDuration(total());
          if (seekTo.current > 0 && e.currentTarget.currentTime < 1) e.currentTarget.currentTime = seekTo.current;
        }}
        onDurationChange={() => setDuration(total())}
        onTimeUpdate={() => !pendingSeek.current && setTime(pos())}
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
        onLoadedData={() => {
          loaded.current = true;
        }}
        onEnded={() => {
          remember();
          window.location.hash = (next ?? back).slice(1);
        }}
        onError={() => {
          if (fallbackRef.current) return fallbackRef.current();
          if (convertRef.current) return setError('La conversion du son a échoué. Réessaie, ou choisis une autre version du film.');
          setError('Cette vidéo n’est pas lisible par le navigateur (format non pris en charge, souvent un MKV en HEVC). Essaie une autre version.');
        }}
      />

      {(error || (waiting && !paused)) && (
        <p role={error ? 'alert' : 'status'} className="absolute top-1/2 left-1/2 m-0 max-w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-5 py-3 text-center text-base lg:text-lg">
          {error || 'Chargement…'}
        </p>
      )}

      <div className={`transition-opacity duration-300 ${overlay || paused || menu ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="absolute inset-x-0 top-0 flex h-[72px] items-center gap-3 bg-gradient-to-b from-black/80 to-transparent px-3 lg:h-[110px] lg:gap-4 lg:px-7">
          <a href={back} aria-label="Retour" className={`h-12 w-12 lg:h-16 lg:w-16 ${round}`}>
            <ChevronLeft size={28} aria-hidden="true" />
          </a>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-lg font-bold lg:text-2xl">{meta?.name ?? ''}</span>
            {(meta?.subtitle || via) && (
              <span className="truncate text-sm text-soft lg:text-base">
                {[meta?.subtitle, via && viaLabel(via), converting && 'Son converti', mbps !== null && fmtMbps(mbps)].filter(Boolean).join(' · ')}
              </span>
            )}
          </span>
          {subtitles && (
            <button type="button" aria-label="Sous-titres" aria-expanded={menu === 'subs'} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} className={`h-12 w-12 lg:h-16 lg:w-16 ${round} ${sub !== null ? 'ring-2 ring-white/70' : ''}`}>
              <Captions size={26} aria-hidden="true" />
            </button>
          )}
          {tracks && (
            <button type="button" aria-label="Pistes audio" aria-expanded={menu === 'audio'} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} className={`h-12 w-12 lg:h-16 lg:w-16 ${round}`}>
              <Languages size={26} aria-hidden="true" />
            </button>
          )}
          <button type="button" aria-label="Plein écran" onClick={fullscreen} className={`h-12 w-12 lg:h-16 lg:w-16 ${round}`}>
            <Maximize size={26} aria-hidden="true" />
          </button>
        </div>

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
            <button type="button" aria-label="Reculer de 10 secondes" onClick={() => seek(pos() - 10)} className={`h-14 w-14 lg:h-[72px] lg:w-[72px] ${round}`}>
              <RotateCcw size={28} aria-hidden="true" />
              <span className="sr-only">10 s</span>
            </button>
            <button type="button" aria-label={paused ? 'Lecture' : 'Pause'} onClick={togglePlay} className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-white text-black lg:h-[88px] lg:w-[88px]">
              {paused ? <Play size={34} fill="currentColor" aria-hidden="true" /> : <Pause size={34} fill="currentColor" aria-hidden="true" />}
            </button>
            <button type="button" aria-label="Avancer de 30 secondes" onClick={() => seek(pos() + 30)} className={`h-14 w-14 lg:h-[72px] lg:w-[72px] ${round}`}>
              <RotateCw size={28} aria-hidden="true" />
              <span className="sr-only">30 s</span>
            </button>
          </div>
        </div>
      </div>

      {menu && (
        <>
          <button type="button" aria-label="Fermer le menu" className="absolute inset-0 cursor-default" onClick={() => setMenu(null)} />
          <div role="menu" aria-label={menu === 'audio' ? 'Pistes audio' : 'Sous-titres'} className="absolute top-[76px] right-3 flex max-h-[70%] w-[min(360px,90%)] flex-col gap-1 overflow-y-auto rounded-2xl bg-black/90 p-2 lg:top-[116px] lg:right-7">
            <span className="px-3 py-2 text-[14px] font-semibold tracking-wide text-muted uppercase">{menu === 'audio' ? 'Piste audio' : 'Sous-titres'}</span>
            {(menu === 'audio'
              ? (tracks ?? []).map((a, i) => ({ key: i, label: trackLabel(a, i), on: audio === i, pick: () => chooseAudio(i) }))
              : [
                  { key: -1, label: 'Désactivés', on: sub === null, pick: () => chooseSub(null) },
                  ...(subtitles ?? []).map((s, i) => ({
                    key: s.index,
                    label: [trackLabel(s, i), s.forced && 'forcés'].filter(Boolean).join(' · '),
                    on: sub === s.index,
                    pick: () => chooseSub(s.index),
                  })),
                ]
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitemradio"
                aria-checked={item.on}
                onClick={item.pick}
                className={`flex min-h-14 items-center gap-3 rounded-xl px-3 text-left text-[17px] ${item.on ? 'bg-white/15 font-semibold' : 'active:bg-white/10'}`}
              >
                <Check size={20} className={`shrink-0 ${item.on ? '' : 'invisible'}`} aria-hidden="true" />
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Toujours visible (hors du bandeau qui s'efface) : sinon le toucher mettrait la vidéo en pause */}
      {noSound && (
        <div role="status" className="absolute top-20 left-1/2 flex max-w-[90%] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl bg-black/80 px-4 py-2.5 text-[15px] lg:top-32 lg:text-base">
          <span className="flex items-center gap-2">
            <VolumeX size={20} className="shrink-0" aria-hidden="true" /> Pas de son ? La piste audio de ce fichier (AC3/DTS) n’est pas lue par le navigateur.
          </span>
          {canConvert && (
            <button type="button" onClick={() => convertAt.current?.(pos())} className="flex h-12 shrink-0 items-center gap-2 rounded-full bg-accent px-5 font-bold text-white">
              <Volume2 size={20} aria-hidden="true" /> Activer le son
            </button>
          )}
        </div>
      )}
    </div>
  );
}
