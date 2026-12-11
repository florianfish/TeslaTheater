import { spawn, spawnSync, type ChildProcess } from 'child_process';
import type { Request, Response } from 'express';
import { decrypt } from './crypto';
import { tokenValid, USER_AGENT } from './proxy';

// Détail son / vidéo des films et épisodes, et conversion du son à la volée (ffmpeg).
// Le navigateur de la voiture ne lit ni l'AC3/E-AC3 ni le DTS : ffmpeg convertit cette piste en AAC
// stéréo et recopie l'image telle quelle (aucun réencodage vidéo, donc peu de calcul).

export interface MediaInfo {
  video?: { codec: string; width?: number; height?: number };
  /** Pistes audio, dans l'ordre du fichier (index utilisé par la conversion : 0:a:N) */
  audio: { codec: string; channels?: number; language?: string; title?: string }[];
  /** Durée totale (secondes), si connue */
  duration?: number;
}

/** Codecs lus par le navigateur (Chromium de la voiture) */
const VIDEO_OK = new Set(['h264', 'vp8', 'vp9', 'av1']);
const AUDIO_OK = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_f32le']);

let ffmpegChecked: boolean | undefined;
/** ffmpeg présent (image de l'add-on) ? Vérifié une seule fois */
export function hasFfmpeg(): boolean {
  if (ffmpegChecked === undefined) {
    const bin = process.env.FFMPEG_DISABLED ? '' : 'ffmpeg';
    ffmpegChecked = Boolean(bin) && spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0;
  }
  return ffmpegChecked;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
const lang = (tags: unknown) => {
  const l = (tags as { language?: unknown } | undefined)?.language;
  return typeof l === 'string' && l && l !== 'und' ? l.slice(0, 8) : undefined;
};
const title = (tags: unknown) => {
  const t = (tags as { title?: unknown } | undefined)?.title;
  return typeof t === 'string' && t.trim() ? t.trim().slice(0, 40) : undefined;
};
const codec = (v: unknown) => String(v ?? '').toLowerCase().slice(0, 30);

/** Infos fournies par Xtream (get_vod_info / get_series_info : champs video, audio, duration_secs) */
export function xtreamMedia(info: Record<string, unknown> | undefined): MediaInfo | undefined {
  const v = info?.video as Record<string, unknown> | undefined;
  const a = info?.audio as Record<string, unknown> | undefined;
  if (!v?.codec_name && !a?.codec_name) return undefined;
  return {
    ...(v?.codec_name ? { video: { codec: codec(v.codec_name), width: num(v.width), height: num(v.height) } } : {}),
    audio: a?.codec_name ? [{ codec: codec(a.codec_name), channels: num(a.channels), language: lang(a.tags) }] : [],
    duration: num(info?.duration_secs),
  };
}

const INPUT_ARGS = ['-user_agent', USER_AGENT, '-protocol_whitelist', 'http,https,tcp,tls,crypto'];

/** Lit les pistes d'un fichier chez le fournisseur (ffprobe ne télécharge que l'en-tête) */
export function probe(url: string, timeoutMs = 20_000): Promise<MediaInfo | null> {
  if (!hasFfmpeg() || !/^https?:\/\//i.test(url)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const args = ['-v', 'error', ...INPUT_ARGS, '-show_entries', 'stream=codec_type,codec_name,width,height,channels:stream_tags=language,title:format=duration', '-of', 'json', url];
    const p = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => {
      if (out.length < 200_000) out += d;
    });
    p.on('error', () => resolve(null));
    p.on('close', (status) => {
      clearTimeout(timer);
      if (status !== 0) return resolve(null);
      try {
        const data = JSON.parse(out) as { streams?: Record<string, unknown>[]; format?: { duration?: string } };
        const streams = data.streams ?? [];
        const v = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png');
        resolve({
          ...(v ? { video: { codec: codec(v.codec_name), width: num(v.width), height: num(v.height) } } : {}),
          audio: streams
            .filter((s) => s.codec_type === 'audio')
            .slice(0, 8)
            .map((s) => ({ codec: codec(s.codec_name), channels: num(s.channels), language: lang(s.tags), title: title(s.tags) })),
          duration: num(data.format?.duration),
        });
      } catch {
        resolve(null);
      }
    });
  });
}

/** Ce qu'en voit le client : pistes, et si le son doit être converti */
export function mediaView(m: MediaInfo | null | undefined) {
  // canConvert : ffmpeg est là (le lecteur peut proposer « Activer le son » même sans détail connu)
  if (!m) return { known: false as const, convert: false, canConvert: hasFfmpeg() };
  const videoOk = !m.video || VIDEO_OK.has(m.video.codec);
  const audioOk = m.audio.length === 0 || AUDIO_OK.has(m.audio[0].codec);
  return { known: true as const, ...m, videoOk, audioOk, convert: !audioOk && hasFfmpeg(), canConvert: hasFfmpeg() };
}

// --- Conversion du son ---

const MAX_JOBS = 3;
const jobs: ChildProcess[] = [];

/**
 * /transcode/<jeton>/<ref>?t=<secondes>&a=<piste audio> : le même lien chiffré que le relais, lu par ffmpeg à partir
 * de t ; image recopiée, son en AAC stéréo, envoyé en MP4 fragmenté (lisible au fil de l'eau).
 * Un déplacement dans le film relance une conversion à la nouvelle position.
 */
export function handleTranscode(req: Request, res: Response) {
  if (!tokenValid(String(req.params.token))) return res.status(403).json({ error: 'Lien de lecture expiré' });
  const upstream = decrypt(String(req.params.ref));
  if (!upstream || !/^https?:\/\//i.test(upstream)) return res.status(400).json({ error: 'Lien invalide' });
  if (!hasFfmpeg()) return res.status(501).json({ error: 'Conversion indisponible (ffmpeg absent)' });
  const t = Math.max(0, Math.min(Number(req.query.t) || 0, 86_400));
  // Piste audio choisie (0 = la première du fichier)
  const a = Math.max(0, Math.min(Math.floor(Number(req.query.a) || 0), 15));

  // Peu de conversions en même temps : la plus ancienne cède sa place
  while (jobs.length >= MAX_JOBS) jobs.shift()?.kill('SIGKILL');
  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    ...INPUT_ARGS,
    ...(t > 0 ? ['-ss', t.toFixed(1)] : []),
    '-i', upstream,
    '-map', '0:v:0', '-map', `0:a:${a}?`,
    '-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    '-avoid_negative_ts', 'make_zero',
    '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    'pipe:1',
  ];
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  jobs.push(p);
  let err = '';
  p.stderr.on('data', (d) => {
    if (err.length < 2000) err += d;
  });
  const done = () => {
    const i = jobs.indexOf(p);
    if (i >= 0) jobs.splice(i, 1);
  };
  p.on('error', () => {
    done();
    if (!res.headersSent) res.status(500).json({ error: 'Conversion impossible' });
  });
  p.on('close', (code, signal) => {
    done();
    if (!code || signal) return res.end();
    let host = '?';
    try {
      host = new URL(upstream).host;
    } catch {
      /* URL illisible */
    }
    // Hôte seulement : l'URL du fournisseur contient les identifiants
    console.warn(`Conversion du son : échec pour ${host} (${err.replace(/https?:\/\/\S+/g, '<url>').trim().slice(0, 200)})`);
    if (!res.headersSent) res.status(502).json({ error: 'Conversion impossible' });
    else res.end();
  });
  res.on('close', () => p.kill('SIGKILL'));
  p.stdout.once('data', () => res.status(200).set({ 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }));
  p.stdout.pipe(res, { end: false });
}
