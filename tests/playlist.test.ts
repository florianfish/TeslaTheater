import { describe, expect, it } from 'vitest';
import {
  filterChannels,
  isLive,
  isMovie,
  m3uSeries,
  parseEpisodeName,
  isSeparator,
  matchesTags,
  normalizeGroup,
  normalizeTags,
  parseM3u,
  rewriteHls,
  splitYear,
  xtreamChannels,
  xtreamMovieUrl,
  xtreamStreamUrl,
} from '../server/playlist';

describe('parseM3u', () => {
  it('lit nom, groupe et logo, y compris une virgule dans le nom', () => {
    const list = parseM3u(
      [
        '#EXTM3U',
        '#EXTINF:-1 tvg-name="A" tvg-logo="http://l/a.png" group-title="FR| INFO, NEWS",Info, la chaîne',
        'http://x/1.m3u8',
        '#EXTINF:-1,Sans groupe',
        '#EXTGRP:FR| DIVERS',
        'http://x/2.ts',
        '#EXTINF:-1 group-title="X",Ligne cassée',
        'pas-une-url',
      ].join('\r\n'),
    );
    expect(list).toEqual([
      { name: 'Info, la chaîne', group: 'FR| INFO, NEWS', logo: 'http://l/a.png', url: 'http://x/1.m3u8' },
      { name: 'Sans groupe', group: 'FR| DIVERS', logo: '', url: 'http://x/2.ts' },
    ]);
  });
});

describe('filtre TV en direct', () => {
  it('écarte films et séries', () => {
    expect(isLive('http://h/live/u/p/1.m3u8')).toBe(true);
    expect(isLive('http://h/live/u/p/1.ts')).toBe(true);
    expect(isLive('http://h/movie/u/p/1.mkv')).toBe(false);
    expect(isLive('http://h/series/u/p/1.mp4')).toBe(false);
    expect(isLive('http://h/stream/film.mp4?x=1')).toBe(false);
  });
});

describe('séparateurs', () => {
  it.each([
    ['#### FRANCE ᵛᴵᴾ ᴿᴬᵂ ####', true],
    ['===== SPORT =====', true],
    ['----- INFO', true],
    ['## FR ##', true],
    ['★★ FRANCE ★★', true],
    ['━━━ SPORT ━━━', true],
    ['|| FRANCE VIP ||', true],
    ['  ', true],
    ['Canal+', false],
    ['C8 HD', false],
    ['C+ #1', false],
    ['VIP: TF1 ᴿᴬᵂ', false],
    ['M6 HD', false],
  ])('%s → %s', (name, expected) => {
    expect(isSeparator(name)).toBe(expected);
  });

  it('sont retirés des chaînes gardées', () => {
    const r = filterChannels(
      [
        { name: '#### FRANCE ####', group: 'FR| VIP', logo: '', url: 'http://h/live/0.ts' },
        { name: 'TF1', group: 'FR| VIP', logo: '', url: 'http://h/live/1.ts' },
      ],
      ['FR'],
    );
    expect(r.kept.map((c) => c.name)).toEqual(['TF1']);
  });
});

describe('filtre par pays', () => {
  const tags = normalizeTags(['fr', 'France ', 'FR|']);

  it('normalise les préfixes', () => {
    expect(tags).toEqual(['FR', 'FRANCE']);
    expect(normalizeGroup('★ |fr| Cinéma')).toBe('FR| CINEMA');
  });

  it.each([
    ['FR| SPORT', true],
    ['FR: INFO', true],
    ['[FR] Jeunesse', true],
    ['|FR| TF', true],
    ['FRANCE HD', true],
    ['France 4K', true],
    ['FR', true],
    ['FRENCH', false],
    ['FRA| SPORT', false],
    ['AFRICA', false],
    ['UK| FR NEWS', false],
    ['', false],
  ])('%s → %s', (group, expected) => {
    expect(matchesTags(group, tags)).toBe(expected);
  });

  it('sans préfixe, tout est gardé', () => {
    expect(matchesTags('UK| NEWS', [])).toBe(true);
  });

  it('compte et classe les groupes', () => {
    const r = filterChannels(
      [
        { name: 'a', group: 'FR| INFO', logo: '', url: 'http://h/live/1.m3u8' },
        { name: 'b', group: 'UK| NEWS', logo: '', url: 'http://h/live/2.m3u8' },
        { name: 'c', group: 'FR| FILMS', logo: '', url: 'http://h/movie/3.mkv' },
      ],
      tags,
    );
    expect(r.total).toBe(3);
    expect(r.live).toBe(2);
    expect(r.kept.map((c) => c.name)).toEqual(['a']);
    expect(r.groups).toEqual([
      { name: 'FR| INFO', count: 1, kept: true },
      { name: 'UK| NEWS', count: 1, kept: false },
    ]);
  });
});

describe('Xtream', () => {
  const access = { server: 'serveur.tld:8080/', username: 'moi', password: 'a@b' };

  it('construit des URL HLS', () => {
    expect(xtreamStreamUrl(access, 42)).toBe('http://serveur.tld:8080/live/moi/a%40b/42.m3u8');
  });

  it('rattache les catégories', () => {
    const list = xtreamChannels(access, [{ category_id: 1, category_name: 'FR| INFO' }], [
      { stream_id: 1, name: ' Info ', category_id: '1' },
      { stream_id: 2, name: '', category_id: null },
    ]);
    expect(list.map((c) => [c.name, c.group])).toEqual([
      ['Info', 'FR| INFO'],
      ['Chaîne 2', ''],
    ]);
  });
});

describe('rewriteHls', () => {
  it('réécrit segments, sous-playlists et clés en URL absolues transformées', () => {
    const out = rewriteHls(
      ['#EXTM3U', '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"', '#EXTINF:6,', 'seg.ts?a=1', '', 'https://cdn/x.ts'].join('\n'),
      'http://h/path/index.m3u8',
      (abs) => `[${abs}]`,
    );
    expect(out.split('\n')).toEqual([
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=AES-128,URI="[http://h/path/k.bin]"',
      '#EXTINF:6,',
      '[http://h/path/seg.ts?a=1]',
      '',
      '[https://cdn/x.ts]',
    ]);
  });
});

describe('films', () => {
  it('reconnaît les films, pas les séries ni le direct', () => {
    expect(isMovie('http://s.tld/movie/u/p/1.mp4')).toBe(true);
    expect(isMovie('http://s.tld/files/Film.mkv')).toBe(true);
    expect(isMovie('http://s.tld/series/u/p/1.mp4')).toBe(false);
    expect(isMovie('http://s.tld/live/u/p/1.m3u8')).toBe(false);
  });

  it("sépare l'année du titre", () => {
    expect(splitYear('Le Film (2019)')).toEqual({ title: 'Le Film', year: '2019' });
    expect(splitYear('Le Film - 2021')).toEqual({ title: 'Le Film', year: '2021' });
    expect(splitYear('2012')).toEqual({ title: '2012', year: '' });
    expect(splitYear('Blade Runner 2049')).toEqual({ title: 'Blade Runner 2049', year: '' });
    expect(splitYear('Dune [2021]')).toEqual({ title: 'Dune', year: '2021' });
  });

  it('URL Xtream du fichier avec son extension', () => {
    const a = { server: 's.tld:8080', username: 'u', password: 'p w' };
    expect(xtreamMovieUrl(a, 5, 'mkv')).toBe('http://s.tld:8080/movie/u/p%20w/5.mkv');
    expect(xtreamMovieUrl(a, 5, '../x')).toBe('http://s.tld:8080/movie/u/p%20w/5.mp4');
  });
});

describe('séries', () => {
  it("lit saison et épisode dans le nom", () => {
    expect(parseEpisodeName('Le Bureau S02 E05')).toEqual({ show: 'Le Bureau', season: 2, episode: 5, title: '' });
    expect(parseEpisodeName('Le Bureau - S2E5 - Le retour')).toEqual({ show: 'Le Bureau', season: 2, episode: 5, title: 'Le retour' });
    expect(parseEpisodeName('Pas un épisode')).toBeNull();
  });

  it('regroupe les épisodes M3U par série', () => {
    const series = m3uSeries([
      { name: 'Show S01 E02', group: 'FR| SÉRIES', logo: '', url: 'http://s/series/u/p/2.mp4' },
      { name: 'Show S01 E01', group: 'FR| SÉRIES', logo: '', url: 'http://s/series/u/p/1.mp4' },
      { name: 'Direct', group: 'FR| INFO', logo: '', url: 'http://s/live/u/p/1.m3u8' },
    ]);
    expect(series).toHaveLength(1);
    expect(series[0].episodes!.map((e) => e.episode)).toEqual([1, 2]);
  });
});
