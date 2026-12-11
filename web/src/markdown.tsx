// A deliberately tiny Markdown renderer for AI notes: headings, bullet and task lists, bold,
// inline code and paragraphs. Everything is rendered as React text (no HTML is ever injected).
import type { ReactNode } from 'react';

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'list'; items: { text: string; task?: 'open' | 'done' }[] }
  | { kind: 'para'; text: string };

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let list: Extract<Block, { kind: 'list' }> | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ kind: 'para', text: para.join(' ') });
    para = [];
  };
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const li = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (h) {
      flushPara();
      list = null;
      blocks.push({ kind: 'heading', level: h[1].length as 1 | 2 | 3, text: h[2].replace(/#+\s*$/, '').trim() });
    } else if (li) {
      flushPara();
      if (!list) blocks.push((list = { kind: 'list', items: [] }));
      const task = li[1].match(/^\[( |x|X)\]\s+(.*)$/);
      list.items.push(task ? { text: task[2], task: task[1] === ' ' ? 'open' : 'done' } : { text: li[1] });
    } else if (!line.trim()) {
      flushPara();
      list = null;
    } else {
      list = null;
      para.push(line.trim());
    }
  }
  flushPara();
  return blocks;
}

/** **bold** and `code` inside a line. */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? <strong key={k++}>{m[1]}</strong> : <code key={k++}>{m[2]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source }: { source: string }) {
  return (
    <div className="md">
      {parseMarkdown(source).map((b, i) => {
        if (b.kind === 'heading') {
          const H = (`h${b.level + 2}` as 'h3' | 'h4' | 'h5');
          return <H key={i}>{inline(b.text)}</H>;
        }
        if (b.kind === 'list')
          return (
            <ul key={i} className={b.items.some((it) => it.task) ? 'tasks' : undefined}>
              {b.items.map((it, j) => (
                <li key={j}>
                  {it.task && <input type="checkbox" defaultChecked={it.task === 'done'} aria-label={it.text} />} {inline(it.text)}
                </li>
              ))}
            </ul>
          );
        return <p key={i}>{inline(b.text)}</p>;
      })}
    </div>
  );
}
