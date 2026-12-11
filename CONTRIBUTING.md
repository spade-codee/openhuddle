# Contributing to OpenHuddle

Thanks for helping build open video meetings! This guide gets you from clone to pull request.

## Set up

```bash
brew install node livekit          # Node 20+, LiveKit server
git clone https://github.com/spade-codee/openhuddle && cd openhuddle
cp .env.example .env
npm install
```

Run `livekit-server --dev --bind 0.0.0.0`, `npm run dev:server` and `npm run dev:web`, then open http://localhost:5173.

## Where things live

| Folder | What | Tests |
|---|---|---|
| `server/` | Express API: tokens, host controls, waiting room, scheduling, recordings | `npm test -w server` (node:test) |
| `web/` | React + Vite UI built on LiveKit components | `npm test -w web` (vitest) |
| `desktop/` | Electron shell: deep links, screen picker | `npm test -w desktop` (node:test) |
| `deploy/` | Docker Compose, LiveKit, Caddy, Egress config | |

## Making a change

1. **Open an issue first** for anything bigger than a small fix, so we can agree on the approach.
2. Create a branch: `feat/…`, `fix/…` or `docs/…`.
3. **Add tests.** Anything the server enforces (permissions, validation) needs a test in `server/test/`. Server tests use a fake LiveKit, so no media server is needed.
4. Check everything passes: `npm test --workspaces && npm run build`, and `npx playwright install chromium && npm run e2e` for UI changes.
5. Open a pull request using the template, and describe **how you tested** it. If a change needs a live call to verify, say so.

## Translating

UI text lives in `web/src/locales/<language>.json` ([i18next](https://www.i18next.com/) format). English (`en.json`) is the source.

- **Fix a translation:** edit the value in that language's file. Keep `{{placeholders}}` and `<code>` tags exactly as they are.
- **Add a language:** copy `en.json` to `<code>.json` (e.g. `yo.json` for Yoruba), translate the values, and add the language to `LANGUAGES` in `web/src/i18n.ts`.
- **Plurals:** keys ending in `_one`, `_other` (and `_few`, `_many`… where your language needs them) are plural forms. The test suite tells you which forms your language needs.
- **Adding UI text in code:** use `const { t } = useTranslation()` and `t('section.key')`, add the English string to `en.json`, and add it to the other languages too (English is fine as a placeholder; mark it in your PR).

`npm test -w web` checks that every language has every string, the same placeholders, the right plural forms, and that every key used in the code exists.

The French, Spanish, Portuguese and German translations were drafted with AI help and need review by native speakers. Corrections are very welcome.

## Principles

- **The server is the source of truth for permissions.** Never trust the client to say who is a host.
- **Privacy by default.** Don't add analytics, tracking or stored chat. Recording must always be visible to everyone in the meeting.
- **Accessible UI.** Use buttons for actions, label icon-only controls, keep keyboard support, and respect `prefers-reduced-motion`.
- **Small, readable code** with comments that explain *why*.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(web): …`, `fix(server): …`, `docs: …`, `ci: …`.
