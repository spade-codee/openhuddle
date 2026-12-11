// AI meeting notes: the endpoint, the OpenAI-compatible client and map-reduce over long meetings,
// against a fake model server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createApp, hostKeyFor } from '../src/app.js';
import { chunkText, cleanTranscript, createNotesClient, formatTranscript } from '../src/notes.js';

const KEY = 'testkey';
const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const roomService = { async getParticipant(r, identity) { return { identity, metadata: '{}' }; }, async listParticipants() { return []; } };

// Fake OpenAI-compatible server.
const seen = [];
let mode = 'ok';
const llm = express();
llm.use(express.json({ limit: '5mb' }));
llm.post('/v1/chat/completions', (req, res) => {
  seen.push({ auth: req.headers.authorization, body: req.body });
  if (mode === 'down') return res.status(503).send('model loading');
  const sys = req.body.messages[0].content;
  const content = sys.startsWith('Condense')
    ? `- condensed part (${req.body.messages[1].content.length} chars)`
    : '<think>let me think</think>\n## Summary\n- Shipped captions\n## Decisions\n- Release Friday\n## Action items\n- [ ] Ada: write release notes\n## Open questions\n- None recorded';
  res.json({ choices: [{ message: { role: 'assistant', content } }] });
});

let llmServer, server, base;
before(async () => {
  await new Promise((r) => (llmServer = llm.listen(0, r)));
  const notesClient = createNotesClient({ baseUrl: `http://127.0.0.1:${llmServer.address().port}/v1/`, model: 'tiny', apiKey: 'sk-test', chunkChars: 400 });
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService, notesClient });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  llmServer.close();
});

const post = (path, body, token) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) });
const join = async (room, name, hostKey) => (await post('/api/token', { room, name, hostKey })).json();
const lines = (n, len = 40) => Array.from({ length: n }, (_, i) => ({ name: i % 2 ? 'Ada' : 'Bob', text: `line ${i} ${'x'.repeat(len)}`, at: Date.UTC(2026, 11, 11, 9, i % 60) }));

test('features endpoint advertises AI notes', async () => {
  assert.deepEqual(await (await fetch(base + '/api/features')).json(), { aiNotes: true });
});

test('the host gets notes in the requested language; the model output is cleaned', async () => {
  const host = await join('notes-room-aa', 'Ada', hostKeyFor(SECRET, 'notes-room-aa'));
  seen.length = 0;
  const res = await post('/api/host/notes', { transcript: lines(3), language: 'fr' }, host.token);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.parts, 1);
  assert.equal(out.model, 'tiny');
  assert.match(out.markdown, /^## Summary/);
  assert.doesNotMatch(out.markdown, /think/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].auth, 'Bearer sk-test');
  assert.equal(seen[0].body.model, 'tiny');
  assert.match(seen[0].body.messages[1].content, /Write the notes in French/);
  assert.match(seen[0].body.messages[1].content, /\[09:00\] Bob: line 0/);
});

test('long meetings are condensed in parts first', async () => {
  const host = await join('notes-room-bb', 'Ada', hostKeyFor(SECRET, 'notes-room-bb'));
  seen.length = 0;
  const res = await post('/api/host/notes', { transcript: lines(40) }, host.token);
  const out = await res.json();
  assert.ok(out.parts > 1, `parts=${out.parts}`);
  assert.equal(seen.length, out.parts + 1); // one call per part + the final notes
  assert.match(seen.at(-1).body.messages[1].content, /Condensed transcript \(in parts\)/);
});

test('guests cannot generate notes', async () => {
  const guest = await join('notes-room-cc', 'Bob');
  assert.equal((await post('/api/host/notes', { transcript: lines(2) }, guest.token)).status, 403);
});

test('empty or bad transcripts are rejected with a helpful message', async () => {
  const host = await join('notes-room-dd', 'Ada', hostKeyFor(SECRET, 'notes-room-dd'));
  const res = await post('/api/host/notes', { transcript: [] }, host.token);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /no transcript/i);
});

test('a model error becomes a clear 502', async () => {
  const host = await join('notes-room-ee', 'Ada', hostKeyFor(SECRET, 'notes-room-ee'));
  mode = 'down';
  const res = await post('/api/host/notes', { transcript: lines(2) }, host.token);
  mode = 'ok';
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /AI model returned an error \(503\)/);
});

test('without AI configured the feature is off', async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  assert.deepEqual(await (await fetch(b + '/api/features')).json(), { aiNotes: false });
  const host = await (await fetch(b + '/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: 'notes-room-ff', name: 'A', hostKey: hostKeyFor(SECRET, 'notes-room-ff') }) })).json();
  const res = await fetch(b + '/api/host/notes', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${host.token}` }, body: JSON.stringify({ transcript: lines(1) }) });
  assert.equal(res.status, 404);
  s.close();
});

test('helpers: chunking, cleaning, formatting', () => {
  assert.deepEqual(chunkText('aaa\nbbb\nccc', 7), ['aaa\nbbb', 'ccc']);
  assert.equal(chunkText('x'.repeat(20), 5)[0].length, 5);
  const clean = cleanTranscript([{ name: 'A\u0000da', text: '  hi\u0007 ', at: 0 }, { name: 'B', text: '' }, null]);
  assert.deepEqual(clean, [{ name: 'A da', text: 'hi', at: 0 }]);
  assert.throws(() => cleanTranscript('nope'), /no transcript/i);
  assert.equal(formatTranscript([{ name: 'A', text: 'hi', at: Date.UTC(2026, 0, 1, 7, 5) }]), '[07:05] A: hi');
});
