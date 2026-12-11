const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeUrl, parseDeepLink } = require('../links');

test('normalizeUrl', () => {
  assert.equal(normalizeUrl('meet.example.com'), 'https://meet.example.com');
  assert.equal(normalizeUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeUrl('http://10.0.0.5:3000/abc'), 'http://10.0.0.5:3000');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('ftp://x.com'), null);
  assert.equal(normalizeUrl('file:///etc/passwd'), null);
  assert.equal(normalizeUrl('meet.example.com:8443'), 'https://meet.example.com:8443');
  assert.equal(normalizeUrl(''), null);
});

test('parseDeepLink: join form with server and passcode', () => {
  assert.deepEqual(parseDeepLink('openhuddle://join/abc-defg-hij?server=https://meet.example.com&pwd=Sesame42'), {
    room: 'abc-defg-hij',
    pwd: 'Sesame42',
    server: 'https://meet.example.com',
    key: null,
  });
});

test('parseDeepLink: short form, uppercase room is normalised', () => {
  assert.deepEqual(parseDeepLink('openhuddle://ABC-DEFG-HIJ'), { room: 'abc-defg-hij', pwd: null, server: null, key: null });
});

test('parseDeepLink: rejects junk', () => {
  assert.equal(parseDeepLink('https://evil.com/abc-defg-hij'), null, 'wrong scheme');
  assert.equal(parseDeepLink('openhuddle://join/../../etc'), null);
  assert.equal(parseDeepLink('openhuddle://join/'), null);
  assert.equal(parseDeepLink('not a url'), null);
  assert.equal(parseDeepLink('openhuddle://join/abc-defg-hij?pwd=bad pass!').pwd, null, 'bad passcode dropped');
  assert.equal(parseDeepLink('openhuddle://join/abc-defg-hij?server=ftp://x').server, null, 'non-http server dropped');
});

test('parseDeepLink: carries a valid end-to-end encryption key, drops a bad one', () => {
  const key = 'k'.repeat(43);
  assert.equal(parseDeepLink(`openhuddle://join/abc-defg-hij?key=${key}`).key, key);
  assert.equal(parseDeepLink('openhuddle://join/abc-defg-hij?key=bad<script>').key, null);
});
