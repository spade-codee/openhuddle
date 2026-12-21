import { describe, expect, it, vi } from 'vitest';
import { ConnectionState, Room, RoomEvent } from 'livekit-client';
import { isConnected, whenConnected } from '../src/connected';

const fakeRoom = (state: ConnectionState) => {
  const room = new Room();
  Object.defineProperty(room, 'state', { value: state, configurable: true });
  return room;
};

describe('whenConnected', () => {
  it('runs right away in a connected room', () => {
    const fn = vi.fn();
    whenConnected(fakeRoom(ConnectionState.Connected), fn);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('waits until the room connects, and runs only once', () => {
    const room = fakeRoom(ConnectionState.Connecting);
    const fn = vi.fn();
    whenConnected(room, fn);
    expect(fn).not.toHaveBeenCalled();
    room.emit(RoomEvent.Connected);
    room.emit(RoomEvent.Connected);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('can be cancelled before the room connects', () => {
    const room = fakeRoom(ConnectionState.Disconnected);
    const fn = vi.fn();
    whenConnected(room, fn)();
    room.emit(RoomEvent.Connected);
    expect(fn).not.toHaveBeenCalled();
    expect(isConnected(room)).toBe(false);
  });
});
