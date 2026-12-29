// OpenHuddle app server (Express app factory — index.js starts it, tests import it).
//
// Public API
//   GET  /api/health
//   GET  /api/config            -> which LiveKit URL the client should connect to
//   GET  /api/new-room          -> fresh meeting code + host key for whoever started it
//   POST /api/token             -> LiveKit token for { room, name, hostKey? }
//   POST /api/schedule          -> { room, hostKey, startsAt, passcode?, waitingRoom? }
//                                  pre-set security for a meeting in the future (kept until 24h after start)
//
// Waiting room (no auth: the request id is the guest's unguessable ticket)
//   GET    /api/lobby/:id       -> { status: 'waiting' | 'denied' } or { status: 'admitted', token, ... }
//   DELETE /api/lobby/:id       -> leave the waiting room
//
// Participant API (Authorization: Bearer <your LiveKit token>)
//   POST /api/me/hand           -> { raised }              raise / lower your hand
//   POST /api/me/name           -> { name }                change your display name
//   GET  /api/me/breakout       -> your breakout assignment { id, name, open, closeAt }
//   POST /api/me/breakout-token -> { id }                  token for your breakout room (hosts: any room)
//   GET  /api/me/polls          -> polls in this meeting with counts and your vote
//   POST /api/me/vote           -> { pollId, option }      vote (you can change it until the poll closes)
//   GET  /api/me/whiteboard     -> { active, openedBy, hostsOnly, elements }
//   POST /api/me/whiteboard     -> { open: true|false }    open / close the shared whiteboard
//   POST /api/me/whiteboard/elements -> { elements }       send changed Excalidraw elements
//   POST /api/host/whiteboard   -> { hostsOnly?, clear? }
//
// Host API (Authorization: Bearer <the host's LiveKit token>)
//   GET  /api/host/status       -> { locked, waitingRoom, passcode, lobby: [{ id, name, since }] }
//   POST /api/host/settings     -> { locked?, waitingRoom?, passcode? (null clears) }
//   POST /api/host/admit        -> { id } | { all: true }   let people in from the waiting room
//   POST /api/host/deny         -> { id }
//   GET  /api/host/recording    -> { available, active, recordings: [{ file, size, created, url }] }
//   POST /api/host/record       -> { on }                  start/stop cloud recording (LiveKit Egress)
//   POST /api/host/cohost       -> { identity, on }        (meeting owner only) share host powers
//   GET  /api/host/breakouts    -> setup, assignments and live head-counts
//   POST /api/host/breakouts    -> { rooms: [{ name }], assign: { identity: 'b1' } }
//   POST /api/host/breakouts/open | /close { seconds } | /broadcast { text }
//   GET  /api/host/polls        -> polls incl. who voted for what (named polls only)
//   POST /api/host/polls        -> { question, options: [..2-6], anonymous }
//   POST /api/host/polls/:id/close
//
// Breakout rooms are ordinary LiveKit rooms named <meeting>--b1, --b2, … Their tokens are only
// issued while rooms are open, and only for your assigned room (hosts may visit any).
//
// "Host" routes accept the meeting owner (host key) and co-hosts. Co-hosts can't mute, remove,
// or lower the hand of the owner, and can't appoint other co-hosts.
//
// Recordings download via short-lived signed links: GET /api/recordings/:file?exp=&sig=
//   POST /api/host/mute         -> { identity, trackSid }  mute someone's microphone
//   POST /api/host/mute-all     -> mute every microphone except the host's
//   POST /api/host/remove       -> { identity }            remove someone from the meeting
//   POST /api/host/end          -> {}                      end the meeting for everyone (owner only)
//   POST /api/host/spotlight    -> { identity | null }     spotlight someone for everyone
//   POST /api/host/ask-unmute   -> { identity }            ask someone to unmute (they decide)
//   POST /api/host/notes        -> { transcript, language } AI meeting notes (if AI_BASE_URL is set)
//   POST /api/host/lock         -> { locked }              stop/allow new people joining
//   POST /api/host/lower-hand   -> { identity }            lower someone's raised hand
//   POST /api/host/lower-hands  -> lower every raised hand
//
// Hosts are whoever pressed "New meeting": they get a host key = HMAC(secret, room).
// It's stateless (survives restarts) and can't be guessed without the API secret.
import { cleanTranscript } from './notes.js';
import { rateLimit, securityHeaders } from './ratelimit.js';
import express from 'express';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { AccessToken, DataPacket_Kind, EncodedFileOutput, TokenVerifier, TrackSource } from 'livekit-server-sdk';
import { RoomStore } from './rooms.js';
import { PollStore, hostView, summary } from './polls.js';
import { WhiteboardStore } from './whiteboard.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
// "--" separates a meeting from its breakout rooms, which have their own checks in
// /api/me/breakout-token. The public endpoints must only ever accept meeting codes.
const isMeetingCode = (room) => ROOM_RE.test(room) && !room.includes('--');
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz'; // no i/l/o, easy to read aloud

export function newRoomCode() {
  const part = (n) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part(3)}-${part(4)}-${part(3)}`;
}

export function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  // strip control characters, collapse whitespace, cap length
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export function hostKeyFor(secret, room) {
  return createHmac('sha256', secret).update(`openhuddle-host:${room}`).digest('base64url').slice(0, 24);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function parseMetadata(raw) {
  try {
    return JSON.parse(raw || '{}') || {};
  } catch {
    return {};
  }
}

/**
 * @param {object} opts
 * @param {string} opts.apiKey
 * @param {string} opts.apiSecret
 * @param {string} [opts.publicUrl]  LiveKit URL for browsers
 * @param {object} [opts.roomService] RoomServiceClient (or a test double)
 * @param {string} [opts.webDist]    built web client to serve
 * @param {object} [opts.egress]     EgressClient (or a test double); enables recording
 * @param {string} [opts.recordingsDir] where Egress writes MP4s (as seen by this server)
 * @param {string} [opts.egressOutDir]  the same folder as seen by the Egress container
 */
/** Requests per minute per client IP. Lobby polling is every 2 s, so 90 leaves headroom. */
export const DEFAULT_LIMITS = { token: 30, newRoom: 20, lobby: 90 };

export function createApp({
  apiKey,
  apiSecret,
  publicUrl = '',
  roomService,
  webDist,
  store = new RoomStore(),
  polls = new PollStore(),
  boards = new WhiteboardStore(),
  egress,
  recordingsDir,
  egressOutDir = '/out',
  limits = {},
  notesClient, // optional: AI meeting notes (createNotesClient)
  trustProxy = 'loopback, linklocal, uniquelocal',
  frameAncestors = "'self'",
}) {
  const verifier = new TokenVerifier(apiKey, apiSecret);

  async function issueToken(room, name, isHost, { identity: fixedIdentity, extra } = {}) {
    // identity must be unique per participant; display name can repeat
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'guest';
    const identity = fixedIdentity || `${slug}-${randomBytes(3).toString('hex')}`;
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: '6h',
      // Set by the server only: participants can't change their own metadata.
      metadata: JSON.stringify({ host: isHost, ...extra }),
    });
    at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    return { token: await at.toJwt(), identity, room, host: isHost };
  }

  const app = express();
  app.disable('x-powered-by');
  // Behind Caddy/nginx/Docker the client IP comes from X-Forwarded-For; only trust private hops.
  app.set('trust proxy', trustProxy);
  app.use(securityHeaders({ frameAncestors }));
  // Per-IP limits (requests per minute) on the public, unauthenticated endpoints. index.js sets the
  // production defaults (DEFAULT_LIMITS); anything left out here isn't limited.
  if (limits.token) app.use('/api/token', rateLimit({ limit: limits.token }));
  if (limits.newRoom) app.use(['/api/new-room', '/api/schedule'], rateLimit({ limit: limits.newRoom }));
  if (limits.lobby) app.use('/api/lobby', rateLimit({ limit: limits.lobby }));
  // Small bodies everywhere except whiteboard batches.
  app.use('/api/me/whiteboard/elements', express.json({ limit: '1mb' }));
  app.use('/api/host/notes', express.json({ limit: '2mb' })); // transcripts
  app.use(express.json({ limit: '4kb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // Which optional features this server has, so the web app only shows what works.
  app.get('/api/features', (_req, res) => res.json({ aiNotes: !!notesClient }));

  app.get('/api/config', (_req, res) => res.json({ livekitUrl: publicUrl || null }));

  app.get('/api/new-room', (req, res) => {
    const room = newRoomCode();
    // ?e2ee=1 marks it end-to-end encrypted, so people without the key are asked for it.
    const e2ee = req.query.e2ee === '1';
    if (e2ee) store.update(room, { e2ee: true }, { keepUntil: Date.now() + 24 * 3600e3 });
    res.json({ room, hostKey: hostKeyFor(apiSecret, room), e2ee });
  });

  const MAX_AHEAD_MS = 90 * 24 * 3600e3;
  app.post('/api/schedule', (req, res) => {
    const { room, hostKey, startsAt, passcode, waitingRoom, e2ee } = req.body || {};
    if (typeof room !== 'string' || !isMeetingCode(room)) return res.status(400).json({ error: 'Invalid meeting code.' });
    if (typeof hostKey !== 'string' || !safeEqual(hostKey, hostKeyFor(apiSecret, room))) {
      return res.status(403).json({ error: 'Only the person who created this meeting can schedule it.' });
    }
    const at = Number(startsAt);
    if (!Number.isFinite(at) || at < Date.now() - 3600e3 || at > Date.now() + MAX_AHEAD_MS) {
      return res.status(400).json({ error: 'Pick a start time within the next 90 days.' });
    }
    try {
      store.update(
        room,
        { waitingRoom: waitingRoom === true, passcode: typeof passcode === 'string' && passcode ? passcode : null, e2ee: e2ee === true },
        { keepUntil: at + 24 * 3600e3 },
      );
      const st = store.settings(room);
      res.json({ room, waitingRoom: st.waitingRoom, passcode: st.passcode, e2ee: st.e2ee });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/token', async (req, res) => {
    const room = String(req.body?.room || '').trim().toLowerCase();
    const name = cleanName(req.body?.name);
    const hostKey = req.body?.hostKey;

    if (!isMeetingCode(room)) {
      return res.status(400).json({ error: 'Meeting code must be 3–64 letters, numbers or single dashes.' });
    }
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });

    const isHost = typeof hostKey === 'string' && safeEqual(hostKey, hostKeyFor(apiSecret, room));

    try {
      if (!isHost) {
        const s = store.settings(room);
        if (s.locked) return res.status(403).json({ error: 'This meeting is locked by the host. Ask them to unlock it.' });
        if (!store.checkPasscode(room, req.body?.passcode)) {
          const given = typeof req.body?.passcode === 'string' && req.body.passcode !== '';
          return res.status(401).json({ error: given ? 'Wrong passcode.' : 'This meeting needs a passcode.', needsPasscode: true });
        }
        if (s.waitingRoom) {
          return res.status(202).json({ waiting: true, requestId: store.enqueue(room, name), room });
        }
      }
      res.json({ ...(await issueToken(room, name, isHost)), e2ee: store.settings(room).e2ee });
    } catch (err) {
      if (err?.message === 'The waiting room is full.') return res.status(503).json({ error: err.message });
      console.error('token error', err);
      res.status(500).json({ error: 'Could not create a meeting token.' });
    }
  });

  // ---- waiting room (guest side) ----
  app.get('/api/lobby/:id', async (req, res) => {
    const r = store.poll(String(req.params.id));
    if (!r) return res.status(404).json({ error: 'Your request expired. Please ask to join again.' });
    if (r.status !== 'admitted') return res.json({ status: r.status });
    try {
      res.json({ status: 'admitted', ...(await issueToken(r.room, r.name, false)), e2ee: store.settings(r.room).e2ee });
    } catch (err) {
      console.error('token error', err);
      res.status(500).json({ error: 'Could not create a meeting token.' });
    }
  });

  // ---- recordings download (signed, short-lived links; no login needed to click them) ----
  const REC_RE = /^[a-z0-9][a-z0-9-]{2,63}-[0-9A-Za-z_.:-]{1,40}\.mp4$/;
  const sign = (file, exp) => createHmac('sha256', apiSecret).update(`rec:${file}:${exp}`).digest('base64url');
  const signedUrl = (file) => {
    const exp = Date.now() + 15 * 60 * 1000;
    return `/api/recordings/${encodeURIComponent(file)}?exp=${exp}&sig=${sign(file, exp)}`;
  };
  app.get('/api/recordings/:file', (req, res) => {
    const file = String(req.params.file);
    const exp = Number(req.query.exp);
    if (!recordingsDir || !REC_RE.test(file) || path.basename(file) !== file) return res.status(404).json({ error: 'Not found.' });
    if (!(exp > Date.now()) || !safeEqual(String(req.query.sig || ''), sign(file, exp))) {
      return res.status(403).json({ error: 'This download link has expired. Get a new one from the meeting.' });
    }
    res.download(path.join(recordingsDir, file), file, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Not found.' });
    });
  });

  app.delete('/api/lobby/:id', (req, res) => res.json({ ok: store.cancel(String(req.params.id)) }));

  // Verifies the caller's LiveKit token. hostOnly also requires host powers: the server-set
  // owner flag in the token, or a co-host grant from the owner.
  const authenticate = (hostOnly) => async (req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!m) return res.status(401).json({ error: 'Missing token.' });
    let claims;
    try {
      claims = await verifier.verify(m[1]);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
    const room = claims.video?.room;
    if (!room || !claims.sub) return res.status(401).json({ error: 'Invalid token.' });
    const owner = !!parseMetadata(claims.metadata).host;
    if (hostOnly && !owner && !store.isCoHost(room, claims.sub)) {
      return res.status(403).json({ error: 'Only the host can do that.' });
    }
    if (room.includes('--')) {
      // Inside a breakout room, the meeting's owner keeps host powers there; nobody else does.
      if (hostOnly && !owner) return res.status(403).json({ error: 'Only the host can do that.' });
    }
    req.hostCtx = { room, identity: claims.sub, owner, name: claims.name || claims.sub };
    next();
  };

  const needService = (res) => {
    if (roomService) return false;
    res.status(503).json({ error: 'Host controls need LIVEKIT_API_URL to be configured.' });
    return true;
  };
  const fail = (res, err, what) => {
    console.error(`host ${what} failed`, err?.message || err);
    res.status(502).json({ error: `Couldn't ${what}. They may have already left.` });
  };

  // Hand state lives in LiveKit participant attributes (synced to everyone, late joiners too).
  // Only this server sets it, so nobody can raise or lower someone else's hand (except the host).
  const setHand = (room, identity, raised) =>
    roomService.updateParticipant(room, identity, { attributes: { hand: raised ? String(Date.now()) : '' } });

  // ---- participant API ----
  const me = express.Router();
  me.use(authenticate(false));
  me.post('/hand', async (req, res) => {
    if (needService(res)) return;
    const raised = req.body?.raised === true;
    try {
      await setHand(req.hostCtx.room, req.hostCtx.identity, raised);
      res.json({ raised });
    } catch (err) {
      fail(res, err, 'update your hand');
    }
  });

  // Change your display name for everyone in the call.
  me.post('/name', async (req, res) => {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Enter a name.' });
    if (needService(res)) return;
    try {
      await roomService.updateParticipant(req.hostCtx.room, req.hostCtx.identity, { name });
      res.json({ name });
    } catch (err) {
      fail(res, err, 'change your name');
    }
  });

  const breakoutRoomName = (room, id) => `${room}--${id}`;
  const isBreakoutRoom = (room) => room.includes('--');

  me.get('/breakout', (req, res) => {
    if (isBreakoutRoom(req.hostCtx.room)) return res.status(400).json({ error: 'Use your main meeting token.' });
    res.json(store.breakoutFor(req.hostCtx.room, req.hostCtx.identity) || { id: null, open: false });
  });

  me.post('/breakout-token', async (req, res) => {
    const { room, identity, owner, name } = req.hostCtx;
    if (isBreakoutRoom(room)) return res.status(400).json({ error: 'Use your main meeting token.' });
    const b = store.breakouts(room);
    if (!b?.open) return res.status(409).json({ error: 'Breakout rooms are not open.' });
    const id = String(req.body?.id || '');
    const target = b.rooms.find((x) => x.id === id);
    if (!target) return res.status(404).json({ error: 'No such breakout room.' });
    const canVisitAny = owner || store.isCoHost(room, identity);
    if (!canVisitAny && b.assign[identity] !== id) return res.status(403).json({ error: "You're not assigned to that room." });
    try {
      // Same identity as in the main room, so people keep their name and co-host trail.
      const t = await issueToken(breakoutRoomName(room, id), name, owner, {
        identity,
        extra: { breakout: { of: room, id, name: target.name } },
      });
      res.json({ ...t, breakout: { id, name: target.name, closeAt: b.closeAt } });
    } catch (err) {
      console.error('token error', err);
      res.status(500).json({ error: 'Could not create a meeting token.' });
    }
  });

  // ---- polls (everyone) ----
  const pollEncoder = new TextEncoder();
  // Pushes counts (never voter names) to everyone in the meeting so results update live.
  const announcePoll = (room, p) =>
    roomService
      ?.sendData(room, pollEncoder.encode(JSON.stringify({ type: 'poll', poll: summary(p) })), DataPacket_Kind.RELIABLE, { topic: 'poll' })
      .catch(() => {});

  me.get('/polls', (req, res) => {
    res.json({ polls: polls.list(req.hostCtx.room).map((p) => summary(p, req.hostCtx.identity)) });
  });

  me.post('/vote', async (req, res) => {
    const { room, identity, name } = req.hostCtx;
    try {
      const p = polls.vote(room, String(req.body?.pollId || ''), identity, name, req.body?.option);
      announcePoll(room, p);
      res.json(summary(p, identity));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  // ---- whiteboard ----
  const wbEncoder = new TextEncoder();
  const announceBoard = (room, payload) =>
    roomService
      ?.sendData(room, wbEncoder.encode(JSON.stringify(payload)), DataPacket_Kind.RELIABLE, { topic: 'whiteboard' })
      .catch(() => {});
  const hasHostPowers = (ctx) => ctx.owner || store.isCoHost(ctx.room, ctx.identity);

  me.get('/whiteboard', (req, res) => {
    res.json({ ...boards.state(req.hostCtx.room), elements: boards.scene(req.hostCtx.room) });
  });

  me.post('/whiteboard', (req, res) => {
    const ctx = req.hostCtx;
    const st = boards.state(ctx.room);
    const open = req.body?.open === true;
    if (open) {
      if (st.hostsOnly && !hasHostPowers(ctx)) return res.status(403).json({ error: 'Only hosts can open the whiteboard.' });
      const next = boards.open(ctx.room, ctx.name);
      announceBoard(ctx.room, { type: 'state', ...next });
      return res.json(next);
    }
    // Whoever opened it, or a host, can close it.
    if (st.active && st.openedBy !== ctx.name && !hasHostPowers(ctx)) {
      return res.status(403).json({ error: 'Only the person who opened it or a host can close it.' });
    }
    const next = boards.close(ctx.room);
    announceBoard(ctx.room, { type: 'state', ...next });
    res.json(next);
  });

  me.post('/whiteboard/elements', (req, res) => {
    const ctx = req.hostCtx;
    if (boards.state(ctx.room).hostsOnly && !hasHostPowers(ctx)) return res.status(403).json({ error: 'Only hosts can draw right now.' });
    try {
      const accepted = boards.apply(ctx.room, req.body?.elements);
      if (accepted.length) announceBoard(ctx.room, { type: 'elements', elements: accepted, from: ctx.identity });
      res.json({ accepted: accepted.length });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  // ---- host API ----
  const host = express.Router();
  host.use(authenticate(true));

  host.post('/lower-hand', async (req, res) => {
    const { identity } = req.body || {};
    if (typeof identity !== 'string' || !identity) return res.status(400).json({ error: 'identity is required.' });
    if (needService(res)) return;
    if (await guardOwner(req, res, identity)) return;
    try {
      await setHand(req.hostCtx.room, identity, false);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'lower their hand');
    }
  });

  host.post('/lower-hands', async (req, res) => {
    if (needService(res)) return;
    try {
      const people = await roomService.listParticipants(req.hostCtx.room);
      const raised = people.filter((p) => p.attributes?.hand);
      const results = await Promise.allSettled(raised.map((p) => setHand(req.hostCtx.room, p.identity, false)));
      res.json({ lowered: results.filter((r) => r.status === 'fulfilled').length });
    } catch (err) {
      fail(res, err, 'lower hands');
    }
  });

  // Co-hosts may not act on the meeting owner.
  async function targetIsOwner(room, identity) {
    try {
      const p = await roomService.getParticipant(room, identity);
      return !!parseMetadata(p?.metadata).host;
    } catch {
      return false; // not in the room: the action itself will fail
    }
  }
  const guardOwner = async (req, res, identity) => {
    if (req.hostCtx.owner || !(await targetIsOwner(req.hostCtx.room, identity))) return false;
    res.status(403).json({ error: "Co-hosts can't do that to the host." });
    return true;
  };

  host.post('/cohost', async (req, res) => {
    if (!req.hostCtx.owner) return res.status(403).json({ error: 'Only the host can choose co-hosts.' });
    const { identity } = req.body || {};
    const on = req.body?.on === true;
    if (typeof identity !== 'string' || !identity) return res.status(400).json({ error: 'identity is required.' });
    if (identity === req.hostCtx.identity) return res.status(400).json({ error: "You're already the host." });
    if (needService(res)) return;
    try {
      // Attribute first: if the person has left, this fails and we don't grant anything.
      await roomService.updateParticipant(req.hostCtx.room, identity, { attributes: { cohost: on ? '1' : '' } });
      store.setCoHost(req.hostCtx.room, identity, on);
      res.json({ identity, cohost: on });
    } catch (err) {
      fail(res, err, on ? 'make them a co-host' : 'remove them as co-host');
    }
  });

  // ---- breakout rooms (host) ----
  const encoder = new TextEncoder();
  const tellRooms = (names, payload) =>
    Promise.allSettled(
      names.map((n) => roomService.sendData(n, encoder.encode(JSON.stringify(payload)), DataPacket_Kind.RELIABLE, { topic: 'breakout' })),
    );
  // Shows each assigned person in the main room where they're going (participant attribute).
  async function syncAssignments(room, b) {
    let people = [];
    try {
      people = await roomService.listParticipants(room);
    } catch {
      return;
    }
    await Promise.allSettled(
      people.map((p) => {
        const want = b.open ? b.assign[p.identity] || '' : '';
        if ((p.attributes?.breakout || '') === want) return null;
        return roomService.updateParticipant(room, p.identity, { attributes: { breakout: want } });
      }),
    );
  }
  const notInBreakout = (req, res) => {
    if (!isBreakoutRoom(req.hostCtx.room)) return false;
    res.status(400).json({ error: 'Manage breakout rooms from the main meeting.' });
    return true;
  };

  host.get('/breakouts', async (req, res) => {
    if (notInBreakout(req, res)) return;
    const b = store.breakouts(req.hostCtx.room);
    if (!b) return res.json({ rooms: [], assign: {}, open: false, closeAt: null, counts: {} });
    const counts = {};
    if (roomService && b.open) {
      await Promise.all(
        b.rooms.map(async (r) => {
          try {
            counts[r.id] = (await roomService.listParticipants(breakoutRoomName(req.hostCtx.room, r.id))).length;
          } catch {
            counts[r.id] = 0;
          }
        }),
      );
    }
    res.json({ ...b, counts });
  });

  host.post('/breakouts', async (req, res) => {
    if (notInBreakout(req, res)) return;
    if (req.hostCtx.room.length > 58) return res.status(400).json({ error: 'Meeting code is too long for breakout rooms.' });
    try {
      const b = store.setBreakouts(req.hostCtx.room, { rooms: req.body?.rooms, assign: req.body?.assign });
      if (b.open && roomService) await syncAssignments(req.hostCtx.room, b);
      res.json(b);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  host.post('/breakouts/open', async (req, res) => {
    if (notInBreakout(req, res)) return;
    if (needService(res)) return;
    try {
      const b = store.openBreakouts(req.hostCtx.room);
      await syncAssignments(req.hostCtx.room, b);
      res.json(b);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  host.post('/breakouts/close', async (req, res) => {
    if (notInBreakout(req, res)) return;
    if (needService(res)) return;
    const room = req.hostCtx.room;
    const seconds = Number.isFinite(Number(req.body?.seconds)) ? Number(req.body.seconds) : 60;
    try {
      const b = store.closeBreakouts(room, seconds);
      await tellRooms(b.rooms.map((r) => breakoutRoomName(room, r.id)), { type: 'closing', closeAt: b.closeAt });
      // Clear "you're assigned" prompts in the main room once the countdown ends.
      setTimeout(() => {
        const now = store.breakouts(room);
        if (now && !now.open) syncAssignments(room, now).catch(() => {});
      }, seconds * 1000 + 500).unref?.();
      res.json(b);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  host.post('/breakouts/broadcast', async (req, res) => {
    if (notInBreakout(req, res)) return;
    if (needService(res)) return;
    const text = String(req.body?.text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
    if (!text) return res.status(400).json({ error: 'Type a message.' });
    const b = store.breakouts(req.hostCtx.room);
    if (!b?.open) return res.status(409).json({ error: 'Breakout rooms are not open.' });
    await tellRooms(b.rooms.map((r) => breakoutRoomName(req.hostCtx.room, r.id)), { type: 'broadcast', text, from: req.hostCtx.name });
    res.json({ sent: b.rooms.length });
  });

  // ---- polls (host) ----
  host.get('/polls', (req, res) => res.json({ polls: polls.list(req.hostCtx.room).map(hostView) }));

  host.post('/polls', async (req, res) => {
    try {
      const p = polls.create(req.hostCtx.room, req.body || {});
      announcePoll(req.hostCtx.room, p);
      res.json(hostView(p));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  host.post('/polls/:id/close', async (req, res) => {
    try {
      const p = polls.close(req.hostCtx.room, String(req.params.id));
      announcePoll(req.hostCtx.room, p);
      res.json(hostView(p));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  host.post('/whiteboard', (req, res) => {
    const room = req.hostCtx.room;
    if (typeof req.body?.hostsOnly === 'boolean') boards.setHostsOnly(room, req.body.hostsOnly);
    if (req.body?.clear === true) {
      boards.clear(room);
      announceBoard(room, { type: 'clear' });
    }
    const st = boards.state(room);
    announceBoard(room, { type: 'state', ...st });
    res.json(st);
  });

  // ---- recording ----
  const activeEgress = async (room) =>
    (await egress.listEgress({ roomName: room, active: true })).filter((e) => !e.endedAt || Number(e.endedAt) === 0);

  async function listRecordings(room) {
    if (!recordingsDir) return [];
    let names = [];
    try {
      names = await fsp.readdir(recordingsDir);
    } catch {
      return [];
    }
    const mine = names.filter((n) => n.startsWith(`${room}-`) && REC_RE.test(n));
    const out = [];
    for (const file of mine) {
      try {
        const st = await fsp.stat(path.join(recordingsDir, file));
        if (st.isFile()) out.push({ file, size: st.size, created: st.mtimeMs, url: signedUrl(file) });
      } catch {
        /* vanished */
      }
    }
    return out.sort((a, b) => b.created - a.created);
  }

  host.get('/recording', async (req, res) => {
    if (!egress) return res.json({ available: false, active: false, recordings: [] });
    try {
      const active = (await activeEgress(req.hostCtx.room)).length > 0;
      res.json({ available: true, active, recordings: await listRecordings(req.hostCtx.room) });
    } catch (err) {
      fail(res, err, 'check recordings');
    }
  });

  host.post('/record', async (req, res) => {
    if (!egress) return res.status(503).json({ error: 'Recording isn\'t set up on this server. See the README.' });
    const room = req.hostCtx.room;
    const on = req.body?.on === true;
    // The recorder joins as a server-side participant: it can't decrypt an encrypted meeting.
    if (on && store.settings(room.split('--')[0]).e2ee) {
      return res.status(409).json({ error: "Recording isn't possible in an end-to-end encrypted meeting." });
    }
    try {
      const active = await activeEgress(room);
      if (on) {
        if (active.length) return res.json({ active: true });
        const output = new EncodedFileOutput({ filepath: `${egressOutDir}/${room}-{time}.mp4` });
        await egress.startRoomCompositeEgress(room, output, { layout: 'grid' });
        return res.json({ active: true });
      }
      await Promise.allSettled(active.map((e) => egress.stopEgress(e.egressId)));
      res.json({ active: false });
    } catch (err) {
      console.error('recording failed', err?.message || err);
      res.status(502).json({ error: on ? "Couldn't start recording. Is the Egress service running?" : "Couldn't stop recording." });
    }
  });

  host.get('/status', (req, res) => res.json(store.settings(req.hostCtx.room)));

  host.post('/settings', (req, res) => {
    const { locked, waitingRoom, passcode } = req.body || {};
    try {
      const admitted = store.update(req.hostCtx.room, { locked, waitingRoom, passcode });
      res.json({ ...store.settings(req.hostCtx.room), admitted: admitted.length });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Kept for older clients.
  host.post('/lock', (req, res) => {
    store.update(req.hostCtx.room, { locked: req.body?.locked === true });
    res.json({ locked: store.settings(req.hostCtx.room).locked });
  });

  host.post('/admit', (req, res) => {
    const room = req.hostCtx.room;
    if (req.body?.all === true) return res.json({ admitted: store.admitAll(room).length });
    const id = req.body?.id;
    if (typeof id !== 'string') return res.status(400).json({ error: 'id is required.' });
    if (!store.admit(room, id)) return res.status(404).json({ error: 'They are no longer waiting.' });
    res.json({ admitted: 1 });
  });

  host.post('/deny', (req, res) => {
    const id = req.body?.id;
    if (typeof id !== 'string') return res.status(400).json({ error: 'id is required.' });
    if (!store.deny(req.hostCtx.room, id)) return res.status(404).json({ error: 'They are no longer waiting.' });
    res.json({ ok: true });
  });

  host.post('/mute', async (req, res) => {
    const { identity, trackSid } = req.body || {};
    if (typeof identity !== 'string' || typeof trackSid !== 'string') {
      return res.status(400).json({ error: 'identity and trackSid are required.' });
    }
    if (needService(res)) return;
    if (await guardOwner(req, res, identity)) return;
    try {
      await roomService.mutePublishedTrack(req.hostCtx.room, identity, trackSid, true);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'mute them');
    }
  });

  // Spotlight someone for everyone (or clear it). Stored in LiveKit room metadata, so people who
  // join later see it too and it disappears with the room.
  host.post('/spotlight', async (req, res) => {
    const identity = req.body?.identity;
    if (identity !== null && typeof identity !== 'string') return res.status(400).json({ error: 'identity is required (or null to clear).' });
    if (needService(res)) return;
    try {
      if (identity) await roomService.getParticipant(req.hostCtx.room, identity); // must be in the meeting
    } catch {
      return res.status(404).json({ error: "That person isn't in the meeting." });
    }
    try {
      await roomService.updateRoomMetadata(req.hostCtx.room, JSON.stringify({ spotlight: identity || null, by: req.hostCtx.name }));
      res.json({ spotlight: identity || null });
    } catch (err) {
      fail(res, err, 'change the spotlight');
    }
  });

  // Hosts can't unmute people (that stays their choice); they can ask.
  host.post('/ask-unmute', async (req, res) => {
    const { identity } = req.body || {};
    if (typeof identity !== 'string') return res.status(400).json({ error: 'identity is required.' });
    if (needService(res)) return;
    try {
      await roomService.sendData(req.hostCtx.room, encoder.encode(JSON.stringify({ type: 'ask-unmute', from: req.hostCtx.name })), DataPacket_Kind.RELIABLE, {
        topic: 'ask-unmute',
        destinationIdentities: [identity],
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'ask them to unmute');
    }
  });

  host.post('/mute-all', async (req, res) => {
    if (needService(res)) return;
    try {
      const people = await roomService.listParticipants(req.hostCtx.room);
      const jobs = [];
      for (const p of people) {
        if (p.identity === req.hostCtx.identity) continue;
        if (!req.hostCtx.owner && parseMetadata(p.metadata).host) continue; // co-hosts leave the host alone
        for (const t of p.tracks || []) {
          if (t.source === TrackSource.MICROPHONE && !t.muted) {
            jobs.push(roomService.mutePublishedTrack(req.hostCtx.room, p.identity, t.sid, true));
          }
        }
      }
      const results = await Promise.allSettled(jobs);
      res.json({ muted: results.filter((r) => r.status === 'fulfilled').length });
    } catch (err) {
      fail(res, err, 'mute everyone');
    }
  });

  host.post('/remove', async (req, res) => {
    const { identity } = req.body || {};
    if (typeof identity !== 'string' || !identity) return res.status(400).json({ error: 'identity is required.' });
    if (identity === req.hostCtx.identity) return res.status(400).json({ error: "You can't remove yourself — use Leave." });
    if (needService(res)) return;
    if (await guardOwner(req, res, identity)) return;
    try {
      await roomService.removeParticipant(req.hostCtx.room, identity);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'remove them');
    }
  });

  // AI meeting notes from the caption transcript the host's device collected. Hosts and co-hosts only:
  // a self-hosted model is a shared, limited resource.
  const notesLimit = rateLimit({ limit: 6, windowMs: 10 * 60_000, message: 'Notes were generated several times in a row. Try again in a few minutes.' });
  host.post('/notes', notesLimit, async (req, res) => {
    if (!notesClient) return res.status(404).json({ error: 'AI notes are not set up on this server.' });
    let transcript;
    try {
      transcript = cleanTranscript(req.body?.transcript);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    const language = typeof req.body?.language === 'string' ? req.body.language.slice(0, 5) : 'en';
    try {
      const out = await notesClient.notes({ transcript, room: req.hostCtx.room.split('--')[0], language });
      res.json(out);
    } catch (e) {
      console.error('[notes]', e.message, e.detail || e.cause?.message || '');
      res.status(e.status || 500).json({ error: e.message || "Couldn't write the notes." });
    }
  });

  // End the meeting for everyone (owner only): closes the room and any breakout rooms.
  host.post('/end', async (req, res) => {
    if (!req.hostCtx.owner) return res.status(403).json({ error: 'Only the host can end the meeting for everyone.' });
    if (needService(res)) return;
    const main = isBreakoutRoom(req.hostCtx.room) ? req.hostCtx.room.split('--')[0] : req.hostCtx.room;
    const rooms = [main, ...(store.breakouts(main)?.rooms ?? []).map((r) => breakoutRoomName(main, r.id))];
    const results = await Promise.allSettled(rooms.map((r) => roomService.deleteRoom(r)));
    if (results[0].status === 'rejected' && !/not found/i.test(String(results[0].reason?.message))) return fail(res, results[0].reason, 'end the meeting');
    store.endMeeting(main);
    polls.drop(main);
    boards.clear(main);
    boards.close(main);
    res.json({ ok: true, rooms: rooms.length });
  });

  app.use('/api/me', me);
  app.use('/api/host', host);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // Serve the built web client if present.
  if (webDist && existsSync(webDist)) {
    app.use(
      express.static(webDist, {
        index: false,
        maxAge: '1h',
        setHeaders(res, file) {
          const name = path.basename(file);
          // The service worker and manifest must update as soon as a new version is deployed.
          if (name === 'sw.js' || name === 'manifest.webmanifest') res.setHeader('Cache-Control', 'no-cache');
          // Build output is content-hashed, so it can be cached for good.
          else if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  } else {
    app.get('/', (_req, res) =>
      res.type('text').send('OpenHuddle API is running. Build the web client (npm run build) or use the Vite dev server on :5173.'),
    );
  }

  return app;
}
