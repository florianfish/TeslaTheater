import { randomBytes } from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';

// Faux fournisseur IPTV : playlist M3U, API Xtream et flux HLS, pour tester sans réseau.
// Identifiants jetables, générés à chaque exécution.
export const FAKE_USER = 'u';
export const FAKE_PASS = randomBytes(12).toString('hex');

export async function startFakeIptv() {
  let base = '';
  const requests: string[] = [];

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
      return send(400, 'application/json', '[]');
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
    if (url.pathname.endsWith('.ts') || url.pathname.endsWith('key.bin')) return send(200, 'video/mp2t', Buffer.from('SEGMENT:' + url.pathname));
    if (url.pathname === '/logo.png') return send(200, 'image/png', Buffer.from('PNG'));
    send(404, 'text/plain', 'not found');
  });

  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, requests, close: () => server.close() };
}
