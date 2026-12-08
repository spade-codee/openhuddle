// OpenHuddle app server.
// - POST /api/token   -> issues a LiveKit access token for a room + display name
// - GET  /api/config  -> tells the client which LiveKit URL to connect to
// - GET  /api/new-room -> returns a fresh meeting code
// - serves the built web client (web/dist) with SPA fallback
import express from 'express';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AccessToken } from 'livekit-server-sdk';

const PORT = Number(process.env.PORT || 3000);
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'devkey';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'secret';
// URL the *browser* uses to reach LiveKit (ws:// locally, wss:// in production).
// If unset, the client derives ws://<same host>:7880 from the page it was loaded from.
const LIVEKIT_PUBLIC_URL = process.env.LIVEKIT_PUBLIC_URL || '';

if (LIVEKIT_API_SECRET === 'secret' && process.env.NODE_ENV === 'production') {
  console.error('Refusing to start: set LIVEKIT_API_KEY and LIVEKIT_API_SECRET for production.');
  process.exit(1);
}

const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz'; // no i/l/o, easy to read aloud

function newRoomCode() {
  const part = (n) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part(3)}-${part(4)}-${part(3)}`;
}

function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  // strip control characters, collapse whitespace, cap length
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/config', (_req, res) => {
  res.json({ livekitUrl: LIVEKIT_PUBLIC_URL || null });
});

app.get('/api/new-room', (_req, res) => {
  res.json({ room: newRoomCode() });
});

app.post('/api/token', async (req, res) => {
  const room = String(req.body?.room || '').trim().toLowerCase();
  const name = cleanName(req.body?.name);

  if (!ROOM_RE.test(room)) {
    return res.status(400).json({ error: 'Meeting code must be 3–64 letters, numbers or dashes.' });
  }
  if (!name) {
    return res.status(400).json({ error: 'Please enter your name.' });
  }

  // identity must be unique per participant; display name can repeat
  const identity = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}-${randomBytes(3).toString('hex')}`;

  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name,
    ttl: '6h',
  });
  at.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  try {
    res.json({ token: await at.toJwt(), identity, room });
  } catch (err) {
    console.error('token error', err);
    res.status(500).json({ error: 'Could not create a meeting token.' });
  }
});

// Serve the built web client if present.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');
if (existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
} else {
  app.get('/', (_req, res) =>
    res.type('text').send('OpenHuddle API is running. Build the web client (npm run build) or use the Vite dev server on :5173.'),
  );
}

app.listen(PORT, () => {
  console.log(`OpenHuddle server on http://localhost:${PORT}`);
  console.log(`LiveKit public URL: ${LIVEKIT_PUBLIC_URL || '(auto: ws://<page host>:7880)'}`);
});
