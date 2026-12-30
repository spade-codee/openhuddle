# Changelog

All notable changes to this project are documented here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.3] - 2026-12-30

### Security
- Joining and scheduling accept meeting codes only. Breakout rooms can be entered only from inside the meeting.

### Added
- More real-call tests: raised hands, reactions, spotlight, mute all, ask to unmute, polls, whiteboard drawing, the waiting room and screen sharing now run between two browsers on a real LiveKit server.

## [0.1.2] - 2026-12-21

### Fixed
- **Chat, file sharing, reactions and live captions failed for the whole call** ("Message not sent"). Captions sent a message before the meeting had finished connecting; the LiveKit client remembers that failure and refused every later message. Nothing is sent now until the connection is up.
- Files sent without a message never reached anyone else. They now arrive and show as just the file.

### Added
- Automated tests of real calls: two browsers join the same meeting through a real LiveKit server and check video and audio both ways, chat, file sharing, leaving, and an end-to-end encrypted call

## [0.1.1] - 2026-12-16

### Added
- The desktop app's own windows, dialogs and menu (server setup, screen picker, update checks, server switching) follow the system language: English, French, Spanish, Portuguese or German.
- Meeting invitations (copied text and calendar files) are written in your language.
- Automated accessibility tests (axe, WCAG 2.1 AA) for home, scheduling, pre-join, passcode, waiting room, encryption-key prompt and error screens

### Security
- Patched dependency advisories in the whiteboard (lodash-es 4.18.1, nanoid 3.3.20 / 5.1.16) and desktop auto-updater (semver 7.8.6); high-severity advisories 10 → 1 (build-time only)

### Fixed
- Accessibility: Escape closes the settings, reactions, More and leave popups and returns focus to their button; the command palette and shortcut sheet keep Tab inside and give focus back when closed; clear focus rings on every control and text field; fewer animations with reduced motion
- macOS: builds for Intel Macs as well as Apple Silicon, and a `.zip` alongside the `.dmg` so the desktop app can update itself on macOS

### Changed
- livekit-client 2.26.3, Vite 8.4.2

## [0.1.0] - 2026-12-12

First release.

### Added
- Command palette (⌘/Ctrl+K) for every meeting action, a keyboard shortcut sheet (?), and a picture-in-picture mini window (Document PiP, with video PiP fallback)
- End-to-end encryption (LiveKit E2EE): tick it on Home or when scheduling; the key lives only in the invite link's #fragment; audio, video, chat and captions are encrypted; people without the key are asked for the full link; recording is disabled; desktop deep links carry the key
- Host tools: spotlight someone for everyone (their screen share if they're sharing), ask someone to unmute (they decide), talk-time stats per person
- AI meeting notes from the live captions using your own OpenAI-compatible model (Ollama, LM Studio, vLLM or hosted); optional Ollama service in Docker Compose (`--profile ai`)
- Chat: private messages (from the recipient picker or the People panel), file and image sharing (drag and drop, paste, up to 25 MB, sent through the call and never stored), clickable links
- One-click meetings, pre-join check, gallery grid, mute and camera controls (`main`)
- CI: build, unit tests and API smoke test on every PR (#1)
- Screen sharing and in-call chat (#2)
- Host controls: mute, mute all, remove, lock, People panel (#3)
- Raise hand, emoji reactions, in-call notices (#4)
- Waiting room and meeting passcodes (#5)
- Speaker view, pinning, paged gallery, background blur (#6)
- Desktop: `openhuddle://` links and a screen/window picker (#7)
- Cloud recording with LiveKit Egress and signed downloads (#8)
- Co-hosts (#9)
- Virtual backgrounds (#10)
- Scheduled meetings with .ics, Google and Outlook invites (#11)
- Repository docs, screenshots and community files (#12)
- Breakout rooms (#13)
- Background noise removal with RNNoise (closes #16)
- Polls with live results (closes #20)
- Shared whiteboard with Excalidraw (closes #17)
- Enhanced noise removal with DeepFilterNet3 via longpipe (thanks @sb2702, #16)
- Live captions and downloadable transcripts with on-device Whisper (closes #15)
- Interface translations (French, Spanish, Portuguese, German) with a language picker (#19)
- Installable web app (PWA): icons, offline start, app shortcuts, phone-sized control bar with a More menu
- End meeting for all (host), rename yourself, weak-connection indicator on tiles
- Server hardening: per-IP rate limits on public endpoints, security headers, trusted-proxy setting
- Playwright end-to-end tests, release pipeline (desktop installers + GHCR image), desktop auto-update (#14)

[Unreleased]: https://github.com/spade-codee/openhuddle/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/spade-codee/openhuddle/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/spade-codee/openhuddle/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/spade-codee/openhuddle/releases/tag/v0.1.0
