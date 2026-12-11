// OpenHuddle app server (Express app factory — index.js starts it, tests import it).
//
// Public API
//   GET  /api/health
//   GET  /api/config            -> which LiveKit URL the client should connect to
//   GET  /api/new-room          -> fresh meeting code + host key for whoever started it
//   POST /api/token             -> LiveKit token for { room, name, hostKey? }
//
// Participant API (Authorization: Bearer <your LiveKit token>)
//   POST /api/me/hand           -> { raised }              raise / lower your hand
//
// Host API (Authorization: Bearer <the host's LiveKit token>)
//   GET  /api/host/status       -> { locked }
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

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz'; // no i/l/o, easy to read aloud
const LOCK_TTL_MS = 12 * 60 * 60 * 1000;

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
export function createApp({ apiKey, apiSecret, publicUrl = '', roomService, webDist }) {
  const verifier = new TokenVerifier(apiKey, apiSecret);
  const locks = new Map(); // room -> expiry timestamp

  const isLocked = (room) => {
    const until = locks.get(room);
    if (!until) return false;
    if (until < Date.now()) {
      locks.delete(room);
      return false;
    }
    return true;
  };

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
    if (!isHost && isLocked(room)) {
      return res.status(403).json({ error: 'This meeting is locked by the host. Ask them to unlock it.' });
    }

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

    try {
      res.json({ token: await at.toJwt(), identity, room, host: isHost });
    } catch (err) {
      console.error('token error', err);
      res.status(500).json({ error: 'Could not create a meeting token.' });
    }
  });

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

  host.get('/status', (req, res) => res.json({ locked: isLocked(req.hostCtx.room) }));

  host.post('/lock', (req, res) => {
    const locked = req.body?.locked === true;
    if (locked) locks.set(req.hostCtx.room, Date.now() + LOCK_TTL_MS);
    else locks.delete(req.hostCtx.room);
    res.json({ locked });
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
