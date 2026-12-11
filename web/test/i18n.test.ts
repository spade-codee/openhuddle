import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, detectLanguage } from '../src/i18n';

const dir = path.resolve(__dirname, '../src/locales');
type Tree = { [k: string]: string | Tree };
const load = (code: string) => JSON.parse(readFileSync(path.join(dir, `${code}.json`), 'utf8')) as Tree;
const flat = (t: Tree, p = ''): Record<string, string> =>
  Object.entries(t).reduce<Record<string, string>>((acc, [k, v]) => Object.assign(acc, typeof v === 'string' ? { [p + k]: v } : flat(v, `${p + k}.`)), {});
const PLURAL = /_(zero|one|two|few|many|other)$/;
const base = (k: string) => k.replace(PLURAL, '');
const tokens = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}|<\/?(\w+)>/g)].map((m) => m[0].replace(/\s/g, '')).sort();

const en = flat(load('en'));

describe('translations', () => {
  it('has a file for every language in the picker, and nothing else', () => {
    const files = readdirSync(dir).map((f) => f.replace('.json', '')).sort();
    expect(files).toEqual(LANGUAGES.map((l) => l.code).sort());
  });

  for (const { code } of LANGUAGES.filter((l) => l.code !== 'en')) {
    describe(code, () => {
      const tr = flat(load(code));
      it('covers exactly the same strings as English', () => {
        expect([...new Set(Object.keys(tr).map(base))].sort()).toEqual([...new Set(Object.keys(en).map(base))].sort());
      });
      it('keeps every {{placeholder}} and <tag>', () => {
        for (const [k, v] of Object.entries(tr)) {
          const ref = en[k] ?? en[`${base(k)}_other`];
          expect(tokens(v), `${code}: ${k}`).toEqual(tokens(ref));
        }
      });
      it("has every plural form the language needs", () => {
        const needed = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        for (const k of Object.keys(en).filter((k) => k.endsWith('_other')).map(base)) {
          for (const cat of needed) expect(tr, `${code}: ${k}_${cat}`).toHaveProperty([`${k}_${cat}`]);
        }
      });
      it('has no empty strings', () => {
        for (const [k, v] of Object.entries(tr)) expect(v.trim(), `${code}: ${k}`).not.toBe('');
      });
    });
  }

  it('every key used in the code exists in English', () => {
    const src = path.resolve(__dirname, '../src');
    const files: string[] = [];
    const walk = (d: string) =>
      readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) && files.push(path.join(d, e.name))));
    walk(src);
    const used = new Set<string>();
    for (const f of files) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(/\bt\(\s*'([a-z][\w-]*(?:\.[\w-]+)+)'/g)) used.add(m[1]);
      for (const m of s.matchAll(/i18nKey="([\w.-]+)"/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(100);
    const keys = new Set(Object.keys(en).map(base));
    expect([...used].filter((k) => !keys.has(k))).toEqual([]);
  });
});

describe('detectLanguage', () => {
  it('prefers a saved choice', () => expect(detectLanguage('de', ['fr-FR'])).toBe('de'));
  it('uses the first supported browser language', () => expect(detectLanguage(null, ['yo-NG', 'pt-BR', 'en'])).toBe('pt'));
  it('ignores unknown saved values', () => expect(detectLanguage('xx', ['es-419'])).toBe('es'));
  it('falls back to English', () => expect(detectLanguage(null, ['ja-JP'])).toBe('en'));
});
