import { useEffect, useRef, useState } from 'react';
import { Clapperboard, Search } from 'lucide-react';
import { api, colorFor, fmtCount, type Me, type MovieSummary, type MoviesPage } from '../api';
import { getResume } from '../resume';
import { useClock } from '../useClock';
import { Message, wheelToHorizontal } from '../ui';
import { groupLabel } from '../useChannels';
import { Nav } from './Home';

const PAGE = 60;

/** Affiche du film, ou un aplat coloré avec le titre quand elle manque */
export function Poster({ name, poster, className = '' }: { name: string; poster: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`relative flex aspect-[2/3] w-full items-end overflow-hidden rounded-2xl ${className}`} style={{ background: colorFor(name) }}>
      <span className="line-clamp-4 p-3 text-[17px] leading-snug font-bold text-white">{name}</span>
      {poster && !failed && (
        <img src={poster} alt="" loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 h-full w-full bg-card object-cover" />
      )}
    </span>
  );
}

function MovieCard({ m }: { m: MovieSummary }) {
  return (
    <a href={`#/film/${encodeURIComponent(m.id)}`} className="flex min-w-0 flex-col gap-2 text-[#F2F3F5]">
      <Poster name={m.name} poster={m.poster} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[16px] font-semibold">{m.name}</span>
        <span className="truncate text-[14px] text-muted">{[m.year, m.rating && `★ ${m.rating}`].filter(Boolean).join(' · ') || ' '}</span>
      </span>
    </a>
  );
}

export default function Movies({ me }: { me: Me }) {
  const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const [group, setGroup] = useState(params.get('groupe') ?? '');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<MoviesPage | null>(null);
  const [items, setItems] = useState<MovieSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const clock = useClock();
  const sentinel = useRef<HTMLDivElement>(null);
  const resume = getResume().slice(0, 6);
  const q = query.trim();
  const tags = page?.source?.tags ?? [];

  const load = async (offset: number) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ offset: String(offset), limit: String(PAGE) });
      if (q) qs.set('q', q);
      else if (group) qs.set('group', group);
      const r = await api<MoviesPage>(`api/movies?${qs}`);
      setPage(r);
      setItems((prev) => (offset === 0 ? r.movies : [...prev, ...r.movies]));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // Nouvelle catégorie ou recherche : on repart du début (recherche après une courte pause de frappe)
  useEffect(() => {
    const timer = setTimeout(() => load(0), q ? 350 : 0);
    return () => clearTimeout(timer);
  }, [group, q]);

  // Page suivante quand le bas de la grille devient visible
  const hasMore = page ? items.length < page.total : false;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading) return;
    const obs = new IntersectionObserver((entries) => entries[0].isIntersecting && load(items.length), { rootMargin: '600px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, loading, items.length]);

  const groups = (page?.groups ?? []).map((g) => ({ ...g, label: groupLabel(g.name, tags) }));
  const allCount = groups.reduce((n, g) => n + g.count, 0);
  const current = groups.find((g) => g.name === group);

  return (
    <div className="flex h-full flex-col-reverse overflow-hidden sm:flex-row">
      <Nav current="Films" />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
        <header className="flex flex-wrap items-center gap-4">
          <h1 className="m-0 text-[28px] font-bold tracking-tight sm:text-[32px]">Films</h1>
          {page?.source && allCount > 0 && <span className="text-[17px] text-muted">{fmtCount(allCount)} films</span>}
          <div className="flex-1" />
          <label className="flex h-[52px] w-full items-center gap-3 rounded-full bg-chip px-5 text-muted sm:w-80">
            <Search size={22} aria-hidden="true" />
            <span className="sr-only">Rechercher un film</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un film…"
              className="min-w-0 flex-1 border-0 bg-transparent text-[17px] text-[#F2F3F5] outline-none"
            />
          </label>
          <span className="hidden text-xl font-semibold text-muted sm:inline">{clock}</span>
        </header>

        {error && <Message>{error}</Message>}

        {page && allCount === 0 && !q && (
          <div className="flex flex-col items-start gap-4 rounded-3xl bg-card p-8">
            <Clapperboard size={40} className="text-muted" aria-hidden="true" />
            <h2 className="m-0 text-2xl font-bold">Aucun film</h2>
            <p className="m-0 max-w-xl text-lg text-muted">
              {page.source
                ? `Active « Films (VOD) » sur la source « ${page.source.name} » pour importer son catalogue (même filtre par pays que les chaînes).`
                : 'Ajoute d’abord une source.'}
            </p>
            <a href="#/sources" className="flex h-16 items-center rounded-2xl bg-accent px-7 text-lg font-bold text-white">
              Mes sources
            </a>
          </div>
        )}

        {allCount > 0 && (
          <>
            <div role="group" aria-label="Catégories" onWheel={wheelToHorizontal} className="-mx-4 flex shrink-0 gap-2.5 overflow-x-auto px-4 pb-1 sm:-mx-8 sm:px-8">
              {[{ name: '', label: 'Tous', count: allCount }, ...groups].map((g) => (
                <button
                  key={g.name || '*'}
                  type="button"
                  aria-pressed={group === g.name && !q}
                  onClick={() => {
                    setGroup(g.name);
                    setQuery('');
                  }}
                  className={`h-[52px] shrink-0 rounded-full px-[22px] text-[17px] font-semibold whitespace-nowrap ${
                    group === g.name && !q ? 'bg-accent text-white' : 'bg-chip text-soft'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {resume.length > 0 && !q && !group && (
              <section aria-labelledby="h-resume" className="flex flex-col gap-3">
                <h2 id="h-resume" className="m-0 text-xl font-semibold text-muted">
                  Reprendre
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
                  {resume.slice(0, 3).map((r) => (
                    <a key={r.id} href={`#/film/${encodeURIComponent(r.id)}`} className="flex h-28 items-center gap-4 rounded-2xl bg-card px-4 text-[#F2F3F5]">
                      <span className="w-[60px] shrink-0">
                        <Poster name={r.name} poster={r.poster} className="rounded-lg [&>span]:hidden" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-2">
                        <span className="truncate text-lg font-semibold">{r.name}</span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                          <span className="block h-full bg-accent" style={{ width: `${Math.min(100, (r.t / (r.d || 1)) * 100)}%` }} />
                        </span>
                        <span className="text-[14px] text-muted">Reste {Math.max(1, Math.round((r.d - r.t) / 60))} min</span>
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="h-movies" className="flex flex-col gap-3">
              <h2 id="h-movies" className="m-0 text-xl font-semibold text-muted">
                {q ? `Résultats pour « ${q} »` : (current?.label ?? 'Tous les films')} · {fmtCount(page?.total ?? 0)}
              </h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-4 gap-y-5 pb-6 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
                {items.map((m) => (
                  <MovieCard key={m.id} m={m} />
                ))}
              </div>
              {page && items.length === 0 && !loading && <Message tone="info">Aucun film.</Message>}
              <div ref={sentinel} aria-hidden="true" />
              {hasMore && (
                <button type="button" onClick={() => load(items.length)} disabled={loading} className="mx-auto mb-6 h-14 rounded-2xl bg-line px-8 text-[17px] font-semibold disabled:opacity-50">
                  {loading ? 'Chargement…' : 'Afficher plus'}
                </button>
              )}
            </section>
          </>
        )}
        <footer className="mt-auto text-[13px] text-muted">Tesla IPTV {me.version}</footer>
      </main>
    </div>
  );
}
