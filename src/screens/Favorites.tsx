import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Star } from 'lucide-react';
import { api, channelName, type CatalogPage, type ChannelInfo, type Me, type MovieSummary } from '../api';
import { getFavItems, getFavorites, setBackTarget, type FavItem } from '../favorites';
import { getResume } from '../resume';
import { useClock } from '../useClock';
import { ChannelLogo, Message, wheelToHorizontal } from '../ui';
import { groupLabel, useChannels } from '../useChannels';
import { Nav } from './Home';
import { PosterCard, Poster, RECENT } from './Movies';

export function Row({ id, title, more, children }: { id: string; title: string; more?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex shrink-0 flex-col gap-3">
      <div className="flex items-baseline gap-4">
        <h2 id={id} className="m-0 text-xl font-semibold text-muted">
          {title}
        </h2>
        {more && (
          <a href={more.href} className="text-[15px] font-semibold text-accent">
            {more.label}
          </a>
        )}
      </div>
      {children}
    </section>
  );
}

/** Rangée horizontale (défile au doigt ou à la molette) */
export function Strip({ children }: { children: ReactNode }) {
  return (
    <div onWheel={wheelToHorizontal} className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 sm:-mx-8 sm:px-8">
      {children}
    </div>
  );
}

/** Derniers ajouts chez le fournisseur (Xtream) : films et séries */
function useRecent() {
  const [recent, setRecent] = useState<{ movies: MovieSummary[]; series: MovieSummary[] }>({ movies: [], series: [] });
  useEffect(() => {
    const get = (kind: 'movies' | 'series') =>
      api<CatalogPage>(`api/${kind}?sort=recent&limit=15`)
        .then((r) => r[kind] ?? [])
        .catch(() => []);
    Promise.all([get('movies'), get('series')]).then(([movies, series]) => setRecent({ movies, series }));
  }, []);
  return recent;
}

function Posters({ items, href }: { items: (FavItem | MovieSummary)[]; href: string }) {
  return (
    <Strip>
      {items.map((m) => (
        <div key={m.id} className="w-[140px] shrink-0 sm:w-[170px]">
          <PosterCard m={m} href={href} />
        </div>
      ))}
    </Strip>
  );
}

export default function Favorites({ me }: { me: Me }) {
  const { data, error } = useChannels();
  const clock = useClock();
  setBackTarget('#/');
  const tags = data?.source?.tags ?? [];
  const favIds = useMemo(getFavorites, []);
  const byId = useMemo(() => new Map((data?.channels ?? []).map((c) => [c.id, c])), [data]);
  const channels = favIds.map((id) => byId.get(id)).filter((c): c is ChannelInfo => Boolean(c));
  const movies = useMemo(() => getFavItems('movie'), []);
  const series = useMemo(() => getFavItems('series'), []);
  const resume = useMemo(
    () => getResume().filter((r, i, all) => !r.series || all.findIndex((x) => x.series === r.series) === i).slice(0, 8),
    [],
  );
  const recent = useRecent();
  const empty = channels.length === 0 && movies.length === 0 && series.length === 0 && resume.length === 0;

  return (
    <div className="flex h-full flex-col-reverse overflow-hidden sm:flex-row">
      <Nav current="Favoris" version={me.version} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-7 overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
        <header className="flex items-center gap-4">
          <h1 className="m-0 text-[28px] font-bold tracking-tight sm:text-[32px]">Favoris</h1>
          <div className="flex-1" />
          <span className="hidden text-xl font-semibold text-muted sm:inline">{clock}</span>
        </header>
        {error && <Message>{error}</Message>}

        {empty && data && (
          <div className="flex flex-col items-start gap-4 rounded-3xl bg-card p-8">
            <Star size={40} className="text-muted" aria-hidden="true" />
            <h2 className="m-0 text-2xl font-bold">Aucun favori</h2>
            <p className="m-0 max-w-xl text-lg text-muted">
              Touche l’étoile pendant la lecture d’une chaîne, ou sur la fiche d’un film ou d’une série : ils apparaîtront ici.
            </p>
            <a href="#/tv" className="flex h-16 items-center rounded-2xl bg-accent px-7 text-lg font-bold text-white">
              Voir les chaînes
            </a>
          </div>
        )}

        {resume.length > 0 && (
          <Row id="h-resume" title="Reprendre">
            <Strip>
              {resume.map((r) => (
                <a key={r.id} href={r.href ?? `#/film/${encodeURIComponent(r.id)}`} className="flex w-[300px] shrink-0 items-center gap-4 rounded-2xl bg-card p-3 text-[#F2F3F5]">
                  <span className="w-[56px] shrink-0">
                    <Poster name={r.name} poster={r.poster} className="rounded-lg [&>span]:hidden" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="truncate text-[17px] font-semibold">{r.name}</span>
                    {r.label && <span className="truncate text-[14px] text-soft">{r.label.split(' — ')[0]}</span>}
                    <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                      <span className="block h-full bg-accent" style={{ width: `${Math.min(100, (r.t / (r.d || 1)) * 100)}%` }} />
                    </span>
                  </span>
                </a>
              ))}
            </Strip>
          </Row>
        )}

        {recent.movies.length > 0 && (
          <Row id="h-new-movies" title="Nouveaux films" more={{ href: `#/films?groupe=${RECENT}`, label: 'Tout voir' }}>
            <Posters items={recent.movies} href="#/film/" />
          </Row>
        )}
        {recent.series.length > 0 && (
          <Row id="h-new-series" title="Séries mises à jour" more={{ href: `#/series?groupe=${RECENT}`, label: 'Tout voir' }}>
            <Posters items={recent.series} href="#/serie/" />
          </Row>
        )}

        <Row id="h-fav-tv" title="Chaînes TV" more={{ href: '#/tv', label: 'Toutes les chaînes' }}>
          {channels.length > 0 ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3 sm:gap-4">
              {channels.map((c) => (
                <a key={c.id} href={`#/chaine/${encodeURIComponent(c.id)}`} className="flex h-[92px] items-center gap-3 rounded-2xl bg-card p-4 text-[#F2F3F5] active:bg-line">
                  <ChannelLogo name={c.name} logo={c.logo} size={56} />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="line-clamp-2 text-[17px] leading-snug font-semibold">{channelName(c.name)}</span>
                    <span className="truncate text-[14px] text-muted">{groupLabel(c.group, tags)}</span>
                  </span>
                </a>
              ))}
            </div>
          ) : (
            <Message tone="info">Aucune chaîne favorite : touche l’étoile pendant la lecture.</Message>
          )}
        </Row>

        <Row id="h-fav-movies" title="Films" more={{ href: '#/films', label: 'Tous les films' }}>
          {movies.length > 0 ? <Posters items={movies} href="#/film/" /> : <Message tone="info">Aucun film favori : touche « Favori » sur la fiche d’un film.</Message>}
        </Row>

        <Row id="h-fav-series" title="Séries" more={{ href: '#/series', label: 'Toutes les séries' }}>
          {series.length > 0 ? <Posters items={series} href="#/serie/" /> : <Message tone="info">Aucune série favorite : touche « Favori » sur la fiche d’une série.</Message>}
        </Row>
      </main>
    </div>
  );
}
