import { ConnectionState, RoomEvent, type Room } from 'livekit-client';

// Never send data (publishData, sendText, files) before the room has connected.
// livekit-client caches the failed attempt to reach the data connection, so one early send makes
// every later chat message, file, poll, reaction and whiteboard update fail for the rest of the call.

export const isConnected = (room: Room) => room.state === ConnectionState.Connected;

/** Runs `fn` now if the room is connected, otherwise once it connects. Returns a cancel function. */
export function whenConnected(room: Room, fn: () => void): () => void {
  if (isConnected(room)) {
    fn();
    return () => {};
  }
  const onConnected = () => fn();
  room.once(RoomEvent.Connected, onConnected);
  return () => {
    room.off(RoomEvent.Connected, onConnected);
  };
}
