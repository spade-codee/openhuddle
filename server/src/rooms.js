// In-memory per-meeting settings: lock, waiting room, passcode, and the lobby of people waiting.
// Single-server by design (fine for one VPS). Everything expires on its own so memory stays bounded.
import { randomBytes, timingSafeEqual } from 'node:crypto';

const SETTINGS_TTL_MS = 12 * 60 * 60 * 1000; // settings vanish 12h after the host last touched them
const LOBBY_TTL_MS = 10 * 60 * 1000; // a waiting guest who stops checking in is dropped
const RESULT_TTL_MS = 2 * 60 * 1000; // admitted/denied results wait this long to be collected
const MAX_LOBBY = 200;
const MAX_BREAKOUTS = 20;

export const PASSCODE_RE = /^[A-Za-z0-9]{4,20}$/;

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export class RoomStore {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.rooms = new Map(); // room -> { locked, waitingRoom, passcode, touched, keepUntil, lobby: Map, coHosts: Set }
    this.onChange = null; // set by the app to persist settings
  }

  #get(room) {
    const r = this.rooms.get(room);
    if (r && this.now() - r.touched > SETTINGS_TTL_MS && this.now() > (r.keepUntil || 0)) {
      this.rooms.delete(room);
      return undefined;
    }
    return r;
  }

  #ensure(room) {
    let r = this.#get(room);
    if (!r) {
      r = {
        locked: false,
        waitingRoom: false,
        passcode: null,
        touched: this.now(),
        keepUntil: 0,
        lobby: new Map(),
        coHosts: new Set(),
        breakouts: null, // { rooms: [{ id, name }], assign: Map<identity, id>, open, closeAt }
      };
      this.rooms.set(room, r);
    }
    return r;
  }

  #prune(r) {
    const t = this.now();
    for (const [id, e] of r.lobby) {
      const ttl = e.status === 'waiting' ? LOBBY_TTL_MS : RESULT_TTL_MS;
      if (t - e.updated > ttl) r.lobby.delete(id);
    }
  }

  settings(room) {
    const r = this.#get(room);
    if (r) this.#prune(r);
    return {
      locked: !!r?.locked,
      waitingRoom: !!r?.waitingRoom,
      passcode: r?.passcode ?? null,
      e2ee: !!r?.e2ee,
      lobby: r ? [...r.lobby.values()].filter((e) => e.status === 'waiting').map(({ id, name, since }) => ({ id, name, since })) : [],
    };
  }

  /** Host changes. Returns ids auto-admitted when the waiting room is switched off. */
  update(room, { locked, waitingRoom, passcode, e2ee }, { keepUntil } = {}) {
    const r = this.#ensure(room);
    r.touched = this.now();
    if (typeof keepUntil === 'number') r.keepUntil = Math.max(r.keepUntil || 0, keepUntil);
    if (typeof locked === 'boolean') r.locked = locked;
    // End-to-end encryption can be switched on but never off: the key lives only in people's links.
    if (e2ee === true) r.e2ee = true;
    if (passcode === null || passcode === '') r.passcode = null;
    else if (typeof passcode === 'string') {
      if (!PASSCODE_RE.test(passcode)) throw new Error('Passcode must be 4–20 letters or numbers.');
      r.passcode = passcode;
    }
    let admitted = [];
    if (typeof waitingRoom === 'boolean') {
      const wasOn = r.waitingRoom;
      r.waitingRoom = waitingRoom;
      if (wasOn && !waitingRoom) admitted = this.admitAll(room);
    }
    this.onChange?.();
    return admitted;
  }

  /** Co-hosts are tracked by LiveKit identity (a rejoin gets a new identity, so it needs re-granting). */
  setCoHost(room, identity, on) {
    const r = this.#ensure(room);
    r.touched = this.now();
    if (on) r.coHosts.add(identity);
    else r.coHosts.delete(identity);
  }

  /** Meeting ended for everyone: drop co-hosts, the lobby (people waiting are told no) and breakouts.
   *  Lock / waiting room / passcode stay, so the same link works next time. */
  endMeeting(room) {
    const r = this.#get(room);
    if (!r) return;
    r.coHosts.clear();
    for (const e of r.lobby.values()) if (e.status === 'waiting') e.status = 'denied';
    r.breakouts = undefined;
    r.touched = this.now();
  }

  isCoHost(room, identity) {
    return !!this.#get(room)?.coHosts.has(identity);
  }

  checkPasscode(room, given) {
    const pc = this.#get(room)?.passcode;
    return !pc || (typeof given === 'string' && safeEqual(given, pc));
  }

  /** A guest asks to join; returns the lobby request id. */
  enqueue(room, name) {
    const r = this.#ensure(room);
    this.#prune(r);
    if ([...r.lobby.values()].filter((e) => e.status === 'waiting').length >= MAX_LOBBY) {
      throw new Error('The waiting room is full.');
    }
    const id = randomBytes(16).toString('hex'); // unguessable: it's the guest's ticket
    const t = this.now();
    r.lobby.set(id, { id, name, since: t, updated: t, status: 'waiting' });
    return id;
  }

  /** Guest polls their ticket. Waiting guests stay alive while they keep polling. */
  poll(id) {
    for (const [room, r] of this.rooms) {
      const e = r.lobby.get(id);
      if (!e) continue;
      this.#prune(r);
      if (!r.lobby.has(id)) return null;
      if (e.status === 'waiting') e.updated = this.now();
      else r.lobby.delete(id); // a result is handed out once
      return { room, name: e.name, status: e.status };
    }
    return null;
  }

  /** Guest gives up waiting. */
  cancel(id) {
    for (const r of this.rooms.values()) if (r.lobby.delete(id)) return true;
    return false;
  }

  #decide(room, id, status) {
    const e = this.#get(room)?.lobby.get(id);
    if (!e || e.status !== 'waiting') return false;
    e.status = status;
    e.updated = this.now();
    return true;
  }

  admit(room, id) {
    return this.#decide(room, id, 'admitted');
  }

  deny(room, id) {
    return this.#decide(room, id, 'denied');
  }

  admitAll(room) {
    const r = this.#get(room);
    if (!r) return [];
    return [...r.lobby.values()].filter((e) => e.status === 'waiting' && this.#decide(room, e.id, 'admitted')).map((e) => e.id);
  }

  /** Settings worth surviving a restart (scheduled meetings). Lobby and co-hosts are live-only. */
  snapshot() {
    const out = {};
    for (const [room, r] of this.rooms) {
      if (!this.#get(room)) continue;
      if (!r.locked && !r.waitingRoom && !r.passcode && !r.e2ee) continue;
      out[room] = { locked: r.locked, waitingRoom: r.waitingRoom, passcode: r.passcode, e2ee: !!r.e2ee, touched: r.touched, keepUntil: r.keepUntil || 0 };
    }
    return out;
  }

  restore(data) {
    for (const [room, v] of Object.entries(data || {})) {
      if (typeof v !== 'object' || !v) continue;
      this.rooms.set(room, {
        locked: !!v.locked,
        waitingRoom: !!v.waitingRoom,
        passcode: typeof v.passcode === 'string' && PASSCODE_RE.test(v.passcode) ? v.passcode : null,
        e2ee: v.e2ee === true,
        touched: Number(v.touched) || 0,
        keepUntil: Number(v.keepUntil) || 0,
        lobby: new Map(),
        coHosts: new Set(),
        breakouts: null,
      });
      this.#get(room); // drops it right away if already expired
    }
  }

  // ---- breakout rooms ----

  /** Host sets up rooms and who goes where. Room ids are b1..bN. */
  setBreakouts(room, { rooms, assign }) {
    if (!Array.isArray(rooms) || rooms.length < 1 || rooms.length > MAX_BREAKOUTS) {
      throw new Error(`Choose between 1 and ${MAX_BREAKOUTS} rooms.`);
    }
    const list = rooms.map((x, i) => ({
      id: `b${i + 1}`,
      name: String(x?.name || `Room ${i + 1}`).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || `Room ${i + 1}`,
    }));
    const ids = new Set(list.map((x) => x.id));
    const map = new Map();
    for (const [identity, id] of Object.entries(assign || {})) {
      if (typeof identity === 'string' && identity && ids.has(id)) map.set(identity, id);
    }
    const r = this.#ensure(room);
    r.touched = this.now();
    const was = r.breakouts;
    r.breakouts = { rooms: list, assign: map, open: !!was?.open && !this.#closed(was), closeAt: was?.closeAt ?? null };
    return this.breakouts(room);
  }

  #closed(b) {
    return b.closeAt != null && this.now() >= b.closeAt;
  }

  breakouts(room) {
    const b = this.#get(room)?.breakouts;
    if (!b) return null;
    if (b.open && this.#closed(b)) {
      b.open = false;
      b.closeAt = null;
    }
    return { rooms: b.rooms, assign: Object.fromEntries(b.assign), open: b.open, closeAt: b.closeAt };
  }

  openBreakouts(room) {
    const b = this.#get(room)?.breakouts;
    if (!b) throw new Error('Set up breakout rooms first.');
    b.open = true;
    b.closeAt = null;
    return this.breakouts(room);
  }

  /** Starts the countdown; rooms count as closed once it ends. */
  closeBreakouts(room, seconds) {
    const b = this.#get(room)?.breakouts;
    if (!b || !b.open) throw new Error('Breakout rooms are not open.');
    b.closeAt = this.now() + Math.max(0, Math.min(300, seconds)) * 1000;
    return this.breakouts(room);
  }

  /** Where this person should be, or null. */
  breakoutFor(room, identity) {
    const b = this.breakouts(room);
    if (!b) return null;
    const id = b.assign[identity];
    const target = b.rooms.find((x) => x.id === id);
    return target ? { ...target, open: b.open, closeAt: b.closeAt } : { id: null, name: null, open: b.open, closeAt: b.closeAt };
  }
}
