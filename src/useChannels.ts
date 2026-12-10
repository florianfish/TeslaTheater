import { useEffect, useState } from 'react';
import { api, type ChannelInfo, type SourceInfo } from './api';

interface ChannelsResponse {
  source: SourceInfo | null;
  channels: ChannelInfo[];
}

let cache: ChannelsResponse | null = null;

/** Chaînes de la source active (gardées en mémoire entre les écrans) */
export function useChannels() {
  const [data, setData] = useState<ChannelsResponse | null>(cache);
  const [error, setError] = useState('');
  useEffect(() => {
    api<ChannelsResponse>('api/channels')
      .then((d) => {
        cache = d;
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, []);
  return { data, error };
}

export const invalidateChannels = () => {
  cache = null;
};

/** Nom de groupe sans le préfixe de pays (« FR| SPORT » → « Sport ») */
export function groupLabel(group: string, tags: string[]): string {
  // NFKC : lettres en exposant (« ᵛᴵᴾ ᴿᴬᵂ ») ramenées à des lettres normales
  let g = group.normalize('NFKC').trim();
  for (const tag of [...tags].sort((a, b) => b.length - a.length)) {
    const m = g.match(new RegExp(`^[^\\p{L}\\p{N}]*${tag}(?![\\p{L}\\p{N}])[^\\p{L}\\p{N}]*`, 'iu'));
    if (m) {
      g = g.slice(m[0].length);
      break;
    }
  }
  g = (g.trim() || group.normalize('NFKC').trim() || 'Autres').toUpperCase();
  // Groupes en majuscules : « SPORT HD » → « Sport HD » (sigles courts gardés : HD, 4K, TV…)
  return g
    .split(/(\s+)/)
    .map((w) => (w.length <= 3 || /\d/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join('');
}
