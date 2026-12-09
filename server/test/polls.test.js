import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, hostKeyFor } from '../src/app.js';

const SECRET = 'polls-test-secret-long-enough!!!';
const sent = [];
const roomService = {
  async sendData(room, data, kind, opts) {
    sent.push({ room, topic: opts.topic, msg: JSON.parse(new TextDecoder().decode(data)) });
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

test('host creates a poll; validation', async () => {
  const room = 'poll-a';
  const h = await join(room, 'Host', true);
  const g = await join(room, 'Gus');
  assert.equal((await req('POST', '/api/host/polls', { question: 'Q?', options: ['a', 'b'] }, g.token)).status, 403, 'guests cannot');
  for (const bad of [
    { question: '', options: ['a', 'b'] },
    { question: 'Q?', options: ['only one'] },
    { question: 'Q?', options: ['1', '2', '3', '4', '5', '6', '7'] },
    { question: 'Q?', options: ['Same', 'same'] },
  ]) assert.equal((await req('POST', '/api/host/polls', bad, h.token)).status, 400, JSON.stringify(bad));

  sent.length = 0;
  const r = await req('POST', '/api/host/polls', { question: '  Lunch?\n', options: ['Pizza', ' Sushi ', ''] }, h.token);
  assert.equal(r.status, 200);
  assert.equal(r.body.question, 'Lunch?');
  assert.deepEqual(r.body.options, ['Pizza', 'Sushi'], 'blank answers dropped, trimmed');
  assert.equal(r.body.anonymous, true, 'anonymous by default');
  assert.deepEqual(sent.map((x) => [x.room, x.topic, x.msg.type]), [[room, 'poll', 'poll']], 'everyone is told');
});

test('one vote per person, changeable until closed; counts only for guests', async () => {
  const room = 'poll-b';
  const h = await join(room, 'Host', true);
  const a = await join(room, 'Ada');
  const b = await join(room, 'Bob');
  const poll = (await req('POST', '/api/host/polls', { question: 'Ship it?', options: ['Yes', 'No'], anonymous: false }, h.token)).body;

  let r = await req('POST', '/api/me/vote', { pollId: poll.id, option: 0 }, a.token);
  assert.deepEqual([r.body.counts, r.body.total, r.body.myVote], [[1, 0], 1, 0]);
  await req('POST', '/api/me/vote', { pollId: poll.id, option: 0 }, a.token); // same again
  await req('POST', '/api/me/vote', { pollId: poll.id, option: 1 }, a.token); // changed mind
  r = await req('POST', '/api/me/vote', { pollId: poll.id, option: 1 }, b.token);
  assert.deepEqual([r.body.counts, r.body.total], [[0, 2], 2], 'Ada counted once');
  assert.equal((await req('POST', '/api/me/vote', { pollId: poll.id, option: 5 }, b.token)).status, 400);
  assert.equal((await req('POST', '/api/me/vote', { pollId: 'nope', option: 0 }, b.token)).status, 404);

  // guests never see names, even on named polls
  const mine = (await req('GET', '/api/me/polls', undefined, b.token)).body.polls[0];
  assert.equal(mine.voters, undefined);
  assert.equal(mine.myVote, 1);
  assert.ok(sent.every((x) => x.msg.poll.voters === undefined), 'broadcasts carry counts only');

  // hosts see who voted for what on named polls
  const hv = (await req('GET', '/api/host/polls', undefined, h.token)).body.polls[0];
  assert.deepEqual(hv.voters, [[], ['Ada', 'Bob']]);

  // close
  assert.equal((await req('POST', `/api/host/polls/${poll.id}/close`, {}, a.token)).status, 403);
  r = await req('POST', `/api/host/polls/${poll.id}/close`, {}, h.token);
  assert.equal(r.body.open, false);
  assert.equal((await req('POST', '/api/me/vote', { pollId: poll.id, option: 0 }, a.token)).status, 409);
});

test('anonymous polls hide voters from the host too; polls are per meeting', async () => {
  const h = await join('poll-c', 'Host', true);
  const g = await join('poll-c', 'Gus');
  const p = (await req('POST', '/api/host/polls', { question: 'Mood?', options: ['🙂', '🙁'] }, h.token)).body;
  await req('POST', '/api/me/vote', { pollId: p.id, option: 0 }, g.token);
  const hv = (await req('GET', '/api/host/polls', undefined, h.token)).body.polls[0];
  assert.equal(hv.voters, undefined);
  assert.equal(hv.total, 1);
  const other = await join('poll-other', 'Olly');
  assert.equal((await req('POST', '/api/me/vote', { pollId: p.id, option: 0 }, other.token)).status, 404, 'cannot vote in another meeting');
  assert.deepEqual((await req('GET', '/api/me/polls', undefined, other.token)).body.polls, []);
});
