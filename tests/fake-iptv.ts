import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';

// Faux fournisseur IPTV : playlist M3U, API Xtream et flux HLS, pour tester sans réseau.
// Identifiants jetables, générés à chaque exécution.
export const FAKE_USER = 'u';
export const FAKE_PASS = randomBytes(12).toString('hex');

export async function startFakeIptv() {
  let base = '';
  const requests: string[] = [];
  /** Vrai fichier vidéo servi pour « Un film » (99.mkv), si le test en fournit un */
  let realMovie: Buffer | null = null;
  /** Vrai flux HLS (dossier : index.m3u8 + segments) servi pour la chaîne 1, si le test en fournit un */
  let realHls: string | null = null;

  const m3u = () =>
    [
      '#EXTM3U',
      `#EXTINF:-1 tvg-id="info" tvg-logo="${base}/logo.png" group-title="FR| INFO",Info Continu`,
      `${base}/live/u/p/1.m3u8`,
      '#EXTINF:-1 group-title="FRANCE HD",Sport Direct HD',
      `${base}/live/u/p/2.m3u8`,
      '#EXTINF:-1 group-title="★ |FR| CINÉMA",Ciné, Prime',
      `${base}/live/u/p/3.ts`,
      '#EXTINF:-1 group-title="FR| FILMS",Un film',
      `${base}/movie/u/p/99.mkv`,
      '#EXTINF:-1 group-title="FRENCH VIBES",Pas FR',
      `${base}/live/u/p/4.m3u8`,
      '#EXTINF:-1 group-title="UK| NEWS",UK News',
      `${base}/live/u/p/5.m3u8`,
      '#EXTINF:-1 group-title="FR| SÉRIES",Le Bureau S01 E02',
      `${base}/series/u/p/9.mkv`,
      '#EXTINF:-1 group-title="FR| SÉRIES",Le Bureau S01 E01 Le départ',
      `${base}/series/u/p/8.mp4`,
      '#EXTINF:-1 group-title="DE| SPORT",Sport DE',
      `${base}/series/u/p/7.mp4`,
    ].join('\n');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', base);
    requests.push(url.pathname + url.search);
    const send = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    };

    if (url.pathname === '/playlist.m3u') return send(200, 'audio/x-mpegurl', m3u());
    if (url.pathname === '/not-a-playlist') return send(200, 'text/html', '<html>Nope</html>');

    if (url.pathname === '/player_api.php') {
      if (url.searchParams.get('password') !== FAKE_PASS) return send(200, 'application/json', JSON.stringify({ user_info: { auth: 0 } }));
      const action = url.searchParams.get('action');
      if (!action) return send(200, 'application/json', JSON.stringify({ user_info: { auth: 1, status: 'Active' } }));
      if (action === 'get_live_categories') {
        return send(200, 'application/json', JSON.stringify([
          { category_id: '1', category_name: 'FR| GÉNÉRALISTES' },
          { category_id: '2', category_name: 'FRANCE | SPORT' },
          { category_id: '3', category_name: 'AR| NEWS' },
        ]));
      }
      if (action === 'get_live_streams') {
        return send(200, 'application/json', JSON.stringify([
          { stream_id: 11, name: 'Chaîne 1', stream_icon: '', category_id: '1' },
          { stream_id: 12, name: 'Sport 1', stream_icon: '', category_id: '2' },
          { stream_id: 13, name: 'News AR', stream_icon: '', category_id: '3' },
        ]));
      }
      if (action === 'get_vod_categories') {
        return send(200, 'application/json', JSON.stringify([
          { category_id: '30', category_name: 'FR| FILMS RÉCENTS' },
          { category_id: '31', category_name: 'EN| MOVIES' },
        ]));
      }
      if (action === 'get_vod_streams') {
        return send(200, 'application/json', JSON.stringify([
          { stream_id: 21, name: 'Été indien (2021)', stream_icon: `${base}/logo.png`, category_id: '30', container_extension: 'mp4', rating: '7.4', added: '1700000000' },
          { stream_id: 22, name: '##### NOUVEAUTÉS #####', category_id: '30', container_extension: 'mp4' },
          { stream_id: 23, name: 'Le Grand Voyage', category_id: '30', container_extension: 'mkv', year: '2019', rating: 0, added: '1710000000' },
          { stream_id: 24, name: 'English Movie', category_id: '31', container_extension: 'mp4' },
          { stream_id: 25, name: 'Été Indien 4K VOSTFR (2021)', category_id: '30', container_extension: 'mkv', added: 1705000000 },
        ]));
      }
      if (action === 'get_series_categories') {
        return send(200, 'application/json', JSON.stringify([
          { category_id: '40', category_name: 'FR| SÉRIES' },
          { category_id: '41', category_name: 'EN| SHOWS' },
        ]));
      }
      if (action === 'get_series') {
        return send(200, 'application/json', JSON.stringify([
          { series_id: 501, name: 'Les Voisins (2022)', cover: `${base}/logo.png`, category_id: '40', rating: '8', last_modified: '1712000000' },
          { series_id: 502, name: 'English Show', category_id: '41' },
        ]));
      }
      if (action === 'get_series_info') {
        return send(200, 'application/json', JSON.stringify({
          info: { plot: 'Une rue, des voisins.', genre: 'Comédie' },
          episodes: {
            '2': [{ id: '9002', episode_num: 1, title: 'Retour', container_extension: 'mkv', season: 2 }],
            '1': [
              { id: '9001', episode_num: 2, title: 'La fête', container_extension: 'mp4', season: 1, info: { duration: '00:42:00', video: { codec_name: 'h264', width: 1280, height: 720 }, audio: { codec_name: 'aac', channels: 2, tags: { language: 'fre' } } } },
              { id: '9000', episode_num: 1, title: 'Arrivée', container_extension: 'mp4', season: 1 },
            ],
          },
        }));
      }
      if (action === 'get_vod_info') {
        return send(200, 'application/json', JSON.stringify({
          info: {
            plot: 'Un été au bord de la mer.', genre: 'Drame', duration: '01:42:00', backdrop_path: [`${base}/logo.png`], duration_secs: 6120,
            video: { codec_name: 'hevc', width: 3840, height: 2160 }, audio: { codec_name: 'eac3', channels: 6, tags: { language: 'fre' } },
          },
        }));
      }
      return send(400, 'application/json', '[]');
    }

    if (realHls && url.pathname.startsWith('/edge/live/u/p/1/')) {
      const file = path.join(realHls, path.basename(url.pathname));
      if (!fs.existsSync(file)) return send(404, 'text/plain', 'not found');
      return send(200, file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', fs.readFileSync(file));
    }
    // Flux HLS : la playlist maître redirige vers un « edge », comme beaucoup de fournisseurs
    if (/^\/live\/[^/]+\/[^/]+\/\d+\.m3u8$/.test(url.pathname)) {
      res.writeHead(302, { Location: `${base}/edge${url.pathname.replace('.m3u8', '')}/index.m3u8?tok=abc` });
      return res.end();
    }
    if (url.pathname.startsWith('/edge/') && url.pathname.endsWith('/index.m3u8')) {
      return send(200, 'application/vnd.apple.mpegurl', [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
        '#EXTINF:6.0,',
        'seg-1.ts?tok=abc',
        '#EXTINF:6.0,',
        `${base}/cdn/seg-2.ts`,
      ].join('\n'));
    }
    // Film : fichier servi par plages (Range), comme un vrai fournisseur
    if (url.pathname.startsWith('/movie/') || url.pathname.startsWith('/series/')) {
      const file = realMovie && url.pathname.endsWith('/99.mkv') ? realMovie : Buffer.from('FILM'.repeat(250));
      const m = String(req.headers.range ?? '').match(/bytes=(\d+)-(\d*)/);
      if (!m) return send(200, 'application/octet-stream', file);
      const start = Number(m[1]);
      const end = m[2] ? Number(m[2]) : file.length - 1;
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${start}-${end}/${file.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      return res.end(file.subarray(start, end + 1));
    }
    if (url.pathname.endsWith('.ts') || url.pathname.endsWith('key.bin')) return send(200, 'video/mp2t', Buffer.from('SEGMENT:' + url.pathname));
    if (url.pathname === '/logo.png') return send(200, 'image/png', Buffer.from('PNG'));
    send(404, 'text/plain', 'not found');
  });

  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    requests,
    close: () => server.close(),
    setMovie: (b: Buffer) => {
      realMovie = b;
    },
    setHls: (dir: string | null) => {
      realHls = dir;
    },
  };
}
