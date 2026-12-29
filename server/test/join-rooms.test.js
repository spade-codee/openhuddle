import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';
import { RoomStore } from '../src/rooms.js';

const SECRET = 'test-secret-that-is-long-enough-for-hmac';
const ROOM = 'abc-defg-hij';
const store = new RoomStore();
let server, base;

before(async () => {
  const app = createApp({ apiKey: 'testkey', apiSecret: SECRET, store });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the join endpoint does not issue tokens for breakout rooms', async () => {
  store.update(ROOM, { locked: true, passcode: 'secret1' });
  assert.equal((await post('/api/token', { room: ROOM, name: 'Eve' })).status, 403);
  for (const room of [`${ROOM}--b1`, `${ROOM}--B1`, ` ${ROOM}--b20 `]) {
    const res = await post('/api/token', { room, name: 'Eve' });
    assert.equal(res.status, 400, room);
    assert.equal((await res.json()).token, undefined);
  }
});

test('breakout room names cannot be scheduled as meetings', async () => {
  const room = `${ROOM}--b1`;
  const res = await post('/api/schedule', { room, hostKey: hostKeyFor(SECRET, room), startsAt: Date.now() + 1000 });
  assert.equal(res.status, 400);
});

test('ordinary codes with single dashes still work', async () => {
  assert.equal((await post('/api/token', { room: 'team-stand-up', name: 'Ada' })).status, 200);
});
