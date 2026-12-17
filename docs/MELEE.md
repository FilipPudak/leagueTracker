# Melee.gg API Notes

Reference for the external Melee.gg API used by the sync and backfill triggers.
See [`ARCHITECTURE.md`](ARCHITECTURE.md) for how sync fits into the system.

## Authentication

- HTTP Basic Auth: `Authorization: Basic base64(CLIENT_ID:CLIENT_SECRET)`
- Credentials stored as encrypted env vars (not in `wrangler.toml`)
- No token refresh — each request is independently authenticated

## Endpoints

| Endpoint | Used for |
|----------|----------|
| `GET /api/tournament/list` | Discover league tournaments |
| `GET /api/standing/list/current/{tournamentId}` | Player standings per tournament |
| `GET /api/match/list/{tournamentId}` | Match results per tournament |
| `GET /api/player/{registrationId}` | Registration record — **not** a username lookup |

`GET /api/player/{username}` is **not** a working endpoint (404s). There is no
username→player lookup and no stable account id: a player has one
`Team.Players[].ID` per registration (per tournament), so those ids cannot be used
as join keys either.

## Pagination

- Query params: `variables.page` (1-based) and `variables.pageSize`
- **Not** `Skip` / `Take` (common wrong assumption)
- Response fields: `HasMore`, `RecordsTotal`, `Content`
- Page sizes actually used: tournament list `pageSize=250` (one page covers the
  whole league history); standings/matches `pageSize=25`, max 20 pages
  (runaway-loop abort)
- Each round's data costs 2 fetches (standings + matches) plus one list fetch
  per invocation — the backfill `maxTournaments` budget is the bound on that;
  retries count as extra external fetches (Workers subrequest limit is 50/invocation)
- Writes are `DB.batch()`ed per table per round (D1 batch counts as one internal call)

## Field quirks

All response fields are **PascalCase**.

| Quirk | Detail |
|-------|--------|
| Matches have no numeric `ID` | Only `Guid` (UUID string) — stored as `melee_match_id TEXT` |
| No `WinnerId` | Compare `Competitors[i].GameWins` |
| No `StartDate` on tournaments | Use `LastPairDateTime` |
| No `NumberOfRounds` | Derive from `Phases[0].Rounds.length` |
| No search endpoint | Tournament discovery is name-pattern matching only |
| No decklists | Leader attribution is vote-based (CONTEXT §8) |
| `Team.Players[].ID` is per registration | Not an account id — never join on it |
| `AsmoConnectId` is account-level | Stable in practice, but NULL on some registrations and melee can reassign it ⇒ verification signal only (`players.melee_guid`), never a join key |
| Usernames resolve **live** | Every endpoint serves the account's *current* username; old names are erased, so renames are only recoverable from our own `player_usernames` history |

## Standings fields

`Rank`, `Points`, `MatchWins`, `MatchDraws`, `MatchLosses`, `MatchCount`,
`GameWins`, `GameDraws`, `GameLosses`, `GameCount`,
`OpponentMatchWinPercentage`, `OpponentGameWinPercentage`,
`Team.Players[].Username` / `.DisplayName` / `.Name`

## Match fields

`Competitors[].Team.Players[]`, `Competitors[].GameWins`, `Competitors[].GameByes`,
`Guid`, `ByeReason`, `ResultString`, `RoundNumber`, `TournamentId`, `PhaseId`, `RoundId`

## Tournament fields

Numeric `ID`, `Name`, `Game`, `Status`, `StatusDescription`, `LastPairDateTime`,
`Formats[]`, `OrganizationId`, `Phases[].Rounds[]`

## Tournament name patterns

Discovery is prefix-based (organizers hand-type names): the name starts with
`SWU Wednesday league` (case-insensitive, leading whitespace and extra spaces tolerated).
The season number is scanned **anywhere** in the name (`season {N}` or `S{N}`); no season found
defaults to 1, and multiple distinct season numbers are skipped as `ambiguous-season`. A date in
the name is **not required** — the real date comes from Melee `StartDate` / `LastPairDateTime`,
and tournaments with neither are ignored.

- S1: `SWU Wednesday league {DD/MM}` — no season number (defaults to 1)
- S2–S4: `SWU Wednesday league season {N} {DD/MM}` — no explicit week
- S5–S7: `SWU Wednesday league season {N} {DD/MM} (week {W})`
- S8: `SWU Wednesday league season {N} ({DD/MM})` — parenthesized date; `season {N}` may also
  appear after the date
- Cut: Top 8 / Top 4 / Top Cut / Playoff(s) / Championship
- Side: Best of the Rest / BOTR / finale / consolation / "didn't make…" / "everyone welcome"
  (side wording wins over cut wording when both appear)
- Excluded: `prerelease`, `draft`, `clone`, `budget draft`

Round numbers are assigned by Melee date order — explicit `(week N)` labels are not trusted
(CONTEXT §6). Every skipped tournament is counted by reason with examples in `LAST_SYNC_REPORT`.

## Known gotchas

1. **Pagination:** `variables.page`, not `Skip`/`Take`
2. **Match identity:** `Guid` only, no numeric `ID`
3. **No winner field:** compare `GameWins`
4. **No start date:** use `LastPairDateTime`
5. **Workers subrequest limit:** 50 per invocation — backfill must batch
6. **Name quirks:** leading tabs observed; some events have no date
7. **S1 naming:** no season number in tournament names — defaults to season 1
8. **No cross-tournament player history endpoint**
9. **Bounty Hunter needs prior season's top 4** — unavailable in S1
