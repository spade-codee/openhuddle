import { describe, expect, it } from 'vitest';
import { formatDuration, parseRoomMeta } from '../src/meetingSignals';

describe('parseRoomMeta', () => {
  it('reads the spotlight', () => {
    expect(parseRoomMeta('{"spotlight":"abc","by":"Ada"}')).toEqual({ spotlight: 'abc', by: 'Ada' });
  });
  it('is safe with empty, cleared or bad metadata', () => {
    expect(parseRoomMeta(undefined).spotlight).toBeNull();
    expect(parseRoomMeta('{"spotlight":null}').spotlight).toBeNull();
    expect(parseRoomMeta('not json').spotlight).toBeNull();
    expect(parseRoomMeta('{"spotlight":5}').spotlight).toBeNull();
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
    expect(formatDuration(400)).toBe('0:00');
  });
});
