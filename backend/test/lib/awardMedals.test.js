import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockDb } from '../helpers/mock-db.js';
import { basicTables } from '../helpers/fixtures.js';
import { awardMedalPlayers, loadAwardMedalPlayers } from '../../src/lib/awardMedals.js';

describe('lib/awardMedals', () => {
  it('empty or null rows yield an empty map', () => {
    assert.deepEqual(awardMedalPlayers([], 6, false), {});
    assert.deepEqual(awardMedalPlayers(null, 6, false), {});
  });

  it('any award name counts, once per player', () => {
    const rows = [
      { player_id: 'P001', season_id: 5, award_name: 'Galactic Ruler' },
      { player_id: 'P001', season_id: 4, award_name: 'Galactic Schemer' },
      { player_id: 'P002', season_id: 5, award_name: 'Bounty Hunter' },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 7, false), { P001: 1, P002: 1 });
  });

  it('medals rank-1 winners only when ranks are present', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, award_name: 'Galactic Ruler', score: 67, rank: 1 },
      { player_id: 'P002', season_id: 6, award_name: 'Galactic Ruler', score: 66, rank: 2 },
      { player_id: 'P003', season_id: 6, award_name: 'Galactic Ruler', score: 63, rank: 3 },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 7, false), { P001: 1 });
  });

  it('medals top scorers only when ranks are absent', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, award_name: 'Galactic Schemer', score: 11 },
      { player_id: 'P002', season_id: 6, award_name: 'Galactic Schemer', score: 7 },
      { player_id: 'P003', season_id: 5, award_name: 'Bounty Hunter', score: 8 },
      { player_id: 'P004', season_id: 5, award_name: 'Bounty Hunter', score: 4 },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 7, false), { P001: 1, P003: 1 });
  });

  it('medals every player tied for the top score', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, award_name: 'Galactic Schemer', score: 11 },
      { player_id: 'P002', season_id: 6, award_name: 'Galactic Schemer', score: 11 },
      { player_id: 'P003', season_id: 6, award_name: 'Galactic Schemer', score: 7 },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 7, false), { P001: 1, P002: 1 });
  });

  it('skips rows without a player', () => {
    const rows = [
      { player_id: 'P001', season_id: 5, award_name: 'Galactic Ruler' },
      { player_id: '', season_id: 5, award_name: 'Galactic Ruler' },
      { player_id: null, season_id: 5, award_name: 'Galactic Ruler' },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 7, false), { P001: 1 });
  });

  it('excludes provisional rows from the active unfinished season', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, award_name: 'Galactic Ruler' },
      { player_id: 'P002', season_id: 5, award_name: 'Galactic Champion' },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 6, false), { P002: 1 });
  });

  it('includes active-season awards once the season has ended', () => {
    const rows = [
      { player_id: 'P001', season_id: 6, award_name: 'Galactic Ruler' },
      { player_id: 'P002', season_id: 5, award_name: 'Galactic Champion' },
    ];
    assert.deepEqual(awardMedalPlayers(rows, 6, true), { P001: 1, P002: 1 });
  });

  it('loads recipients from the DB', async () => {
    const tables = basicTables();
    tables.awards = [
      { season_id: 6, award_name: 'Galactic Ruler', player_id: 'P001', score: 67 },
      { season_id: 5, award_name: 'Galactic Champion', player_id: 'P002', score: null },
      { season_id: 6, award_name: 'Galactic Schemer', player_id: 'P001', score: 9 },
    ];
    const DB = createMockDb(tables);

    assert.deepEqual(await loadAwardMedalPlayers(DB, 6, false), { P002: 1 });
    assert.deepEqual(await loadAwardMedalPlayers(DB, 6, true), { P001: 1, P002: 1 });
  });
});
