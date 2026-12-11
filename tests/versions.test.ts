import { describe, expect, it } from 'vitest';
import { versionGroups, versionKey, versionLabel } from '../server/versions';

describe('versions d’un même film', () => {
  it('même clé malgré préfixe, accents et indications de version', () => {
    const k = versionKey('Été indien', '2021');
    expect(versionKey('FR - Ete Indien 4K', '2021')).toBe(k);
    expect(versionKey('Été indien [VOSTFR] HDR', '2021')).toBe(k);
    expect(versionKey('ÉTÉ INDIEN MULTI 1080p x265', '2021')).toBe(k);
    expect(versionKey('Été indien', '2019')).not.toBe(k);
    expect(versionKey('Été indien 2', '2021')).not.toBe(k);
    expect(versionKey('4K')).toBe('');
  });

  it('libellé de la version, d’après le nom puis la catégorie', () => {
    expect(versionLabel('Dune VOSTFR HDR 4K', 'FR| FILMS')).toBe('4K · HDR · VOSTFR');
    expect(versionLabel('Dune', 'FR| FILMS 4K')).toBe('4K');
    expect(versionLabel('Dune', 'FR| NOUVEAUTÉS')).toBe('');
    expect(versionLabel('Dune TRUEFRENCH 1080p', '')).toBe('1080p · VFF');
  });

  it('regroupe dans l’ordre du catalogue', () => {
    const all = [
      { id: 'a', name: 'Dune', year: '2021' },
      { id: 'b', name: 'Le Phare', year: '' },
      { id: 'c', name: 'Dune 4K', year: '2021' },
      { id: 'd', name: '4K', year: '' },
    ];
    expect([...versionGroups(all).values()]).toEqual([['a', 'c'], ['b'], ['d']]);
  });
});
