import { describe, expect, it } from 'vitest';
import { parseVttChunk, vttTime } from '../src/vtt';

describe('sous-titres WebVTT reçus par morceaux', () => {
  it('lit les horodatages', () => {
    expect(vttTime('00:01.500')).toBe(1.5);
    expect(vttTime('01:02:03.250')).toBe(3723.25);
  });

  it('garde un bloc incomplet pour le morceau suivant', () => {
    const first = parseVttChunk('WEBVTT\n\n00:00.000 --> 00:01.500\nBonjour\n\n00:02.000 --> 00:03');
    expect(first.cues).toEqual([{ start: 0, end: 1.5, text: 'Bonjour' }]);
    const second = parseVttChunk(first.rest + '.500 align:middle\n<i>Deux</i>\nlignes\n\n');
    expect(second.cues).toEqual([{ start: 2, end: 3.5, text: '<i>Deux</i>\nlignes' }]);
    expect(second.rest).toBe('');
  });
});
