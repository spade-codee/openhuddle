// Desktop app translations: every language has every string, with the same {placeholders}.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { STRINGS, pick, t } = require('../i18n');

const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every language has every English string, with the same placeholders', () => {
  const keys = Object.keys(STRINGS.en).sort();
  for (const [lang, table] of Object.entries(STRINGS)) {
    assert.deepEqual(Object.keys(table).sort(), keys, `${lang} keys`);
    for (const k of keys) {
      assert.ok(table[k].trim(), `${lang}: ${k} is empty`);
      assert.deepEqual(vars(table[k]), vars(STRINGS.en[k]), `${lang}: ${k} placeholders`);
    }
  }
});

test('the same languages as the web app', () => {
  const web = fs.readdirSync(path.join(__dirname, '../../web/src/locales')).map((f) => f.replace('.json', '')).sort();
  assert.deepEqual(Object.keys(STRINGS).sort(), web);
});

test('pick: first supported system language, else English', () => {
  assert.equal(pick(['pt-BR', 'en-US']), 'pt');
  assert.equal(pick(['yo-NG', 'fr_FR']), 'fr');
  assert.equal(pick(['ja-JP']), 'en');
  assert.equal(pick([]), 'en');
});

test('t: fills placeholders and falls back to English', () => {
  assert.equal(t('de', 'main.meetingOn', { server: 'meet.example.com' }), 'Dieses Meeting findet auf meet.example.com statt');
  assert.equal(t('xx', 'menu.file'), 'File');
  assert.equal(t('fr', 'no.such.key'), 'no.such.key');
});

test('every key main.js and the pages use exists', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  for (const m of main.matchAll(/\btr\('([\w.]+)'/g)) assert.ok(m[1] in STRINGS.en, `main.js uses ${m[1]}`);
  for (const [page, prefix] of [['picker.html', 'picker.'], ['settings.html', 'settings.']]) {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    for (const m of html.matchAll(/data-t="(\w+)"|tr\('(\w+)'/g)) {
      const k = prefix + (m[1] || m[2]);
      assert.ok(k in STRINGS.en, `${page} uses ${k}`);
    }
  }
});

test('i18n.js ships in the packaged app', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  for (const f of ['main.js', 'links.js', 'i18n.js', 'picker.html', 'settings.html', 'preload.js', 'picker-preload.js']) assert.ok(pkg.build.files.includes(f), f);
});
