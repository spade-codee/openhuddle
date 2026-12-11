# OpenHuddle

An open-source, self-hosted video meeting app — a Zoom alternative you own.
Web app + desktop app (macOS, Windows, Linux), powered by the open-source **LiveKit** SFU so calls scale like Zoom's (each person uploads once; the server forwards video to everyone).

**Features**
- Start a meeting in one click, share the link (`https://your-server/abc-defg-hij`)
- Join with just a name — no accounts
- Pre-join screen: camera preview, mic level meter, camera/mic pickers
- Gallery grid that resizes to fit everyone, active-speaker highlight, muted-mic badges
- Mute / camera toggles (⌘/Ctrl+D, ⌘/Ctrl+E), raise hand (Alt+Y), speaker / mic / camera switching mid-call
- Screen sharing (with tab/system audio where the browser allows) — spotlight layout with a camera strip
- In-call chat with unread badge (messages live only for the call; nothing is stored)
- Host controls: whoever starts the meeting is host — mute someone, mute all, remove people, lock the meeting
- People panel with mic status and host badge
- Co-hosts: the host can share host powers; co-hosts can't mute, remove or demote the host
- Gallery or speaker view, pin anyone to the main view (double-click or 📌), paged gallery for big meetings
- Cloud recording (host): one click records the whole meeting to MP4; everyone sees a REC badge and is told when it starts; host downloads from the People panel
- Background blur and virtual backgrounds (4 built-in; add your own in `web/public/backgrounds/`). Runs on your device; the model downloads from a CDN the first time you use it
- Schedule meetings for later: calendar invite (.ics, Google, Outlook), copyable invitation, optional passcode/waiting room set in advance, upcoming list on the home screen
- Meeting security: waiting room (host admits/denies, admit all), passcodes (invite links carry `?pwd=`), lock
- Raise hand (Alt+Y) with a hand queue in order raised; host can lower one or all hands
- Emoji reactions (👍 👏 😂 😮 ❤️ 🎉) that float up over the call, plus pop-up notices for hands and joins
- Reconnect banner, rejoin screen
- Desktop app with server picker and locked-down camera/mic permissions

```
openhuddle/
├── server/    Node token API + serves the web app        (port 3000)
├── web/       React + Vite meeting UI                     (dev port 5173)
├── desktop/   Electron app that opens your server
└── deploy/    Production: LiveKit + app + Caddy (HTTPS) via Docker Compose
```

---

## Step 1 — Install the tools (once, on your Mac)

```bash
# Node.js 20+ (check with: node -v)
brew install node

# LiveKit media server (open source, Apache 2.0)
brew install livekit
```

## Step 2 — Install the project

```bash
cd openhuddle
cp .env.example .env
npm install
```

## Step 3 — Run it locally (3 terminals)

```bash
# Terminal 1: media server (dev mode uses key "devkey" / secret "secret")
livekit-server --dev --bind 0.0.0.0

# Terminal 2: app server (token API + host controls)
npm run dev:server

# Terminal 3: web UI with hot reload
npm run dev:web
```

Open **http://localhost:5173**, click **New meeting**, then open the same link in a second browser tab (or a different browser) to see two people in the call.

**Test with your phone or another laptop on the same Wi-Fi:** find your Mac's IP (`ipconfig getifaddr en0`), then open `http://<that-ip>:5173`. Note: browsers only allow camera access on `localhost` or `https://`, so for other devices use the production setup (Step 6) or a tunnel.

## Step 4 — Run the desktop app

```bash
npm run build          # builds the web UI so the server (port 3000) can serve it
npm start              # app server on http://localhost:3000   (keep LiveKit running too)
npm run desktop        # opens the OpenHuddle desktop window
```

The desktop app opens `http://localhost:3000` by default. Change it anytime with **File → Change Server…** (e.g. to `meet.yourdomain.com`).

Desktop extras:
- **Meeting links open in the app:** `openhuddle://join/<code>?server=<your server>&pwd=<passcode>`. The pre-join page in a browser shows **Open in the desktop app**. If a link points to a different server, the app asks before switching.
- **Screen picker** with thumbnails for whole screens or single windows (macOS 15+ uses Apple's own picker). On Windows you can also share computer sound.
- Camera, mic and screen access are only granted to your configured server.

## Step 5 — Build installable desktop apps

```bash
npm run desktop:dist -- --mac      # → desktop/dist/OpenHuddle-0.1.0-arm64.dmg
npm run desktop:dist -- --win      # → desktop/dist/OpenHuddle Setup 0.1.0.exe
npm run desktop:dist -- --linux    # → desktop/dist/OpenHuddle-0.1.0.AppImage
```

macOS builds are unsigned until you add an Apple Developer ID (set `CSC_LINK`/`CSC_KEY_PASSWORD` and `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for notarization). Unsigned: right-click the app → **Open** the first time.

## Step 6 — Put it on the internet (production)

You need a Linux VPS (2 vCPU / 4 GB is plenty to start; Hetzner, DigitalOcean, etc.) and a domain.

1. **DNS:** create two A records pointing at the server's IP:
   `meet.yourdomain.com` and `livekit.yourdomain.com`
2. **Firewall:** open TCP `80, 443, 7881` and UDP `50000–60000`.
3. **On the server:**
   ```bash
   git clone <your repo> openhuddle && cd openhuddle   # or upload this folder
   cp .env.example .env
   ```
   Edit `.env`:
   ```bash
   LIVEKIT_API_KEY=APIxxxxxxxx                    # any string
   LIVEKIT_API_SECRET=$(openssl rand -base64 32)  # paste a long random secret
   APP_DOMAIN=meet.yourdomain.com
   LIVEKIT_DOMAIN=livekit.yourdomain.com
   ```
4. **Start everything:**
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
   ```
5. Open `https://meet.yourdomain.com`. Caddy fetches HTTPS certificates automatically.
6. Point the desktop app at it: **File → Change Server… → meet.yourdomain.com**.

**Optional: cloud recording.** Recording uses LiveKit Egress, which runs a headless browser per recording (allow about 2 CPU and 2 GB RAM extra while a meeting records).
```bash
# in .env
RECORDINGS_DIR=/recordings
# then
docker compose -f deploy/docker-compose.yml --env-file .env --profile recording up -d --build
```
MP4s land in `deploy/recordings/` on the server. Hosts download them from **People → Recordings** in the meeting, via 15-minute signed links.

Logs: `docker compose -f deploy/docker-compose.yml logs -f`

## Tests

```bash
npm test -w server     # token, host-control, waiting-room API tests (no LiveKit needed)
npm test -w desktop    # deep-link / server-address parsing
npm test -w web        # calendar invite (.ics / Google / Outlook) builders
```

## How it works

```
Browser / Desktop app ──HTTPS──► app server  (/api/token signs a LiveKit JWT for room + name)
        │
        └──WebRTC (UDP)──► LiveKit SFU ──► forwards each person's video/audio to the others
```
- Simulcast + adaptive streaming: each viewer only receives the resolution its tile needs.
- **Who is host?** "New meeting" returns a host key (an HMAC of the room code, signed with your API secret) that's saved in that browser. Joining with it puts `{"host": true}` in your LiveKit token metadata, which participants can't change. Host actions go through the app server, which checks that token before calling LiveKit.
- **Waiting room & passcode** state lives in memory on the app server (one server is plenty for most teams). Each waiting guest holds a random ticket and polls it; the host's admit turns that ticket into a one-time token.
- The server never stores meetings; rooms are created when the first person joins and disappear 5 min after the last one leaves.

## Troubleshooting

| Problem | Fix |
|---|---|
| Host buttons say "Host controls need LIVEKIT_API_URL" or fail | The app server can't reach LiveKit's API. Locally it uses `http://127.0.0.1:7880`; set `LIVEKIT_API_URL` if LiveKit runs elsewhere. |
| "Couldn't connect to the media server" | LiveKit isn't running, or `LIVEKIT_PUBLIC_URL` is wrong. Locally, run `livekit-server --dev --bind 0.0.0.0`. |
| Connected but no video between people on different networks | UDP 50000–60000 / TCP 7881 blocked by the firewall. |
| Camera works on localhost but not on another device | Browsers require HTTPS outside localhost — use the production setup. |
| Screen share fails in the desktop app (macOS) | System Settings → Privacy & Security → Screen & System Audio Recording → enable OpenHuddle, then restart the app. |
| Desktop app camera prompt never appears (macOS) | System Settings → Privacy & Security → Camera/Microphone → enable OpenHuddle. |

## Roadmap (next steps)

1. Breakout rooms
2. Accounts (sync scheduled meetings across devices), email invites
3. Upload-your-own backgrounds, noise suppression, recording to S3
4. Mobile apps (React Native, LiveKit SDK)

## License

MIT. LiveKit is Apache 2.0.
