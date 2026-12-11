import { useEffect, useState } from 'react';
import { api, episodeLabel, type SeriesDetail } from '../api';
import { VodPlayer, type VodMeta } from './MoviePlayer';
import { episodeHref } from './SeriesDetail';

/** Épisode : titre et épisode suivant lus dans la fiche de la série */
export default function EpisodePlayer({ seriesId, episodeId, start }: { seriesId: string; episodeId: string; start: number }) {
  const [meta, setMeta] = useState<VodMeta | null>(null);
  const [next, setNext] = useState<string>();

  useEffect(() => {
    api<SeriesDetail>(`api/series/${encodeURIComponent(seriesId)}`)
      .then((s) => {
        const all = s.seasons.flatMap((season) => season.episodes.map((e) => ({ ...e, season: season.season })));
        const i = all.findIndex((e) => e.id === episodeId);
        if (i < 0) return;
        setMeta({ name: s.name, poster: s.poster, subtitle: episodeLabel(all[i].season, all[i]), href: episodeHref(seriesId, episodeId), series: seriesId });
        if (all[i + 1]) setNext(episodeHref(seriesId, all[i + 1].id));
      })
      .catch(() => {});
  }, [seriesId, episodeId]);

  return (
    <VodPlayer
      resumeId={`${seriesId}/${episodeId}`}
      playApi={`api/series/${encodeURIComponent(seriesId)}/episodes/${encodeURIComponent(episodeId)}/play`}
      mediaApi={`api/series/${encodeURIComponent(seriesId)}/episodes/${encodeURIComponent(episodeId)}/media`}
      back={`#/serie/${encodeURIComponent(seriesId)}`}
      meta={meta}
      start={start}
      next={next}
    />
  );
}
