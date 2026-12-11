import { describe, expect, it } from 'vitest';
import { formatBytes, isPreviewableImage, linkify } from '../src/chatUtils';

describe('linkify', () => {
  it('finds http(s) and www links and keeps the text around them', () => {
    expect(linkify('see https://example.com/a?b=1 and www.openhuddle.org.')).toEqual([
      { kind: 'text', text: 'see ' },
      { kind: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'www.openhuddle.org', href: 'https://www.openhuddle.org/' },
      { kind: 'text', text: '.' },
    ]);
  });
  it('drops trailing punctuation but keeps balanced parentheses', () => {
    expect(linkify('(https://x.io/path)')[1]).toEqual({ kind: 'link', text: 'https://x.io/path', href: 'https://x.io/path' });
    expect(linkify('https://en.wikipedia.org/wiki/Zoom_(software)')[0]).toMatchObject({ kind: 'link', text: 'https://en.wikipedia.org/wiki/Zoom_(software)' });
  });
  it('never links other schemes', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://x.org']) {
      expect(linkify(t).every((s) => s.kind === 'text')).toBe(true);
    }
  });
  it('returns plain text unchanged', () => {
    expect(linkify('hello')).toEqual([{ kind: 'text', text: 'hello' }]);
    expect(linkify('')).toEqual([]);
  });
});

describe('formatBytes', () => {
  it('is human-friendly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
  });
});

describe('isPreviewableImage', () => {
  it('previews photos but not SVG', () => {
    expect(isPreviewableImage({ type: 'image/png' })).toBe(true);
    expect(isPreviewableImage({ type: 'image/jpeg' })).toBe(true);
    expect(isPreviewableImage({ type: 'image/svg+xml' })).toBe(false);
    expect(isPreviewableImage({ type: 'application/pdf' })).toBe(false);
  });
});
