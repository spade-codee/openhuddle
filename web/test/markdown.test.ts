import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../src/markdown';

describe('parseMarkdown', () => {
  it('reads the notes format', () => {
    const md = '<p>raw</p>\n## Summary\n- Shipped **captions**\n- Fixed `bug`\n\n## Action items\n- [ ] Ada: write notes\n- [x] Bob: book room\n1. numbered\n\nPlain para\ncontinues';
    expect(parseMarkdown(md)).toEqual([
      { kind: 'para', text: '<p>raw</p>' },
      { kind: 'heading', level: 2, text: 'Summary' },
      { kind: 'list', items: [{ text: 'Shipped **captions**' }, { text: 'Fixed `bug`' }] },
      { kind: 'heading', level: 2, text: 'Action items' },
      { kind: 'list', items: [{ text: 'Ada: write notes', task: 'open' }, { text: 'Bob: book room', task: 'done' }, { text: 'numbered' }] },
      { kind: 'para', text: 'Plain para continues' },
    ]);
  });
  it('keeps HTML as text (never markup)', () => {
    const b = parseMarkdown('<img src=x onerror=alert(1)>');
    expect(b).toEqual([{ kind: 'para', text: '<img src=x onerror=alert(1)>' }]);
  });
});
