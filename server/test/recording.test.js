import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, hostKeyFor } from '../src/app.js';

const KEY = 'k';
const SECRET = 'recording-test-secret-long-enough';
const dir = mkdtempSync(path.join(tmpdir(), 'oh-rec-'));
const egressCalls = [];
let active = []; // fake Egress state

const egress = {
  async listEgress({ roomName }) {
    return active.filter((e) => e.roomName === roomName);
  },
  async startRoomCompositeEgress(room, output, opts) {
    egressCalls.push(['start', room, output.filepath, opts.layout]);
    active.push({ egressId: `EG_${active.length + 1}`, roomName: room });
    return {};
  },
  async stopEgress(id) {
    egressCalls.push(['stop', id]);
    active = active.filter((e) => e.egressId !== id);
    return {};
  },
};

let server, base;
before(async () => {
  writeFileSync(path.join(dir, 'rec-room-2026-12-08T101500.mp4'), 'fake-mp4-bytes');
  writeFileSync(path.join(dir, 'other-room-2026-12-08T090000.mp4'), 'secret-other');
  writeFileSync(path.join(dir, 'notes.txt'), 'ignore me');
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, egress, recordingsDir: dir, egressOutDir: '/out' });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = (p, body, token) =>
  fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
const tokenFor = async (room, name, host) =>
  (await (await fetch(`${base}/api/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, name, hostKey: host ? hostKeyFor(SECRET, room) : undefined }) })).json()).token;

test('host starts and stops recording; starting twice is a no-op', async () => {
  const t = await tokenFor('rec-room', 'Host', true);
  assert.deepEqual(await (await post('/api/host/record', { on: true }, t)).json(), { active: true });
  assert.deepEqual(egressCalls.at(-1), ['start', 'rec-room', '/out/rec-room-{time}.mp4', 'grid']);
  await post('/api/host/record', { on: true }, t);
  assert.equal(egressCalls.filter((c) => c[0] === 'start').length, 1, 'no second recorder');
  assert.deepEqual(await (await post('/api/host/record', { on: false }, t)).json(), { active: false });
  assert.deepEqual(egressCalls.at(-1), ['stop', 'EG_1']);
});

test('guests cannot record', async () => {
  const g = await tokenFor('rec-room', 'Guest', false);
  assert.equal((await post('/api/host/record', { on: true }, g)).status, 403);
});

test('host lists only their own room’s recordings, with working signed links', async () => {
  const t = await tokenFor('rec-room', 'Host', true);
  const r = await (await fetch(`${base}/api/host/recording`, { headers: { authorization: `Bearer ${t}` } })).json();
  assert.equal(r.available, true);
  assert.deepEqual(r.recordings.map((x) => x.file), ['rec-room-2026-12-08T101500.mp4']);
  const dl = await fetch(base + r.recordings[0].url);
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), 'fake-mp4-bytes');
  assert.match(dl.headers.get('content-disposition') || '', /attachment/);
});

test('download links can’t be forged, reused for other files, or used after expiry', async () => {
  const t = await tokenFor('rec-room', 'Host', true);
  const { recordings } = await (await fetch(`${base}/api/host/recording`, { headers: { authorization: `Bearer ${t}` } })).json();
  const u = new URL(base + recordings[0].url);
  const sig = u.searchParams.get('sig');
  const exp = u.searchParams.get('exp');
  // same signature, different file
  assert.equal((await fetch(`${base}/api/recordings/other-room-2026-12-08T090000.mp4?exp=${exp}&sig=${sig}`)).status, 403);
  // tampered expiry
  assert.equal((await fetch(`${base}${u.pathname}?exp=${Number(exp) + 1}&sig=${sig}`)).status, 403);
  // expired
  assert.equal((await fetch(`${base}${u.pathname}?exp=1000&sig=${sig}`)).status, 403);
  // traversal / non-recordings
  assert.equal((await fetch(`${base}/api/recordings/..%2F..%2Fetc%2Fpasswd?exp=${exp}&sig=${sig}`)).status, 404);
  assert.equal((await fetch(`${base}/api/recordings/notes.txt?exp=${exp}&sig=${sig}`)).status, 404);
});

test('without Egress configured, recording reports unavailable', async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET });
  const s = await new Promise((r) => {
    const srv = app.listen(0, () => r(srv));
  });
  const b = `http://127.0.0.1:${s.address().port}`;
  const tok = (await (await fetch(`${b}/api/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: 'x-room', name: 'H', hostKey: hostKeyFor(SECRET, 'x-room') }) })).json()).token;
  const r = await (await fetch(`${b}/api/host/recording`, { headers: { authorization: `Bearer ${tok}` } })).json();
  assert.deepEqual(r, { available: false, active: false, recordings: [] });
  const st = await fetch(`${b}/api/host/record`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: '{"on":true}' });
  assert.equal(st.status, 503);
  s.close();
});
