import { describe, expect, it } from 'vitest';
import { alternatives, channelKey, qualityOf } from '../src/quality';

describe('qualité des chaînes', () => {
  it('le nom prime, puis le groupe ; sans indication : HD', () => {
    expect(qualityOf('VIP: FRANCE 2 ᴿᴬᵂ', 'France VIP RAW')).toBe('raw');
    expect(qualityOf('VIP: CSTAR ᴴᴰ', 'France VIP RAW')).toBe('hd');
    expect(qualityOf('TF1 4K', 'Général HD/4K')).toBe('4k');
    expect(qualityOf('TF1', 'Général HD/4K')).toBe('hd');
    expect(qualityOf('Arte', 'Netflix 4K')).toBe('4k');
    expect(qualityOf('Canal+ UHD', 'Canal+')).toBe('4k');
    expect(qualityOf('M6', 'France Hevc VIP')).toBe('hd');
    expect(qualityOf('BRAWL TV', 'Sport')).toBe('hd');
  });
});

describe('secours : autres versions d’une chaîne', () => {
  it('même nom une fois retirés préfixe, accents et qualité', () => {
    expect(channelKey('TF1 HD')).toBe('tf1');
    expect(channelKey('VIP: TF1 ᴿᴬᵂ')).toBe('tf1');
    expect(channelKey('FR| TF1 4K HEVC')).toBe('tf1');
    expect(channelKey('France 2 FHD')).toBe('france 2');
    expect(channelKey('Canal+ UHD')).toBe('canal+');
    expect(channelKey('Canal')).toBe('canal');
    expect(channelKey('TF1 +1')).not.toBe(channelKey('TF1'));
    expect(channelKey('Téva HD')).toBe(channelKey('TEVA'));
  });

  it('même qualité d’abord, puis la plus proche', () => {
    const all = [
      { id: '1', name: 'TF1 HD', group: 'FR| Général' },
      { id: '2', name: 'TF1 4K', group: 'FR| Général' },
      { id: '3', name: 'VIP: TF1 ᴿᴬᵂ', group: 'FR| VIP' },
      { id: '4', name: 'TF1', group: 'FR| Backup' },
      { id: '5', name: 'TF1 Séries Films HD', group: 'FR| Général' },
    ];
    expect(alternatives(all[0], all).map((c) => c.id)).toEqual(['4', '2', '3']);
    expect(alternatives(all[1], all).map((c) => c.id)).toEqual(['1', '4', '3']);
    expect(alternatives(all[4], all)).toEqual([]);
  });
});
