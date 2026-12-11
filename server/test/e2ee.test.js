// End-to-end encrypted meetings: the server only knows *that* a meeting is encrypted, never the key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';
import { RoomStore } from '../src/rooms.js';

const KEY = 'testkey';
const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const roomService = { async getParticipant(r, identity) { return { identity, metadata: '{}' }; }, async listParticipants() { return []; } };
const egress = { async listEgress() { return []; }, async startRoomCompositeEgress() { return { egressId: 'x' }; } };
const store = new RoomStore();
let server, base;
before(async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService, store, egress, recordingsDir: '/tmp' });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (path, body, token) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('a new encrypted meeting is flagged, and joiners are told', async () => {
  const r = await (await fetch(base + '/api/new-room?e2ee=1')).json();
  assert.equal(r.e2ee, true);
  const guest = await (await post('/api/token', { room: r.room, name: 'Bob' })).json();
  assert.equal(guest.e2ee, true);
  const plain = await (await fetch(base + '/api/new-room')).json();
  assert.equal(plain.e2ee, false);
  assert.equal((await (await post('/api/token', { room: plain.room, name: 'Bob' })).json()).e2ee, false);
});

test('recording is refused in encrypted meetings', async () => {
  const r = await (await fetch(base + '/api/new-room?e2ee=1')).json();
  const host = await (await post('/api/token', { room: r.room, name: 'Ada', hostKey: r.hostKey })).json();
  const res = await post('/api/host/record', { on: true }, host.token);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /encrypted/);
});

test('scheduled meetings can be encrypted; the flag survives a restart and can not be turned off', async () => {
  const room = 'e2e-sched-aa';
  const res = await post('/api/schedule', { room, hostKey: hostKeyFor(SECRET, room), startsAt: Date.now() + 3600e3, e2ee: true });
  assert.equal((await res.json()).e2ee, true);
  const again = new RoomStore();
  again.restore(store.snapshot());
  assert.equal(again.settings(room).e2ee, true);
  again.update(room, { e2ee: false });
  assert.equal(again.settings(room).e2ee, true);
});
