// End meeting, rename, rate limits and security headers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';
import { rateLimit } from '../src/ratelimit.js';

const KEY = 'testkey';
const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const calls = [];
const roomService = {
  async deleteRoom(room) {
    calls.push(['delete', room]);
  },
  async updateParticipant(room, identity, opts) {
    calls.push(['update', room, identity, opts]);
    return {};
  },
  async getParticipant(room, identity) {
    return { identity, metadata: '{}' };
  },
  async listParticipants() {
    return [];
  },
};

let server, base;
before(async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService, limits: { token: 5, newRoom: 3 } });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, token, headers = {}) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
// Each test uses its own fake client IP so the limits don't interfere.
let ipN = 10;
const freshIp = () => ({ 'x-forwarded-for': `203.0.113.${ipN++}` });

async function join(room, name, hostKey, ip) {
  const res = await post('/api/token', { room, name, hostKey }, undefined, ip);
  return res.json();
}

test('the host can end the meeting for everyone, including breakout rooms', async () => {
  const ip = freshIp();
  const room = 'end-meet-ing';
  const host = await join(room, 'Ada', hostKeyFor(SECRET, room), ip);
  const r = await post('/api/host/breakouts', { rooms: [{ id: 'b1', name: 'One' }, { id: 'b2', name: 'Two' }], assign: {} }, host.token, ip);
  assert.equal(r.status, 200);
  calls.length = 0;
  const res = await post('/api/host/end', {}, host.token, ip);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).rooms, 3);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'delete').map((c) => c[1]).sort(),
    [room, `${room}--b1`, `${room}--b2`].sort(),
  );
});

test('guests and co-hosts cannot end the meeting', async () => {
  const ip = freshIp();
  const room = 'end-guest-xx';
  const host = await join(room, 'Ada', hostKeyFor(SECRET, room), ip);
  const guest = await join(room, 'Bob', undefined, ip);
  assert.equal((await post('/api/host/end', {}, guest.token, ip)).status, 403);
  await post('/api/host/cohost', { identity: guest.identity, on: true }, host.token, ip);
  const res = await post('/api/host/end', {}, guest.token, ip);
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /Only the host/);
});

test('people can rename themselves; names are cleaned', async () => {
  const ip = freshIp();
  const g = await join('name-room-xy', 'Bob', undefined, ip);
  calls.length = 0;
  const res = await post('/api/me/name', { name: '  Robert\u0000  Smith ' }, g.token, ip);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { name: 'Robert Smith' });
  assert.deepEqual(calls[0], ['update', 'name-room-xy', g.identity, { name: 'Robert Smith' }]);
  assert.equal((await post('/api/me/name', { name: '   ' }, g.token, ip)).status, 400);
});

test('token requests are rate limited per client IP', async () => {
  const ip = freshIp();
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/token', { room: 'rate-limt-aa', name: 'X' }, undefined, ip)).status, 200);
  const res = await post('/api/token', { room: 'rate-limt-aa', name: 'X' }, undefined, ip);
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) > 0);
  // Another client is unaffected.
  assert.equal((await post('/api/token', { room: 'rate-limt-aa', name: 'Y' }, undefined, freshIp())).status, 200);
});

test('room creation is rate limited', async () => {
  const ip = freshIp();
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await fetch(base + '/api/new-room', { headers: ip })).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test('security headers are set', async () => {
  const res = await fetch(base + '/api/health');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'self'");
  assert.match(res.headers.get('permissions-policy'), /camera=\(self\)/);
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

test('rateLimit resets after the window', () => {
  let t = 0;
  const mw = rateLimit({ limit: 1, windowMs: 1000, now: () => t });
  const run = () => {
    let status = 200;
    mw({ ip: '1.2.3.4' }, { setHeader() {}, status: (s) => ((status = s), { json() {} }) }, () => {});
    return status;
  };
  assert.equal(run(), 200);
  assert.equal(run(), 429);
  t = 1001;
  assert.equal(run(), 200);
});
