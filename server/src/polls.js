// Polls: per meeting, in memory. One vote per participant (changeable until the poll closes).
import { randomBytes } from 'node:crypto';

const MAX_POLLS = 30;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export class PollStore {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.rooms = new Map(); // room -> Map<id, poll>
  }

  #room(room) {
    let m = this.rooms.get(room);
    if (!m) this.rooms.set(room, (m = new Map()));
    return m;
  }

  create(room, { question, options, anonymous }) {
    const q = clean(question, 200);
    if (!q) throw new Error('Write a question.');
    const opts = (Array.isArray(options) ? options : []).map((o) => clean(o, 80)).filter(Boolean);
    if (opts.length < 2 || opts.length > 6) throw new Error('Give 2 to 6 answers.');
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) throw new Error('Answers must be different.');
    const m = this.#room(room);
    if (m.size >= MAX_POLLS) throw new Error('This meeting has too many polls.');
    const poll = {
      id: randomBytes(6).toString('hex'),
      question: q,
      options: opts,
      anonymous: anonymous !== false, // anonymous unless the host says otherwise
      open: true,
      createdAt: this.now(),
      votes: new Map(), // identity -> option index
      names: new Map(), // identity -> display name (only reported for named polls)
    };
    m.set(poll.id, poll);
    return poll;
  }

  get(room, id) {
    return this.rooms.get(room)?.get(id) || null;
  }

  vote(room, id, identity, name, option) {
    const p = this.get(room, id);
    if (!p) throw Object.assign(new Error('No such poll.'), { status: 404 });
    if (!p.open) throw Object.assign(new Error('This poll has closed.'), { status: 409 });
    if (!Number.isInteger(option) || option < 0 || option >= p.options.length) throw new Error('Pick one of the answers.');
    p.votes.set(identity, option);
    p.names.set(identity, clean(name, 40) || identity);
    return p;
  }

  close(room, id) {
    const p = this.get(room, id);
    if (!p) throw Object.assign(new Error('No such poll.'), { status: 404 });
    p.open = false;
    return p;
  }

  list(room) {
    return [...(this.rooms.get(room)?.values() || [])].sort((a, b) => a.createdAt - b.createdAt);
  }

  drop(room) {
    this.rooms.delete(room);
  }
}

/** What everyone may see: counts only, never who voted for what. */
export function summary(p, identity) {
  const counts = p.options.map(() => 0);
  for (const v of p.votes.values()) counts[v]++;
  return {
    id: p.id,
    question: p.question,
    options: p.options,
    anonymous: p.anonymous,
    open: p.open,
    createdAt: p.createdAt,
    counts,
    total: p.votes.size,
    ...(identity !== undefined ? { myVote: p.votes.has(identity) ? p.votes.get(identity) : null } : {}),
  };
}

/** Hosts also see who voted for what, but only on named polls. */
export function hostView(p) {
  const s = summary(p);
  if (p.anonymous) return s;
  const voters = p.options.map(() => []);
  for (const [id, v] of p.votes) voters[v].push(p.names.get(id) || id);
  return { ...s, voters };
}
