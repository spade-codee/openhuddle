import { describe, expect, it } from 'vitest';
import { fuzzyScore, rank } from '../src/fuzzy';

describe('fuzzy', () => {
  it('matches characters in order, ignoring case', () => {
    expect(fuzzyScore('mic', 'Turn off microphone')).toBeGreaterThan(0);
    expect(fuzzyScore('MIC', 'Turn off microphone')).toBeGreaterThan(0);
    expect(fuzzyScore('cim', 'microphone')).toBe(-1);
  });
  it('ranks word-start and consecutive matches first', () => {
    const items = ['Share screen', 'Send a reaction', 'Start recording', 'Speaker view'];
    expect(rank(items, 'sc', (x) => x)[0]).toBe('Share screen');
    expect(rank(items, 'rec', (x) => x)[0]).toBe('Start recording');
    expect(rank(items, '', (x) => x)).toEqual(items);
    expect(rank(items, 'zzz', (x) => x)).toEqual([]);
  });
});
