import { describe, expect, it, vi } from 'vitest';
vi.mock('livekit-client/e2ee-worker?worker', () => ({ default: class {} }));
import { generateKey, KEY_RE, keyFromHash, keyFromInput } from '../src/e2ee';

describe('e2ee keys', () => {
  it('generates 256-bit url-safe keys', () => {
    const a = generateKey();
    const b = generateKey();
    expect(a).toMatch(KEY_RE);
    expect(a).toHaveLength(43);
    expect(a).not.toBe(b);
  });
  it('reads the key from the fragment only', () => {
    const k = generateKey();
    expect(keyFromHash(`#key=${k}`)).toBe(k);
    expect(keyFromHash(`#foo=1&key=${k}`)).toBe(k);
    expect(keyFromHash('#key=short')).toBeNull();
    expect(keyFromHash('')).toBeNull();
  });
  it('accepts a pasted link or a bare key', () => {
    const k = generateKey();
    expect(keyFromInput(`https://meet.example.com/abc-defg-hij?pwd=x#key=${k}`)).toBe(k);
    expect(keyFromInput(`  ${k} `)).toBe(k);
    expect(keyFromInput('https://meet.example.com/abc-defg-hij')).toBeNull();
    expect(keyFromInput('not a key!')).toBeNull();
  });
});
