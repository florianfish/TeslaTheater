import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { api, episodeLabel, fmtTime, type SeriesDetail as Detail } from '../api';
import { isFavItem, toggleFavItem } from '../favorites';
import { getResume } from '../resume';
import { BackButton, FavoriteButton, Message } from '../ui';
import { MediaFacts, useMedia } from '../media';
import { Poster } from './Movies';

export const episodeHref = (seriesId: string, episodeId: string) => `#/serie/${encodeURIComponent(seriesId)}/${encodeURIComponent(episodeId)}`;

export default function SeriesDetail({ id }: { id: string }) {
  const [series, setSeries] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [favorite, setFavorite] = useState(() => isFavItem('series', id));
  // Dernier épisode commencé de cette série (positions par épisode)
  const progress = new Map(getResume().filter((r) => r.series === id).map((r) => [r.id.split('/')[1], r]));
  const last = getResume().find((r) => r.series === id);
  const [season, setSeason] = useState<number | null>(null);

  useEffect(() => {
    api<Detail>(`api/series/${encodeURIComponent(id)}`)
      .then((s) => {
        setSeries(s);
        const lastEp = last?.id.split('/')[1];
        const withLast = s.seasons.find((x) => x.episodes.some((e) => e.id === lastEp));
        setSeason((withLast ?? s.seasons[0])?.season ?? null);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const current = series?.seasons.find((s) => s.season === season);
  const first = series?.seasons[0]?.episodes[0];
  // Format de l'épisode que lance le bouton principal (reprise, sinon le premier)
  const targetId = last?.id.split('/')[1] ?? first?.id;
  const target = series?.seasons.flatMap((s) => s.episodes.map((e) => ({ ...e, season: s.season }))).find((e) => e.id === targetId);
  const { media, loading } = useMedia(target ? `api/series/${encodeURIComponent(id)}/episodes/${encodeURIComponent(target.id)}/media` : null);
  const facts = series ? [series.year, series.genre, series.rating && `★ ${series.rating}`].filter(Boolean) : [];

  return (
    <main className="relative min-h-full overflow-hidden">
      {series?.backdrop && (
        <img src={series.backdrop} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover opacity-25 blur-sm" onError={(e) => e.currentTarget.remove()} />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-ink via-ink/90 to-ink/60" aria-hidden="true" />
      <div className="relative flex flex-col gap-6 p-4 sm:p-8">
        <BackButton to="/series" label="Retour aux séries" />
        {error && <Message>{error}</Message>}
        {series && (
          <div className="flex flex-col gap-6 sm:flex-row sm:gap-10">
            <div className="w-40 shrink-0 self-center sm:w-56 sm:self-start lg:w-64">
              <Poster name={series.name} poster={series.poster} className="shadow-2xl" />
            </div>
            <div className="flex max-w-4xl min-w-0 flex-1 flex-col gap-4">
              <h1 className="m-0 text-[30px] leading-tight font-bold tracking-tight sm:text-[40px]">{series.name}</h1>
              {facts.length > 0 && <p className="m-0 text-lg text-soft">{facts.join(' · ')}</p>}
              <div className="flex flex-wrap gap-3 py-2">
                {last ? (
                  <a href={`${last.href}?t=${Math.floor(last.t)}`} className="flex h-16 items-center gap-3 rounded-2xl bg-accent px-7 text-lg font-bold text-white">
                    <Play size={24} fill="currentColor" aria-hidden="true" /> Reprendre {last.label?.split(' — ')[0] ?? ''}
                  </a>
                ) : (
                  first && (
                    <a href={episodeHref(id, first.id)} className="flex h-16 items-center gap-3 rounded-2xl bg-accent px-9 text-lg font-bold text-white">
                      <Play size={24} fill="currentColor" aria-hidden="true" /> Lecture
                    </a>
                  )
                )}
                <FavoriteButton on={favorite} onToggle={() => setFavorite(toggleFavItem('series', { id, name: series.name, poster: series.poster, year: series.year }))} />
              </div>
              {target && <MediaFacts media={media} loading={loading} title={`Format · ${episodeLabel(target.season, target).split(' — ')[0]}`} />}
              {series.plot && <p className="m-0 text-[18px] leading-relaxed text-[#D5D8DE]">{series.plot}</p>}

              {series.seasons.length === 0 && <Message tone="info">Aucun épisode disponible chez le fournisseur.</Message>}
              {series.seasons.length > 1 && (
                <div role="group" aria-label="Saisons" className="flex gap-2.5 overflow-x-auto pb-1">
                  {series.seasons.map((s) => (
                    <button
                      key={s.season}
                      type="button"
                      aria-pressed={s.season === season}
                      onClick={() => setSeason(s.season)}
                      className={`h-[52px] shrink-0 rounded-full px-[22px] text-[17px] font-semibold whitespace-nowrap ${s.season === season ? 'bg-accent text-white' : 'bg-chip text-soft'}`}
                    >
                      Saison {s.season}
                    </button>
                  ))}
                </div>
              )}
              {current && (
                <ol className="m-0 flex list-none flex-col gap-2 p-0">
                  {current.episodes.map((e) => {
                    const p = progress.get(e.id);
                    return (
                      <li key={e.id}>
                        <a href={episodeHref(id, e.id) + (p ? `?t=${Math.floor(p.t)}` : '')} className="flex min-h-[72px] items-center gap-4 rounded-2xl bg-card px-4 py-3 text-[#F2F3F5] active:bg-line">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-line">
                            <Play size={20} fill="currentColor" aria-hidden="true" />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="truncate text-[17px] font-semibold">{episodeLabel(current.season, e)}</span>
                            {e.plot && <span className="line-clamp-2 text-[14px] text-muted">{e.plot}</span>}
                            {p && (
                              <span className="h-1.5 max-w-60 overflow-hidden rounded-full bg-line" aria-label={`Vu jusqu’à ${fmtTime(p.t)}`}>
                                <span className="block h-full bg-accent" style={{ width: `${Math.min(100, (p.t / (p.d || 1)) * 100)}%` }} />
                              </span>
                            )}
                          </span>
                          {e.duration && <span className="shrink-0 text-[14px] text-muted">{e.duration.replace(/^00:/, '').replace(/^0(\d):(\d\d):\d\d$/, '$1 h $2')}</span>}
                        </a>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
