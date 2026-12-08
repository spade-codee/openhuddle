import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomStore } from '../src/rooms.js';

test('settings expire 12h after the host last changed them', () => {
  let t = 0;
  const s = new RoomStore(() => t);
  s.update('r1', { locked: true, passcode: 'abcd' });
  t = 11 * 3600e3;
  assert.equal(s.settings('r1').locked, true);
  t = 12 * 3600e3 + 1;
  assert.deepEqual(s.settings('r1'), { locked: false, waitingRoom: false, passcode: null, lobby: [] });
  assert.equal(s.checkPasscode('r1', undefined), true);
});

test('waiting guests who stop polling drop out after 10 minutes', () => {
  let t = 0;
  const s = new RoomStore(() => t);
  s.update('r', { waitingRoom: true });
  const a = s.enqueue('r', 'Alice');
  const b = s.enqueue('r', 'Bob');
  t = 9 * 60e3;
  assert.equal(s.poll(a).status, 'waiting'); // Alice keeps polling, Bob doesn't
  t = 15 * 60e3;
  assert.deepEqual(s.settings('r').lobby.map((e) => e.name), ['Alice']);
  assert.equal(s.poll(b), null);
});

test('uncollected admit results expire after 2 minutes', () => {
  let t = 0;
  const s = new RoomStore(() => t);
  s.update('r', { waitingRoom: true });
  const a = s.enqueue('r', 'Alice');
  assert.equal(s.admit('r', a), true);
  assert.equal(s.admit('r', a), false, 'already decided');
  t = 3 * 60e3;
  assert.equal(s.poll(a), null);
});

test('passcodes are validated', () => {
  const s = new RoomStore();
  assert.throws(() => s.update('r', { passcode: 'a b c d' }), /4–20 letters or numbers/);
  assert.throws(() => s.update('r', { passcode: 'x'.repeat(21) }));
  s.update('r', { passcode: 'Abc123' });
  assert.equal(s.checkPasscode('r', 'Abc123'), true);
  assert.equal(s.checkPasscode('r', 'abc123'), false, 'case sensitive');
  assert.equal(s.checkPasscode('r', 42), false);
});
