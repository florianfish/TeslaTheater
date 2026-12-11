import { useCallback, useEffect, useState } from 'react';
import { api, SESSION_EVENT, type Me } from './api';
import { useRoute } from './router';
import AdminLogin from './screens/AdminLogin';
import Approve from './screens/Approve';
import Devices from './screens/Devices';
import Home from './screens/Home';
import Search from './screens/Search';
import MovieDetail from './screens/MovieDetail';
import MoviePlayer from './screens/MoviePlayer';
import Movies from './screens/Movies';
import Favorites from './screens/Favorites';
import SeriesDetail from './screens/SeriesDetail';
import EpisodePlayer from './screens/EpisodePlayer';
import Pairing from './screens/Pairing';
import Pin from './screens/Pin';
import Player from './screens/Player';
import Sources from './screens/Sources';

export default function App() {
  const route = useRoute();
  const [me, setMe] = useState<Me | null>(null);
  const [offline, setOffline] = useState(false);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api<Me>('api/me'));
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    refreshMe();
    window.addEventListener(SESSION_EVENT, refreshMe);
    // Verrouillage après inactivité : revérifié quand l'onglet redevient visible
    const onVisible = () => document.visibilityState === 'visible' && refreshMe();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(SESSION_EVENT, refreshMe);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshMe]);

  if (offline && !me) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="m-0 text-3xl font-bold">Serveur injoignable</h1>
        <p className="m-0 text-lg text-muted">Vérifie la connexion de la voiture, puis réessaie.</p>
        <button type="button" onClick={refreshMe} className="h-16 rounded-2xl bg-accent px-8 text-lg font-bold text-white">
          Réessayer
        </button>
      </main>
    );
  }
  if (!me) return <main aria-busy="true" className="h-full" />;

  // Téléphone de l'administrateur : QR code scanné depuis la voiture
  if (route.path === '/approuver') {
    return me.role === 'admin' ? (
      <Approve initialCode={route.params.get('code') ?? ''} />
    ) : (
      <AdminLogin me={me} onDone={refreshMe} />
    );
  }
  if (route.path === '/admin' && me.role !== 'admin') return <AdminLogin me={me} onDone={refreshMe} />;

  if (me.role === 'none') return <Pairing me={me} onPaired={refreshMe} />;
  if (me.locked) return <Pin me={me} onUnlocked={refreshMe} />;

  if (route.path.startsWith('/chaine/')) return <Player id={decodeURIComponent(route.path.slice(8))} />;
  if (route.path === '/films') return <Movies key="movies" me={me} kind="movies" />;
  if (route.path === '/series') return <Movies key="series" me={me} kind="series" />;
  if (route.path === '/tv') return <Home me={me} />;
  if (route.path === '/recherche') return <Search me={me} />;
  const serie = route.path.match(/^\/serie\/([^/]+)(?:\/([^/]+))?$/);
  if (serie) {
    const id = decodeURIComponent(serie[1]);
    if (!serie[2]) return <SeriesDetail key={id} id={id} />;
    const ep = decodeURIComponent(serie[2]);
    return <EpisodePlayer key={`${id}/${ep}`} seriesId={id} episodeId={ep} start={Number(route.params.get('t')) || 0} />;
  }
  const film = route.path.match(/^\/film\/([^/]+)(\/lecture)?$/);
  if (film) {
    const id = decodeURIComponent(film[1]);
    return film[2] ? <MoviePlayer key={id} id={id} start={Number(route.params.get('t')) || 0} /> : <MovieDetail id={id} />;
  }
  if (route.path === '/sources') return <Sources />;
  if (route.path === '/appareils') return <Devices me={me} onChange={refreshMe} />;
  return <Favorites me={me} />;
}
