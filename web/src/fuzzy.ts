// Tiny fuzzy matcher for the command palette: every query character must appear in order.
// Scores favour matches at word starts and consecutive runs; higher is better, -1 is no match.
const isWordStart = (s: string, i: number) => i === 0 || /[\s\-/(·]/.test(s[i - 1]);

function scoreFrom(q: string, s: string, start: number): number {
  let score = 0;
  let prev = start - 1;
  let si = start;
  for (let qi = 0; qi < q.length; qi++) {
    // Prefer the next occurrence that continues the run, then one at a word start, then any.
    let at = s[si] === q[qi] ? si : -1;
    if (at < 0) {
      let firstAny = -1;
      for (let i = si; i < s.length; i++) {
        if (s[i] !== q[qi]) continue;
        if (firstAny < 0) firstAny = i;
        if (isWordStart(s, i)) {
          at = i;
          break;
        }
      }
      if (at < 0) at = firstAny;
    }
    if (at < 0) return -1;
    score += 1 + (isWordStart(s, at) ? 3 : 0) + (at === prev + 1 ? 2 : 0);
    prev = at;
    si = at + 1;
  }
  return score;
}

export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const s = text.toLowerCase();
  let best = -1;
  for (let i = s.indexOf(q[0]); i >= 0; i = s.indexOf(q[0], i + 1)) best = Math.max(best, scoreFrom(q, s, i));
  // Prefer shorter labels when scores tie (more specific).
  return best < 0 ? -1 : best - s.length / 100;
}

export function rank<T>(items: T[], query: string, text: (t: T) => string): T[] {
  if (!query.trim()) return items;
  return items
    .map((it) => ({ it, s: fuzzyScore(query, text(it)) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.it);
}
