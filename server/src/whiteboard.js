// Shared whiteboard state, per meeting. The server is the single relay: clients send changed
// Excalidraw elements, the server keeps the newest version of each and pushes changes to everyone.
// That gives late joiners the full scene and keeps one source of truth.

const MAX_ELEMENTS = 5000;
const MAX_ELEMENT_BYTES = 20_000;
const MAX_SCENE_BYTES = 3_000_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Excalidraw's rule: higher version wins; on a tie the lower versionNonce wins (deterministic everywhere). */
export function newer(incoming, existing) {
  if (!existing) return true;
  if (incoming.version !== existing.version) return incoming.version > existing.version;
  return incoming.versionNonce < existing.versionNonce;
}

export class WhiteboardStore {
  constructor() {
    this.rooms = new Map(); // room -> { active, openedBy, hostsOnly, elements: Map<id, element>, bytes }
  }

  #get(room) {
    let w = this.rooms.get(room);
    if (!w) this.rooms.set(room, (w = { active: false, openedBy: null, hostsOnly: false, elements: new Map(), bytes: 0 }));
    return w;
  }

  state(room) {
    const w = this.rooms.get(room);
    return { active: !!w?.active, openedBy: w?.openedBy ?? null, hostsOnly: !!w?.hostsOnly };
  }

  scene(room) {
    return [...(this.rooms.get(room)?.elements.values() || [])];
  }

  open(room, by) {
    const w = this.#get(room);
    w.active = true;
    w.openedBy = by;
    return this.state(room);
  }

  /** Closing hides the board for everyone; the drawing is kept until the meeting store is dropped. */
  close(room) {
    const w = this.#get(room);
    w.active = false;
    return this.state(room);
  }

  setHostsOnly(room, on) {
    this.#get(room).hostsOnly = !!on;
    return this.state(room);
  }

  clear(room) {
    const w = this.#get(room);
    w.elements.clear();
    w.bytes = 0;
  }

  /** Applies a batch of elements; returns only the ones that changed the scene. */
  apply(room, elements) {
    const w = this.rooms.get(room);
    if (!w?.active) throw Object.assign(new Error('The whiteboard is not open.'), { status: 409 });
    if (!Array.isArray(elements) || elements.length > 500) throw new Error('Send between 1 and 500 elements at a time.');
    const accepted = [];
    for (const el of elements) {
      if (!el || typeof el !== 'object' || !ID_RE.test(String(el.id)) || typeof el.type !== 'string') continue;
      if (!Number.isInteger(el.version) || !Number.isInteger(el.versionNonce)) continue;
      if (el.type === 'image' || el.type === 'embeddable' || el.type === 'iframe') continue; // no external content
      const size = JSON.stringify(el).length;
      if (size > MAX_ELEMENT_BYTES) continue;
      const existing = w.elements.get(el.id);
      if (!existing && w.elements.size >= MAX_ELEMENTS) continue;
      if (!newer(el, existing)) continue;
      const oldSize = existing ? JSON.stringify(existing).length : 0;
      if (w.bytes - oldSize + size > MAX_SCENE_BYTES) continue;
      w.elements.set(el.id, el);
      w.bytes += size - oldSize;
      accepted.push(el);
    }
    return accepted;
  }
}
