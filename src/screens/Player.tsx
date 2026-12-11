import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ChevronDown, ChevronLeft, ChevronUp, List, Maximize, Pause, Play, Radio, Star, Tv, Volume2 } from 'lucide-react';
import { api, channelName, type ChannelInfo } from '../api';
import { backTarget, getFavorites, pushRecent, toggleFavorite } from '../favorites';
import { alternatives, getQualities, qualityOf } from '../quality';
import { fmtMbps, useBitrate } from '../bitrate';
import { DIRECT_TIMEOUT_MS, directCandidate, markDirectFailed, viaLabel, type Via } from '../direct';
import { ChannelLogo } from '../ui';
import { groupLabel, useChannels } from '../useChannels';

interface PlayInfo {
  url: string;
  kind: 'hls' | 'mpegts' | 'auto';
  /** Adresse du fournisseur (option lecture directe) */
  direct?: string;
  /** Le serveur sait ne garder que le son (ffmpeg) */
  audioOnly?: boolean;
}

// Mode audio seul gardé pendant le zapping (onglet en cours)
const AUDIO_ONLY_KEY = 'tiptv:audio-only';

// Secours automatique : chaîne d'origine, versions déjà essayées (pas de boucle), version en cours
const FALLBACK_KEY = 'tiptv:fallback';
/** Sans image depuis ce délai (relais) : passage sur une autre version de la chaîne */
const STALL_FALLBACK_MS = 12_000;
interface Fallback {
  from: string;
  to: string;
  tried: string[];
}
const readFallback = (): Fallback | null => {
  try {
    return JSON.parse(sessionStorage.getItem(FALLBACK_KEY) ?? 'null');
  } catch {
    return null;
  }
};

type Stop = () => void;

async function startMpegts(video: HTMLVideoElement, url: string, onError: (m: string, soft?: boolean) => void): Promise<Stop> {
  const { default: mpegts } = await import('mpegts.js');
  if (!mpegts.isSupported()) {
    onError('Ce navigateur ne sait pas lire ce format de flux.');
    return () => {};
  }
  const player = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: new URL(url, window.location.href).toString() });
  player.attachMediaElement(video);
  player.on(mpegts.Events.ERROR, () => onError('Flux interrompu ou illisible.', true));
  player.load();
  return () => player.destroy();
}

function startHls(
  video: HTMLVideoElement,
  url: string,
  onError: (m: string, soft?: boolean) => void,
  onNotHls: () => void,
  onLevels: (hls: Hls) => void,
  onRecovered: () => void,
  quick = false,
): Stop {
  if (!Hls.isSupported()) {
    video.src = url; // lecture HLS native (Safari)
    return () => video.removeAttribute('src');
  }
  // Fournisseurs IPTV souvent capricieux : plus de nouveaux essais avant de déclarer le flux perdu
  // Essai en direct : abandon rapide, le relais prend le relais
  const retry = quick ? { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 } : { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 };
  const policy = {
    default: { maxTimeToFirstByteMs: quick ? 6000 : 15_000, maxLoadTimeMs: quick ? 8000 : 30_000, timeoutRetry: retry, errorRetry: retry },
  };
  let destroyed = false;
  const hls = new Hls({
    lowLatencyMode: false,
    backBufferLength: 30,
    maxBufferLength: 30,
    manifestLoadPolicy: policy,
    playlistLoadPolicy: policy,
    fragLoadPolicy: policy,
  });
  hls.on(Hls.Events.MANIFEST_PARSED, () => onLevels(hls));
  hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => onLevels(hls));
  // Le flux repart (souvent sans nouvel événement « playing ») : on efface le message
  hls.on(Hls.Events.FRAG_BUFFERED, onRecovered);
  hls.on(Hls.Events.ERROR, (_e, data) => {
    if (!data.fatal) return;
    if (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) return onNotHls();
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
      // Chaîne absente chez le fournisseur : erreur franche (le secours bascule tout de suite)
      if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR && data.response?.code === 404) onError('Chaîne introuvable chez le fournisseur.');
      else onError('Connexion au flux perdue, nouvel essai…', true);
      setTimeout(() => !destroyed && hls.startLoad(), 2000);
    } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
      hls.recoverMediaError();
    } else {
      onError('Flux illisible.');
    }
  });
  hls.loadSource(url);
  hls.attachMedia(video);
  return () => {
    destroyed = true;
    hls.destroy();
  };
}

export default function Player({ id }: { id: string }) {
  const { data } = useChannels();
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [favorite, setFavorite] = useState(() => getFavorites().includes(id));
  const [hls, setHls] = useState<Hls | null>(null);
  // Liste de zapping ouverte d'office seulement sur un grand écran (Tesla, tablette)
  const [showList, setShowList] = useState(() => window.innerWidth >= 1024 && window.innerHeight >= 600);
  const [, setTick] = useState(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Coupures passagères : message affiché seulement si l'image reste figée
  const lastProgress = useRef(Date.now());
  const softError = useRef('');
  // Lecture directe ou via le relais du serveur (badge), et image reçue depuis le dernier démarrage
  const [via, setVia] = useState<Via | null>(null);
  const played = useRef(false);
  const mbps = useBitrate(videoRef);
  // Audio seul : le serveur ne garde que le son, aucune image n'est lue ni affichée
  const [audioOnly, setAudioOnly] = useState(() => sessionStorage.getItem(AUDIO_ONLY_KEY) === '1');
  const [canAudio, setCanAudio] = useState(false);
  const audioOnlyRef = useRef(audioOnly);
  audioOnlyRef.current = audioOnly;
  // Secours : message sur la version choisie automatiquement
  const [fallbackFrom, setFallbackFrom] = useState('');

  const tags = data?.source?.tags ?? [];
  const channel = data?.channels.find((c) => c.id === id);
  const siblings = useMemo(() => {
    if (!data || !channel) return [];
    // Zapping dans le groupe, avec les qualités choisies (la chaîne en cours reste toujours dans la liste)
    const qualities = getQualities();
    return data.channels.filter((c) => c.group === channel.group && (c.id === channel.id || qualities.includes(qualityOf(c.name, c.group))));
  }, [data, channel]);
  const index = siblings.findIndex((c) => c.id === id);
  const go = (c?: ChannelInfo) => c && (window.location.hash = `/chaine/${encodeURIComponent(c.id)}`);

  // Chaîne muette ou en échec : une autre version (même nom, autre qualité ou autre catégorie)
  const tryFallback = useRef<() => boolean>(() => false);
  tryFallback.current = () => {
    if (!data || !channel || videoRef.current?.paused) return false;
    const fb = readFallback();
    const chain = fb?.to === id ? fb : { from: channelName(channel.name), to: id, tried: [id] };
    const next = alternatives(channel, data.channels).find((c) => !chain.tried.includes(c.id));
    if (!next) return false;
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify({ from: chain.from, to: next.id, tried: [...chain.tried, next.id] } satisfies Fallback));
    go(next);
    return true;
  };

  const showOverlay = useCallback(() => {
    setOverlay(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => !audioOnlyRef.current && setOverlay(false), 6000);
  }, []);

  useEffect(() => {
    showOverlay();
    // Arrivée par le secours : message ; sinon (choix manuel) on repart de zéro
    const fb = readFallback();
    if (fb?.to === id) setFallbackFrom(fb.from);
    else {
      sessionStorage.removeItem(FALLBACK_KEY);
      setFallbackFrom('');
    }
    setFavorite(getFavorites().includes(id));
    pushRecent(id);
    const video = videoRef.current!;
    let stop: Stop = () => {};
    let cancelled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    setError('');
    setVia(null);
    softError.current = '';
    lastProgress.current = Date.now();
    setHls(null);

    const play = () =>
      video.play().catch(() => {
        // Lecture automatique avec le son refusée : on coupe le son, un toucher le rétablit
        video.muted = true;
        setMuted(true);
        video.play().catch(() => setPaused(true));
      });

    api<PlayInfo>(`api/channels/${encodeURIComponent(id)}/play`)
      .then(({ url, kind, direct, audioOnly: audioAvailable }) => {
        if (cancelled) return;
        setCanAudio(Boolean(audioAvailable));
        if (audioOnly && audioAvailable) {
          // Son seul, toujours par le serveur (AAC)
          setVia('relay');
          video.src = url.replace(/^stream\//, 'audio/');
          stop = () => {
            video.removeAttribute('src');
            video.load();
          };
          play();
          return;
        }
        // src : adresse directe (si l'option est activée et l'hôte pas déjà en échec), sinon le relais
        const start = async (src: string, isDirect: boolean) => {
          stop();
          clearTimeout(watchdog);
          played.current = false;
          lastProgress.current = Date.now();
          setVia(isDirect ? 'direct' : 'relay');
          setHls(null);
          let switched = false;
          // Échec en direct (contenu mixte, CORS, réseau, rien d'affiché) : relais, sans message
          const fallback = () => {
            if (switched || cancelled) return;
            switched = true;
            markDirectFailed(src);
            start(url, false);
          };
          const fail = (m: string, soft = false) => {
            if (isDirect) return fallback();
            if (soft) softError.current = m;
            else if (!tryFallback.current()) setError(m);
          };
          if (isDirect) watchdog = setTimeout(() => !played.current && fallback(), DIRECT_TIMEOUT_MS);
          if (kind === 'mpegts') {
            stop = await startMpegts(video, src, fail);
          } else {
            stop = startHls(
              video,
              src,
              fail,
              async () => {
                stop();
                if (!cancelled && !switched) stop = await startMpegts(video, src, fail);
                play();
              },
              (h) => {
                setHls(h);
                setTick((t) => t + 1);
              },
              () => {
                softError.current = '';
              },
              isDirect,
            );
          }
          if (!switched) play();
        };
        const candidate = directCandidate(direct);
        start(candidate ?? url, Boolean(candidate));
      })
      .catch((e) => setError(e.message));

    return () => {
      cancelled = true;
      clearTimeout(watchdog);
      stop();
    };
  }, [id, showOverlay, audioOnly]);

  // Commandes du véhicule / du système (piste précédente / suivante = chaîne précédente / suivante)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !channel) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: channelName(channel.name), artist: audioOnly ? 'Audio seul' : 'En direct' });
    navigator.mediaSession.setActionHandler('previoustrack', index > 0 ? () => go(siblings[index - 1]) : null);
    navigator.mediaSession.setActionHandler('nexttrack', index >= 0 && index < siblings.length - 1 ? () => go(siblings[index + 1]) : null);
    return () => {
      navigator.mediaSession.setActionHandler('previoustrack', null);
      navigator.mediaSession.setActionHandler('nexttrack', null);
    };
  });

  // Message du secours : quelques secondes
  useEffect(() => {
    if (!fallbackFrom) return;
    const t = setTimeout(() => setFallbackFrom(''), 8000);
    return () => clearTimeout(t);
  }, [fallbackFrom]);

  const toggleAudioOnly = () => {
    const next = !audioOnly;
    sessionStorage.setItem(AUDIO_ONLY_KEY, next ? '1' : '');
    setAudioOnly(next);
    showOverlay();
  };

  // Toutes les secondes : message de coupure seulement si la vidéo ne progresse plus depuis 4 s
  useEffect(() => {
    const timer = setInterval(() => {
      const video = videoRef.current;
      const stalled = !!video && !video.paused && Date.now() - lastProgress.current > 4000;
      if (stalled && Date.now() - lastProgress.current > STALL_FALLBACK_MS && tryFallback.current()) return;
      if (stalled && softError.current) setError(softError.current);
      else if (stalled) setError('Chargement du flux…');
      else setError((e) => (e === softError.current || e === 'Chargement du flux…' || e.startsWith('Connexion') ? '' : e));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const togglePlay = () => {
    const v = videoRef.current!;
    if (v.paused) v.play();
    else v.pause();
  };

  const fullscreen = () => {
    const el = wrapRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
    else el?.webkitRequestFullscreen?.();
  };

  const audioTracks = hls?.audioTracks ?? [];
  const levels = hls?.levels ?? [];
  const cycleAudio = () => hls && audioTracks.length > 1 && (hls.audioTrack = (hls.audioTrack + 1) % audioTracks.length);
  const cycleQuality = () => {
    if (!hls || levels.length < 2) return;
    hls.currentLevel = hls.autoLevelEnabled ? levels.length - 1 : hls.currentLevel <= 0 ? -1 : hls.currentLevel - 1;
    setTick((t) => t + 1);
  };
  const qualityLabel = !hls || hls.autoLevelEnabled ? 'Auto' : `${levels[hls.currentLevel]?.height ?? '?'}p`;
  const audioLabel = audioTracks[hls?.audioTrack ?? -1]?.lang?.toUpperCase() || audioTracks[hls?.audioTrack ?? -1]?.name || 'Défaut';

  const glass = 'bg-white/12 text-[#F2F3F5] backdrop-blur';

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full overflow-hidden bg-black"
      onPointerDown={showOverlay}
      onPointerMove={showOverlay}
    >
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-contain ${audioOnly ? 'invisible' : ''}`}
        playsInline
        autoPlay
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onTimeUpdate={() => {
          lastProgress.current = Date.now();
        }}
        onPlaying={() => {
          lastProgress.current = Date.now();
          softError.current = '';
          played.current = true;
        }}
      />

      {audioOnly && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-gradient-to-b from-[#16181D] to-black px-6 text-center">
          {channel && <ChannelLogo name={channel.name} logo={channel.logo} size={128} />}
          <span className="text-[26px] font-bold lg:text-[32px]">{channel ? channelName(channel.name) : ''}</span>
          <span className="flex items-center gap-2 text-lg text-soft">
            <Radio size={22} aria-hidden="true" /> Audio seul : l’image n’est ni reçue ni affichée
          </span>
          <button type="button" onClick={toggleAudioOnly} className="flex h-16 items-center gap-3 rounded-2xl bg-line px-7 text-lg font-semibold text-[#F2F3F5]">
            <Tv size={24} aria-hidden="true" /> Revenir à la vidéo
          </button>
        </div>
      )}

      {fallbackFrom && channel && !error && (
        <p role="status" className="absolute bottom-[96px] left-1/2 m-0 max-w-[90%] -translate-x-1/2 rounded-2xl bg-black/85 px-5 py-3 text-center text-base lg:bottom-[156px] lg:text-lg">
          {fallbackFrom} ne répond pas : passage automatique sur {channelName(channel.name)}.
        </p>
      )}

      {error && (
        <p role="alert" className="absolute top-1/2 left-1/2 m-0 max-w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-5 py-3 text-center text-base lg:text-lg">
          {error}
        </p>
      )}

      {muted && !(showList && window.innerWidth < 1024) && (
        <button
          type="button"
          onClick={() => {
            videoRef.current!.muted = false;
            setMuted(false);
          }}
          className="absolute top-24 left-1/2 flex h-14 -translate-x-1/2 items-center gap-3 rounded-2xl bg-accent px-5 text-base font-bold whitespace-nowrap text-white lg:top-36 lg:h-16 lg:text-lg"
        >
          <Volume2 aria-hidden="true" /> Toucher pour activer le son
        </button>
      )}

      <div className={`transition-opacity duration-300 ${overlay || audioOnly ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        {/* Barre du haut : compacte sur téléphone, large sur l'écran Tesla */}
        <div className="absolute inset-x-0 top-0 flex h-[72px] items-center gap-3 bg-gradient-to-b from-black/80 to-black/40 px-3 lg:h-[120px] lg:gap-4 lg:px-7">
          <a href={backTarget()} aria-label="Retour" className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full lg:h-16 lg:w-16 ${glass}`}>
            <ChevronLeft size={28} aria-hidden="true" />
          </a>
          {channel && (
            <span className="hidden sm:block">
              <ChannelLogo name={channel.name} logo={channel.logo} size={52} />
            </span>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-lg font-bold lg:text-2xl">{channel ? channelName(channel.name) : 'Chargement…'}</span>
              <span className="shrink-0 rounded-md bg-[#E03131] px-2 py-0.5 text-xs font-bold text-white lg:px-3 lg:py-1.5 lg:text-sm">
                DIRECT
              </span>
              {via && (
                <span className="hidden shrink-0 rounded-md bg-white/12 px-2 py-0.5 text-xs font-semibold text-soft sm:inline lg:px-2.5 lg:py-1 lg:text-sm">
                  {viaLabel(via)}
                  {mbps !== null && ` · ${fmtMbps(mbps)}`}
                </span>
              )}
            </span>
            <span className="truncate text-sm text-soft lg:text-base">
              {channel ? groupLabel(channel.group, tags) : ''} {data?.source ? `· ${data.source.name}` : ''}
            </span>
          </div>
          <button
            type="button"
            aria-label={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            aria-pressed={favorite}
            onClick={() => {
              toggleFavorite(id);
              setFavorite(!favorite);
            }}
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full lg:h-16 lg:w-16 ${glass}`}
          >
            <Star size={26} fill={favorite ? '#FFD43B' : 'none'} color={favorite ? '#FFD43B' : 'currentColor'} aria-hidden="true" />
          </button>
          <button type="button" aria-label="Plein écran" onClick={fullscreen} className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full lg:h-16 lg:w-16 ${glass}`}>
            <Maximize size={26} aria-hidden="true" />
          </button>
        </div>

        {showList && siblings.length > 1 && (
          <aside
            aria-label="Zapping rapide"
            className="absolute top-[80px] right-3 bottom-[88px] flex w-[min(300px,calc(100%-24px))] flex-col gap-1 overflow-y-auto rounded-[20px] bg-[#0E0F12]/90 p-2.5 lg:top-[140px] lg:right-5 lg:bottom-[156px] lg:w-[300px]"
          >
            <span className="truncate px-2.5 py-1.5 text-sm font-semibold text-muted">{channel ? groupLabel(channel.group, tags) : ''}</span>
            {siblings.map((c) => (
              <a
                key={c.id}
                href={`#/chaine/${encodeURIComponent(c.id)}`}
                aria-current={c.id === id ? 'true' : undefined}
                onClick={() => window.innerWidth < 1024 && setShowList(false)}
                className={`flex min-h-12 shrink-0 items-center gap-3 rounded-[14px] px-3 text-base font-semibold text-[#F2F3F5] lg:min-h-16 lg:text-[17px] ${c.id === id ? 'bg-accent' : ''}`}
              >
                <span className="line-clamp-2">{channelName(c.name)}</span>
              </a>
            ))}
          </aside>
        )}

        {/* Barre du bas : icônes seules sur téléphone */}
        <div className="absolute inset-x-0 bottom-0 flex h-[80px] items-center justify-center gap-3 bg-gradient-to-t from-black/85 to-black/40 px-3 lg:h-[136px] lg:justify-start lg:gap-4 lg:px-7">
          <button type="button" aria-label="Chaîne précédente" disabled={index <= 0} onClick={() => go(siblings[index - 1])} className={`flex h-14 min-w-14 items-center justify-center gap-2.5 rounded-[18px] px-3 text-[17px] font-semibold disabled:opacity-40 lg:h-[72px] lg:px-5 ${glass}`}>
            <ChevronUp aria-hidden="true" /> <span className="hidden lg:inline">Chaîne préc.</span>
          </button>
          <button
            type="button"
            aria-label={paused ? 'Lecture' : 'Pause'}
            onClick={togglePlay}
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-white text-black lg:h-[88px] lg:w-[88px]"
          >
            {paused ? <Play size={32} fill="currentColor" aria-hidden="true" /> : <Pause size={32} fill="currentColor" aria-hidden="true" />}
          </button>
          <button type="button" aria-label="Chaîne suivante" disabled={index < 0 || index >= siblings.length - 1} onClick={() => go(siblings[index + 1])} className={`flex h-14 min-w-14 items-center justify-center gap-2.5 rounded-[18px] px-3 text-[17px] font-semibold disabled:opacity-40 lg:h-[72px] lg:px-5 ${glass}`}>
            <span className="hidden lg:inline">Chaîne suiv.</span> <ChevronDown aria-hidden="true" />
          </button>
          <div className="hidden flex-1 lg:block" />
          {canAudio && (
            <button
              type="button"
              aria-label={audioOnly ? 'Revenir à la vidéo' : 'Audio seul'}
              aria-pressed={audioOnly}
              onClick={toggleAudioOnly}
              className={`flex h-14 min-w-14 items-center justify-center gap-2.5 rounded-[18px] px-3 text-[17px] font-semibold lg:h-[72px] lg:px-5 ${audioOnly ? 'bg-accent text-white' : glass}`}
            >
              <Radio size={24} aria-hidden="true" /> <span className="hidden lg:inline">Audio seul</span>
            </button>
          )}
          {audioTracks.length > 1 && (
            <button type="button" onClick={() => { cycleAudio(); setTick((t) => t + 1); }} className={`hidden h-[72px] rounded-[18px] px-5 text-[17px] font-semibold sm:block ${glass}`}>
              Audio : {audioLabel}
            </button>
          )}
          {levels.length > 1 && (
            <button type="button" onClick={cycleQuality} className={`hidden h-[72px] rounded-[18px] px-5 text-[17px] font-semibold sm:block ${glass}`}>
              Qualité : {qualityLabel}
            </button>
          )}
          {siblings.length > 1 && (
            <button
              type="button"
              aria-label={showList ? 'Masquer la liste des chaînes' : 'Afficher la liste des chaînes'}
              aria-pressed={showList}
              onClick={() => setShowList(!showList)}
              className={`flex h-14 w-14 items-center justify-center rounded-[18px] lg:h-[72px] lg:w-[72px] ${showList ? 'bg-accent text-white' : glass}`}
            >
              <List size={26} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
