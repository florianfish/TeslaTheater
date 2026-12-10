import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tiptv-crypto-'));
const { decrypt, encrypt, pairingCode, safeEqual, sign, verify } = await import('../server/crypto');

describe('chiffrement', () => {
  it('chiffre et déchiffre, avec un résultat différent à chaque fois', () => {
    const a = encrypt('http://user:pass@h/1.m3u8');
    expect(a).not.toContain('pass');
    expect(encrypt('http://user:pass@h/1.m3u8')).not.toBe(a);
    expect(decrypt(a)).toBe('http://user:pass@h/1.m3u8');
  });

  it('refuse un texte modifié', () => {
    const a = encrypt('secret');
    const tampered = a.slice(0, -2) + (a.endsWith('A') ? 'BB' : 'AA');
    expect(decrypt(tampered)).toBeNull();
    expect(decrypt('nimportequoi')).toBeNull();
  });

  it('crée la clé avec des droits restreints', () => {
    const mode = fs.statSync(path.join(process.env.DATA_DIR!, 'secret.key')).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('signature', () => {
  it('vérifie un jeton et refuse une falsification', () => {
    const t = sign({ d: 'abc', e: 1 });
    expect(verify(t)).toEqual({ d: 'abc', e: 1 });
    const [body] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ d: 'admin', e: 9e15 })).toString('base64url');
    expect(verify(`${forged}.${t.split('.')[1]}`)).toBeNull();
    expect(verify(`${body}.`)).toBeNull();
  });
});

it('codes de jumelage lisibles', () => {
  for (let i = 0; i < 50; i++) expect(pairingCode()).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
});

it('safeEqual', () => {
  expect(safeEqual('1234', '1234')).toBe(true);
  expect(safeEqual('1234', '12345')).toBe(false);
  expect(safeEqual('1234', '4321')).toBe(false);
});
