# Triggers & Lifecycle

The backend uses a Cloudflare Worker with dual-cron triggers for DST-safe weekly automation.

## Cron Schedule

```toml
[triggers]
crons = ["15 20,21,22 * * WED", "0 7 * * THU", "15 */2 * * *"]
```

Three Wednesday fires (20:15, 21:15 and 22:15 UTC) — exactly two are time-gate-eligible per night, landing at 22:15 and 23:15 Stockholm in either DST state; the third always falls outside the gate. A Thursday 07:00 UTC fire retries data and opens voting if Wednesday's results weren't published in time.

**Liveness probe:** `15 */2 * * *` (every 2 hours) writes the `LAST_PROBE_AT` heartbeat and does nothing else. It exists to detect silently-dead cron triggers: if `LAST_PROBE_AT` is fresh but `LAST_CRON_AT` is older than the last scheduled league-night fire, the weekly schedules — not the platform — are broken.

## `syncFromMelee`

**What it does:** The main weekly lifecycle function. Runs on every cron fire.

1. **Gate:** Checks `SEASON_STARTED` — skips if FALSE
2. **Sync:** Fetches tournaments from Melee.gg API, then hands round data
   (tournament inserts, standings, matches, attendance, optional vote audit,
   player reactivation) to the shared engine `lib/leagueSync.js` — see
   `syncSeasonData`. Rounds are fetched **only while the Melee tournament reports
   `Ended`** — a running or unknown-status night is never fetched, so mid-event
   torn snapshots cannot be written (fixes both incident classes: 2026-10-28 torn
   snapshot and 2026-11-04 night-9 freeze); admin `resync` (`force`) is the only
   bypass. The lifecycle below is unchanged and stays inline here.
3. **Attendance:** Rebuilt from regular standings
4. **Awards:** Recomputes the live podiums — Schemer, Ambassador, Ruler, Bounty Hunter, A New Hope.
   Champion is not recomputed mid-season; it materializes at close, or — the normal case when the
   championship is played one or more weeks after the regular season ends — by a post-close fire.
5. **Advance gate:** `shouldAdvance(isoNow, marker)` checks:
   - Stockholm local weekday is Wednesday (league night)
   - Stockholm local time ≥ 22:10
   - `LAST_ADVANCED` marker ≠ today's date (YYYY-MM-DD)
6. **First run of season:** Sets `VOTING_OPEN=TRUE`, sets `LAST_ADVANCED=today`
7. **Subsequent runs:** Advances `CURRENT_WEEK` to next week, sets `LAST_ADVANCED=today`
8. **Season close:** When next week > `seasons.length` → syncs the night's events, materializes the
   regular-season awards, sets `VOTING_OPEN=FALSE`, `SEASON_STARTED=FALSE`, `CURRENT_WEEK='Season Ended'`.
   Close fires on the **first eligible Wednesday after the last regular week's voting window opens** —
   normally during the off week(s) *before* the championship (typically 1 week off, possibly more),
   **not** on championship night. Never deferred (its night is never a regular night). If a cut is
   already present but still running, Galactic Champion is deferred (never the close)
9. **Paused:** If `SEASON_PAUSED=TRUE` → syncs data only, skips advance/open/close
10. **Post-close fires:** Still sync data every Wed/Thu — this is what lands the championship cut
    whenever it is finally played (1+ weeks after close is the normal case) and fills the Galactic
    Champion award as soon as the bracket reports `Ended`

**Late data handling:** Data sync runs on every fire. If Melee publishes results after both fires, the next week's sync picks them up automatically.

## Admin Actions

All require `adminToken` matching `ADMIN_SECRET` env var.

| Action | What it does |
|--------|--------------|
| `triggerWeeklyCycle` | Runs sync immediately, bypasses time gate, honors LAST_ADVANCED marker |
| `pauseCurrentSeason` | Sets `SEASON_PAUSED=TRUE` — sync continues, no advance |
| `resumeCurrentSeason` | Sets `SEASON_PAUSED=FALSE` |
| `getSeasonRewards` | `seasonId` (required) — read-only finals-night extract: per-voter tickets, milestone, 80% compliance and best streak for that season only. Admin-only because individual participation metrics are private. |
| `startNewSeason` | `seasonId?`, `seasonLength?`/`topResults?` (11/7 defaults) — creates new season row with those values (explicit values also update an existing season row), sets `SEASON_STARTED=TRUE`, `CURRENT_WEEK='Week 1'`, `VOTING_OPEN=FALSE` |
| `materializePastAwards` | Computes awards for S1-S5 only; `dryRun` prints podiums first |
| `backfillFromMelee` | `seasonId?`, `maxTournaments?` (default 5), `resync?`, `allowActiveSeason?` — re-fetches historical Melee data. Shared engine, no vote audit, no reactivation. Refuses an explicit active season (`ACTIVE_SEASON_ID` + `SEASON_STARTED`) unless `allowActiveSeason: true`; sweeps are never refused. With the flag, active-season attendance writes are capped at `CURRENT_WEEK`. Tallies are row/insert counts. |
| `addLeaders` | Adds leaders to the catalog |
| `setLeadersActive` | Activates or deactivates leaders |
| `removeLeaders` | Removes leaders from the catalog |

## Settings

| Key | Purpose | Set by |
|-----|---------|--------|
| `ACTIVE_SEASON_ID` | Current season number | `startNewSeason` |
| `CURRENT_WEEK` | `'Week N'` or `'Season Ended'` | `startNewSeason`, weekly advance |
| `VOTING_OPEN` | `'TRUE'`/`'FALSE'` | First fire opens, close sets FALSE |
| `SEASON_STARTED` | Gates the sync entirely | `startNewSeason`, close |
| `SEASON_PAUSED` | Sync yes, move no | `pauseCurrentSeason`/`resumeCurrentSeason` |
| `LAST_ADVANCED` | Date marker (YYYY-MM-DD) — prevents double-advance | Weekly advance |
| `LAST_CRON_AT` | ISO timestamp of last real cron fire (written before sync) | every cron fire |
| `LAST_PROBE_AT` | ISO timestamp of last liveness-probe fire | probe every 2h |
| `LAST_SYNC_REPORT` | JSON discovery report: `at`, `seasonId`, `matched`, `skipped` counts, `phaseCounts`, last 5 `examples` per reason | weekly sync after discovery — **not** a sync-success marker; not exposed to guests |
| `TIMEZONE` | Display only (`Europe/Stockholm`) | Manual |
| `WEEKLY_DEADLINE_DAY`/`_TIME` | Display only (`Wednesday`/`17:45`) | Manual |

## Manual Invocation

```bash
# Trigger sync immediately
curl -X POST YOUR_WORKER_URL \
  -H "Content-Type: application/json" \
  -d '{"action":"triggerWeeklyCycle","adminToken":"YOUR_SECRET"}'

# Start new season (11 nights / best 7 are the defaults; pass explicit values for a different config)
curl -X POST YOUR_WORKER_URL \
  -H "Content-Type: application/json" \
  -d '{"action":"startNewSeason","adminToken":"YOUR_SECRET","seasonId":"S8","seasonLength":11,"topResults":7}'

# Pause season
curl -X POST YOUR_WORKER_URL \
  -H "Content-Type: application/json" \
  -d '{"action":"pauseCurrentSeason","adminToken":"YOUR_SECRET"}'
```
