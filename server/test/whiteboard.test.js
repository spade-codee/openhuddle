import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';
import { newer } from '../src/whiteboard.js';

const SECRET = 'whiteboard-test-secret-long-enough';
const sent = [];
const roomService = {
  async sendData(room, data, kind, opts) {
    sent.push({ room, topic: opts.topic, msg: JSON.parse(new TextDecoder().decode(data)) });
  },
  async updateParticipant() {
    return {};
  },
};

let server, base;
before(async () => {
  const app = createApp({ apiKey: 'k', apiSecret: SECRET, roomService });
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
const el = (id, version, versionNonce = 1, extra = {}) => ({ id, type: 'rectangle', version, versionNonce, x: 0, y: 0, ...extra });

test('version rule matches Excalidraw: higher version wins, tie -> lower nonce', () => {
  assert.equal(newer(el('a', 2), el('a', 1)), true);
  assert.equal(newer(el('a', 1), el('a', 2)), false);
  assert.equal(newer(el('a', 3, 5), el('a', 3, 9)), true);
  assert.equal(newer(el('a', 3, 9), el('a', 3, 5)), false);
  assert.equal(newer(el('a', 1), undefined), true);
});

test('open, draw, late joiner gets the scene, close', async () => {
  const room = 'wb-a';
  const a = await join(room, 'Ada');
  const b = await join(room, 'Bob');
  assert.equal((await req('POST', '/api/me/whiteboard/elements', { elements: [el('r1', 1)] }, a.token)).status, 409, 'not open yet');

  sent.length = 0;
  let r = await req('POST', '/api/me/whiteboard', { open: true }, a.token);
  assert.deepEqual(r.body, { active: true, openedBy: 'Ada', hostsOnly: false });
  assert.deepEqual(sent.at(-1), { room, topic: 'whiteboard', msg: { type: 'state', active: true, openedBy: 'Ada', hostsOnly: false } });

  r = await req('POST', '/api/me/whiteboard/elements', { elements: [el('r1', 1), el('r2', 1)] }, a.token);
  assert.deepEqual(r.body, { accepted: 2 });
  assert.deepEqual(sent.at(-1).msg.elements.map((e) => e.id), ['r1', 'r2']);

  // stale and duplicate updates are ignored and not re-broadcast
  sent.length = 0;
  r = await req('POST', '/api/me/whiteboard/elements', { elements: [el('r1', 1), el('r2', 0)] }, b.token);
  assert.deepEqual(r.body, { accepted: 0 });
  assert.equal(sent.length, 0);
  // a newer edit from someone else wins
  r = await req('POST', '/api/me/whiteboard/elements', { elements: [el('r1', 2, 1, { x: 50 })] }, b.token);
  assert.deepEqual(r.body, { accepted: 1 });

  const late = await join(room, 'Late');
  r = await req('GET', '/api/me/whiteboard', undefined, late.token);
  assert.equal(r.body.active, true);
  assert.deepEqual(r.body.elements.map((e) => [e.id, e.version, e.x]), [['r1', 2, 50], ['r2', 1, 0]]);

  // only the opener or a host can close it
  assert.equal((await req('POST', '/api/me/whiteboard', { open: false }, b.token)).status, 403);
  r = await req('POST', '/api/me/whiteboard', { open: false }, a.token);
  assert.equal(r.body.active, false);
});

test('rejects junk and external content; size limits', async () => {
  const room = 'wb-b';
  const a = await join(room, 'Ada');
  await req('POST', '/api/me/whiteboard', { open: true }, a.token);
  const r = await req(
    'POST',
    '/api/me/whiteboard/elements',
    {
      elements: [
        null,
        { id: 'no-version', type: 'line' },
        el('../bad', 1),
        { ...el('img', 1), type: 'image' },
        { ...el('frame', 1), type: 'iframe' },
        el('big', 1, 1, { text: 'x'.repeat(25_000) }),
        el('ok', 1),
      ],
    },
    a.token,
  );
  assert.deepEqual(r.body, { accepted: 1 });
  assert.equal((await req('POST', '/api/me/whiteboard/elements', { elements: Array(501).fill(el('z', 1)) }, a.token)).status, 400);
});

test('host can restrict drawing to hosts, and clear the board', async () => {
  const room = 'wb-c';
  const h = await join(room, 'Host', true);
  const g = await join(room, 'Gus');
  await req('POST', '/api/me/whiteboard', { open: true }, g.token);
  assert.equal((await req('POST', '/api/host/whiteboard', { hostsOnly: true }, g.token)).status, 403);
  assert.equal((await req('POST', '/api/host/whiteboard', { hostsOnly: true }, h.token)).body.hostsOnly, true);
  assert.equal((await req('POST', '/api/me/whiteboard/elements', { elements: [el('g1', 1)] }, g.token)).status, 403);
  assert.equal((await req('POST', '/api/me/whiteboard/elements', { elements: [el('h1', 1)] }, h.token)).body.accepted, 1);
  // host can close a board someone else opened
  await req('POST', '/api/me/whiteboard', { open: false }, h.token);
  assert.equal((await req('POST', '/api/me/whiteboard', { open: true }, g.token)).status, 403, 'hosts-only also limits opening');
  await req('POST', '/api/me/whiteboard', { open: true }, h.token);
  sent.length = 0;
  await req('POST', '/api/host/whiteboard', { clear: true }, h.token);
  assert.ok(sent.some((x) => x.msg.type === 'clear'));
  assert.deepEqual((await req('GET', '/api/me/whiteboard', undefined, g.token)).body.elements, []);
});

test('large batches up to 1 MB are accepted on the elements route only', async () => {
  const room = 'wb-d';
  const a = await join(room, 'Ada');
  await req('POST', '/api/me/whiteboard', { open: true }, a.token);
  const batch = Array.from({ length: 300 }, (_, i) => el(`p${i}`, 1, 1, { points: Array(100).fill([1, 2]) }));
  assert.equal((await req('POST', '/api/me/whiteboard/elements', { elements: batch }, a.token)).body.accepted, 300);
  // other routes keep the small limit
  const big = await fetch(`${base}/api/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, name: 'x'.repeat(10_000) }) });
  assert.equal(big.status, 413);
});
