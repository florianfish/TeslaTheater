import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'crypto';
import { spawnSync } from 'child_process';
import { FAKE_PASS, startFakeIptv } from './fake-iptv';

// Valeurs jetables générées à chaque exécution
const ADMIN_PW = randomBytes(16).toString('hex');
const WRONG = randomBytes(8).toString('hex');
const URL_MARKER = randomBytes(8).toString('hex');

// DATA_DIR et options avant le chargement du serveur
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiptv-api-'));
process.env.DATA_DIR = dataDir;
const BASE_OPTIONS = { admin_password: ADMIN_PW, pin_code: '2468', session_days: 90, lock_minutes: 30 };
/** Options de l'add-on, relues à chaque requête par le serveur */
const setOptions = (extra: Record<string, unknown> = {}) =>
  fs.writeFileSync(path.join(dataDir, 'options.json'), JSON.stringify({ ...BASE_OPTIONS, ...extra }));
setOptions();

let server: Server;
let base = '';
let iptv: Awaited<ReturnType<typeof startFakeIptv>>;

/** Client HTTP avec ses propres cookies (un par appareil) */
function client() {
  const jar = new Map<string, string>();
  const call = async (route: string, init: { method?: string; body?: unknown; raw?: boolean; headers?: Record<string, string> } = {}) => {
    const res = await fetch(base + route, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    const text = await res.text();
    let body: any = text;
    if (!init.raw) {
      try {
        body = JSON.parse(text);
      } catch {
        /* texte brut */
      }
    }
    return { status: res.status, body, headers: res.headers, cookies: res.headers.getSetCookie() };
  };
  return { call, jar };
}

beforeAll(async () => {
  iptv = await startFakeIptv();
  const { createApp } = await import('../server/app');
  server = createApp({ version: 'test' }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
  iptv?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const car = client();
const admin = client();
const stranger = client();

describe('accès refusé sans jumelage', () => {
  it('santé publique, le reste fermé', async () => {
    expect((await stranger.call('/api/health')).body).toEqual({ status: 'ok', version: 'test' });
    expect((await stranger.call('/api/me')).body.role).toBe('none');
    for (const route of ['/api/channels', '/api/sources', '/api/devices']) {
      expect((await stranger.call(route)).status).toBe(401);
    }
    expect((await stranger.call('/api/sources', { body: { type: 'm3u', url: 'http://x' } })).status).toBe(401);
    expect((await stranger.call('/api/pair/approve', { body: { code: 'AAA-AAA' } })).status).toBe(401);
  });

  it("n'est pas indexé", async () => {
    const r = await stranger.call('/robots.txt', { raw: true });
    expect(r.body).toContain('Disallow: /');
    expect(r.headers.get('x-robots-tag')).toContain('noindex');
  });
});

describe('administrateur', () => {
  it('refuse un mauvais mot de passe', async () => {
    const r = await admin.call('/api/admin/login', { body: { password: WRONG } });
    expect(r.status).toBe(401);
    expect(admin.jar.size).toBe(0);
  });

  it('se connecte avec un cookie HttpOnly', async () => {
    const r = await admin.call('/api/admin/login', { body: { password: ADMIN_PW } });
    expect(r.status).toBe(200);
    expect(r.cookies[0]).toMatch(/tiptv_admin=.+HttpOnly; SameSite=Lax/);
    expect((await admin.call('/api/me')).body.role).toBe('admin');
  });
});

describe('jumelage et code PIN', () => {
  let pairing: { id: string; code: string; approveUrl: string };

  it('la voiture demande un jumelage et affiche un QR code', async () => {
    pairing = (await car.call('/api/pair/start', { body: { name: 'Tesla' } })).body;
    expect(pairing.code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    expect(pairing.approveUrl).toBe(`${base}/#/approuver?code=${pairing.code}`);
    const qr = await car.call(`/api/pair/${pairing.id}/qr.svg`, { raw: true });
    expect(qr.headers.get('content-type')).toContain('image/svg+xml');
    expect((await car.call(`/api/pair/${pairing.id}`)).body.status).toBe('pending');
  });

  it("un inconnu ne peut pas approuver ; l'administrateur oui", async () => {
    expect((await stranger.call('/api/pair/approve', { body: { code: pairing.code } })).status).toBe(401);
    expect((await admin.call('/api/pair/approve', { body: { code: 'ZZZ-ZZZ' } })).status).toBe(404);
    const r = await admin.call('/api/pair/approve', { body: { code: pairing.code.toLowerCase().replace('-', ''), name: 'Model Y' } });
    expect(r.status).toBe(200);
    expect(r.body.device.name).toBe('Model Y');
    // Code à usage unique
    expect((await admin.call('/api/pair/approve', { body: { code: pairing.code } })).status).toBe(404);
  });

  it('la voiture récupère son cookie une seule fois, puis doit saisir le PIN', async () => {
    const r = await car.call(`/api/pair/${pairing.id}`);
    expect(r.body.status).toBe('approved');
    expect(r.cookies[0]).toMatch(/tiptv_device=.+HttpOnly/);
    expect((await stranger.call(`/api/pair/${pairing.id}`)).body.status).toBe('expired');
    const me = (await car.call('/api/me')).body;
    expect(me).toMatchObject({ role: 'device', locked: true, pinEnabled: true, pinLength: 4 });
    expect((await car.call('/api/channels')).status).toBe(423);
  });

  it('mauvais PIN : tentatives décomptées ; bon PIN : déverrouillé', async () => {
    const bad = await car.call('/api/unlock', { body: { pin: '0000' } });
    expect(bad.status).toBe(403);
    expect(bad.body.attemptsLeft).toBe(4);
    expect((await car.call('/api/unlock', { body: { pin: '2468' } })).body.ok).toBe(true);
    expect((await car.call('/api/me')).body.locked).toBe(false);
  });
});

describe('sources', () => {
  it('aperçu M3U : TV en direct seulement, filtre FR / FRANCE', async () => {
    const r = await car.call('/api/sources/preview', {
      body: { type: 'm3u', url: `${iptv.base}/playlist.m3u`, tags: ['FR', 'FRANCE'] },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 9, live: 5, kept: 3 });
    expect(r.body.sample).toEqual(['Info Continu', 'Sport Direct HD', 'Ciné, Prime']);
  });

  it("refuse ce qui n'est pas une playlist", async () => {
    const r = await car.call('/api/sources/preview', { body: { type: 'm3u', url: `${iptv.base}/not-a-playlist` } });
    expect(r.status).toBe(422);
    expect((await car.call('/api/sources/preview', { body: { type: 'm3u', url: 'ftp://x' } })).status).toBe(422);
  });

  it('Xtream : identifiants refusés, puis acceptés', async () => {
    const wrong = await car.call('/api/sources', {
      body: { type: 'xtream', server: iptv.base, username: 'u', password: WRONG, tags: ['FR'] },
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error).toMatch(/refusés/);
    const ok = await car.call('/api/sources', {
      body: { type: 'xtream', name: 'Abonnement', server: iptv.base, username: 'u', password: FAKE_PASS, tags: ['FR', 'FRANCE'] },
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ name: 'Abonnement', type: 'xtream', active: true, channelCount: 2, totalCount: 3 });
    // Films et séries jamais demandés au fournisseur
    expect(iptv.requests.some((r) => /get_vod|get_series/.test(r))).toBe(false);
  });

  it('ajoute une M3U ; aucune URL ni identifiant ne ressort', async () => {
    const r = await car.call('/api/sources', {
      body: { type: 'm3u', name: 'Ma playlist', url: `${iptv.base}/playlist.m3u?key=${URL_MARKER}`, tags: ['fr', 'france'] },
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ active: false, channelCount: 3, tags: ['FR', 'FRANCE'] });
    const list = await car.call('/api/sources');
    expect(JSON.stringify(list.body)).not.toMatch(new RegExp(`${URL_MARKER}|${FAKE_PASS}|playlist\\.m3u`));
    const onDisk = fs.readFileSync(path.join(dataDir, 'store.json'), 'utf-8') + fs.readdirSync(path.join(dataDir, 'channels')).map((f) => fs.readFileSync(path.join(dataDir, 'channels', f), 'utf-8')).join('');
    expect(onDisk).not.toMatch(new RegExp(`${URL_MARKER}|${FAKE_PASS}`));
  });

  it('change de source active et modifie le filtre', async () => {
    const [, m3u] = (await car.call('/api/sources')).body;
    expect((await car.call(`/api/sources/${m3u.id}/activate`, { body: {} })).status).toBe(200);
    const ch = (await car.call('/api/channels')).body;
    expect(ch.source.name).toBe('Ma playlist');
    expect(ch.channels.map((c: any) => c.name)).toEqual(['Info Continu', 'Sport Direct HD', 'Ciné, Prime']);
    expect(ch.channels[0].logo).toMatch(/^logo\//);
    const r = await car.call(`/api/sources/${m3u.id}/tags`, { method: 'PUT', body: { tags: ['FR'] } });
    expect(r.body.channelCount).toBe(2);
  });
});

describe('films', () => {
  let xtream: any;
  let m3u: any;
  let movies: any;

  it('activés sur la source Xtream : seuls les films FR sont gardés', async () => {
    [xtream, m3u] = (await car.call('/api/sources')).body;
    expect(xtream.movies).toBe(false);
    const r = await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: true } });
    expect(r.body).toMatchObject({ movies: true, movieCount: 3, channelCount: 2 });
    expect(iptv.requests.some((q) => q.includes('get_vod_streams'))).toBe(true);
    expect(iptv.requests.some((q) => q.includes('get_series'))).toBe(false);
  });

  it('catalogue de la source active, sans URL ni identifiant', async () => {
    await car.call(`/api/sources/${xtream.id}/activate`, { body: {} });
    movies = (await car.call('/api/movies')).body;
    expect(movies.total).toBe(2);
    expect(movies.groups).toEqual([{ name: 'FR| FILMS RÉCENTS', count: 2 }]);
    // Deux versions d'« Été indien » : une seule affiche
    expect(movies.movies[0]).toMatchObject({ name: 'Été indien', year: '2021', rating: '7.4', versions: 2 });
    expect(movies.movies[1].versions).toBeUndefined();
    expect(movies.movies[1]).toMatchObject({ name: 'Le Grand Voyage', year: '2019', rating: '' });
    expect(movies.movies[0].poster).toMatch(/^logo\//);
    expect(JSON.stringify(movies.movies)).not.toMatch(new RegExp(`${FAKE_PASS}|127\\.0\\.0\\.1`));
    const disk = fs.readdirSync(path.join(dataDir, 'movies')).map((f) => fs.readFileSync(path.join(dataDir, 'movies', f), 'utf-8')).join('');
    expect(disk).not.toContain(FAKE_PASS);
  });

  it('recherche sans accents, pagination', async () => {
    const r = (await car.call('/api/movies?q=ETE')).body;
    expect(r.movies.map((m: any) => m.name)).toEqual(['Été indien']);
    const page = (await car.call('/api/movies?offset=1&limit=1')).body;
    expect(page.movies.map((m: any) => m.name)).toEqual(['Le Grand Voyage']);
    expect(page.total).toBe(2);
  });

  it('fiche détaillée lue à la demande', async () => {
    const r = (await car.call(`/api/movies/${movies.movies[0].id}`)).body;
    expect(r).toMatchObject({ name: 'Été indien', plot: 'Un été au bord de la mer.', genre: 'Drame', duration: '01:42:00' });
    expect(r.backdrop).toMatch(/^logo\//);
    expect(r.versions).toEqual([
      { id: movies.movies[0].id, name: 'Été indien', group: 'FR| FILMS RÉCENTS', label: '' },
      { id: expect.any(String), name: 'Été Indien 4K VOSTFR', group: 'FR| FILMS RÉCENTS', label: '4K · VOSTFR' },
    ]);
    expect((await car.call(`/api/movies/${r.versions[1].id}`)).body.versions).toEqual(r.versions);
    expect((await car.call(`/api/movies/${movies.movies[1].id}`)).body.versions).toEqual([]);
    expect((await car.call('/api/movies/inconnu-m0')).status).toBe(404);
    expect((await stranger.call(`/api/movies/${movies.movies[0].id}`)).status).toBe(401);
  });

  it('lecture du fichier par plages, via le relais', async () => {
    const play = (await car.call(`/api/movies/${movies.movies[0].id}/play`)).body;
    expect(play.kind).toBe('file');
    expect(play.url).not.toContain(FAKE_PASS);
    const res = await fetch(`${base}/${play.url}`, { headers: { Range: 'bytes=4-11' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 4-11/1000');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(await res.text()).toBe('FILMFILM');
    const mkv = (await car.call(`/api/movies/${movies.movies[1].id}/play`)).body;
    expect((await fetch(`${base}/${mkv.url}`)).headers.get('content-type')).toBe('video/webm');
  });

  it('nouveautés : les plus récents d’abord, une affiche par film', async () => {
    const r = (await car.call('/api/movies?sort=recent')).body;
    expect(r.hasRecent).toBe(true);
    // Le Grand Voyage (le plus récent), puis la version 4K d'Été indien, ajoutée après l'originale
    expect(r.movies.map((m: any) => m.name)).toEqual(['Le Grand Voyage', 'Été Indien 4K VOSTFR']);
    expect(r.movies[1].versions).toBe(2);
  });

  it('M3U : les entrées /movie/ deviennent des films ; désactivés, ils disparaissent', async () => {
    const r = await car.call(`/api/sources/${m3u.id}/movies`, { method: 'PUT', body: { enabled: true } });
    expect(r.body.movieCount).toBe(1);
    const off = await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: false } });
    expect(off.body.movieCount).toBe(0);
    expect((await car.call('/api/movies')).body.total).toBe(0);
    await car.call(`/api/sources/${m3u.id}/activate`, { body: {} });
    expect((await car.call('/api/movies')).body.movies.map((m: any) => m.name)).toEqual(['Un film']);
  });
});

describe('séries', () => {
  let xtream: any;
  let m3u: any;

  it('Xtream : catalogue filtré, saisons et épisodes lus à la demande', async () => {
    [xtream, m3u] = (await car.call('/api/sources')).body;
    const r = await car.call(`/api/sources/${xtream.id}/series`, { method: 'PUT', body: { enabled: true } });
    expect(r.body).toMatchObject({ series: true, seriesCount: 1 });
    await car.call(`/api/sources/${xtream.id}/activate`, { body: {} });
    const list = (await car.call('/api/series')).body;
    expect(list.series).toEqual([expect.objectContaining({ name: 'Les Voisins', year: '2022', rating: '8' })]);
    expect(list.series[0].poster).toMatch(/^logo\//);
    expect((await car.call('/api/series?sort=recent')).body.series.map((x: any) => x.name)).toEqual(['Les Voisins']);
    const detail = (await car.call(`/api/series/${list.series[0].id}`)).body;
    expect(detail).toMatchObject({ name: 'Les Voisins', plot: 'Une rue, des voisins.', genre: 'Comédie' });
    expect(detail.seasons.map((s: any) => [s.season, s.episodes.map((e: any) => e.title)])).toEqual([
      [1, ['Arrivée', 'La fête']],
      [2, ['Retour']],
    ]);
    const ep = detail.seasons[1].episodes[0];
    const play = (await car.call(`/api/series/${list.series[0].id}/episodes/${ep.id}/play`)).body;
    expect(play.kind).toBe('file');
    expect(play.url).not.toContain(FAKE_PASS);
    const res = await fetch(`${base}/${play.url}`, { headers: { Range: 'bytes=0-3' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-type')).toBe('video/webm');
    expect(iptv.requests.some((q) => q.includes('/series/u/') && q.endsWith('/9002.mkv'))).toBe(true);
    expect((await car.call(`/api/series/${list.series[0].id}/episodes/x1/play`)).status).toBe(404);
  });

  it('M3U : épisodes regroupés par série et triés', async () => {
    const r = await car.call(`/api/sources/${m3u.id}/series`, { method: 'PUT', body: { enabled: true } });
    expect(r.body.seriesCount).toBe(1);
    await car.call(`/api/sources/${m3u.id}/activate`, { body: {} });
    const list = (await car.call('/api/series')).body;
    expect(list.series.map((s: any) => s.name)).toEqual(['Le Bureau']);
    const detail = (await car.call(`/api/series/${list.series[0].id}`)).body;
    expect(detail.seasons).toEqual([
      { season: 1, episodes: [expect.objectContaining({ episode: 1, title: 'Le départ' }), expect.objectContaining({ episode: 2, title: '' })] },
    ]);
    const play = (await car.call(`/api/series/${list.series[0].id}/episodes/${detail.seasons[0].episodes[0].id}/play`)).body;
    expect((await fetch(`${base}/${play.url}`, { headers: { Range: 'bytes=0-3' } })).status).toBe(206);
    const disk = fs.readdirSync(path.join(dataDir, 'series')).map((f) => fs.readFileSync(path.join(dataDir, 'series', f), 'utf-8')).join('');
    expect(disk).not.toMatch(new RegExp(`${FAKE_PASS}|series/u/`));
  });
});

describe('détail son / vidéo et conversion du son', () => {
  const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

  it('Xtream : pistes annoncées par le fournisseur (film et épisode)', async () => {
    const [xtream, m3u] = (await car.call('/api/sources')).body;
    await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: true } });
    await car.call(`/api/sources/${xtream.id}/activate`, { body: {} });
    try {
      const movie = (await car.call('/api/movies')).body.movies[0];
      const m = (await car.call(`/api/movies/${movie.id}/media`)).body;
      expect(m).toMatchObject({
        known: true,
        video: { codec: 'hevc', width: 3840, height: 2160 },
        audio: [{ codec: 'eac3', channels: 6, language: 'fre' }],
        duration: 6120,
        videoOk: false,
        audioOk: false,
        convert: ffmpeg,
      });
      // La fiche du film ne mélange pas ces infos
      expect((await car.call(`/api/movies/${movie.id}`)).body.media).toBeUndefined();
      const series = (await car.call('/api/series')).body.series[0];
      const ep = (await car.call(`/api/series/${series.id}/episodes/x9001/media`)).body;
      expect(ep).toMatchObject({ known: true, video: { codec: 'h264', height: 720 }, audio: [{ codec: 'aac' }], videoOk: true, audioOk: true, convert: false });
      expect((await stranger.call(`/api/movies/${movie.id}/media`)).status).toBe(401);
    } finally {
      await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: false } });
      await car.call(`/api/sources/${m3u.id}/activate`, { body: {} });
    }
  });

  it.skipIf(!ffmpeg)('M3U : pistes lues par ffprobe, son AC3 converti en AAC (MP4)', async () => {
    const mkv = path.join(dataDir, 'clip.mkv');
    const srt = path.join(dataDir, 'fr.srt');
    fs.writeFileSync(srt, '1\n00:00:03,000 --> 00:00:04,500\nBonjour à tous\n\n2\n00:00:05,000 --> 00:00:05,800\n<i>Fin</i>\n');
    const made = spawnSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-i', srt, '-map', '0', '-map', '1', '-map', '2', '-map', '3',
      '-t', '6', '-c:v', 'libx264', '-g', '25', '-pix_fmt', 'yuv420p', '-c:a:0', 'ac3', '-ac:a:0', '6', '-c:a:1', 'aac',
      '-metadata:s:a:0', 'language=fre', '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=VO', '-c:s', 'srt', '-metadata:s:s:0', 'language=fre', '-y', mkv,
    ]);
    expect(made.status).toBe(0);
    iptv.setMovie(fs.readFileSync(mkv));

    const movie = (await car.call('/api/movies')).body.movies[0];
    expect(movie.name).toBe('Un film');
    // Le lecteur ne déclenche pas d'analyse : rien n'est encore connu
    expect((await car.call(`/api/movies/${movie.id}/media?probe=0`)).body).toEqual({ known: false, convert: false, canConvert: true });
    const m = (await car.call(`/api/movies/${movie.id}/media`)).body;
    expect(m).toMatchObject({ known: true, video: { codec: 'h264', width: 320, height: 240 }, audio: [{ codec: 'ac3', channels: 6, language: 'fre' }, { codec: 'aac', language: 'eng', title: 'VO' }], videoOk: true, audioOk: false, convert: true });
    expect(m.subtitles).toEqual([{ index: 0, codec: 'subrip', language: 'fre', forced: false }]);
    expect(m.duration).toBeCloseTo(6, 0);
    expect((await car.call(`/api/movies/${movie.id}/media?probe=0`)).body.known).toBe(true);
    expect(JSON.stringify(m)).not.toMatch(/127\.0\.0\.1|\/movie\//);

    const play = (await car.call(`/api/movies/${movie.id}/play`)).body;
    const res = await fetch(`${base}/${play.url.replace(/^stream\//, 'transcode/')}?t=2`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    const out = Buffer.from(await res.arrayBuffer());
    expect(out.subarray(4, 8).toString()).toBe('ftyp');
    const mp4 = path.join(dataDir, 'out.mp4');
    fs.writeFileSync(mp4, out);
    const streamsOf = (file: string) =>
      JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,channels:stream_tags=language', '-of', 'json', file], { encoding: 'utf-8' }).stdout).streams;
    expect(streamsOf(mp4)).toEqual([
      expect.objectContaining({ codec_name: 'h264' }),
      expect.objectContaining({ codec_name: 'aac', channels: 2, tags: expect.objectContaining({ language: 'fre' }) }),
    ]);
    // Autre piste audio (VO) : a=1
    const vo = await fetch(`${base}/${play.url.replace(/^stream\//, 'transcode/')}?t=0&a=1`);
    fs.writeFileSync(mp4, Buffer.from(await vo.arrayBuffer()));
    expect(streamsOf(mp4)[1]).toMatchObject({ codec_name: 'aac', tags: expect.objectContaining({ language: 'eng' }) });

    // Départ sur l'image clé précédente (une par seconde dans ce fichier) : origine exacte pour le lecteur
    const [, tok] = play.url.split('/');
    expect((await car.call(`/${play.url.replace(/^stream\//, 'transcode/')}/start?t=2.6`)).body.start).toBeCloseTo(2, 1);
    expect((await car.call(`/${play.url.replace(/^stream\//, 'transcode/')}/start?t=0`)).body).toEqual({ start: 0 });
    expect((await car.call(`/transcode/faux.jeton/${play.url.split('/')[2]}/start?t=3`)).status).toBe(403);

    // Sous-titres sortis par la même conversion, en temps du film, relus par morceaux
    const sid = randomBytes(8).toString('hex');
    await (await fetch(`${base}/${play.url.replace(/^stream\//, 'transcode/')}?t=2&a=0&s=0&sid=${sid}`)).arrayBuffer();
    const subs = (await car.call(`/subtitles/${tok}/${sid}`)).body;
    expect(subs.text).toMatch(/^WEBVTT/);
    expect(subs.text).toMatch(/00:03\.0\d\d --> 00:04\.5\d\d\nBonjour à tous/);
    expect(subs.text).toContain('<i>Fin</i>');
    expect((await car.call(`/subtitles/${tok}/${sid}?from=${subs.text.length}`)).body).toEqual({ text: '', done: true });
    expect((await car.call(`/subtitles/faux.jeton/${sid}`)).status).toBe(403);

    // Même protection que le relais : jeton signé, lien chiffré
    const [, token, ref] = play.url.split('/');
    expect((await fetch(`${base}/transcode/faux.jeton/${ref}`)).status).toBe(403);
    expect((await fetch(`${base}/transcode/${token}/${Buffer.from('http://exemple.com/').toString('base64url')}`)).status).toBe(400);
  });
});

describe('audio seul (chaînes en direct)', () => {
  const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

  it.skipIf(!ffmpeg)('ne garde que le son du flux HLS, en AAC', async () => {
    const dir = fs.mkdtempSync(path.join(dataDir, 'hls-'));
    const made = spawnSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '6', '-c:v', 'libx264', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2',
      '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(dir, 'seg-%d.ts'), path.join(dir, 'index.m3u8'),
    ]);
    expect(made.status).toBe(0);
    iptv.setHls(dir);
    try {
      const channel = (await car.call('/api/channels')).body.channels.find((c: any) => c.name === 'Info Continu');
      const play = (await car.call(`/api/channels/${encodeURIComponent(channel.id)}/play`)).body;
      expect(play.audioOnly).toBe(true);
      const res = await fetch(`${base}/${play.url.replace(/^stream\//, 'audio/')}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('audio/aac');
      const out = path.join(dir, 'out.aac');
      fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
      const probe = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,channels:format=duration', '-of', 'json', out], { encoding: 'utf-8' }).stdout);
      expect(probe.streams).toEqual([expect.objectContaining({ codec_type: 'audio', codec_name: 'aac', channels: 2 })]);
      expect(Number(probe.format.duration)).toBeGreaterThan(4);
      expect((await fetch(`${base}/audio/faux.jeton/${play.url.split('/')[2]}`)).status).toBe(403);
    } finally {
      iptv.setHls(null);
    }
  });
});

describe('recherche globale', () => {
  it('chaînes, films et séries de la source active, sans accents', async () => {
    const [xtream, m3u] = (await car.call('/api/sources')).body;
    await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: true } });
    await car.call(`/api/sources/${xtream.id}/activate`, { body: {} });
    try {
      const r = (await car.call('/api/search?q=ete')).body;
      // « Été indien » et sa version 4K : une seule affiche
      expect(r.movies).toEqual([expect.objectContaining({ name: 'Été indien', versions: 2 })]);
      expect(r.channels).toEqual([]);
      expect((await car.call('/api/search?q=voisins')).body.series).toEqual([expect.objectContaining({ name: 'Les Voisins' })]);
      const tv = (await car.call('/api/search?q=CHAINE')).body.channels;
      expect(tv).toEqual([expect.objectContaining({ name: 'Chaîne 1' })]);
      expect(JSON.stringify(tv)).not.toMatch(/127\.0\.0\.1|FAKE/);
      expect((await car.call('/api/search?q=e')).body).toEqual({ channels: [], movies: [], series: [] });
      expect((await stranger.call('/api/search?q=ete')).status).toBe(401);
    } finally {
      await car.call(`/api/sources/${xtream.id}/movies`, { method: 'PUT', body: { enabled: false } });
      await car.call(`/api/sources/${m3u.id}/activate`, { body: {} });
    }
  });
});

describe('lecture directe (option direct_play)', () => {
  const plays = async () => {
    const channel = (await car.call('/api/channels')).body.channels[0];
    const movie = (await car.call('/api/movies')).body.movies[0];
    const series = (await car.call('/api/series')).body.series[0];
    const ep = (await car.call(`/api/series/${series.id}`)).body.seasons[0].episodes[0];
    return Promise.all([
      car.call(`/api/channels/${encodeURIComponent(channel.id)}/play`),
      car.call(`/api/movies/${encodeURIComponent(movie.id)}/play`),
      car.call(`/api/series/${encodeURIComponent(series.id)}/episodes/${ep.id}/play`),
    ]).then((all) => all.map((r) => r.body));
  };

  it("désactivée (défaut) : aucune adresse du fournisseur", async () => {
    for (const p of await plays()) {
      expect(p.direct).toBeUndefined();
      expect(JSON.stringify(p)).not.toMatch(/127\.0\.0\.1|\/live\/|\/movie\/|\/series\//);
    }
    expect((await car.call('/api/devices')).body.settings.directPlay).toBe(false);
  });

  it('activée : adresse directe en plus du relais', async () => {
    setOptions({ direct_play: true });
    try {
      const [live, movie, episode] = await plays();
      expect(live.direct).toBe(`${iptv.base}/live/u/p/1.m3u8`);
      expect(live.url).toMatch(/^stream\//);
      expect(movie.direct).toBe(`${iptv.base}/movie/u/p/99.mkv`);
      expect(episode.direct).toMatch(new RegExp(`^${iptv.base}/series/u/p/\\d+\\.(mp4|mkv)$`));
      expect((await car.call('/api/devices')).body.settings.directPlay).toBe(true);
    } finally {
      setOptions();
    }
    expect((await plays()).every((p) => p.direct === undefined)).toBe(true);
  });
});

describe('lecture via le relais', () => {
  let channels: any[];
  let playUrl = '';

  it('donne un lien de lecture opaque', async () => {
    channels = (await car.call('/api/channels')).body.channels;
    const play = (await car.call(`/api/channels/${encodeURIComponent(channels[0].id)}/play`)).body;
    expect(play.kind).toBe('hls');
    expect(play.url).toMatch(/^stream\/[^/]+\/[^/]+$/);
    expect(play.url).not.toContain('127.0.0.1');
    playUrl = play.url;
  });

  it('relaie la playlist (redirection suivie) et réécrit chaque URI', async () => {
    const r = await stranger.call(`/${playUrl}`, { raw: true });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('mpegurl');
    const lines = (r.body as string).split('\n');
    expect(r.body).not.toContain('127.0.0.1');
    const key = lines.find((l) => l.startsWith('#EXT-X-KEY'))!.match(/URI="([^"]+)"/)![1];
    const segments = lines.filter((l) => l && !l.startsWith('#'));
    expect(segments).toHaveLength(2);
    const dir = playUrl.split('/').slice(0, 2).join('/');
    expect((await stranger.call(`/${dir}/${segments[0]}`, { raw: true })).body).toBe('SEGMENT:/edge/live/u/p/1/seg-1.ts');
    expect((await stranger.call(`/${dir}/${segments[1]}`, { raw: true })).body).toBe('SEGMENT:/cdn/seg-2.ts');
    expect((await stranger.call(`/${dir}/${key}`, { raw: true })).body).toBe('SEGMENT:/edge/live/u/p/1/key.bin');
  });

  it("n'est pas un relais ouvert", async () => {
    const [, token] = playUrl.split('/');
    const forged = Buffer.from('http://exemple.com/').toString('base64url');
    expect((await stranger.call(`/stream/${token}/${forged}`)).status).toBe(400);
    expect((await stranger.call(`/stream/faux.jeton/${playUrl.split('/')[2]}`)).status).toBe(403);
  });

  it('relaie les logos aux appareils autorisés seulement', async () => {
    expect((await car.call(`/${channels[0].logo}`, { raw: true })).body).toBe('PNG');
    expect((await stranger.call(`/${channels[0].logo}`)).status).toBe(401);
  });

  it('un appareil révoqué perd ses liens de lecture', async () => {
    const devices = (await admin.call('/api/devices')).body.devices;
    expect(devices).toHaveLength(1);
    expect((await admin.call(`/api/devices/${devices[0].id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await car.call('/api/me')).body.role).toBe('none');
    expect((await stranger.call(`/${playUrl}`)).status).toBe(403);
  });
});

describe('5 erreurs de PIN révoquent l’appareil', () => {
  it('jumelle puis bloque', async () => {
    const tablet = client();
    const p = (await tablet.call('/api/pair/start', { body: {} })).body;
    await admin.call('/api/pair/approve', { body: { code: p.code } });
    await tablet.call(`/api/pair/${p.id}`);
    for (let i = 0; i < 4; i++) expect((await tablet.call('/api/unlock', { body: { pin: '1111' } })).status).toBe(403);
    const last = await tablet.call('/api/unlock', { body: { pin: '1111' } });
    expect(last.status).toBe(401);
    expect(last.body.revoked).toBe(true);
    expect((await tablet.call('/api/me')).body.role).toBe('none');
  });
});

describe('proxy de confiance (option trusted_proxy)', () => {
  const login = (headers: Record<string, string>) => client().call('/api/admin/login', { body: { password: WRONG }, headers });

  it('zoraxy (défaut) : un cf-connecting-ip forgé ne contourne pas la limite de 5 essais', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      // Le client forge cf-connecting-ip et une première adresse x-forwarded-for ; Zoraxy ajoute la vraie à la fin
      const r = await login({ 'cf-connecting-ip': `198.51.100.${i}`, 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` });
      statuses.push(r.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    // Une autre adresse ajoutée par Zoraxy a son propre compteur
    expect((await login({ 'x-forwarded-for': '203.0.113.8' })).status).toBe(401);
  });

  it('cloudflare : cf-connecting-ip est cru', async () => {
    setOptions({ trusted_proxy: 'cloudflare' });
    try {
      expect((await login({ 'cf-connecting-ip': '198.51.100.50', 'x-forwarded-for': '203.0.113.7' })).status).toBe(401);
    } finally {
      setOptions();
    }
  });

  it('none : en-têtes ignorés, adresse de la connexion seulement', async () => {
    setOptions({ trusted_proxy: 'none' });
    try {
      // 127.0.0.1 a déjà servi plus haut : on vérifie seulement qu'un en-tête ne crée pas de nouveau compteur
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await login({ 'x-forwarded-for': `192.0.2.${i}`, 'x-real-ip': `192.0.2.${i}` })).status);
      expect(statuses.at(-1)).toBe(429);
    } finally {
      setOptions();
    }
  });

  it('cookie Secure et QR code d’après x-forwarded-proto / x-forwarded-host de Zoraxy', async () => {
    const plain = await client().call('/api/admin/login', { body: { password: ADMIN_PW }, headers: { 'x-forwarded-for': '203.0.113.20' } });
    expect(plain.cookies.join(';')).not.toMatch(/Secure/);
    const https = await client().call('/api/admin/login', {
      body: { password: ADMIN_PW },
      headers: { 'x-forwarded-for': '203.0.113.21', 'x-forwarded-proto': 'https' },
    });
    expect(https.status).toBe(200);
    expect(https.cookies.join(';')).toMatch(/Secure/);
    const p = (await client().call('/api/pair/start', { body: {}, headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'tv.exemple.fr' } })).body;
    expect(p.approveUrl).toBe(`https://tv.exemple.fr/#/approuver?code=${p.code}`);
    setOptions({ public_url: 'https://tv.poisson.test/' });
    try {
      const q = (await client().call('/api/pair/start', { body: {}, headers: { 'x-forwarded-host': 'autre.tld' } })).body;
      expect(q.approveUrl).toBe(`https://tv.poisson.test/#/approuver?code=${q.code}`);
    } finally {
      setOptions();
    }
  });
});
