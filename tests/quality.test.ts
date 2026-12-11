import { describe, expect, it } from 'vitest';
import { qualityOf } from '../src/quality';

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
