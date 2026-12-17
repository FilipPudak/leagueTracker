# CONTEXT.md — Domain Language of the SWU League Tracker

Ubiquitous language for the Stockholm Star Wars Unlimited league app. Definitions only — no
implementation. Code, docs, and tests must use these terms exactly. When a decision below looks
surprising, the rationale section says why. Implementation shape, data relationships, and the
sync lifecycle are documented in [`ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## 1. Purpose & Authority

- The app is an **unofficial, member-run companion** to the Wednesday league. The community
  organizes on Discord; the venue is Dragon's Lair Stockholm.
- **Melee.gg is the sole source of truth** for everything that happened at the table: pairings,
  results, standings, attendance.
- `stockholm.sw-unlimited.com` (the league results site, run by the league organizer) is **not a
  source of truth**. Its final page ("week 12") wrongly folds championship-cut matches into the
  season tally. Its only role in this project: its published S6 week-11 table and embedded
  season config are captured **once, offline, as test fixtures** to reconcile the app's
  aggregation engine. Never scraped at runtime.
- Subjective facts exist only in the app: the **leader a player enjoyed playing** and the
  **favorite opponent** — the two weekly votes. Melee cannot know these.

## 2. People

| Term | Definition |
|---|---|
| **Player** | A roster entry with a permanent ID `P###`. IDs are never reused or merged away silently. |
| **Roster** | All player rows. Anyone seen in Melee data may be **auto-created** (`active=1`, `melee_name` set, display name = Melee `DisplayName`, falling back to the username — never the legal-looking `Name`). All roster players are shown in the link picker — a one-time opponent is still a player who deserves a link. |
| **Email claim** | Honor-based linking: player picks their name + enters an email; the email is permanently bound to that player on first claim. One email ↔ one player. Changing an email requires an admin. |
| **Device** | Browser/local-storage UUID. Sessions are per (player, device). |
| **Session** | Token minted at link. **90-day rolling TTL** from last activity. Unlink is **device-scoped**: other devices of the same player are untouched. |
| **Admin** | Holder of `ADMIN_SECRET`; performs season lifecycle, backfill, sync, leader catalog, and pause actions. |

**Fragile contract:** `players.melee_name` is *the* identity join key to all Melee data. A player
renaming on Melee, or an organizer typo, silently orphans their results. The site has even seen a
username that is literally a GUID (P022). Mitigations now in place: the roster keeps a
`player_usernames` history (old handles resolve to the same `P###` on sync) and members can
declare a rename in the app, which an admin approves (merging the orphan row if the new handle
already auto-created one). Melee cannot be queried for old handles — it serves only the current
username — so our own history is the sole record of a rename.

## 3. Time Model

| Term | Definition |
|---|---|
| **League Night** | Wednesday ~18:00–22:00 **Europe/Stockholm**. One night = one independent Melee tournament (its own short Swiss, ~4 rounds). |
| **Night / Round / Week** | The same number. `round N` (Melee data) ≡ `week N` (votes, attendance, `CURRENT_WEEK`). Enforced by `UNIQUE(season_id, round)` on tournaments. |
| **`CURRENT_WEEK`** | *The week currently open for voting* = the most recent completed league night. On season start it is `Week 1` before week 1 is played; the first sync run opens voting without advancing. |
| **Vote referent** | A vote for week N is about **night N as it just finished**. |
| **Voting window** | Opens at night N's sync; closes when night N+1's sync advances the week. The stored weekly deadline (Wed 17:45) is **displayed only** — a courtesy reminder before games start — and never enforced. |
| **Cron** | Fires **three times on Wednesday (20:15, 21:15 and 22:15 UTC)** and once on **Thursday (07:00 UTC)** — configured with `WED`/`THU` **abbreviations**, never numbers: Cloudflare counts weekdays 1=Sunday, so a numeric `3` is Tuesday (this exact trap silently disabled automatic week-advance until Sep 30 2026). Exactly **two** Wednesday fires are ever time-gate-eligible: they land at **22:15** (primary try) and **23:15** (retry) Stockholm in *both* DST states. The Thursday fire is a data-backed retry: if Wednesday's results weren't published in time, it opens voting early without advancing. |
| **Advance gate** | Week-advance and voting-open happen only when computed Stockholm local day is **Wednesday** (league night) **and** local time ≥ 22:10 **and** the `LAST_ADVANCED` marker (YYYY-MM-DD) is not today's date — so a manual `triggerWeeklyCycle` or any stray trigger on another day can never close a voting window early. The Thursday fire uses `weekDataPresent` (attendance row exists for current week) instead of the time gate. Data sync itself runs idempotently on *every* fire: late-published Melee results are picked up automatically. |
| **Two-try open** | The primary Wednesday try (22:15) may act only if the night it opens/advances to has attendance data; a data-less primary defers (sync only, no lifecycle writes) and the retry try (23:15) **always** acts, with or without data — so voting opens every league night ~1 h later at worst and a week's votes are never lost. The season **close is never deferred**: its target is never a regular night — whether that fire's night is a same-night cut or an off week between the regular season and the championship, no regular attendance is required. |
| **Paused** | `SEASON_PAUSED=TRUE`: sync continues, but no advance, no voting open/close. Toggled by `pauseCurrentSeason` / `resumeCurrentSeason`. |

**Rationale:** Cloudflare crons are UTC-only. Three Wednesday UTC fires + deterministic local-time gate yields
exactly two local-eligible fires per night in every DST state (DST shifts which of the three land at 22:15/23:15;
the third is always off-gate — pre-22:10 in CET, after midnight in CEST). The two-try open makes
"once per week, right after league night" reliable in every DST state and makes late data entry
self-healing: an unpublished night defers 1 h instead of forcing a data-less open; if the organizer
publishes after both fires, the retry still advances (voting opens with fallback to all players) and the
week's `attended` state stays `null` (unknown ≠ didn't play) until data lands; an admin may run `triggerWeeklyCycle`
to pull results early.

## 4. Season Lifecycle

```
startNewSeason(seasonId?, seasonLength?, topResults?)
  → seasons row (id, name, length, top_results — 11 / 7 when omitted;
    explicit values also update an existing season row)
  → ACTIVE_SEASON_ID=<plain number>, CURRENT_WEEK="Week 1",
    VOTING_OPEN=FALSE, SEASON_STARTED=TRUE

Wednesday run for night N:
  sync night-N data (if present & published — idempotent, catches late data any later fire)
  if VOTING_OPEN=FALSE: set TRUE               (first run: open, do not advance)
  else if N+1 > length: CLOSE — see below
  else: CURRENT_WEEK="Week N+1", record LAST_ADVANCED

Close sequence (runs on the FIRST Wednesday fire after the last regular week's voting
window opens — i.e. during the off week(s) between the regular season and the
championship, NOT on championship night. There is typically one week off, but it may be
more. S7 example: week 11 = Nov 18 → close = Nov 25 → championship = Dec 2, possibly Dec 9):
  sync whatever events exist that night → compute & materialize the regular-season
  awards → VOTING_OPEN=FALSE, SEASON_STARTED=FALSE, CURRENT_WEEK="Season Ended"
  The gap until the championship is inert by design: cron fires continue every Wed/Thu
  year-round, post-close fires keep syncing (side/cut events land whenever played), and
  voting stays closed — no regular night is being played. "Season Ended" therefore
  appears BEFORE the championship night — only the week counter reads that way, all
  regular-season awards are already final at that point.
  The Galactic Champion is the only award allowed to wait: it materializes from a
  post-close fire whenever the cut event finally reports Ended — one or more weeks
  after close (never the close itself — §3 "close is never deferred"). A cut played on
  a non-Wednesday day still lands at the next Wed/Thu fire.
```

## 5. Season Configuration

Per-season values live on the `seasons` row (`length`, `top_results`), set at `startNewSeason`
(defaults 11 / 7 when omitted).

| Season | Length (regular nights) | Top results | Source |
|---|---|---|---|
| S1 | 10 | 7 | `migrations/M2.sql` backfill — authoritative (live D1 value); the earlier inferred 9 was a pre-data guess |
| S2 | 15 | 10 | organizer's rule |
| S3 | 15 | 10 | organizer's rule |
| S4 | 15 | 10 | organizer's rule |
| S5 | 11 | 7 | organizer's rule (corrected from 10) |
| S6 | 11 | 7 | engine reconciliation: derived week-11 table reproduces the seeded Ruler podium (67/66/63) |
| S7 | 11 | 7 | organizer confirmed |
| S8 | 11 | 7 | organizer confirmed |

## 6. Events & Phases

A league-season's Melee tournaments are classified by `phase`:

| Phase | Name pattern | Examples | Feeds |
|---|---|---|---|
| **regular** | name starts `SWU Wednesday league`; season scanned anywhere; date from Melee | "SWU Wednesday league season 6 15/7 (week 8)", "SWU Wednesday league season 8 (16/12)" | season table, attendance, voting/opponent filter, Ruler, New Hope, Bounty Hunter |
| **cut** | Top 8 / Top 4 / Playoff(s) / Championship / Top Cut | "SWU Wednesday league season 6 TOP 4" | **Galactic Champion** only; displayed as "Top Cut" |
| **side** | Best of the Rest / BOTR / finale / consolation / side event / "didn't make…" / "everyone welcome" | "SWU Wednesday league season 6 Best of the Rest" | nothing official; stored, labeled, browsable |

- Membership is an anchored, case-insensitive `SWU\s+Wednesday\s+league` prefix with optional
  leading whitespace; caps, tabs and extra spaces are ignored.
- Excluded entirely: `prerelease`, `draft`, `clone`, `budget draft`, non-league names.
- Season is parsed with `season N` or `S N` anywhere in the name; no season found ⇒ season 1.
  Multiple *distinct* season numbers (organizer typo) ⇒ skipped as `ambiguous-season`, never
  guessed. Seasonless events can never leak into a targeted S2+ sync (`seasonNum !== targetSeason`).
- SIDE wording is checked before CUT wording, so `finale (…didnt make top 8)` is a side event.
- Season 1 events carry no "season N" in their name → they belong to **season 1** by definition.
- **Round assignment:** date order only — explicit `(week N)` labels are not trusted for round
  numbers (organizer typos, missing labels, and label/date mismatches are common). Regular events
  get sequential rounds 1, 2, 3… by date; cut/side events get rounds after all regulars. Same-day
  ordering: cut before side, then melee_id — deterministic.
- Championship events occupy rounds *after* the last regular week; every consumer of
  "final standings" must filter `phase='regular'`.

**Fragile contract:** tournament names are hand-typed by the organizer (leading tabs have
occurred; week labels go missing; dates appear bare or in parentheses). Discovery only needs the
`SWU Wednesday league` prefix; the season number is scanned anywhere and defaults to 1; an event
with no Melee date is ignored. Every skip is reported via `LAST_SYNC_REPORT` and a Worker warning
so a naming break is visible rather than silently producing empty standings.

## 7. Records

| Term | Definition |
|---|---|
| **Night result** | A player's final standing in one regular tournament: match W/D/L (a "match" = one BO3 set), night points = 3W + D, rank. **A bye counts as a win** — this is how the league's official regular standings treat byes. |
| **Scoring** | Win = 3 points, Draw = 1 point, Loss = 0 points. Night points = 3W + D. |
| **Season table** | Derived, not stored: for each player, the **sum of their best `top_results` night results** (by night points; a tie at the boundary keeps the earlier night), then Played/Won/Drawn/Lost totals, Points = 3W + D. Ranks: points desc → undefeated-nights count → sum of night ranks (lower better) → **shared rank** if still tied. An undefeated night = played every round of that night and won them all (byes count as wins). |
| **Match result** | One BO3 set between two players: winner = higher `GameWins`; equal game wins ⇒ **draw** (`winner_id` NULL, result string kept). Byes are recorded (`is_bye=1`) but are never a "win against a person". |
| **Attendance** | A player **attended week N** iff they appear in week N's regular standings. Regular nights only — cut/side attendance is not tracked. |

**Backfill guard:** admin backfill of the *active* season (explicit season id, `allowActiveSeason`)
never writes attendance beyond `CURRENT_WEEK` — re-importing a partially recorded season can only
cap `attended` at "as far as the week actually is", never invent future attendance.

## 8. Voting

- One **vote** per player per week, in a single merged table (voter column exists; see
  anonymity). Both fields are **mandatory**: leader played + favorite opponent. Server-side
  validation rejects missing opponent with 400.
- **Editable until close:** `updateVote` replaces both choices, only while `VOTING_OPEN` and only
  for `CURRENT_WEEK`. Re-checks: self-vote prohibited, vote count re-validated.
- **Anonymity of the favorite-opponent choice is a display and query invariant, not a physical
  one:** no feature, endpoint, or UI may ever render the voter→opponent mapping; only aggregate
  tallies exist. (A previous "de-identified at rest" design was abandoned: it was already
  breakable via synchronized insert timestamps, and it made vote editing impossible.)
- Voting without attending is allowed (rain-outs, arriving late to vote after the game): it earns raffle
  tickets. However, the **favorite opponent must be someone the voter actually faced** that week (enforced
  server-side at vote time; retroactively audited after sync).
- **`attended` (UI signal)** is tri-state, mirroring the server's grace rule: `true`/`false` only once the
  week has attendance data; `null` ("unknown") while it does not. UI gating must never claim non-attendance
  on `null` — the frontend may not be more certain than the server.
- **Deck attribution:** Melee publishes no decks, so the app has no record of which leader a
  player actually played. Wherever leader-level records appear ("Leaders Played" with W/D/L and
  win %), the leader a player **voted** for in week N is attributed as the leader they **played**
  in week N. This is the app's only deck signal — an assumption, not data.

## 9. Awards (six)

Materialized podiums written at season close into the `awards` table. Every tied winner is its
own row; a podium may exceed three entries (tie-aware); standard competition ranking (1,1,3,4).
For **Galactic Ruler**, each entry carries a `rank` column (1/2/3) — only rank=1 is the
actual award winner; the podium shows the full top 3 for context.

| Award | Definition | Tie-break |
|---|---|---|
| **Galactic Ruler** | #1 on the season table after the final **regular** week. Podium displays top 3; only rank=1 is the award winner. | points → undefeated-night count (full night, all wins, byes count) → night-rank sum → shared |
| **Galactic Champion** | Rank 1 of the chronologically last **cut** event of the season (the bracket winner — may differ from Ruler; e.g. S6: Champion ≠ Ruler) | impossible (bracket rank is strict); if a season has no cut data, no row |
| **Galactic Schemer** | Most distinct leaders played (from votes) | share podium |
| **Galactic Ambassador** | Most favorite-opponent votes received | share podium |
| **A New Hope** | Biggest rank climb from accumulated standings at end-of-round ⌊length/2⌋ to derived season table at final regular round; must appear in **both** snapshots. Mid-season snapshot uses raw accumulated points (not best-X). | ties share the victory |
| **Bounty Hunter** | Regular-season non-bye match wins against players who placed top-4 in the **previous** season's **derived season table** (best-X nights, not raw per-round standings). Only matches from regular-phase tournaments count (cut/side excluded). Top-4 is determined by standard competition ranking on the derived table. | share podium; **none in S1** (no prior season) |

**Reveal gating (display rules):** Ambassador names are **callsigns** while voting is live
("Gold Leader", …) — live tallies would de-anonymize votes over time. Bounty Hunter is **visible
live** (since v4.19.1: its targets are public history and Swiss pairing leaves nothing to
target-farm); its winner is nonetheless declared at close like every award.

**Most Played Leaders** (`topLeaders`) is not an award — it is a live popularity list recomputed
on every read. It uses **dense ranking** (1, 2, 2, 3): ties share a rank and the next distinct
count gets rank+1, without the gaps that competition ranking produces. Awards keep standard
competition ranking.

**Provenance by season:**

| Seasons | How awards exist |
|---|---|
| S1–S5 | One-time **materialization** after the data rebuild (Ruler, New Hope, Champion, Bounty Hunter; Schemer/Ambassador absent — no historical votes). Never recomputed afterwards. |
| S6 | **Manual seed, sacred.** Its awards predate live voting; never overwrite. (Cross-check only: its Ruler scores match the derived S6 season table.) |
| S7+ | Native: computed by the close sequence from votes + Melee data. |

**Mid-season refresh:** from S7 the weekly sync also refreshes the computed podiums in the
`awards` table every run (so the leaderboard can show live races, subject to the reveal
gating above); awards in the season section list awards only after the season has closed — a
mid-season leader is "in the lead", never a "winner".

## 10. Gamification (private motivation layer)

| Term | Definition |
|---|---|
| **Voting Milestones** | The last block in the **Vote tab** (after the weekly participation card) grouping the four voting rewards: the 4-vote milestone, the **80% rule**, raffle tickets, and streak. It has its own season selector, synced with the other season pickers; the subtitle shows the browsed season so a stale persisted choice is unambiguous. |
| **Milestone** | A personal **progress bar 0 → 4 votes** for the current season (resets each season; the bar shows only while the season is active, but a closed season's summary lists its final status whenever the player voted at all). Filling it earns a small offline reward chosen by the organizer. It is a completion bar, **not** a points system, and **not** the raffle. |
| **80% rule** | Season-end prize eligibility, private to the player's Vote tab milestones: a player **qualifies** when they voted in **≥80% of the regular nights they attended**, with **at least 4 votes** (the 4-vote floor is absolute: with ≥5 attended nights the ratio already implies it, so it only binds in the opening weeks or for partial attendance — the reward line beside the bar states it as "min. N votes"). Numerator = intersection (votes in attended weeks only — grace-rule votes in missed weeks never count). **The current open week counts from the moment its night is attended**: the ratio dips the moment you play without voting and recovers the moment you vote — a live nudge, on the same clock as raffle tickets and streaks; a week would enter the denominator at the next sync regardless, so the final prize math at close is unchanged (mid-season status is provisional "on track", final "Prize earned!" at close). Derived on read — nothing stored, no podium, no public surface. Pre-voting seasons (S1–S6) show nothing. |
| **Raffle Tickets** | A separate, plainly displayed count: **1 ticket per vote submitted**, accumulating within the season, **no bonuses, no gates**. The end-of-season raffle is drawn **manually, off-system**, using these stored per-player counts. The UI states next to the count that tickets are used in the season-end raffle. |
| **Streak** | Consecutive **attended** weeks that were also voted; a missed *attendance* does not break the streak (only attended weeks form the sequence). The open week is **pending**: an attended, not-yet-voted open week never breaks the streak — its verdict lands when the window closes; a vote cast there extends it immediately (reward-on-action, like tickets). A *current* streak is meaningful only in the active season; closed seasons show the best streak as a season record. |

**Historical view (Vote tab milestones):** the active season shows the full gamification block. A
closed season with vote data shows a summary (tickets, best streak, milestone final status, final
80% rule status — no current streak). Pre-voting seasons (S1–S6: voting did not exist) keep the
heading visible and say "Voting started in Season 7 — nothing to show here", rather than showing
zeros that would misrepresent absence of the feature as absence of effort.
**Hard rule (public vs private):** individual participation metrics — tickets,
streaks, badges, 80% rule status — appear **only in that player's own Vote tab milestones**; the
**My Stats** season section shows their Melee-derived results (rank, points, nights, W-D-L,
night-by-night, awards, leaders). Public surfaces (Standings/Awards) show **aggregates only**
("X of Y voters attended last night have voted"), never per-player rankings. The single
whole-roster view is the **admin-only**
`getSeasonRewards` season extract used on finals night (one row per player who voted that season:
tickets, milestone, 80% compliance, best streak); it requires `adminToken`, is never linked from
the frontend, and is scoped to the requested season so it cannot accumulate into a cross-season
participation ranking.

## 11. Public Displays

- **Guest browsing:** the **standings view** (season table + per-night results) is readable without
  linking — Melee-derived data is public. Linking is required for voting, My Stats, and Awards; guests
  see onboarding guidance instead of tabs (pitch surfaces below + email claim in a dialog). No new
  data crosses the boundary.
- **Guest onboarding surfaces:** the canonical pitch sentence lives once (`LeagueCore.GUEST_PITCH`)
  and renders into the desktop left-column pitch card and the sub-1024px tappable guest banner. The
  banner hides per session after dismissal or once sign-in is engaged — never permanently. Sign-in
  itself is a dialog like every other overlay.
- **Views are addressable:** the four tabs and the profile are hash routes (`#vote`, `#standings`,
  `#awards`, `#mystats`, `#player/<id>`). The browser/phone back gesture closes any open overlay
  first, then walks view history; deep links open the addressed view directly.
- **Weekly participation card:** X voted ÷ Y where Y = players **who attended the current
  voting week's night** (not the whole roster — 77 historical names make "3 of 77" read like
  failure). Denominator 0 → hide the card.
- **Private payload on the Vote tab:** opening Vote fetches the same per-season private payload
  that renders My Stats; milestones and the season section come from one response, cached 30s
  (public payloads stay 15s). A failed private fetch is logged and shown as an inline notice in
  the milestones block — it never raises the global red status box. The read budget stays 90/min
  per venue IP.
- **Season participation stat:** denominators are attendance-based (players with ≥1 attended
  night that season).
- **Standings tab:** the derived **season table** (default, as-of the latest regular round, with
  an as-of round picker) plus per-night results; championship/side events appear as clearly
  labeled rounds. Mirrors the league site's information architecture (cumulative table + round
  tabs), powered purely by Melee-derived data.
- **Award glyphs next to player names**, in this order: 🏆 = Galactic Champion titles; gold ★ =
  Galactic Ruler titles; **silver ★ = side-event wins** (rank 1 in a `phase='side'` tournament,
  e.g. Best of the Rest); 🏅 = **Award Winner**, a flat medal for anyone who **won** an award in a
  closed season (rank 1, or top score where awards carry no rank — 2nd/3rd podium rows do not count).
  The silver star and the Champion trophy count **all seasons** and are always shown.
  The gold Ruler star is suppressed **only while its own season is active and unfinished** —
  the weekly podium is provisional then; once the season has ended (`CURRENT_WEEK = Season Ended`)
  or when browsing any other season, the final title is shown. Derived on read from Melee results
  (no new award row, no schema change, cut nights stay the Champion's). Rendered next to player names in the season
  table, the player modal header, and the profile header only. Glyphs do not repeat — a single
  glyph per award type. Champion, Ruler and side-event wins carry the count in `aria-label`/`title`
  (e.g. "3× Galactic Ruler"); the flat medal just says "Award Winner". Never on night-result rows,
  podium rows, or pickers.
- **Aspect icons next to leader names:** up to two official SWU aspect icons per leader, rendered
  in "Leaders Played" (My Stats), Most Played Leaders (Awards), and the profile leader breakdown.
  `leaders.aspects` (1–2 aspect names, comma-joined — may repeat, as DJ prints Cunning twice; the
  display dedupes) is display-only offline reference data — reconciled once from the community card
  database against the official FFG media-kit aspect set and baked into the catalog by migration;
  new admin imports enrich it at write time via a one-off lookup of FFG's official card data
  (near-miss suggestions are advisory, never auto-applied). Never Melee-derived, never fetched at
  runtime by the app.
- **Player profile (full page):** shows season stats, career record, progression, badges, and
  leader-use breakdown for any player. **Intentionally omits gamification** (milestones, raffle
  tickets, streaks — private to the linked player only) and **rivalry/versus** data (personal
  match history, kept private even in profile context).
- **Season views in modal + profile mirror the season table:** regular nights only, with
  rank/points/W-D-L taken from the derived best-X row as-of the viewing point — never raw
  all-night sums, never cut/side rows. Cut results are browsable only in Night Results (labeled
  pills) and appear in the modal solely via the Galactic Champion award entry.
- **Badges and the career record are regular-season only:** every night-scoped badge (Night Wins,
  Conqueror, Clean Sheet, Sweep Master, Deck Master, Giant Slayer, Attendance, Loyalist, First
  Night) reads regular tournaments; cut/side nights feed none. The career record (nights, W-D-L,
  game diff, avg pts/night, undefeated nights) also excludes cut/side, so tiles reconcile with
  badges. Cut/side history lives only in My Stats' **Finals & Side Events** card (nights, matches,
  W-D-L, win %, best finish), which is hidden for players without finals nights and is not part
  of the public profile payload.

## 12. Settings Glossary (D1 `settings`)

| Key | Producer | Consumers / meaning |
|---|---|---|
| `ACTIVE_SEASON_ID` | startNewSeason | plain number string (legacy `'S6'` tolerated everywhere via parse) |
| `CURRENT_WEEK` | startNewSeason, weekly run | `"Week N"` / `"Season Ended"` — the week open for voting |
| `VOTING_OPEN` | weekly run (first + close) | gate for submit/update vote; drives Ambassador/BH reveal |
| `SEASON_STARTED` | startNewSeason, close | gates the weekly run entirely |
| `SEASON_PAUSED` | pause/resume actions | sync yes, move no |
| `LAST_ADVANCED` | weekly run | date-based marker (YYYY-MM-DD) — prevents double-advance on dual-cron Wednesdays |
| `LAST_CRON_AT` | every real cron fire | ISO heartbeat written by `scheduled()` before any sync work — proof the scheduler dispatched |
| `LAST_PROBE_AT` | liveness probe (every 2h, `15 */2 * * *`) | heartbeat-only fire (no sync); fresh `LAST_PROBE_AT` + stale `LAST_CRON_AT` ⇒ weekly schedules dead while platform scheduler lives |
| `LAST_SYNC_REPORT` | weekly sync (after discovery) | JSON discovery report (`at`, `seasonId`, `matched`, `skipped` counts, `phaseCounts`, last 5 `examples` per reason). **Discovery-only**, written before the lifecycle; not exposed to guests (`getAppData` whitelists settings) |
| `TIMEZONE` | manual | display only (Europe/Stockholm) |
| `WEEKLY_DEADLINE_DAY` / `_TIME` | manual | **displayed only** ("closes Wed 17:45"), never enforced |
| ~~`SEASON_LENGTH`~~ | — | **retired** → `seasons.length` |
| ~~`AUTO_ADVANCE_WEEK`~~ | — | **retired** → replaced by `SEASON_PAUSED` |

## 13. Invariants & Known Landmines

1. Round ≡ week ≡ voting window — guarded by `UNIQUE(season_id, round)`.
2. Every `MAX(round)` / "final standings" query filters `phase='regular'` — enforced via
   separate query for regular rounds from `melee_tournaments`, then filter standings in JS.
3. Standings and matches are fetched **only while the Melee tournament reports status `Ended`**
   (4 / 'Ended') — a running or unknown-status night is never fetched, so a mid-event torn snapshot
   cannot be written (fetch-always caused both incidents: 2026-10-28 week 8's matches-ahead-of-
   standings tear, and 2026-11-04 night 9 frozen at 3 rounds — written pre-Ended, then locked by
   the rows-exist skip). Rows exist ⇒ final by construction; admin resync (`force`) is the only
   bypass.
4. Sync and backfill share one player-lookup/creation path; unknown Melee names are
   auto-created (both paths, identically).
5. Session timestamps are ISO-8601 UTC with `Z` everywhere (SQL `datetime('now')` and
   date-only strings are legacy formats to be normalized).
6. Season IDs are stored as numeric (`6` not `S6`). `parseSeasonId()` handles both formats
   for backward compatibility; no raw `Number()` on season strings.
7. Melee standings/match endpoints return max 25 rows/page — all reads paginate until
   `HasMore=false`.
8. Match rows have **no numeric ID** — the UUID `Guid` is the stable key (stored in
   `melee_match_id TEXT`).
9. Vote rows are never deleted by opponent-matching heuristics; the merged votes table makes
   edit-by-(voter, week) trivial.
10. Rate limiting is best-effort per Worker isolate (documented, not a security guarantee).
11. `melee_guid` holds Melee's `AsmoConnectId` when known — an account-level
    verification signal, **not** a join key (NULL on some registrations, and Melee can
    reassign it). Player identity is `melee_name` + our own `player_usernames` history;
    there is no stable Melee player id to key on.
