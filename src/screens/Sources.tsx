import { useEffect, useState } from 'react';
import { Check, Clapperboard, Popcorn, RefreshCw, Trash2, X } from 'lucide-react';
import { api, fmtCount, relative, type PreviewResult, type SourceInfo } from '../api';
import { BackButton, Button, Field, Message } from '../ui';
import { invalidateChannels } from '../useChannels';

type Tab = 'm3u' | 'xtream';
const DEFAULT_TAGS = ['FR', 'FRANCE'];

function TagEditor({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim().toUpperCase();
    if (t && !tags.includes(t)) onChange([...tags, t]);
    setDraft('');
  };
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {tags.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onChange(tags.filter((x) => x !== t))}
          aria-label={`Retirer ${t}`}
          className="flex h-12 items-center gap-2 rounded-full bg-accent px-4 text-base font-bold text-white"
        >
          {t} <X size={16} aria-hidden="true" />
        </button>
      ))}
      <label className="flex h-12 items-center gap-2 rounded-full border border-dashed border-[#4A505A] pl-4 pr-1.5 text-soft">
        <span className="sr-only">Ajouter un préfixe</span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
          placeholder="ex. BE, CH"
          maxLength={20}
          className="w-28 border-0 bg-transparent text-base text-[#F2F3F5] outline-none"
        />
        <button type="button" onClick={add} className="h-9 rounded-full bg-line px-3 text-sm font-semibold">
          Ajouter
        </button>
      </label>
    </div>
  );
}

export default function Sources() {
  const [sources, setSources] = useState<SourceInfo[]>([]);
  const [tab, setTab] = useState<Tab>('m3u');
  const [form, setForm] = useState({ name: '', url: '', server: '', username: '', password: '' });
  const [tags, setTags] = useState<string[]>(DEFAULT_TAGS);
  const [movies, setMovies] = useState(true);
  const [series, setSeries] = useState(true);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const load = () => api<SourceInfo[]>('api/sources').then(setSources).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm({ ...form, [k]: e.target.value });
    setPreview(null);
  };
  const body = () => ({ type: tab, ...form, tags, movies, series });

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    setInfo('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const test = () => run('test', async () => setPreview(await api<PreviewResult>('api/sources/preview', { body: body() })));
  const save = () =>
    run('save', async () => {
      const s = await api<SourceInfo>('api/sources', { body: body() });
      setForm({ name: '', url: '', server: '', username: '', password: '' });
      setPreview(null);
      invalidateChannels();
      const parts = [`${fmtCount(s.channelCount)} chaînes`, s.movies && `${fmtCount(s.movieCount)} films`, s.series && `${fmtCount(s.seriesCount)} séries`].filter(Boolean);
      setInfo(`« ${s.name} » ajoutée : ${parts.join(', ')} gardés.`);
      await load();
    });

  const action = (s: SourceInfo, what: 'refresh' | 'activate' | 'delete') =>
    run(`${what}:${s.id}`, async () => {
      if (what === 'delete') {
        if (!window.confirm(`Supprimer « ${s.name} » ?`)) return;
        await api(`api/sources/${s.id}`, { method: 'DELETE' });
      } else {
        await api(`api/sources/${s.id}/${what}`, { body: {} });
      }
      invalidateChannels();
      await load();
    });

  const toggleCatalog = (s: SourceInfo, kind: 'movies' | 'series') =>
    run(`${kind}:${s.id}`, async () => {
      const r = await api<SourceInfo>(`api/sources/${s.id}/${kind}`, { method: 'PUT', body: { enabled: !s[kind] } });
      const [count, word] = kind === 'movies' ? [r.movieCount, 'films'] : [r.seriesCount, 'séries'];
      if (r.error) setError(r.error);
      else setInfo(r[kind] ? `« ${r.name} » : ${fmtCount(count)} ${word} importé${kind === 'series' ? 'e' : ''}s.` : `${word === 'films' ? 'Films retirés' : 'Séries retirées'} de « ${r.name} ».`);
      await load();
    });

  const tabClass = (t: Tab) => `h-14 flex-1 rounded-[14px] text-[17px] font-semibold ${tab === t ? 'bg-line text-white' : 'text-[#8A909B]'}`;

  return (
    <main className="flex min-h-full flex-wrap gap-6 p-4 sm:gap-8 sm:p-8">
      <section aria-labelledby="h-src" className="flex w-[500px] max-w-full flex-col gap-4">
        <div className="flex items-center gap-4">
          <BackButton />
          <h1 id="h-src" className="m-0 text-[32px] font-bold tracking-tight">
            Mes sources
          </h1>
        </div>
        <p className="m-0 text-base leading-normal text-muted">
          Tes URLs sont chiffrées sur ton serveur, jamais affichées en clair. Touche « Utiliser » pour changer de source.
        </p>
        {sources.map((s) => (
          <div key={s.id} className={`flex flex-col gap-2.5 rounded-[18px] border-2 bg-card px-5 py-4 ${s.active ? 'border-accent' : 'border-transparent'}`}>
            <div className="flex items-center gap-3">
              <span className="rounded-lg bg-line px-2.5 py-1 text-[13px] font-bold text-soft">{s.type === 'xtream' ? 'XTREAM' : 'M3U'}</span>
              <span className="truncate text-[19px] font-semibold">{s.name}</span>
              {s.active && <span className="ml-auto text-sm font-semibold text-ok">● Active</span>}
            </div>
            <span className="truncate font-mono text-[15px] text-muted">{s.host}</span>
            <span className="text-sm text-muted">
              {s.tags.length ? `Filtre ${s.tags.join(', ')} · ` : ''}
              {fmtCount(s.channelCount)} chaînes sur {fmtCount(s.totalCount)}
              {s.movies ? ` · ${fmtCount(s.movieCount)} films` : ''}
              {s.series ? ` · ${fmtCount(s.seriesCount)} séries` : ''} · màj {relative(s.updatedAt)}
            </span>
            <div className="flex items-center justify-end gap-2.5">
              {!s.active && (
                <Button onClick={() => action(s, 'activate')} disabled={!!busy} className="mr-auto px-5">
                  Utiliser
                </Button>
              )}
              <Button aria-pressed={s.movies} onClick={() => toggleCatalog(s, 'movies')} disabled={!!busy} className={`px-4 ${s.movies ? 'text-ok' : 'text-muted'}`}>
                <Clapperboard size={20} aria-hidden="true" />
                {busy === `movies:${s.id}` ? 'Import…' : 'Films'}
              </Button>
              <Button aria-pressed={s.series} onClick={() => toggleCatalog(s, 'series')} disabled={!!busy} className={`${s.active ? 'mr-auto' : ''} px-4 ${s.series ? 'text-ok' : 'text-muted'}`}>
                <Popcorn size={20} aria-hidden="true" />
                {busy === `series:${s.id}` ? 'Import…' : 'Séries'}
              </Button>
              <Button aria-label={`Actualiser ${s.name}`} onClick={() => action(s, 'refresh')} disabled={!!busy} className="w-12 px-0">
                <RefreshCw size={20} className={busy === `refresh:${s.id}` ? 'animate-spin' : ''} aria-hidden="true" />
              </Button>
              <Button aria-label={`Supprimer ${s.name}`} variant="danger" onClick={() => action(s, 'delete')} disabled={!!busy} className="w-12 px-0">
                <Trash2 size={20} aria-hidden="true" />
              </Button>
            </div>
            {s.error && <Message>Dernière actualisation : {s.error}</Message>}
          </div>
        ))}
        {sources.length === 0 && <Message tone="info">Aucune source pour l’instant.</Message>}
      </section>

      <section aria-labelledby="h-add" className="flex min-w-[min(100%,520px)] flex-1 flex-col gap-4 rounded-3xl bg-panel px-5 py-5 sm:px-7 sm:py-6">
        <h2 id="h-add" className="m-0 text-[26px] font-bold">
          Ajouter une source
        </h2>
        <div role="tablist" className="flex gap-2 rounded-[18px] bg-ink p-1.5">
          <button type="button" role="tab" aria-selected={tab === 'm3u'} className={tabClass('m3u')} onClick={() => (setTab('m3u'), setPreview(null))}>
            URL M3U
          </button>
          <button type="button" role="tab" aria-selected={tab === 'xtream'} className={tabClass('xtream')} onClick={() => (setTab('xtream'), setPreview(null))}>
            Xtream Codes
          </button>
        </div>
        <Field label="Nom" value={form.name} onChange={set('name')} placeholder={tab === 'xtream' ? 'Abonnement Xtream' : 'Ma playlist'} maxLength={60} />
        {tab === 'm3u' ? (
          <Field
            label="URL de la playlist (.m3u / .m3u8)"
            value={form.url}
            onChange={set('url')}
            placeholder="https://mon-fournisseur.tld/get.php?…&type=m3u_plus"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
          />
        ) : (
          <>
            <Field label="Serveur" value={form.server} onChange={set('server')} placeholder="http://serveur.tld:8080" inputMode="url" autoCapitalize="off" />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Identifiant" value={form.username} onChange={set('username')} autoCapitalize="off" autoCorrect="off" />
              <Field label="Mot de passe" type="password" value={form.password} onChange={set('password')} autoComplete="off" />
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 rounded-[18px] bg-ink px-5 py-4">
          <span className="text-[15px] font-semibold text-soft">Garder uniquement les groupes qui commencent par</span>
          <TagEditor tags={tags} onChange={(t) => (setTags(t), setPreview(null))} />
          <label className="flex min-h-12 cursor-pointer items-center gap-3 text-[16px] font-semibold text-[#F2F3F5]">
            <input
              type="checkbox"
              checked={movies}
              onChange={(e) => (setMovies(e.target.checked), setPreview(null))}
              className="h-6 w-6 accent-accent"
            />
            Importer aussi les films (VOD)
          </label>
          <label className="flex min-h-12 cursor-pointer items-center gap-3 text-[16px] font-semibold text-[#F2F3F5]">
            <input
              type="checkbox"
              checked={series}
              onChange={(e) => (setSeries(e.target.checked), setPreview(null))}
              className="h-6 w-6 accent-accent"
            />
            Importer aussi les séries
          </label>
          <span className="flex items-center gap-2 text-[15px] text-muted">
            <Check size={18} className="text-ok" aria-hidden="true" />
            {['Chaînes TV en direct', movies && 'films', series && 'séries'].filter(Boolean).join(', ')}
          </span>
          {preview && (
            <div className="flex flex-col gap-2 text-[15px]" role="status">
              <span>
                Aperçu : <strong>{fmtCount(preview.kept)}</strong> chaînes gardées sur {fmtCount(preview.total)} (
                {fmtCount(preview.live)} en direct).
              </span>
              <span className="text-muted">
                Groupes gardés : {preview.groups.filter((g) => g.kept).map((g) => g.name).slice(0, 12).join(' · ') || 'aucun'}
              </span>
              {preview.movies && (
                <span>
                  {preview.movies.error ? (
                    <span className="text-danger">Films : {preview.movies.error}</span>
                  ) : (
                    <>
                      Films : <strong>{fmtCount(preview.movies.kept)}</strong> gardés sur {fmtCount(preview.movies.total)}.
                    </>
                  )}
                </span>
              )}
              {preview.series && (
                <span>
                  {preview.series.error ? (
                    <span className="text-danger">Séries : {preview.series.error}</span>
                  ) : (
                    <>
                      Séries : <strong>{fmtCount(preview.series.kept)}</strong> gardées sur {fmtCount(preview.series.total)}.
                    </>
                  )}
                </span>
              )}
              {preview.kept === 0 && preview.live > 0 && (
                <span className="text-danger">
                  Aucun groupe ne correspond. Exemples de groupes : {preview.groups.slice(0, 8).map((g) => g.name).join(' · ')}
                </span>
              )}
            </div>
          )}
        </div>

        {error && <Message>{error}</Message>}
        {info && <Message tone="ok">{info}</Message>}
        <div className="mt-auto flex flex-wrap justify-end gap-3">
          <Button onClick={test} disabled={!!busy} className="h-16 px-7 text-lg">
            {busy === 'test' ? 'Connexion…' : 'Tester la connexion'}
          </Button>
          <Button variant="primary" onClick={save} disabled={!!busy} className="h-16 px-9 text-lg font-bold">
            {busy === 'save' ? 'Import…' : 'Enregistrer'}
          </Button>
        </div>
      </section>
    </main>
  );
}
