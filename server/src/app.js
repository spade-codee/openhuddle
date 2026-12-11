// OpenHuddle app server (Express app factory — index.js starts it, tests import it).
//
// Public API
//   GET  /api/health
//   GET  /api/config            -> which LiveKit URL the client should connect to
//   GET  /api/new-room          -> fresh meeting code + host key for whoever started it
//   POST /api/token             -> LiveKit token for { room, name, hostKey? }
//
// Waiting room (no auth: the request id is the guest's unguessable ticket)
//   GET    /api/lobby/:id       -> { status: 'waiting' | 'denied' } or { status: 'admitted', token, ... }
//   DELETE /api/lobby/:id       -> leave the waiting room
//
// Participant API (Authorization: Bearer <your LiveKit token>)
//   POST /api/me/hand           -> { raised }              raise / lower your hand
//
// Host API (Authorization: Bearer <the host's LiveKit token>)
//   GET  /api/host/status       -> { locked, waitingRoom, passcode, lobby: [{ id, name, since }] }
//   POST /api/host/settings     -> { locked?, waitingRoom?, passcode? (null clears) }
//   POST /api/host/admit        -> { id } | { all: true }   let people in from the waiting room
//   POST /api/host/deny         -> { id }
//   POST /api/host/mute         -> { identity, trackSid }  mute someone's microphone
//   POST /api/host/mute-all     -> mute every microphone except the host's
//   POST /api/host/remove       -> { identity }            remove someone from the meeting
//   POST /api/host/lock         -> { locked }              stop/allow new people joining
//   POST /api/host/lower-hand   -> { identity }            lower someone's raised hand
//   POST /api/host/lower-hands  -> lower every raised hand
//
// Hosts are whoever pressed "New meeting": they get a host key = HMAC(secret, room).
// It's stateless (survives restarts) and can't be guessed without the API secret.
import express from 'express';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AccessToken, TokenVerifier, TrackSource } from 'livekit-server-sdk';
import { RoomStore } from './rooms.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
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
 */
export function createApp({ apiKey, apiSecret, publicUrl = '', roomService, webDist, store = new RoomStore() }) {
  const verifier = new TokenVerifier(apiKey, apiSecret);

  async function issueToken(room, name, isHost) {
    // identity must be unique per participant; display name can repeat
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'guest';
    const identity = `${slug}-${randomBytes(3).toString('hex')}`;
    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: '6h',
      // Set by the server only: participants can't change their own metadata.
      metadata: JSON.stringify({ host: isHost }),
    });
    at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    return { token: await at.toJwt(), identity, room, host: isHost };
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4kb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/config', (_req, res) => res.json({ livekitUrl: publicUrl || null }));

  app.get('/api/new-room', (_req, res) => {
    const room = newRoomCode();
    res.json({ room, hostKey: hostKeyFor(apiSecret, room) });
  });

  app.post('/api/token', async (req, res) => {
    const room = String(req.body?.room || '').trim().toLowerCase();
    const name = cleanName(req.body?.name);
    const hostKey = req.body?.hostKey;

    if (!ROOM_RE.test(room)) {
      return res.status(400).json({ error: 'Meeting code must be 3–64 letters, numbers or dashes.' });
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
      res.json(await issueToken(room, name, isHost));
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
      res.json({ status: 'admitted', ...(await issueToken(r.room, r.name, false)) });
    } catch (err) {
      console.error('token error', err);
      res.status(500).json({ error: 'Could not create a meeting token.' });
    }
  });

  app.delete('/api/lobby/:id', (req, res) => res.json({ ok: store.cancel(String(req.params.id)) }));

  // Verifies the caller's LiveKit token. hostOnly also requires the server-set host flag.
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
    if (hostOnly && !parseMetadata(claims.metadata).host) {
      return res.status(403).json({ error: 'Only the host can do that.' });
    }
    req.hostCtx = { room, identity: claims.sub };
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

  // ---- host API ----
  const host = express.Router();
  host.use(authenticate(true));

  host.post('/lower-hand', async (req, res) => {
    const { identity } = req.body || {};
    if (typeof identity !== 'string' || !identity) return res.status(400).json({ error: 'identity is required.' });
    if (needService(res)) return;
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
    try {
      await roomService.mutePublishedTrack(req.hostCtx.room, identity, trackSid, true);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'mute them');
    }
  });

  host.post('/mute-all', async (req, res) => {
    if (needService(res)) return;
    try {
      const people = await roomService.listParticipants(req.hostCtx.room);
      const jobs = [];
      for (const p of people) {
        if (p.identity === req.hostCtx.identity) continue;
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
    try {
      await roomService.removeParticipant(req.hostCtx.room, identity);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, 'remove them');
    }
  });

  app.use('/api/me', me);
  app.use('/api/host', host);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // Serve the built web client if present.
  if (webDist && existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  } else {
    app.get('/', (_req, res) =>
      res.type('text').send('OpenHuddle API is running. Build the web client (npm run build) or use the Vite dev server on :5173.'),
    );
  }

  return app;
}
