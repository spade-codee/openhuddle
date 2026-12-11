// Small, pure helpers for chat (unit-tested).

export type Segment = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string };

// http(s) and www. links; trailing punctuation that usually ends a sentence is left out of the link.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const TRAILING = /[.,;:!?)\]}'"»]+$/;

/** Splits text into plain text and safe http(s) links. Never produces other schemes. */
export function linkify(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let raw = m[0];
    const trail = raw.match(TRAILING)?.[0] ?? '';
    // Keep a closing ")" when the link itself has an opening "(" (e.g. Wikipedia links).
    const keepParen = trail.startsWith(')') && raw.includes('(');
    if (trail && !keepParen) raw = raw.slice(0, raw.length - trail.length);
    const start = m.index!;
    if (start > last) out.push({ kind: 'text', text: text.slice(last, start) });
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const u = new URL(href);
      if (u.protocol === 'http:' || u.protocol === 'https:') out.push({ kind: 'link', text: raw, href: u.href });
      else out.push({ kind: 'text', text: raw });
    } catch {
      out.push({ kind: 'text', text: raw });
    }
    last = start + raw.length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Images we preview inline. SVG is excluded: it's shown as a download like any other file. */
export const isPreviewableImage = (f: { type: string }) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(f.type);

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES = 5;
