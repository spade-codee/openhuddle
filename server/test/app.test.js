// Run: npm test -w server   (no LiveKit server needed — RoomService is faked)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor, cleanName } from '../src/app.js';

const KEY = 'testkey';
const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const calls = [];
const fakeRoomService = {
  async mutePublishedTrack(room, identity, sid, muted) {
    calls.push(['mute', room, identity, sid, muted]);
  },
  async updateParticipant(room, identity, opts) {
    calls.push(['update', room, identity, opts.attributes]);
    return {};
  },
  async removeParticipant(room, identity) {
    calls.push(['remove', room, identity]);
  },
  async listParticipants(room) {
    calls.push(['list', room]);
    return [
      { identity: HOST_ID(), tracks: [{ sid: 'TR_host_mic', source: 2, muted: false }], attributes: {} },
      { identity: 'bob-1', tracks: [{ sid: 'TR_bob_mic', source: 2, muted: false }, { sid: 'TR_bob_cam', source: 1, muted: false }], attributes: { hand: '1700000000000' } },
      { identity: 'eve-1', tracks: [{ sid: 'TR_eve_mic', source: 2, muted: true }], attributes: { hand: '' } },
    ];
  },
};

let server, base, hostIdentity;
const HOST_ID = () => hostIdentity;

before(async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService: fakeRoomService });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, token) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });

async function join(room, name, hostKey) {
  const res = await post('/api/token', { room, name, hostKey });
  return { status: res.status, body: await res.json() };
}

test('cleanName strips control chars and caps length', () => {
  assert.equal(cleanName('  Ada\u0000  Lovelace \n'), 'Ada Lovelace');
  assert.equal(cleanName('x'.repeat(80)).length, 40);
  assert.equal(cleanName(42), '');
});

test('new-room returns a code and a matching host key', async () => {
  const { room, hostKey } = await (await fetch(`${base}/api/new-room`)).json();
  assert.match(room, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  assert.equal(hostKey, hostKeyFor(SECRET, room));
});

test('token validation rejects bad rooms and empty names', async () => {
  assert.equal((await join('../etc', 'Ada')).status, 400);
  assert.equal((await join('abc-defg-hij', '   ')).status, 400);
});

test('host key makes you host; a wrong or missing key does not', async () => {
  const room = 'abc-defg-hij';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  assert.equal(h.body.host, true);
  const g1 = await join(room, 'Guest');
  assert.equal(g1.body.host, false);
  const g2 = await join(room, 'Guest', hostKeyFor(SECRET, 'other-room'));
  assert.equal(g2.body.host, false);
  const g3 = await join(room, 'Guest', 'x'.repeat(24));
  assert.equal(g3.body.host, false);
});

test('host API requires a valid host token', async () => {
  const room = 'perm-test-room';
  const guest = await join(room, 'Guest');
  assert.equal((await post('/api/host/lock', { locked: true })).status, 401);
  assert.equal((await post('/api/host/lock', { locked: true }, 'not-a-jwt')).status, 401);
  assert.equal((await post('/api/host/lock', { locked: true }, guest.body.token)).status, 403);
  assert.equal((await post('/api/host/remove', { identity: 'x' }, guest.body.token)).status, 403);
});

test('locking blocks new guests but not the host; unlocking reopens', async () => {
  const room = 'lock-test-room';
  const key = hostKeyFor(SECRET, room);
  const h = await join(room, 'Host', key);
  let r = await post('/api/host/lock', { locked: true }, h.body.token);
  assert.deepEqual(await r.json(), { locked: true });
  const blocked = await join(room, 'Late Guest');
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /locked/);
  assert.equal((await join(room, 'Host again', key)).status, 200);
  assert.equal((await join('different-room', 'Guest')).status, 200, 'lock is per room');
  r = await fetch(`${base}/api/host/status`, { headers: { authorization: `Bearer ${h.body.token}` } });
  assert.deepEqual(await r.json(), { locked: true });
  await post('/api/host/lock', { locked: false }, h.body.token);
  assert.equal((await join(room, 'Late Guest')).status, 200);
});

test('host can mute and remove others, scoped to their own room', async () => {
  const room = 'ctrl-test-room';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  hostIdentity = h.body.identity;
  calls.length = 0;

  assert.equal((await post('/api/host/mute', { identity: 'bob-1', trackSid: 'TR_bob_mic' }, h.body.token)).status, 200);
  assert.deepEqual(calls.at(-1), ['mute', room, 'bob-1', 'TR_bob_mic', true]);

  assert.equal((await post('/api/host/remove', { identity: 'bob-1' }, h.body.token)).status, 200);
  assert.deepEqual(calls.at(-1), ['remove', room, 'bob-1']);

  assert.equal((await post('/api/host/remove', { identity: hostIdentity }, h.body.token)).status, 400, "can't remove self");
  assert.equal((await post('/api/host/mute', { identity: 'bob-1' }, h.body.token)).status, 400, 'trackSid required');
});

test('mute-all mutes unmuted microphones of everyone except the host', async () => {
  const room = 'muteall-room';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  hostIdentity = h.body.identity;
  calls.length = 0;
  const res = await post('/api/host/mute-all', {}, h.body.token);
  assert.deepEqual(await res.json(), { muted: 1 });
  const mutes = calls.filter((c) => c[0] === 'mute');
  assert.deepEqual(mutes, [['mute', room, 'bob-1', 'TR_bob_mic', true]]);
});

test('unknown API routes return JSON 404', async () => {
  const r = await fetch(`${base}/api/nope`);
  assert.equal(r.status, 404);
  assert.ok((await r.json()).error);
});

test('anyone can raise/lower their own hand, only for themselves', async () => {
  const room = 'hand-room';
  const g = await join(room, 'Guest');
  calls.length = 0;
  let r = await post('/api/me/hand', { raised: true }, g.body.token);
  assert.deepEqual(await r.json(), { raised: true });
  const [op, rm, id, attrs] = calls.at(-1);
  assert.deepEqual([op, rm, id], ['update', room, g.body.identity]);
  assert.match(attrs.hand, /^\d{13}$/);
  r = await post('/api/me/hand', { raised: false }, g.body.token);
  assert.deepEqual(calls.at(-1), ['update', room, g.body.identity, { hand: '' }]);
  // identity in the body is ignored: you can only change your own hand
  await post('/api/me/hand', { raised: true, identity: 'bob-1' }, g.body.token);
  assert.equal(calls.at(-1)[2], g.body.identity);
  assert.equal((await post('/api/me/hand', { raised: true })).status, 401);
});

test('host can lower one hand or all raised hands; guests cannot', async () => {
  const room = 'hands-host-room';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  const g = await join(room, 'Guest');
  hostIdentity = h.body.identity;
  assert.equal((await post('/api/host/lower-hand', { identity: 'bob-1' }, g.body.token)).status, 403);
  calls.length = 0;
  assert.equal((await post('/api/host/lower-hand', { identity: 'bob-1' }, h.body.token)).status, 200);
  assert.deepEqual(calls.at(-1), ['update', room, 'bob-1', { hand: '' }]);
  calls.length = 0;
  const r = await post('/api/host/lower-hands', {}, h.body.token);
  assert.deepEqual(await r.json(), { lowered: 1 });
  assert.deepEqual(calls.filter((c) => c[0] === 'update'), [['update', room, 'bob-1', { hand: '' }]]);
});
