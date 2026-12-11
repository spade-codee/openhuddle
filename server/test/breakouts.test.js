import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';
import { TokenVerifier } from 'livekit-server-sdk';

const KEY = 'k';
const SECRET = 'breakout-test-secret-long-enough!!';
const calls = [];
let people = []; // what listParticipants returns for the main room

const roomService = {
  async listParticipants(room) {
    calls.push(['list', room]);
    return room.includes('--') ? [{ identity: 'x' }, { identity: 'y' }] : people;
  },
  async updateParticipant(room, identity, opts) {
    calls.push(['update', room, identity, opts.attributes]);
    return {};
  },
  async sendData(room, data, kind, opts) {
    calls.push(['data', room, JSON.parse(new TextDecoder().decode(data)), opts.topic]);
  },
  async getParticipant(room, identity) {
    return { identity, metadata: '{}' };
  },
};

let server, base;
before(async () => {
  const app = createApp({ apiKey: KEY, apiSecret: SECRET, roomService });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const req = async (method, path, body, token) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};
const join = async (room, name, host) =>
  (await req('POST', '/api/token', { room, name, hostKey: host ? hostKeyFor(SECRET, room) : undefined })).body;

test('host sets up, opens, broadcasts to and closes breakout rooms', async () => {
  const room = 'brk-room';
  const h = await join(room, 'Host', true);
  const a = await join(room, 'Alice');
  const b = await join(room, 'Bob');
  people = [{ identity: h.identity, attributes: {} }, { identity: a.identity, attributes: {} }, { identity: b.identity, attributes: {} }];

  // guests can't manage
  assert.equal((await req('POST', '/api/host/breakouts', { rooms: [{}, {}] }, a.token)).status, 403);
  // validation
  assert.equal((await req('POST', '/api/host/breakouts', { rooms: [] }, h.token)).status, 400);
  assert.equal((await req('POST', '/api/host/breakouts', { rooms: Array(21).fill({}) }, h.token)).status, 400);

  let r = await req('POST', '/api/host/breakouts', { rooms: [{ name: 'Design' }, {}], assign: { [a.identity]: 'b1', [b.identity]: 'b2', ghost: 'b7' } }, h.token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rooms, [{ id: 'b1', name: 'Design' }, { id: 'b2', name: 'Room 2' }]);
  assert.deepEqual(r.body.assign, { [a.identity]: 'b1', [b.identity]: 'b2' }, 'unknown room ids dropped');
  assert.equal(r.body.open, false);

  // not open yet: no tokens
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b1' }, a.token)).status, 409);

  calls.length = 0;
  r = await req('POST', '/api/host/breakouts/open', {}, h.token);
  assert.equal(r.body.open, true);
  const updates = calls.filter((c) => c[0] === 'update').map((c) => [c[2], c[3].breakout]);
  assert.deepEqual(updates.sort(), [[a.identity, 'b1'], [b.identity, 'b2']].sort(), 'assigned people are told where to go');

  // Alice sees her assignment and gets a token for her room only
  assert.deepEqual((await req('GET', '/api/me/breakout', undefined, a.token)).body, { id: 'b1', name: 'Design', open: true, closeAt: null });
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b2' }, a.token)).status, 403);
  const t = await req('POST', '/api/me/breakout-token', { id: 'b1' }, a.token);
  assert.equal(t.status, 200);
  assert.equal(t.body.room, 'brk-room--b1');
  assert.equal(t.body.identity, a.identity, 'same identity as in the main room');
  const claims = await new TokenVerifier(KEY, SECRET).verify(t.body.token);
  assert.equal(claims.video.room, 'brk-room--b1');
  assert.deepEqual(JSON.parse(claims.metadata), { host: false, breakout: { of: room, id: 'b1', name: 'Design' } });

  // a breakout token can't be used to get more breakout tokens or manage rooms
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b2' }, t.body.token)).status, 400);
  // the host can visit any room
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b2' }, h.token)).status, 200);

  // live counts
  r = await req('GET', '/api/host/breakouts', undefined, h.token);
  assert.deepEqual(r.body.counts, { b1: 2, b2: 2 });

  // broadcast reaches every breakout room
  calls.length = 0;
  r = await req('POST', '/api/host/breakouts/broadcast', { text: '  5 minutes left\n' }, h.token);
  assert.deepEqual(r.body, { sent: 2 });
  assert.deepEqual(
    calls.filter((c) => c[0] === 'data').map((c) => [c[1], c[2], c[3]]),
    [
      ['brk-room--b1', { type: 'broadcast', text: '5 minutes left', from: 'Host' }, 'breakout'],
      ['brk-room--b2', { type: 'broadcast', text: '5 minutes left', from: 'Host' }, 'breakout'],
    ],
  );
  assert.equal((await req('POST', '/api/host/breakouts/broadcast', { text: 'hi' }, a.token)).status, 403);

  // close with a 0s countdown: rooms are told, and closed immediately after
  calls.length = 0;
  r = await req('POST', '/api/host/breakouts/close', { seconds: 0 }, h.token);
  assert.equal(r.status, 200);
  assert.equal(calls.filter((c) => c[0] === 'data' && c[2].type === 'closing').length, 2);
  await new Promise((res) => setTimeout(res, 700));
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b1' }, a.token)).status, 409, 'closed');
  assert.equal((await req('GET', '/api/host/breakouts', undefined, h.token)).body.open, false);
});

test('co-hosts can manage and visit breakout rooms', async () => {
  const room = 'brk-co';
  const h = await join(room, 'Host', true);
  const c = await join(room, 'Cora');
  await req('POST', '/api/host/cohost', { identity: c.identity, on: true }, h.token);
  people = [];
  assert.equal((await req('POST', '/api/host/breakouts', { rooms: [{}, {}] }, c.token)).status, 200);
  assert.equal((await req('POST', '/api/host/breakouts/open', {}, c.token)).status, 200);
  assert.equal((await req('POST', '/api/me/breakout-token', { id: 'b2' }, c.token)).status, 200);
});

test('inside a breakout room, only the meeting owner keeps host powers', async () => {
  const room = 'brk-pow';
  const h = await join(room, 'Host', true);
  const g = await join(room, 'Gus');
  people = [];
  await req('POST', '/api/host/breakouts', { rooms: [{}], assign: { [g.identity]: 'b1' } }, h.token);
  await req('POST', '/api/host/breakouts/open', {}, h.token);
  const gt = (await req('POST', '/api/me/breakout-token', { id: 'b1' }, g.token)).body.token;
  const ht = (await req('POST', '/api/me/breakout-token', { id: 'b1' }, h.token)).body.token;
  assert.equal((await req('POST', '/api/host/mute-all', {}, gt)).status, 403);
  assert.equal((await req('POST', '/api/host/mute-all', {}, ht)).status, 200);
  // breakouts can't be managed from inside a breakout
  assert.equal((await req('POST', '/api/host/breakouts/open', {}, ht)).status, 400);
});
