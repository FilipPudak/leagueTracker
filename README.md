# SWU League Voting

A **Star Wars: Unlimited** league app for weekly voting and leaderboards, built as a static
front end on GitHub Pages backed by a Cloudflare Worker + D1 database backend.

## What it is

- Players link once on each device by entering an email and picking their player profile; the
  backend mints a per-device token. They then submit a weekly vote (a favorite leader and
  favorite opponent) through a mobile-styled web app.
- A Cloudflare Worker backend tracks votes, compiles leaderboards, advances weeks, and
  calculates end-of-season awards. Data is stored in a D1 (SQLite) database.
- Player data is synced from the Melee.gg API on a weekly cron trigger (dual-cron for DST handling).
- Gamification features: raffle tickets (1 per vote), streak tracking, and voting milestones on
  the Vote tab, with a synced season selector. Next to player names, in order: 🏆 (Champion),
  gold ★ (Ruler), silver ★ (Best of the Rest winner), 🏅 (any closed-season award win).
- 4 tabs: Vote | Standings | Awards | My Stats (season results on My Stats, private to the player).

## Architecture

| Folder | Role |
|--------|------|
| `backend/src/` | **Cloudflare Worker** backend. Modular ES modules handling API requests, vote validation, and weekly Melee.gg-sync lifecycle triggers. Data stored in D1. |
| `docs/app/` | **Static client** (plain HTML/CSS/JS) served from GitHub Pages. Calls the Worker URL directly with `fetch`. |

The backend is protected by **per-device session tokens** (see `docs/SECURITY.md`).

## Quickstart

1. Deploy the Worker and verify the `API_URL` in `docs/app/app.js` points to it — see
   `docs/DEPLOYMENT.md`.
2. Publish `docs/` on GitHub Pages and point players at the `/app/` sub-path.
3. Configure the D1 `settings` table — see `docs/DATABASE.md`.

## Local development

The app's `API_URL` auto-detects `localhost` and points to a local Worker dev server:

1. **Backend:** `cd backend && npx wrangler dev` — starts on `http://localhost:8787`.
2. **Frontend:** `python3 -m http.server 8080 --directory docs/app` (or any static server).
3. **Open:** `http://localhost:8080` — the app talks to your local Worker.

No code changes needed — the `API_URL` toggle is built in.

## Docs

- [Domain language & invariants](CONTEXT.md) — ubiquitous language: people, time model, awards, voting rules.
- [Architecture](docs/ARCHITECTURE.md) — system components, ER diagram, season lifecycle.
- [API reference](docs/API.md) — Worker actions, auth levels, request/response envelopes.
- [Deployment & configuration](docs/DEPLOYMENT.md) — Worker deploy, GitHub Pages, D1 config.
- [Database (D1 schema)](docs/DATABASE.md) — tables, columns, and award computation.
- [Melee.gg API notes](docs/MELEE.md) — external API quirks, pagination, field names.
- [Security model](docs/SECURITY.md) — how voting integrity is enforced.
- [Load reliability](docs/PERFORMANCE.md) — retry logic, lazy-loaded awards.
- [Triggers & lifecycle](docs/TRIGGERS.md) — weekly automation schedule and lifecycle functions.
- [Contributing](CONTRIBUTING.md) — commands, conventions, versioning, release flow.

## Lint

```sh
npm run lint        # eslint + stylelint + html-validate (from repo root)
npm run lint:fix    # auto-fix what's fixable
```

## Tests

The Cloudflare Worker backend has a comprehensive test suite using `node:test` and an
in-memory D1 mock — zero external dependencies:

```sh
cd backend && node --test "test/**/*.test.js"
```

| Category | Files | Tests |
|----------|-------|-------|
| Library (`test/lib` — awardMedals, awards, auth, badges, careerStats, nights, deckStats, leagueSync, melee, participation, playerSeason, seasonTable, tables, voteAudit …) | 18 | 397 |
| Handlers (`test/handlers` — getAppData, vote actions, accounts, standings, awards, my-season, career, profile, season parity, bootstrap, season, admin, backfill) | 17 | 332 |
| Database (`test/db` — queries, schema) | 4 | 83 |
| Triggers (`test/triggers` — syncFromMelee, backfillFromMelee) | 2 | 80 |
| Router & rate limiter | 3 | 52 |
| Frontend (`test/frontend` — app-core, responsive redesign, vote state, milestones, CSP, finals card) | 16 | 292 |
| Privacy guard | 1 | 3 |
| Test helpers (mock-db behavior) | 1 | 10 |
| **Total** | **62** | **1249** |

Test infrastructure: `backend/test/helpers/mock-db.js` (D1 mock), `mock-fetch.js`,
`mock-crypto.js`, `fixtures.js`, `test-utils.js`, `read-source.js` (EOL-normalized source reader).
