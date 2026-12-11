import { useEffect, useState } from 'react';
import { ChevronRight, Play, RotateCcw } from 'lucide-react';
import { api, fmtTime, type MovieDetail as Detail, type MovieVersion } from '../api';
import { isFavItem, toggleFavItem } from '../favorites';
import { resumeOf } from '../resume';
import { BackButton, FavoriteButton, Message } from '../ui';
import { MediaFacts, mediaSummary, useMedia } from '../media';
import { Poster } from './Movies';

export default function MovieDetail({ id }: { id: string }) {
  const [movie, setMovie] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [favorite, setFavorite] = useState(() => isFavItem('movie', id));
  const resume = resumeOf(id);
  const href = `#/film/${encodeURIComponent(id)}/lecture`;
  const { media, loading } = useMedia(`api/movies/${encodeURIComponent(id)}/media`);

  useEffect(() => {
    api<Detail>(`api/movies/${encodeURIComponent(id)}`)
      .then(setMovie)
      .catch((e) => setError(e.message));
  }, [id]);

  const facts = movie ? [movie.year, movie.genre, movie.duration?.replace(/^0(\d):(\d\d):\d\d$/, '$1 h $2'), movie.rating && `★ ${movie.rating}`].filter(Boolean) : [];

  return (
    <main className="relative min-h-full overflow-hidden">
      {movie?.backdrop && (
        <img src={movie.backdrop} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover opacity-25 blur-sm" onError={(e) => e.currentTarget.remove()} />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-ink via-ink/90 to-ink/60" aria-hidden="true" />
      <div className="relative flex flex-col gap-6 p-4 sm:p-8">
        <BackButton to="/films" label="Retour aux films" />
        {error && <Message>{error}</Message>}
        {movie && (
          <div className="flex flex-col gap-6 sm:flex-row sm:gap-10">
            <div className="w-40 shrink-0 self-center sm:w-64 sm:self-start lg:w-72">
              <Poster name={movie.name} poster={movie.poster} className="shadow-2xl" />
            </div>
            <div className="flex max-w-3xl min-w-0 flex-col gap-4">
              <h1 className="m-0 text-[30px] leading-tight font-bold tracking-tight sm:text-[40px]">{movie.name}</h1>
              {facts.length > 0 && <p className="m-0 text-lg text-soft">{facts.join(' · ')}</p>}
              <div className="flex flex-wrap gap-3 py-2">
                {resume ? (
                  <>
                    <a href={`${href}?t=${Math.floor(resume.t)}`} className="flex h-16 items-center gap-3 rounded-2xl bg-accent px-7 text-lg font-bold text-white">
                      <Play size={24} fill="currentColor" aria-hidden="true" /> Reprendre à {fmtTime(resume.t)}
                    </a>
                    <a href={href} className="flex h-16 items-center gap-3 rounded-2xl bg-line px-6 text-lg font-semibold text-[#F2F3F5]">
                      <RotateCcw size={22} aria-hidden="true" /> Depuis le début
                    </a>
                  </>
                ) : (
                  <a href={href} className="flex h-16 items-center gap-3 rounded-2xl bg-accent px-9 text-lg font-bold text-white">
                    <Play size={24} fill="currentColor" aria-hidden="true" /> Lecture
                  </a>
                )}
                <FavoriteButton on={favorite} onToggle={() => setFavorite(toggleFavItem('movie', { id, name: movie.name, poster: movie.poster, year: movie.year }))} />
              </div>
              <MediaFacts media={media} loading={loading} />
              {movie.versions && movie.versions.length > 1 && <Versions versions={movie.versions} current={id} />}
              {movie.plot && <p className="m-0 text-[18px] leading-relaxed text-[#D5D8DE]">{movie.plot}</p>}
              {movie.director && <p className="m-0 text-base text-muted">Réalisation : {movie.director}</p>}
              {movie.cast && <p className="m-0 text-base text-muted">Avec : {movie.cast}</p>}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

/** Versions du même film chez le fournisseur (4K, VOSTFR…), avec leur format, analysées une à une */
function Versions({ versions, current }: { versions: MovieVersion[]; current: string }) {
  return (
    <section aria-labelledby="versions" className="flex flex-col gap-2">
      <h2 id="versions" className="m-0 text-[14px] font-semibold tracking-wide text-muted uppercase">
        Versions ({versions.length})
      </h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {versions.map((v, i) => (
          <VersionRow key={v.id} v={v} n={i + 1} current={v.id === current} />
        ))}
      </ul>
    </section>
  );
}

function VersionRow({ v, n, current }: { v: MovieVersion; n: number; current: boolean }) {
  const { media, loading } = useMedia(`api/movies/${encodeURIComponent(v.id)}/media`);
  const summary = loading ? 'Analyse du fichier…' : mediaSummary(media);
  return (
    <li>
      <a
        href={`#/film/${encodeURIComponent(v.id)}`}
        aria-current={current ? 'true' : undefined}
        className={`flex min-h-16 items-center gap-4 rounded-2xl px-4 py-3 text-[#F2F3F5] ${current ? 'bg-line ring-2 ring-accent' : 'bg-card active:bg-line'}`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[17px] font-semibold">{v.label || `Version ${n}`}</span>
          <span className="truncate text-[14px] text-muted">{[summary, v.group].filter(Boolean).join(' · ')}</span>
        </span>
        {current ? <span className="shrink-0 text-[14px] font-semibold text-soft">Choisie</span> : <ChevronRight size={22} className="shrink-0 text-muted" aria-hidden="true" />}
      </a>
    </li>
  );
}
