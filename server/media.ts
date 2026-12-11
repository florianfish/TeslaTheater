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
  /**
   * Sous-titres en texte (SRT, ASS, WebVTT…), convertibles pour le navigateur ; index = 0:s:N
   * (les sous-titres en image, PGS / VobSub, ne sont pas listés)
   */
  subtitles?: { index: number; codec: string; language?: string; title?: string; forced?: boolean }[];
  /** Durée totale (secondes), si connue */
  duration?: number;
}

const TEXT_SUBTITLES = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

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
    const args = ['-v', 'error', ...INPUT_ARGS, '-show_entries', 'stream=codec_type,codec_name,width,height,channels:stream_disposition=forced:stream_tags=language,title:format=duration', '-of', 'json', url];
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
          subtitles: streams
            .filter((s) => s.codec_type === 'subtitle')
            .map((s, index) => ({
              index,
              codec: codec(s.codec_name),
              language: lang(s.tags),
              title: title(s.tags),
              forced: (s.disposition as { forced?: number } | undefined)?.forced === 1,
            }))
            .filter((s) => TEXT_SUBTITLES.has(s.codec))
            .slice(0, 12),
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

/**
 * Image clé à partir de laquelle la conversion démarre pour la position t : l'image est recopiée
 * (pas réencodée), donc elle commence forcément sur une image clé. Le lecteur s'en sert comme origine.
 */
export function keyframeBefore(url: string, t: number, timeoutMs = 8000): Promise<number> {
  if (t <= 0) return Promise.resolve(0);
  return new Promise((resolve) => {
    const args = ['-v', 'error', ...INPUT_ARGS, '-read_intervals', `${t.toFixed(3)}%+#1`, '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', url];
    const p = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => {
      if (out.length < 1000) out += d;
    });
    p.on('error', () => resolve(t));
    p.on('close', () => {
      clearTimeout(timer);
      const k = parseFloat(out);
      resolve(Number.isFinite(k) && k >= 0 && k <= t + 0.5 && k > t - 60 ? k : t);
    });
  });
}

/** /transcode/<jeton>/<ref>/start?t= : position exacte (image clé) où démarrera la conversion */
export async function handleTranscodeStart(req: Request, res: Response) {
  if (!tokenValid(String(req.params.token))) return res.status(403).json({ error: 'Lien de lecture expiré' });
  const upstream = decrypt(String(req.params.ref));
  if (!upstream || !/^https?:\/\//i.test(upstream)) return res.status(400).json({ error: 'Lien invalide' });
  if (!hasFfmpeg()) return res.status(501).json({ error: 'Conversion indisponible (ffmpeg absent)' });
  const t = Math.max(0, Math.min(Number(req.query.t) || 0, 86_400));
  res.set('Cache-Control', 'no-store').json({ start: await keyframeBefore(upstream, t) });
}

const MAX_JOBS = 3;
const jobs: ChildProcess[] = [];

// Sous-titres sortis par la même conversion (une seule connexion chez le fournisseur), en WebVTT,
// lus par le lecteur au fil de la lecture : /subtitles/<jeton>/<sid>?from=<caractères déjà reçus>
const subtitles = new Map<string, { text: string; done: boolean; at: number }>();
const MAX_SUBTITLE_CHARS = 2_000_000;
const SID = /^[a-z0-9]{8,32}$/;

export function handleSubtitles(req: Request, res: Response) {
  if (!tokenValid(String(req.params.token))) return res.status(403).json({ error: 'Lien de lecture expiré' });
  const s = subtitles.get(String(req.params.sid));
  const from = Math.max(0, Math.floor(Number(req.query.from) || 0));
  res.set('Cache-Control', 'no-store').json({ text: s ? s.text.slice(from) : '', done: s?.done ?? false });
}

/**
 * /transcode/<jeton>/<ref>?t=<secondes>&a=<piste audio>[&s=<sous-titres>&sid=<id>] : le même lien chiffré que le relais, lu par ffmpeg à partir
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
  // Sous-titres (0:s:N) et identifiant choisi par le lecteur pour les relire
  const sid = String(req.query.sid ?? '');
  const sub = req.query.s !== undefined && SID.test(sid) ? Math.max(0, Math.min(Math.floor(Number(req.query.s) || 0), 31)) : null;

  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    ...INPUT_ARGS,
    // Horodatages du film conservés : sous-titres en temps absolu ; le MP4, lui, commence à 0 (= t, une image clé)
    '-copyts', '-start_at_zero',
    // t vient de /start (une image clé) : demandée pile, ffmpeg repartirait de l'image clé d'avant
    ...(t > 0 ? ['-ss', (t + 0.01).toFixed(3)] : []),
    '-i', upstream,
    '-map', '0:v:0', '-map', `0:a:${a}?`,
    '-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    'pipe:1',
    ...(sub !== null ? ['-map', `0:s:${sub}?`, '-c:s', 'webvtt', '-f', 'webvtt', '-flush_packets', '1', 'pipe:3'] : []),
  ];
  const p = runFfmpeg(res, upstream, args, 'video/mp4', 'Conversion du son', sub !== null);
  if (sub !== null) {
    while (subtitles.size >= 20) subtitles.delete(subtitles.keys().next().value!);
    const entry = { text: '', done: false, at: Date.now() };
    subtitles.set(sid, entry);
    const out = p.stdio[3] as NodeJS.ReadableStream;
    out.on('data', (d) => {
      if (entry.text.length < MAX_SUBTITLE_CHARS) entry.text += String(d);
    });
    out.on('error', () => {});
    p.on('close', () => {
      entry.done = true;
    });
  }
}

/**
 * Lance ffmpeg (sans shell) et envoie sa sortie : la plus ancienne conversion cède sa place au-delà
 * de MAX_JOBS, ffmpeg est arrêté quand le lecteur ferme la requête. Journal : hôte seulement.
 */
function runFfmpeg(res: Response, upstream: string, args: string[], contentType: string, label: string, fd3 = false): ChildProcess {
  while (jobs.length >= MAX_JOBS) jobs.shift()?.kill('SIGKILL');
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe', fd3 ? 'pipe' : 'ignore'] });
  jobs.push(p);
  let err = '';
  p.stderr!.on('data', (d) => {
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
    console.warn(`${label} : échec pour ${host} (${err.replace(/https?:\/\/\S+/g, '<url>').trim().slice(0, 200)})`);
    if (!res.headersSent) res.status(502).json({ error: 'Conversion impossible' });
    else res.end();
  });
  res.on('close', () => p.kill('SIGKILL'));
  p.stdout!.once('data', () => res.status(200).set({ 'Content-Type': contentType, 'Cache-Control': 'no-store' }));
  p.stdout!.pipe(res, { end: false });
  return p;
}

/**
 * /audio/<jeton>/<ref> : chaîne en direct, son seul (AAC 128 kbit/s, ADTS) ; l'image n'est ni lue ni
 * envoyée, d'où un débit bien plus faible. Écoute possible en roulant (aucune vidéo affichée).
 */
export function handleAudio(req: Request, res: Response) {
  if (!tokenValid(String(req.params.token))) return res.status(403).json({ error: 'Lien de lecture expiré' });
  const upstream = decrypt(String(req.params.ref));
  if (!upstream || !/^https?:\/\//i.test(upstream)) return res.status(400).json({ error: 'Lien invalide' });
  if (!hasFfmpeg()) return res.status(501).json({ error: 'Audio seul indisponible (ffmpeg absent)' });
  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    ...INPUT_ARGS,
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10',
    '-i', upstream,
    '-vn', '-sn', '-dn', '-map', '0:a:0',
    '-c:a', 'aac', '-ac', '2', '-b:a', '128k',
    '-f', 'adts', '-flush_packets', '1',
    'pipe:1',
  ];
  runFfmpeg(res, upstream, args, 'audio/aac', 'Audio seul');
}
