import { useEffect, useState, type RefObject } from 'react';

// Débit de la lecture en cours, mesuré dans le navigateur : octets vidéo + audio décodés (compteurs de Chromium,
// donc du navigateur Tesla). Même mesure pour les chaînes, films et épisodes, en direct comme via le serveur.

type Counted = HTMLVideoElement & { webkitVideoDecodedByteCount?: number; webkitAudioDecodedByteCount?: number };

const decodedBytes = (v: Counted) =>
  v.webkitVideoDecodedByteCount === undefined ? null : v.webkitVideoDecodedByteCount + (v.webkitAudioDecodedByteCount ?? 0);

/** Mbit/s sur les ~8 dernières secondes de lecture ; null si inconnu (pause, chargement, navigateur sans compteur) */
export function useBitrate(videoRef: RefObject<HTMLVideoElement | null>): number | null {
  const [mbps, setMbps] = useState<number | null>(null);
  useEffect(() => {
    let samples: { t: number; bytes: number }[] = [];
    const timer = setInterval(() => {
      const v = videoRef.current as Counted | null;
      const bytes = v ? decodedBytes(v) : null;
      if (!v || bytes === null || v.paused || v.readyState < 3) {
        samples = [];
        setMbps(null);
        return;
      }
      const now = performance.now();
      // Nouveau flux (compteur remis à zéro) : on repart de zéro
      if (samples.length && bytes < samples[samples.length - 1].bytes) samples = [];
      samples.push({ t: now, bytes });
      samples = samples.filter((s) => now - s.t <= 8000);
      if (samples.length < 2) return;
      const first = samples[0];
      const dt = (now - first.t) / 1000;
      if (dt >= 1.5) setMbps(((bytes - first.bytes) * 8) / dt / 1e6);
    }, 2000);
    return () => clearInterval(timer);
  }, [videoRef]);
  return mbps;
}

export const fmtMbps = (mbps: number) => `${mbps.toLocaleString('fr-FR', { maximumFractionDigits: mbps < 10 ? 1 : 0 })} Mbit/s`;
