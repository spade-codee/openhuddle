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
  async getParticipant(room, identity) {
    return { identity, metadata: JSON.stringify({ host: identity === HOST_ID() }) };
  },
  async removeParticipant(room, identity) {
    calls.push(['remove', room, identity]);
  },
  async listParticipants(room) {
    calls.push(['list', room]);
    return [
      { identity: HOST_ID(), metadata: '{"host":true}', tracks: [{ sid: 'TR_host_mic', source: 2, muted: false }], attributes: {} },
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

async function join(room, name, hostKey, passcode) {
  const res = await post('/api/token', { room, name, hostKey, passcode });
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
  assert.equal((await r.json()).locked, true);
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

const get = (path, token) => fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });

test('passcode: required for guests once set, never for the host', async () => {
  const room = 'pass-room';
  const key = hostKeyFor(SECRET, room);
  const h = await join(room, 'Host', key);
  let r = await post('/api/host/settings', { passcode: 'ab' }, h.body.token);
  assert.equal(r.status, 400, 'too short');
  r = await post('/api/host/settings', { passcode: 'Sesame42' }, h.body.token);
  assert.equal((await r.json()).passcode, 'Sesame42');

  let g = await join(room, 'Guest');
  assert.equal(g.status, 401);
  assert.equal(g.body.needsPasscode, true);
  assert.match(g.body.error, /needs a passcode/);
  g = await join(room, 'Guest', undefined, 'wrong');
  assert.equal(g.status, 401);
  assert.match(g.body.error, /Wrong/);
  g = await join(room, 'Guest', undefined, 'Sesame42');
  assert.equal(g.status, 200);
  assert.equal((await join(room, 'Host again', key)).status, 200, 'host skips passcode');

  await post('/api/host/settings', { passcode: null }, h.body.token);
  assert.equal((await join(room, 'Guest')).status, 200, 'cleared');
});

test('waiting room: guests wait, host admits or denies, results are single-use', async () => {
  const room = 'lobby-room';
  const key = hostKeyFor(SECRET, room);
  const h = await join(room, 'Host', key);
  await post('/api/host/settings', { waitingRoom: true }, h.body.token);

  const a = await join(room, 'Alice');
  const b = await join(room, 'Bob');
  assert.equal(a.status, 202);
  assert.equal(a.body.waiting, true);
  assert.match(a.body.requestId, /^[0-9a-f]{32}$/);
  assert.equal((await join(room, 'Host', key)).status, 200, 'host bypasses the waiting room');

  let st = await (await get('/api/host/status', h.body.token)).json();
  assert.deepEqual(st.lobby.map((e) => e.name), ['Alice', 'Bob']);

  assert.deepEqual(await (await get(`/api/lobby/${a.body.requestId}`)).json(), { status: 'waiting' });

  // a guest can't admit themselves
  const other = await join('another-room', 'Mallory');
  assert.equal((await post('/api/host/admit', { id: a.body.requestId }, other.body.token)).status, 403);
  // and a host of another room can't admit into this one
  const otherHost = await join('another-room', 'OtherHost', hostKeyFor(SECRET, 'another-room'));
  assert.equal((await post('/api/host/admit', { id: a.body.requestId }, otherHost.body.token)).status, 404);

  assert.equal((await post('/api/host/admit', { id: a.body.requestId }, h.body.token)).status, 200);
  assert.equal((await post('/api/host/deny', { id: b.body.requestId }, h.body.token)).status, 200);

  const ra = await (await get(`/api/lobby/${a.body.requestId}`)).json();
  assert.equal(ra.status, 'admitted');
  assert.equal(ra.room, room);
  assert.equal(ra.host, false);
  assert.ok(ra.token);
  assert.equal((await get(`/api/lobby/${a.body.requestId}`)).status, 404, 'token handed out once');
  assert.deepEqual(await (await get(`/api/lobby/${b.body.requestId}`)).json(), { status: 'denied' });

  st = await (await get('/api/host/status', h.body.token)).json();
  assert.equal(st.lobby.length, 0);
});

test('turning the waiting room off lets everyone waiting in; guests can cancel', async () => {
  const room = 'lobby-off-room';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  await post('/api/host/settings', { waitingRoom: true }, h.body.token);
  const a = await join(room, 'Alice');
  const c = await join(room, 'Carol');
  const del = await fetch(`${base}/api/lobby/${c.body.requestId}`, { method: 'DELETE' });
  assert.deepEqual(await del.json(), { ok: true });
  const r = await post('/api/host/settings', { waitingRoom: false }, h.body.token);
  assert.equal((await r.json()).admitted, 1);
  assert.equal((await (await get(`/api/lobby/${a.body.requestId}`)).json()).status, 'admitted');
  assert.equal((await get(`/api/lobby/${c.body.requestId}`)).status, 404);
  assert.equal((await join(room, 'Dave')).status, 200, 'no waiting room any more');
});

test('waiting room + passcode + lock combine: lock wins, then passcode, then lobby', async () => {
  const room = 'combo-room';
  const h = await join(room, 'Host', hostKeyFor(SECRET, room));
  await post('/api/host/settings', { waitingRoom: true, passcode: 'open1234' }, h.body.token);
  assert.equal((await join(room, 'G')).status, 401);
  assert.equal((await join(room, 'G', undefined, 'open1234')).status, 202);
  await post('/api/host/settings', { locked: true }, h.body.token);
  assert.equal((await join(room, 'G', undefined, 'open1234')).status, 403);
});

test('co-hosts: only the owner appoints; co-hosts get host powers but cannot touch the owner', async () => {
  const room = 'cohost-room';
  const h = await join(room, 'Owner', hostKeyFor(SECRET, room));
  hostIdentity = h.body.identity;
  const c = await join(room, 'Cora');
  const g = await join(room, 'Gus');

  // before: Cora is a guest
  assert.equal((await post('/api/host/settings', { locked: false }, c.body.token)).status, 403);
  // guests and co-hosts can't appoint
  assert.equal((await post('/api/host/cohost', { identity: c.body.identity, on: true }, g.body.token)).status, 403);
  assert.equal((await post('/api/host/cohost', { identity: hostIdentity, on: true }, h.body.token)).status, 400, 'owner already host');

  calls.length = 0;
  let r = await post('/api/host/cohost', { identity: c.body.identity, on: true }, h.body.token);
  assert.deepEqual(await r.json(), { identity: c.body.identity, cohost: true });
  assert.deepEqual(calls.at(-1), ['update', room, c.body.identity, { cohost: '1' }]);

  // now Cora has host powers…
  assert.equal((await post('/api/host/settings', { waitingRoom: true }, c.body.token)).status, 200);
  assert.equal((await post('/api/host/mute', { identity: g.body.identity, trackSid: 'TR_x' }, c.body.token)).status, 200);
  // …but not over the owner, and can't appoint others
  for (const [path, body] of [
    ['/api/host/mute', { identity: hostIdentity, trackSid: 'TR_host_mic' }],
    ['/api/host/remove', { identity: hostIdentity }],
    ['/api/host/lower-hand', { identity: hostIdentity }],
  ]) {
    const res = await post(path, body, c.body.token);
    assert.equal(res.status, 403, path);
    assert.match((await res.json()).error, /Co-hosts can't/);
  }
  assert.equal((await post('/api/host/cohost', { identity: g.body.identity, on: true }, c.body.token)).status, 403);
  // the owner still can act on anyone
  assert.equal((await post('/api/host/remove', { identity: c.body.identity }, h.body.token)).status, 200);

  // demote
  await post('/api/host/cohost', { identity: c.body.identity, on: false }, h.body.token);
  assert.equal((await post('/api/host/settings', { locked: true }, c.body.token)).status, 403);
  await post('/api/host/settings', { waitingRoom: false }, h.body.token);
});

test('co-host grants are per room', async () => {
  const room = 'cohost-a';
  const h = await join(room, 'Owner', hostKeyFor(SECRET, room));
  hostIdentity = h.body.identity;
  const c = await join(room, 'Cora');
  await post('/api/host/cohost', { identity: c.body.identity, on: true }, h.body.token);
  // a token for another room with the same identity string can't exist, but check the store is room-scoped
  const other = await join('cohost-b', 'Cora');
  assert.equal((await post('/api/host/settings', { locked: true }, other.body.token)).status, 403);
});

test('mute-all by a co-host skips the owner', async () => {
  const room = 'muteall-co';
  const h = await join(room, 'Owner', hostKeyFor(SECRET, room));
  const c = await join(room, 'Cora');
  hostIdentity = 'someone-else'; // listParticipants' first entry is now a different identity marked host
  await post('/api/host/cohost', { identity: c.body.identity, on: true }, h.body.token);
  calls.length = 0;
  const r = await post('/api/host/mute-all', {}, c.body.token);
  assert.deepEqual(await r.json(), { muted: 1 });
  assert.deepEqual(calls.filter((x) => x[0] === 'mute').map((x) => x[2]), ['bob-1']);
});

test('schedule: only the creator can pre-set a passcode and waiting room', async () => {
  const room = 'sched-room';
  const startsAt = Date.now() + 2 * 24 * 3600e3;
  let r = await post('/api/schedule', { room, hostKey: 'nope'.padEnd(24, 'x'), startsAt, passcode: 'Meet2026' });
  assert.equal(r.status, 403);
  r = await post('/api/schedule', { room, hostKey: hostKeyFor(SECRET, room), startsAt: Date.now() + 365 * 24 * 3600e3 });
  assert.equal(r.status, 400, 'too far ahead');
  r = await post('/api/schedule', { room, hostKey: hostKeyFor(SECRET, room), startsAt, passcode: 'bad pass' });
  assert.equal(r.status, 400, 'invalid passcode');
  r = await post('/api/schedule', { room, hostKey: hostKeyFor(SECRET, room), startsAt, passcode: 'Meet2026', waitingRoom: true });
  assert.deepEqual(await r.json(), { room, waitingRoom: true, passcode: 'Meet2026', e2ee: false });

  // guests arriving early already face the passcode + waiting room
  assert.equal((await join(room, 'Early bird')).status, 401);
  assert.equal((await join(room, 'Early bird', undefined, 'Meet2026')).status, 202);
  // the host walks straight in
  assert.equal((await join(room, 'Host', hostKeyFor(SECRET, room))).status, 200);
});
