import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockDb } from '../helpers/mock-db.js';
import { basicTables } from '../helpers/fixtures.js';
import { handleGetStandingsData } from '../../src/handlers/getStandingsData.js';

function makeTables(overrides = {}) {
  const t = basicTables();
  if (overrides.settings) t.settings = overrides.settings;
  if (overrides.seasons) t.seasons = overrides.seasons;
  if (overrides.season_standings) t.season_standings = overrides.season_standings;
  if (overrides.melee_tournaments) t.melee_tournaments = overrides.melee_tournaments;
  if (overrides.awards) t.awards = overrides.awards;
  return t;
}

describe('handleGetStandingsData', () => {
  it('clamps an asOfRound above the latest regular round and echoes seasonId', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'week 1', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'week 2', date: '2026-06-22', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6, asOfRound: 9 }, { DB: db });

    assert.equal(result.asOfRound, 2, 'echoed as-of must be clamped to the latest regular round');
    assert.equal(result.seasonId, 6, 'response must carry its season for client state');
    assert.equal(result.table[0].points, 18);
  });

  it('returns career champion counts for star rendering', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'week 1', date: '2026-06-15', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 1, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 6, rank: 2 },
      ],
    });
    tables.awards = [
      { season_id: 5, award_name: 'Galactic Champion', player_id: 'P001', score: null },
      { season_id: 6, award_name: 'Galactic Champion', player_id: 'P001', score: null },
      { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42 },
    ];
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: db });
    assert.deepEqual(result.championCounts, { P001: 2 }, 'only Galactic Champion rows count, across seasons');
  });

  it('returns career side-event win counts for the silver star', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'week 1', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 12, name: 'Best of the Rest', date: '2026-07-15', phase: 'side' },
        { melee_id: 102, season_id: 5, round: 12, name: 'Best of the Rest', date: '2025-07-15', phase: 'side' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 12, player_id: 'P001', wins: 1, losses: 2, draws: 0, match_points: 3, rank: 2 },
        { season_id: 6, round: 12, player_id: 'P002', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 5, round: 12, player_id: 'P002', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: db });

    assert.deepEqual(result.sideEventCounts, { P002: 2 }, 'side-event wins span all seasons, unlike the Ruler star');
  });

  it('shows the Ruler star when browsing a closed season other than the active one', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '7' },
        { key: 'CURRENT_WEEK', value: 'Week 3' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42, rank: 1 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.rulerCounts, { P001: 1 }, 'a final title in a closed season must be visible');
  });

  it('hides the Ruler star for a provisional leader in the active unfinished season', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '6' },
        { key: 'CURRENT_WEEK', value: 'Week 3' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42, rank: 1 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.rulerCounts, {}, 'mid-season podium rows are not titles yet');
  });

  it('shows the Ruler star for the active season once it has ended', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '6' },
        { key: 'CURRENT_WEEK', value: 'Season Ended' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42, rank: 1 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.rulerCounts, { P001: 1 }, 'the podium is final after close');
  });

  it('lists award recipients only from closed seasons for the medal', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '7' },
        { key: 'CURRENT_WEEK', value: 'Week 3' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42 },
        { season_id: 7, award_name: 'Galactic Schemer', player_id: 'P002', score: 9 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 7 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.awardMedals, { P001: 1 }, 'provisional active-season podium rows are not awards yet');
  });

  it('counts distinct Ruler seasons for the tooltip', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '8' },
        { key: 'CURRENT_WEEK', value: 'Week 3' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 42, rank: 1 },
        { season_id: 7, award_name: 'Galactic Ruler', player_id: 'P001', score: 51, rank: 1 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 8 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.rulerCounts, { P001: 2 }, 'one count per distinct title season');
  });

  it('medals award winners, not podium placements', async () => {
    const tables = makeTables({
      settings: [
        { key: 'ACTIVE_SEASON_ID', value: '8' },
        { key: 'CURRENT_WEEK', value: 'Week 3' },
      ],
      awards: [
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 67, rank: 1 },
        { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P002', score: 66, rank: 2 },
        { season_id: 6, award_name: 'Galactic Schemer', player_id: 'P003', score: 11 },
        { season_id: 6, award_name: 'Galactic Schemer', player_id: 'P004', score: 7 },
      ],
    });

    const result = await handleGetStandingsData({ seasonId: 8 }, { DB: createMockDb(tables) });

    assert.deepEqual(result.awardMedals, { P001: 1, P003: 1 });
  });

  it('returns season table with rankings', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 15/7 (week 1)', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'SWU Wednesday league season 6 22/7 (week 2)', date: '2026-06-22', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 1, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 6, rank: 2 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 6, rank: 2 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: db });

    assert.ok(result.table.length > 0);
    assert.equal(result.table[0].playerId, 'P001');
    assert.equal(result.table[0].points, 18);
  });

  it('returns per-round night results in descending order', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 15/7 (week 1)', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'SWU Wednesday league season 6 22/7 (week 2)', date: '2026-06-22', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: db });

    assert.equal(result.rounds.length, 2);
    assert.equal(result.rounds[0].round, 2);
    assert.equal(result.rounds[0].phase, 'regular');
    assert.equal(result.rounds[1].round, 1);
  });

  it('filters table by asOfRound when provided', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 15/7 (week 1)', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'SWU Wednesday league season 6 22/7 (week 2)', date: '2026-06-22', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6, asOfRound: 1 }, { DB: db });

    assert.equal(result.table[0].rounds.length, 1);
    assert.equal(result.table[0].rounds[0].round, 1);
    assert.equal(result.asOfRound, 1);
  });

  it('labels cut and side phases', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 15/7 (week 1)', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 12, name: 'SWU Wednesday league season 6 TOP 8', date: '2026-09-01', phase: 'cut' },
        { melee_id: 102, season_id: 6, round: 13, name: 'SWU Wednesday league season 6 Best of the Rest', date: '2026-09-01', phase: 'side' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 12, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 13, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6, asOfRound: 13 }, { DB: db });

    const cutRound = result.rounds.find(r => r.phase === 'cut');
    const sideRound = result.rounds.find(r => r.phase === 'side');
    assert.equal(cutRound.phase, 'cut');
    assert.equal(sideRound.phase, 'side');
  });

  it('defaults to latest regular round when no asOfRound', async () => {
    const tables = makeTables({
      melee_tournaments: [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 15/7 (week 1)', date: '2026-06-15', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'SWU Wednesday league season 6 22/7 (week 2)', date: '2026-06-22', phase: 'regular' },
      ],
      season_standings: [
        { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
      ],
    });
    const db = createMockDb(tables);

    const result = await handleGetStandingsData({ seasonId: 6 }, { DB: db });

    assert.equal(result.asOfRound, 2);
  });

  it('missing seasonId → 400', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({}, { DB: db }),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /seasonId is required/);
        return true;
      }
    );
  });

  it('null seasonId → 400', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({ seasonId: null }, { DB: db }),
      (err) => { assert.equal(err.status, 400); return true; }
    );
  });

  it('garbage seasonId → 400 instead of silent empty result', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({ seasonId: 'banana' }, { DB: db }),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /Invalid seasonId/);
        return true;
      }
    );
  });

  it('accepts prefixed seasonId "S6" form', async () => {
    const db = createMockDb(makeTables());
    const result = await handleGetStandingsData({ seasonId: 'S6' }, { DB: db });
    assert.ok(Array.isArray(result.table));
  });

  it('rejects non-numeric asOfRound with 400', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({ seasonId: 6, asOfRound: 'abc' }, { DB: db }),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /Invalid asOfRound/);
        return true;
      }
    );
  });

  it('rejects negative asOfRound with 400', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({ seasonId: 6, asOfRound: -1 }, { DB: db }),
      (err) => { assert.equal(err.status, 400); return true; }
    );
  });

  it('rejects zero asOfRound with 400', async () => {
    const db = createMockDb(makeTables());
    await assert.rejects(
      () => handleGetStandingsData({ seasonId: 6, asOfRound: 0 }, { DB: db }),
      (err) => { assert.equal(err.status, 400); return true; }
    );
  });
});
