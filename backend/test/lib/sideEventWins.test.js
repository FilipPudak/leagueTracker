import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockDb } from '../helpers/mock-db.js';
import { basicTables } from '../helpers/fixtures.js';
import { countSideEventWins, loadSideEventWinCounts } from '../../src/lib/sideEventWins.js';

describe('lib/sideEventWins', () => {
  it('empty or null rows yield an empty map', () => {
    assert.deepEqual(countSideEventWins([]), {});
    assert.deepEqual(countSideEventWins(null), {});
  });

  it('counts first places per player across seasons', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, round: 13 },
      { player_id: 'P001', season_id: 7, round: 12 },
      { player_id: 'P002', season_id: 7, round: 12 },
      { player_id: 'P001', season_id: 7, round: 13 },
    ];
    assert.deepEqual(countSideEventWins(rows), { P001: 3, P002: 1 });
  });

  it('dedupes tied first places for the same event', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, round: 13 },
      { player_id: 'P001', season_id: 6, round: 13 },
      { player_id: 'P002', season_id: 6, round: 13 },
    ];
    assert.deepEqual(countSideEventWins(rows), { P001: 1, P002: 1 });
  });

  it('ignores malformed rows with missing ids', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, round: 13 },
      { player_id: null, season_id: 6, round: 13 },
      { player_id: 'P002', season_id: null, round: 13 },
      { player_id: 'P003', season_id: 6, round: null },
    ];
    assert.deepEqual(countSideEventWins(rows), { P001: 1 });
  });

  it('loads only side-phase rank-1 rows from the DB', async () => {
    const tables = basicTables();
    tables.melee_tournaments = [
      { season_id: 6, round: 1, melee_id: 101, name: 'Week 1', phase: 'regular' },
      { season_id: 6, round: 12, melee_id: 102, name: 'Best of the Rest', phase: 'side' },
      { season_id: 6, round: 13, melee_id: 103, name: 'Top 4', phase: 'cut' },
    ];
    tables.season_standings = [
      { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, rank: 1 },
      { season_id: 6, round: 12, player_id: 'P001', wins: 1, losses: 2, draws: 0, rank: 2 },
      { season_id: 6, round: 12, player_id: 'P002', wins: 3, losses: 0, draws: 0, rank: 1 },
      { season_id: 6, round: 13, player_id: 'P001', wins: 3, losses: 0, draws: 0, rank: 1 },
    ];
    const DB = createMockDb(tables);

    assert.deepEqual(await loadSideEventWinCounts(DB), { P002: 1 });
  });
});
