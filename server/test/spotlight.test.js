// Spotlight for everyone and ask-to-unmute.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';

const KEY = 'testkey';
const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const calls = [];
const present = new Set();
const roomService = {
  async getParticipant(room, identity) {
    if (!present.has(identity) && !identity.startsWith('host')) throw new Error('participant not found');
    return { identity, metadata: '{}' };
  },
  async listParticipants() { return []; },
  async updateRoomMetadata(room, metadata) { calls.push(['meta', room, JSON.parse(metadata)]); },
  async sendData(room, data, kind, opts) { calls.push(['data', room, JSON.parse(new TextDecoder().decode(data)), opts]); },
};

let server, base;
before(async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (path, body, token) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) });
const join = async (room, name, hostKey) => (await post('/api/token', { room, name, hostKey })).json();

test('the host spotlights someone for everyone, then clears it', async () => {
  const room = 'spot-room-aa';
  const host = await join(room, 'Ada', hostKeyFor(SECRET, room));
  const guest = await join(room, 'Bob');
  present.add(guest.identity);
  calls.length = 0;
  let res = await post('/api/host/spotlight', { identity: guest.identity }, host.token);
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0], ['meta', room, { spotlight: guest.identity, by: 'Ada' }]);
  res = await post('/api/host/spotlight', { identity: null }, host.token);
  assert.deepEqual(await res.json(), { spotlight: null });
  assert.deepEqual(calls[1][2].spotlight, null);
});

test('spotlight needs someone who is in the meeting, and host rights', async () => {
  const room = 'spot-room-bb';
  const host = await join(room, 'Ada', hostKeyFor(SECRET, room));
  assert.equal((await post('/api/host/spotlight', { identity: 'ghost' }, host.token)).status, 404);
  assert.equal((await post('/api/host/spotlight', { identity: 42 }, host.token)).status, 400);
  const guest = await join(room, 'Bob');
  assert.equal((await post('/api/host/spotlight', { identity: null }, guest.token)).status, 403);
});

test('ask to unmute goes only to that person', async () => {
  const room = 'spot-room-cc';
  const host = await join(room, 'Ada', hostKeyFor(SECRET, room));
  const guest = await join(room, 'Bob');
  calls.length = 0;
  const res = await post('/api/host/ask-unmute', { identity: guest.identity }, host.token);
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0], ['data', room, { type: 'ask-unmute', from: 'Ada' }, { topic: 'ask-unmute', destinationIdentities: [guest.identity] }]);
  assert.equal((await post('/api/host/ask-unmute', { identity: host.identity }, guest.token)).status, 403);
});
