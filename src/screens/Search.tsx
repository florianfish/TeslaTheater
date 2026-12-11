import { useEffect, useRef, useState } from 'react';
import { Search as SearchIcon, X } from 'lucide-react';
import { api, channelName, type ChannelInfo, type Me, type MovieSummary } from '../api';
import { setBackTarget } from '../favorites';
import { ChannelLogo, Message } from '../ui';
import { Nav } from './Home';
import { PosterCard } from './Movies';
import { Row, Strip } from './Favorites';

interface Results {
  channels: ChannelInfo[];
  movies: MovieSummary[];
  series: MovieSummary[];
}

/** Une seule recherche pour les chaînes, les films et les séries de la source active */
export default function Search({ me }: { me: Me }) {
  const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const q = query.trim();
  setBackTarget(`#/recherche${q ? `?q=${encodeURIComponent(q)}` : ''}`);

  useEffect(() => {
    if (!q) input.current?.focus();
  }, []);

  useEffect(() => {
    // Recherche gardée dans l'adresse : retour depuis une chaîne ou une fiche au même endroit
    window.history.replaceState(null, '', `#/recherche${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (q.length < 2) {
      setResults(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api<Results>(`api/search?q=${encodeURIComponent(q)}`)
        .then((r) => !cancelled && (setResults(r), setError('')))
        .catch((e) => !cancelled && setError(e.message))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q]);

  const nothing = results && !results.channels.length && !results.movies.length && !results.series.length;

  return (
    <div className="flex h-full flex-col-reverse overflow-hidden sm:flex-row">
      <Nav current="Recherche" version={me.version} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-7 overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
        <header className="flex flex-col gap-4">
          <h1 className="m-0 text-[28px] font-bold tracking-tight sm:text-[32px]">Recherche</h1>
          <label className="flex h-16 max-w-3xl items-center gap-3 rounded-2xl bg-card px-5 focus-within:ring-2 focus-within:ring-accent">
            <SearchIcon size={24} className="shrink-0 text-muted" aria-hidden="true" />
            <input
              ref={input}
              type="text"
              role="searchbox"
              inputMode="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Chaîne, film ou série"
              aria-label="Rechercher une chaîne, un film ou une série"
              enterKeyHint="search"
              className="h-full min-w-0 flex-1 bg-transparent text-lg text-[#F2F3F5] outline-none placeholder:text-muted"
              // Le cadre bleu est porté par le champ entier (focus-within)
              style={{ outline: 'none' }}
            />
            {query && (
              <button type="button" aria-label="Effacer" onClick={() => (setQuery(''), input.current?.focus())} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-muted">
                <X size={24} aria-hidden="true" />
              </button>
            )}
          </label>
        </header>
        {error && <Message>{error}</Message>}
        {q.length < 2 && <p className="m-0 text-lg text-muted">Tape au moins deux lettres. Accents et majuscules sont ignorés.</p>}
        {loading && !results && <p className="m-0 text-lg text-muted">Recherche…</p>}
        {nothing && <Message tone="info">Rien ne correspond à « {q} » dans la source active.</Message>}

        {results && results.channels.length > 0 && (
          <Row id="s-tv" title={`Chaînes TV (${results.channels.length})`}>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3 sm:gap-4">
              {results.channels.map((c) => (
                <a key={c.id} href={`#/chaine/${encodeURIComponent(c.id)}`} className="flex h-[92px] items-center gap-3 rounded-2xl bg-card p-4 text-[#F2F3F5] active:bg-line">
                  <ChannelLogo name={c.name} logo={c.logo} size={56} />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="line-clamp-2 text-[17px] leading-snug font-semibold">{channelName(c.name)}</span>
                    <span className="truncate text-[14px] text-muted">{c.group}</span>
                  </span>
                </a>
              ))}
            </div>
          </Row>
        )}
        {results && results.movies.length > 0 && (
          <Row id="s-movies" title={`Films (${results.movies.length})`}>
            <Strip>
              {results.movies.map((m) => (
                <div key={m.id} className="w-[140px] shrink-0 sm:w-[170px]">
                  <PosterCard m={m} href="#/film/" />
                </div>
              ))}
            </Strip>
          </Row>
        )}
        {results && results.series.length > 0 && (
          <Row id="s-series" title={`Séries (${results.series.length})`}>
            <Strip>
              {results.series.map((m) => (
                <div key={m.id} className="w-[140px] shrink-0 sm:w-[170px]">
                  <PosterCard m={m} href="#/serie/" />
                </div>
              ))}
            </Strip>
          </Row>
        )}
      </main>
    </div>
  );
}
