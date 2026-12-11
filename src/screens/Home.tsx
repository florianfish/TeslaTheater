import { useMemo, useState } from 'react';
import { Clapperboard, ChevronDown, ListVideo, Search, Settings, Star, Tv } from 'lucide-react';
import { channelName, fmtCount, type ChannelInfo, type Me } from '../api';
import { getFavorites, getRecent } from '../favorites';
import { useClock } from '../useClock';
import { ChannelLogo, Message, wheelToHorizontal } from '../ui';
import { groupLabel, useChannels } from '../useChannels';

const ALL = 'Toutes';
const FAVORITES = 'Favoris';

function Nav({ current, version }: { current: string; version?: string }) {
  const items = [
    { label: 'Live TV', href: '#/', icon: Tv },
    { label: 'Films', href: '#/films', icon: Clapperboard },
    { label: 'Favoris', href: '#/?groupe=Favoris', icon: Star },
    { label: 'Sources', href: '#/sources', icon: ListVideo },
    { label: 'Réglages', href: '#/appareils', icon: Settings },
  ];
  return (
    <nav
      aria-label="Navigation principale"
      className="flex h-[76px] w-full shrink-0 flex-row items-center justify-around bg-panel sm:h-auto sm:w-28 sm:flex-col sm:justify-start sm:gap-2 sm:py-6"
    >
      <div className="mb-4 hidden h-14 w-14 items-center justify-center rounded-2xl bg-accent sm:flex" aria-hidden="true">
        <Tv size={28} />
      </div>
      {items.map(({ label, href, icon: Icon }) => (
        <a
          key={label}
          href={href}
          aria-current={current === label ? 'page' : undefined}
          className={`flex h-16 w-[68px] flex-col items-center justify-center gap-1 rounded-2xl text-[13px] font-medium sm:h-20 sm:w-[88px] sm:gap-1.5 sm:text-[14px] ${
            current === label ? 'bg-line text-white' : 'text-[#8A909B]'
          }`}
        >
          <Icon size={28} aria-hidden="true" />
          {label}
        </a>
      ))}
      {/* Version en bas de la barre latérale (écran large seulement : sur téléphone, dans Réglages) */}
      {version && <span className="mt-auto hidden pt-4 text-[12px] text-[#5C626C] sm:block">v{version}</span>}
    </nav>
  );
}

export { Nav };

export default function Home({ me }: { me: Me }) {
  const { data, error } = useChannels();
  const initialGroup = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('groupe') ?? ALL;
  const [group, setGroup] = useState(initialGroup);
  const [query, setQuery] = useState('');
  const clock = useClock();
  const favorites = useMemo(getFavorites, []);
  const tags = data?.source?.tags ?? [];

  const channels = data?.channels ?? [];
  const groups = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of channels) {
      const label = groupLabel(c.group, tags);
      seen.set(label, (seen.get(label) ?? 0) + 1);
    }
    return [...seen.keys()];
  }, [channels, tags]);

  const byId = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const recent = getRecent()
    .map((id) => byId.get(id))
    .filter((c): c is ChannelInfo => Boolean(c))
    .slice(0, 3);

  const q = query.trim().toLowerCase();
  const visible = channels.filter((c) => {
    if (q) return c.name.toLowerCase().includes(q);
    if (group === FAVORITES) return favorites.includes(c.id);
    return group === ALL || groupLabel(c.group, tags) === group;
  });

  return (
    <div className="flex h-full flex-col-reverse overflow-hidden sm:flex-row">
      <Nav current={group === FAVORITES ? 'Favoris' : 'Live TV'} version={me.version} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
        <header className="flex flex-wrap items-center gap-4">
          <h1 className="m-0 text-[28px] font-bold tracking-tight sm:text-[32px]">Live TV</h1>
          {data?.source && (
            <a href="#/sources" className="flex h-[52px] min-w-0 items-center gap-2.5 rounded-full bg-chip px-5 text-[17px] font-medium whitespace-nowrap text-[#F2F3F5]">
              <span className="h-2.5 w-2.5 rounded-full bg-ok" aria-hidden="true" />
              {data.source.name} · {fmtCount(data.source.channelCount)} chaînes
              <ChevronDown size={18} aria-hidden="true" />
            </a>
          )}
          <div className="flex-1" />
          <label className="flex h-[52px] w-full items-center sm:w-80 gap-3 rounded-full bg-chip px-5 text-muted">
            <Search size={22} aria-hidden="true" />
            <span className="sr-only">Rechercher une chaîne</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une chaîne…"
              className="min-w-0 flex-1 border-0 bg-transparent text-[17px] text-[#F2F3F5] outline-none"
            />
          </label>
          <span className="hidden text-xl font-semibold text-muted sm:inline">{clock}</span>
        </header>

        {error && <Message>{error}</Message>}
        {data && !data.source && (
          <div className="flex flex-col items-start gap-4 rounded-3xl bg-card p-8">
            <h2 className="m-0 text-2xl font-bold">Aucune source</h2>
            <p className="m-0 text-lg text-muted">Ajoute ta playlist M3U ou ton compte Xtream pour voir tes chaînes.</p>
            <a href="#/sources" className="flex h-16 items-center rounded-2xl bg-accent px-7 text-lg font-bold text-white">
              Ajouter une source
            </a>
          </div>
        )}

        {channels.length > 0 && (
          <>
            <div role="group" aria-label="Catégories" onWheel={wheelToHorizontal} className="-mx-4 flex shrink-0 gap-2.5 overflow-x-auto px-4 pb-1 sm:-mx-8 sm:px-8">
              {[ALL, FAVORITES, ...groups].map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={group === g && !q}
                  onClick={() => {
                    setGroup(g);
                    setQuery('');
                  }}
                  className={`h-[52px] shrink-0 rounded-full px-[22px] text-[17px] font-semibold whitespace-nowrap ${
                    group === g && !q ? 'bg-accent text-white' : 'bg-chip text-soft'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {recent.length > 0 && !q && group === ALL && (
              <section aria-labelledby="h-recent" className="flex flex-col gap-3">
                <h2 id="h-recent" className="m-0 text-xl font-semibold text-muted">
                  Reprendre
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
                  {recent.map((c) => (
                    <a key={c.id} href={`#/chaine/${encodeURIComponent(c.id)}`} className="flex h-24 items-center gap-4 rounded-2xl bg-card px-5 text-[#F2F3F5]">
                      <ChannelLogo name={c.name} logo={c.logo} size={60} />
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="truncate text-lg font-semibold">{channelName(c.name)}</span>
                        <span className="truncate text-[15px] text-muted">{groupLabel(c.group, tags)}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="h-channels" className="flex flex-col gap-3">
              <h2 id="h-channels" className="m-0 text-xl font-semibold text-muted">
                {q ? `Résultats pour « ${query.trim()} »` : group} · {fmtCount(visible.length)} chaînes
              </h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3 pb-6 sm:gap-4">
                {visible.map((c) => (
                  <a
                    key={c.id}
                    href={`#/chaine/${encodeURIComponent(c.id)}`}
                    className="flex h-[104px] items-center gap-3 rounded-2xl bg-card p-4 text-[#F2F3F5] active:bg-line"
                  >
                    <ChannelLogo name={c.name} logo={c.logo} size={56} />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="line-clamp-2 text-[17px] leading-snug font-semibold">{channelName(c.name)}</span>
                      <span className="truncate text-[14px] text-muted">
                        {favorites.includes(c.id) ? '★ ' : ''}
                        {groupLabel(c.group, tags)}
                      </span>
                    </span>
                  </a>
                ))}
              </div>
              {visible.length === 0 && (
                <Message tone="info">{group === FAVORITES ? 'Aucun favori : touche l’étoile pendant la lecture.' : 'Aucune chaîne.'}</Message>
              )}
            </section>
          </>
        )}
        {me.role === 'admin' && <footer className="mt-auto text-[13px] text-muted">Connecté en administrateur</footer>}
      </main>
    </div>
  );
}
