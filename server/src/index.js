// Starts the OpenHuddle app server. All routes live in app.js.
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EgressClient, RoomServiceClient } from 'livekit-server-sdk';
import { DEFAULT_LIMITS, createApp } from './app.js';
import { createNotesClient } from './notes.js';
import { RoomStore } from './rooms.js';

const PORT = Number(process.env.PORT || 3000);
const apiKey = process.env.LIVEKIT_API_KEY || 'devkey';
const apiSecret = process.env.LIVEKIT_API_SECRET || 'secret';
// URL the *browser* uses to reach LiveKit (ws:// locally, wss:// in production).
// If unset, the client derives ws://<same host>:7880 from the page it was loaded from.
const publicUrl = process.env.LIVEKIT_PUBLIC_URL || '';
// URL *this server* uses to call LiveKit's API for host controls.
const apiUrl = process.env.LIVEKIT_API_URL || 'http://127.0.0.1:7880';
// Recording (optional): needs the LiveKit Egress service. RECORDINGS_DIR is where its files land.
const recordingsDir = process.env.RECORDINGS_DIR || '';
const egressOutDir = process.env.EGRESS_OUT_DIR || '/out';

if (apiSecret === 'secret' && process.env.NODE_ENV === 'production') {
  console.error('Refusing to start: set LIVEKIT_API_KEY and LIVEKIT_API_SECRET for production.');
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));

// Optional persistence so scheduled meetings' passcodes / waiting rooms survive restarts.
const dataDir = process.env.DATA_DIR || '';
const store = new RoomStore();
if (dataDir) {
  const file = path.join(dataDir, 'rooms.json');
  try {
    store.restore(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    /* first run */
  }
  let timer = null;
  store.onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify(store.snapshot()));
        renameSync(`${file}.tmp`, file); // atomic replace
      } catch (err) {
        console.error('could not save room settings', err.message);
      }
    }, 500);
  };
}
// AI meeting notes (optional): any OpenAI-compatible chat API, e.g. Ollama at http://localhost:11434/v1
const aiBaseUrl = process.env.AI_BASE_URL || '';
const notesClient = aiBaseUrl
  ? createNotesClient({ baseUrl: aiBaseUrl, model: process.env.AI_MODEL || 'llama3.1:8b', apiKey: process.env.AI_API_KEY || '' })
  : undefined;

const app = createApp({
  apiKey,
  apiSecret,
  publicUrl,
  roomService: new RoomServiceClient(apiUrl, apiKey, apiSecret),
  webDist: path.resolve(here, '../../web/dist'),
  store,
  egress: recordingsDir ? new EgressClient(apiUrl, apiKey, apiSecret) : undefined,
  recordingsDir: recordingsDir || undefined,
  egressOutDir,
  // RATE_LIMIT=off disables the per-IP limits (e.g. behind your own gateway).
  limits: process.env.RATE_LIMIT === 'off' ? {} : DEFAULT_LIMITS,
  trustProxy: process.env.TRUST_PROXY || undefined,
  frameAncestors: process.env.FRAME_ANCESTORS || undefined,
  notesClient,
});

app.listen(PORT, () => {
  console.log(`OpenHuddle server on http://localhost:${PORT}`);
  console.log(`LiveKit public URL: ${publicUrl || '(auto: ws://<page host>:7880)'}  ·  API: ${apiUrl}`);
  console.log(`Saved settings: ${dataDir ? path.join(dataDir, 'rooms.json') : 'memory only (set DATA_DIR to keep scheduled meetings across restarts)'}`);
  console.log(`AI notes: ${notesClient ? `on (${notesClient.model} at ${aiBaseUrl})` : 'off (set AI_BASE_URL to enable)'}`);
  console.log(`Recording: ${recordingsDir ? `on (files in ${recordingsDir})` : 'off (set RECORDINGS_DIR to enable)'}`);
});
