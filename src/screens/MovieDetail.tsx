import { useEffect, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { api, fmtTime, type MovieDetail as Detail } from '../api';
import { isFavItem, toggleFavItem } from '../favorites';
import { resumeOf } from '../resume';
import { BackButton, FavoriteButton, Message } from '../ui';
import { MediaFacts, useMedia } from '../media';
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
