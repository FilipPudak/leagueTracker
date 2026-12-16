import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockDb } from '../helpers/mock-db.js';
import { basicTables, emptyTables } from '../helpers/fixtures.js';
import { handleStartNewSeason } from '../../src/handlers/startNewSeason.js';

describe('handleStartNewSeason', () => {
  let db;
  let env;

  beforeEach(() => {
    const tables = basicTables();
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };
  });

  it('creates a new season and updates settings', async () => {
    const result = await handleStartNewSeason({ adminToken: 'test-secret-123' }, env);
    assert.equal(result.seasonId, 7);
    assert.equal(result.seasonName, 'Season 7');

    const store = db.getStore();
    const season = store.seasons.find(s => s.id === 7);
    assert.ok(season);
    assert.equal(season.name, 'Season 7');
    assert.ok(season.created_date);

    const activeSeason = store.settings.find(s => s.key === 'ACTIVE_SEASON_ID');
    assert.equal(activeSeason.value, '7');

    const currentWeek = store.settings.find(s => s.key === 'CURRENT_WEEK');
    assert.equal(currentWeek.value, 'Week 1');

    const votingOpen = store.settings.find(s => s.key === 'VOTING_OPEN');
    assert.equal(votingOpen.value, 'FALSE');

    const seasonStarted = store.settings.find(s => s.key === 'SEASON_STARTED');
    assert.equal(seasonStarted.value, 'TRUE');
  });

  it('rejects missing admin token', async () => {
    await assert.rejects(
      () => handleStartNewSeason({}, env),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  it('rejects wrong admin token', async () => {
    await assert.rejects(
      () => handleStartNewSeason({ adminToken: 'wrong-token' }, env),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );
  });

  it('increments season ID from highest existing', async () => {
    const tables = basicTables();
    tables.seasons.push({ id: 10, name: 'Season 10', created_date: '2026-01-01' });
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({ adminToken: 'test-secret-123' }, env);
    assert.equal(result.seasonId, 11);
    assert.equal(result.seasonName, 'Season 11');
  });

  it('works with empty seasons table', async () => {
    db = createMockDb(emptyTables());
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({ adminToken: 'test-secret-123' }, env);
    assert.equal(result.seasonId, 1);
    assert.equal(result.seasonName, 'Season 1');
  });

  it('activates existing season when seasonId is provided', async () => {
    const tables = basicTables();
    tables.seasons.push({ id: 7, name: 'Season 7', created_date: null });
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({ adminToken: 'test-secret-123', seasonId: 7 }, env);
    assert.equal(result.seasonId, 7);

    const store = db.getStore();
    const seasons7 = store.seasons.filter(s => s.id === 7);
    assert.equal(seasons7.length, 1, 'should not create duplicate season 7');

    const activeSeason = store.settings.find(s => s.key === 'ACTIVE_SEASON_ID');
    assert.equal(activeSeason.value, '7');
  });

  it('normalizes prefixed string seasonId "S7"', async () => {
    const tables = basicTables();
    tables.seasons.push({ id: 7, name: 'Season 7', created_date: null });
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({ adminToken: 'test-secret-123', seasonId: 'S7' }, env);
    assert.equal(result.seasonId, 7, 'string prefix form accepted');
    assert.equal(db.getStore().settings.find(s => s.key === 'ACTIVE_SEASON_ID').value, '7');
  });

  it('rejects unparseable seasonId with 400', async () => {
    await assert.rejects(
      () => handleStartNewSeason({ adminToken: 'test-secret-123', seasonId: 'banana' }, env),
      (err) => {
        assert.equal(err.status, 400);
        assert.match(err.message, /seasonId/i);
        return true;
      }
    );
  });

  it('uses 11 / 7 defaults when no config is supplied', async () => {
    const result = await handleStartNewSeason({ adminToken: 'test-secret-123' }, env);

    assert.equal(result.length, 11);
    assert.equal(result.topResults, 7);
    const season = db.getStore().seasons.find(s => s.id === 7);
    assert.equal(season.length, 11);
    assert.equal(season.top_results, 7);
  });

  it('writes explicit seasonLength and topResults into the new season', async () => {
    const result = await handleStartNewSeason({
      adminToken: 'test-secret-123', seasonLength: 13, topResults: 9,
    }, env);

    assert.equal(result.length, 13);
    assert.equal(result.topResults, 9);
    const season = db.getStore().seasons.find(s => s.id === 7);
    assert.equal(season.length, 13);
    assert.equal(season.top_results, 9);
  });

  it('updates config of an existing season only for supplied values', async () => {
    const tables = basicTables();
    tables.seasons.push({ id: 7, name: 'Season 7', created_date: null, length: 15, top_results: 10 });
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({
      adminToken: 'test-secret-123', seasonId: 'S7', seasonLength: 11,
    }, env);

    const seasons7 = db.getStore().seasons.filter(s => s.id === 7);
    assert.equal(seasons7.length, 1);
    assert.equal(seasons7[0].length, 11);
    assert.equal(seasons7[0].top_results, 10);
    assert.equal(result.length, 11);
    assert.equal(result.topResults, 10);
  });

  it('leaves an existing season config untouched when none is supplied', async () => {
    const tables = basicTables();
    tables.seasons.push({ id: 7, name: 'Season 7', created_date: null, length: 15, top_results: 10 });
    db = createMockDb(tables);
    env = { DB: db, ADMIN_SECRET: 'test-secret-123' };

    const result = await handleStartNewSeason({ adminToken: 'test-secret-123', seasonId: 7 }, env);

    const season = db.getStore().seasons.find(s => s.id === 7);
    assert.equal(season.length, 15);
    assert.equal(season.top_results, 10);
    assert.equal(result.length, 15);
    assert.equal(result.topResults, 10);
  });

  it('rejects invalid seasonLength and topResults with 400', async () => {
    for (const field of ['seasonLength', 'topResults']) {
      for (const value of [0, -1, 1.5, 'banana', true]) {
        await assert.rejects(
          () => handleStartNewSeason({ adminToken: 'test-secret-123', [field]: value }, env),
          (err) => {
            assert.equal(err.status, 400);
            assert.match(err.message, /positive integer/);
            return true;
          }
        );
      }
    }
  });
});
