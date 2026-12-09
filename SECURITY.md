# Security Policy

OpenHuddle carries people's audio, video and screens, so we take security reports seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Report it privately through
[GitHub's private vulnerability reporting](https://github.com/spade-codee/openhuddle/security/advisories/new).

Include:
- what an attacker could do, and what access they need (guest, host, network position)
- steps to reproduce, or a proof of concept
- the version or commit you tested

We aim to acknowledge reports within **3 working days** and to agree a fix and disclosure date with you.

## Scope

In scope: the app server (`server/`), the web client (`web/`), the desktop app (`desktop/`) and the deployment files (`deploy/`).

Especially interesting:
- bypassing host-only actions, the waiting room, the passcode or the lock
- reading or downloading another meeting's recordings
- deep-link or IPC abuse in the desktop app
- getting at another participant's media without joining visibly

Out of scope: vulnerabilities in LiveKit itself (report those to [LiveKit](https://github.com/livekit/livekit/security)), and denial of service from raw traffic volume.

## Hardening checklist for operators

- Set a long random `LIVEKIT_API_SECRET`. The server refuses to start in production with the default.
- Keep the LiveKit API port (7880) behind Caddy/TLS and don't expose Redis.
- Turn on the waiting room or a passcode for sensitive meetings.
