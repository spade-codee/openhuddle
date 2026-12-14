<p align="center">
  <img src="docs/assets/banner.svg" alt="OpenHuddle: video meetings that belong to you" width="100%">
</p>

<p align="center">
  <a href="https://github.com/spade-codee/openhuddle/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/spade-codee/openhuddle/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/spade-codee/openhuddle/actions/workflows/e2e.yml"><img alt="E2E" src="https://github.com/spade-codee/openhuddle/actions/workflows/e2e.yml/badge.svg"></a>
  <a href="https://github.com/spade-codee/openhuddle/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/spade-codee/openhuddle?style=flat&color=f5b83d"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-cf4517"></a>
  <img alt="Web + Desktop" src="https://img.shields.io/badge/platforms-web%20%C2%B7%20macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-3dd68c">
  <img alt="Powered by LiveKit" src="https://img.shields.io/badge/media-LiveKit%20SFU-f5b83d">
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-ff8a8d"></a>
</p>

<p align="center">
  <b>OpenHuddle</b> is an open-source Zoom alternative you run on your own server.<br>
  Start a meeting in one click, share the link, and keep every byte of video on infrastructure you control.<br>
  <b>End-to-end encryption</b>, <b>live captions</b> and <b>AI notes from your own model</b>, free, with no account.
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-deploy-to-production">Deploy</a> ·
  <a href="#-desktop-app">Desktop app</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-roadmap">Roadmap</a>
</p>

<p align="center">
  <img src="docs/screenshots/meeting-screen-share.png" alt="An OpenHuddle meeting: a shared roadmap slide, a strip of participants with one raised hand, floating emoji reactions, a REC badge and the in-call chat" width="100%">
</p>

---

<a id="download"></a>

## ⬇️ Download

| | |
|---|---|
| 🌐 **Server** (web app + API) | `docker pull ghcr.io/spade-codee/openhuddle:latest`, then follow [Deploy to production](#-deploy-to-production) |
| 🍎 **macOS** (Apple Silicon and Intel) | `.dmg` from the [latest release](https://github.com/spade-codee/openhuddle/releases/latest) |
| 🪟 **Windows** | `OpenHuddle-Setup-….exe` from the [latest release](https://github.com/spade-codee/openhuddle/releases/latest) |
| 🐧 **Linux** | `.AppImage` or `.deb` from the [latest release](https://github.com/spade-codee/openhuddle/releases/latest) |
| 📱 **Phones** | Open your server in Chrome or Safari and choose **Install app** / **Add to Home Screen** |

The desktop apps update themselves. Early builds aren't code-signed yet: on macOS right-click → **Open**; on Windows choose **More info → Run anyway**.

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 🎥 Meetings
- **One-click meetings** with easy-to-read links (`/abc-defg-hij`), **no accounts**
- **Pre-join check**: camera preview, mic level meter, device pickers
- **Gallery or speaker view**, **pin** anyone, paged gallery for big calls
- **Screen sharing** with a spotlight layout (tab or system audio where supported)
- **In-call chat** with private messages, file and image sharing (drag, drop or paste) and clickable links. Messages and files go through the call and are never stored
- **Raise hand** (Alt+Y) with a queue in the order hands went up
- **Polls** with live results, anonymous or named
- **Shared whiteboard** (Excalidraw) that everyone can draw on, with late joiners seeing the full board; hosts can limit drawing, clear it, or save a PNG
- **Emoji reactions** 👍 👏 😂 😮 ❤️ 🎉 that float over the call
- **Background blur and virtual backgrounds**, processed on your device
- **Background noise removal** on your device: *Standard* (RNNoise, self-hosted) or *Enhanced* ([DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet) via [longpipe](https://github.com/sb2702/longpipe)) for keyboards, fans and chatter
- **Live captions and transcripts**: each person's speech is turned into text by [Whisper](https://github.com/openai/whisper) on their own device ([transformers.js](https://github.com/huggingface/transformers.js), WebGPU or WebAssembly), so no audio goes to a cloud service. Download the transcript as a text file
- **End-to-end encryption, one tick away**: audio, video, chat and captions are encrypted on each device with a key that lives only in the invite link's `#fragment`, which browsers never send to a server. Your own server can't see or hear the meeting
- **AI meeting notes with your own model**: summary, decisions, action items and open questions from the captions, written by *your* Ollama or any OpenAI-compatible model. Copy, download as Markdown, or post in chat. Nothing is stored
- **Speaks your language**: English, Français, Español, Português and Deutsch, picked from your browser and switchable anytime ([help translate](CONTRIBUTING.md#translating))
- **Command palette** (⌘/Ctrl+K): type to mute, share, caption, spotlight, react… · **?** shows every shortcut · ⌘/Ctrl+D mic · ⌘/Ctrl+E camera · Alt+Y hand
- **Picture-in-picture**: pop the call into a small always-on-top window with mic, camera and leave buttons while you work in other apps

</td>
<td width="50%" valign="top">

### 🛡️ Host & security
- **Host controls**: mute one or all, ask to unmute, spotlight someone for everyone, remove, lower hands, end for all, and talk-time stats
- **Co-hosts** who share host powers (but can't touch the host)
- **Waiting room** with Admit, Deny and Admit all
- **Passcodes**. Invite links can carry them (`?pwd=`)
- **Lock meeting**, so no one new can join
- **Breakout rooms**: up to 20, auto or manual assignment, broadcast to all rooms, close with a countdown
- **Cloud recording** to MP4 with a visible **REC** badge for everyone and signed, expiring download links
- **Schedule for later** with **.ics / Google / Outlook** invites, and security applied before anyone arrives

</td>
</tr>
<tr>
<td valign="top">

### 🖥️ Desktop app (macOS · Windows · Linux)
- **`openhuddle://` links** open meetings straight in the app
- **Screen & window picker** with live thumbnails
- Camera, mic and screen access limited to *your* server

### 📱 On your phone
- **Install it like an app** (Android, iPhone, Chromebook, desktop Chrome/Edge): own icon, full screen, and shortcuts for *New meeting* and *Schedule*
- **Opens without a connection** and is quick to start, thanks to a small offline cache. Meetings themselves always go live to your server
- **Phone-sized controls**: the essentials stay in the bar, everything else is under *More*

</td>
<td valign="top">

### 🧰 Built for self-hosting
- **One `docker compose up`**: LiveKit + app + automatic HTTPS (Caddy)
- **Optional recording profile** (LiveKit Egress)
- Stateless by design. Small JSON file for scheduled meetings
- 40+ automated tests and CI on every pull request

</td>
</tr>
</table>

## 📸 Screenshots

<p align="center">
  <img src="docs/assets/captions-demo.gif" alt="Animation: live captions appear word by word as Ada and then Grace speak in a six-person meeting" width="80%">
  <br><sub>Live captions, generated on each speaker's own device</sub>
</p>

| | |
|---|---|
| <img src="docs/screenshots/meeting-host-controls.png" alt="Gallery view with the host's People panel: lock, waiting room, passcode, waiting queue, co-host badge"> | <img src="docs/screenshots/home.png" alt="Home screen with New meeting, Schedule, Join and an Upcoming meetings list"> |
| **Host controls**: waiting room queue, passcode, co-hosts | **Home**: new meeting, schedule, upcoming |
| <img src="docs/screenshots/pre-join.png" alt="Pre-join screen with name, mic and camera toggles and device pickers"> | <img src="docs/screenshots/schedule-invite.png" alt="Meeting scheduled card with invitation text and Google, Outlook and .ics calendar links"> |
| **Pre-join**: check your mic and camera first | **Schedule**: invitation + calendar links |
| <img src="docs/screenshots/waiting-room.png" alt="Waiting for the host to let you in"> | <img src="docs/screenshots/desktop-screen-picker.png" alt="Desktop app screen and window picker with thumbnails"> |
| **Waiting room**: guests join when admitted | **Desktop**: pick a screen or a single window |
| <img src="docs/screenshots/live-captions.png" alt="Gallery view with live caption lines from two speakers over the bottom of the stage and the CC button on"> | <img src="docs/screenshots/audio-captions-settings.png" alt="Settings with noise removal set to Enhanced (DeepFilterNet3), the Caption my voice for others switch and a Download transcript button"> |
| **Live captions**: on-device Whisper, nothing sent to the cloud | **Settings**: Enhanced noise removal, captions, transcript download |

<sub>In-call screenshots use sample participants; everything else is the running app.</sub>

## 🚀 Quick start

You need **Node.js 20+** and the **LiveKit server** (open source, Apache 2.0).

```bash
# macOS (Linux: see https://docs.livekit.io/home/self-hosting/local/)
brew install node livekit

git clone https://github.com/spade-codee/openhuddle && cd openhuddle
cp .env.example .env
npm install
```

Run three terminals:

```bash
livekit-server --dev --bind 0.0.0.0   # 1 · media server (dev keys: devkey / secret)
npm run dev:server                    # 2 · app server on :3000
npm run dev:web                       # 3 · web UI on :5173 with hot reload
```

Open **http://localhost:5173**, click **New meeting**, and open the same link in a second browser to see yourself twice.

> Browsers only allow cameras on `localhost` or `https://`. To test from a phone or another computer, use the production setup below or a tunnel.

## 🔒 End-to-end encryption

Tick **End-to-end encrypted** when starting or scheduling a meeting. OpenHuddle then:

- generates a random 256-bit key in your browser and puts it in the invite link's `#fragment` (`…/abc-defg-hij#key=…`). Browsers never send the fragment to any server.
- encrypts audio, video and data messages (chat, captions, reactions) on each device with [LiveKit E2EE](https://docs.livekit.io/home/client/tracks/encryption/) before they leave it. The media server only relays ciphertext.
- tells people who open the link without the key that they need the full link, and warns everyone if someone's media can't be decrypted.

What changes in an encrypted meeting:
- **Recording is off.** The recorder would be a server-side participant without the key.
- **AI notes** still work, but they send caption *text* to your server's model, outside the encryption. The notes panel says so.
- **Share the link carefully.** Anyone with the full link can join, so treat it like a password. The waiting room and passcode still apply on top.

## 🌍 Deploy to production

A small Linux VPS (2 vCPU / 4 GB) and a domain are enough for most teams.

1. **DNS**: point two A records at the server: `meet.example.com` and `livekit.example.com`
2. **Firewall**: open TCP `80, 443, 7881` and UDP `50000–60000`
3. **Configure** on the server:
   ```bash
   git clone https://github.com/spade-codee/openhuddle && cd openhuddle
   cp .env.example .env
   # set LIVEKIT_API_KEY, LIVEKIT_API_SECRET (openssl rand -base64 32), APP_DOMAIN, LIVEKIT_DOMAIN
   ```
4. **Start**:
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
   ```
   Prefer not to build? Every release also publishes a multi-arch image: `ghcr.io/spade-codee/openhuddle:latest`.
5. Open `https://meet.example.com`. Caddy fetches HTTPS certificates automatically.

**Optional: cloud recording** (LiveKit Egress; allow ~2 CPU / 2 GB extra while recording):
```bash
# .env → RECORDINGS_DIR=/recordings
docker compose -f deploy/docker-compose.yml --env-file .env --profile recording up -d --build
```
Recordings land in `deploy/recordings/`. Hosts download them from **People → Recordings**.

<details>
<summary><b>⚙️ Configuration reference</b></summary>

| Variable | Default | What it does |
|---|---|---|
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | `devkey` / `secret` | Shared with LiveKit. Signs tokens, host keys and download links. **Required in production.** |
| `LIVEKIT_PUBLIC_URL` | `ws://<page host>:7880` | LiveKit URL browsers connect to (`wss://livekit.example.com`) |
| `LIVEKIT_API_URL` | `http://127.0.0.1:7880` | LiveKit URL the app server calls for host controls |
| `DATA_DIR` | *(memory only)* | Where scheduled meetings' passcode/waiting-room settings are saved |
| `RECORDINGS_DIR` | *(recording off)* | Folder Egress writes MP4s to, as seen by the app server |
| `EGRESS_OUT_DIR` | `/out` | The same folder as seen by the Egress container |
| `PORT` | `3000` | App server port |
| `AI_BASE_URL` | *(off)* | Turns on **AI meeting notes**. Any OpenAI-compatible chat API: Ollama (`http://127.0.0.1:11434/v1`), LM Studio, vLLM, llama.cpp, or a hosted provider |
| `AI_MODEL` | `llama3.1:8b` | Model name to ask for |
| `AI_API_KEY` | *(none)* | Only needed for hosted providers |
| `RATE_LIMIT` | *(on)* | Per-IP limits on joining (30/min), creating rooms (20/min) and waiting-room polling (90/min). Set to `off` if your own gateway already limits |
| `TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Which proxies' `X-Forwarded-For` to trust for the client IP ([Express syntax](https://expressjs.com/en/guide/behind-proxies.html)). The default fits Docker + Caddy |
| `FRAME_ANCESTORS` | `'self'` | Who may embed OpenHuddle in an iframe (CSP `frame-ancestors`), e.g. `'self' https://intranet.example.com` |
| `VITE_LONGPIPE_WEIGHTS_URL` | *(longpipe CDN)* | Build-time. Where the *Enhanced* noise model files are served from. To self-host, copy `dfn.wasm`, `dfn_weights.pack` and `rnnoise.wasm` from `https://cdn.longpipe.dev/models/v/0.0.5/` into `web/public/longpipe/` and set this to `/longpipe/` |
| `VITE_CAPTIONS_MODEL` | `onnx-community/whisper-tiny.en` | Build-time. The Whisper model used for live captions, e.g. `onnx-community/whisper-base` for other languages |
| `VITE_CAPTIONS_MODEL_HOST` | *(Hugging Face)* | Build-time. Serve the caption model files from your own server instead of huggingface.co (same folder layout) |
| `APP_DOMAIN` / `LIVEKIT_DOMAIN` | | Used by Caddy in `deploy/` |

</details>

## 🖥️ Desktop app

**Download** the installer for macOS, Windows or Linux from [Releases](https://github.com/spade-codee/openhuddle/releases). Installed apps update themselves (**File → Check for Updates…**).

Or run it from source:

```bash
npm run build && npm start   # serve the built web app on :3000
npm run desktop              # open the desktop app
```

Change servers with **File → Change Server…**. Build installers:

```bash
npm run desktop:dist -- --mac     # .dmg
npm run desktop:dist -- --win     # .exe (NSIS)
npm run desktop:dist -- --linux   # .AppImage
```

macOS builds are unsigned until you add a Developer ID (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`). For an unsigned build, right-click → **Open** the first time.

## 🧠 How it works

```mermaid
flowchart LR
  subgraph You["People in the meeting"]
    B1["Browser"]
    D1["Desktop app"]
  end
  B1 & D1 -- "HTTPS: tokens, host actions,<br/>waiting room, schedule" --> APP["OpenHuddle server<br/>(Node · Express)"]
  B1 & D1 == "WebRTC media (UDP)" ==> LK["LiveKit SFU"]
  APP -- "RoomService / Egress API" --> LK
  LK -. "records (optional)" .-> EG["LiveKit Egress → MP4"]
  CADDY["Caddy (HTTPS)"] --- APP
  CADDY --- LK
```

- **SFU, not peer-to-peer.** Each person uploads once and LiveKit forwards to everyone, with simulcast and adaptive streams so each viewer only downloads the size their tile needs.
- **Who is host?** *New meeting* returns a host key (HMAC of the meeting code with your API secret), saved in that browser. Joining with it puts `{"host": true}` in your LiveKit token's metadata, which participants can't edit. Every host action goes through the app server, which verifies that token first.
- **Waiting room**: each waiting guest holds a random 128-bit ticket. When the host admits them, the ticket becomes a one-time token.
- **Nothing to leak.** No accounts, no chat history, no analytics. Rooms disappear when the last person leaves.

<details>
<summary><b>📁 Project layout</b></summary>

```
openhuddle/
├── server/     Node + Express: tokens, host API, waiting room, scheduling, recordings
├── web/        React + Vite meeting UI (LiveKit components)
├── desktop/    Electron app: deep links, screen picker, locked-down permissions
├── deploy/     Docker Compose: LiveKit, app, Caddy, Redis, optional Egress
└── docs/       Screenshots and brand assets
```
</details>

## ✅ Tests

```bash
npm run e2e             # browser end-to-end tests (Playwright) against the real server
npm test --workspaces   # all unit tests
npm test -w server      # tokens, host controls, co-hosts, waiting room, scheduling, recording (no LiveKit needed)
npm test -w web         # calendar invites (.ics / Google / Outlook)
npm test -w desktop     # deep-link and server-address parsing
```

CI runs the build, all unit tests, an API smoke test and the Playwright suite on every pull request. Tagging `v*` builds signed-ready desktop installers and a multi-arch Docker image (see `.github/workflows/release.yml`).

## 🛠️ Troubleshooting

| Problem | Fix |
|---|---|
| "Couldn't connect to the media server" | LiveKit isn't running, or `LIVEKIT_PUBLIC_URL` is wrong |
| Connected, but no video across networks | Open UDP 50000–60000 and TCP 7881 |
| Host buttons fail | The app server can't reach LiveKit's API: check `LIVEKIT_API_URL` |
| Camera works on localhost only | Browsers need HTTPS elsewhere: use the production setup |
| Desktop screen share fails (macOS) | System Settings → Privacy & Security → Screen & System Audio Recording → enable OpenHuddle, then restart it |

## 🗺️ Roadmap

- [x] Screen sharing, chat, reactions, raise hand
- [x] Host controls, co-hosts, waiting room, passcodes, lock
- [x] Speaker view, pinning, blur and virtual backgrounds
- [x] Cloud recording, scheduling with calendar invites
- [x] Desktop app with deep links and screen picker
- [x] Breakout rooms
- [x] Shared whiteboard, polls, noise removal
- [x] Live captions & transcripts
- [x] Translations (French, Spanish, Portuguese, German) and an installable mobile web app
- [ ] Accounts and email invites
- [ ] Native mobile apps (iOS / Android) with background audio and call notifications

Have an idea? [Open an issue](https://github.com/spade-codee/openhuddle/issues/new/choose).

## 🤝 Contributing

Contributions are very welcome. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** to get set up, and please follow our **[Code of Conduct](CODE_OF_CONDUCT.md)**. Found a security issue? See **[SECURITY.md](SECURITY.md)**.

## ⭐ Star history

If OpenHuddle is useful to you, a star helps other people find it.

<a href="https://star-history.com/#spade-codee/openhuddle&Date">
  <img src="https://api.star-history.com/svg?repos=spade-codee/openhuddle&type=Date" alt="Star history chart for spade-codee/openhuddle" width="600">
</a>

## 🙏 Built on

[LiveKit](https://github.com/livekit/livekit) (SFU, client SDKs, Egress) · [LiveKit Components](https://github.com/livekit/components-js) · [MediaPipe](https://github.com/google-ai-edge/mediapipe) (background segmentation, via `@livekit/track-processors`) · [Excalidraw](https://github.com/excalidraw/excalidraw) · [RNNoise](https://github.com/xiph/rnnoise) (via [web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor)) · [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) (via [longpipe](https://github.com/sb2702/longpipe)) · [React](https://react.dev) · [Vite](https://vite.dev) · [Electron](https://www.electronjs.org) · [Caddy](https://caddyserver.com) · [Playwright](https://playwright.dev)

## 📄 License

[MIT](LICENSE) © OpenHuddle contributors. LiveKit is licensed under Apache 2.0.
