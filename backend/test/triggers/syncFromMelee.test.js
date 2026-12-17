import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockDb } from '../helpers/mock-db.js';
import { basicTables } from '../helpers/fixtures.js';
import { syncFromMelee, shouldAdvance, isPrimaryFire } from '../../src/triggers/syncFromMelee.js';
import { getSettings } from '../../src/db/queries.js';

function makeTables(overrides = {}) {
  const t = basicTables();
  t.melee_tournaments = [];
  t.season_standings = [];
  t.match_results = [];
  if (overrides.settings) t.settings = overrides.settings;
  if (overrides.melee_tournaments) t.melee_tournaments = overrides.melee_tournaments;
  if (overrides.season_standings) t.season_standings = overrides.season_standings;
  if (overrides.match_results) t.match_results = overrides.match_results;
  return t;
}

function withSeasonStarted(tables) {
  const settings = tables.settings.map(s =>
    s.key === 'SEASON_STARTED' ? { ...s, value: 'TRUE' } : s
  );
  if (!settings.find(s => s.key === 'SEASON_STARTED')) {
    settings.push({ key: 'SEASON_STARTED', value: 'TRUE' });
  }
  return { ...tables, settings };
}

const TOURNAMENTS = [
  { ID: 100, Name: 'SWU Wednesday league season 6 01/01 (week 1)', StartDate: '2026-01-01T19:00:00' },
  { ID: 101, Name: 'SWU Wednesday league season 6 08/01 (week 2)', StartDate: '2026-01-08T19:00:00' },
  { ID: 102, Name: 'SWU Wednesday league season 6 15/01 (week 3)', StartDate: '2026-01-15T19:00:00' },
];

const STANDINGS = [
  { Rank: 1, Points: 9, MatchWins: 3, MatchDraws: 0, MatchLosses: 0, GameWins: 6, GameLosses: 1, Team: { Players: [{ Username: 'alice42', ID: 'g1' }] } },
  { Rank: 2, Points: 6, MatchWins: 2, MatchDraws: 0, MatchLosses: 1, GameWins: 4, GameLosses: 3, Team: { Players: [{ Username: 'bob55', ID: 'g2' }] } },
  { Rank: 3, Points: 3, MatchWins: 1, MatchDraws: 0, MatchLosses: 2, GameWins: 2, GameLosses: 4, Team: { Players: [{ Username: 'charlie99', ID: 'g3' }] } },
];

const MATCHES = [
  { ID: 500, Competitors: [
    { Team: { Players: [{ Username: 'alice42', ID: 'g1' }] }, GameWins: 2, GameByes: 0 },
    { Team: { Players: [{ Username: 'bob55', ID: 'g2' }] }, GameWins: 1, GameByes: 0 },
  ], WinnerId: 'g1', ByeReason: null },
  { ID: 501, Competitors: [
    { Team: { Players: [{ Username: 'alice42', ID: 'g1' }] }, GameWins: 2, GameByes: 0 },
    { Team: { Players: [{ Username: 'charlie99', ID: 'g3' }] }, GameWins: 0, GameByes: 0 },
  ], WinnerId: 'g1', ByeReason: null },
  { ID: 502, Competitors: [
    { Team: { Players: [{ Username: 'bob55', ID: 'g2' }] }, GameWins: 2, GameByes: 0 },
    { Team: { Players: [{ Username: 'charlie99', ID: 'g3' }] }, GameWins: 1, GameByes: 0 },
  ], WinnerId: 'g2', ByeReason: null },
];

function buildMockFetch(overrides = {}) {
  const tournaments = overrides.tournaments || TOURNAMENTS;
  const standings = overrides.standings || STANDINGS;
  const matches = overrides.matches || MATCHES;
  const calls = [];

  const mockFetch = async (url) => {
    calls.push(url);
    if (url.includes('/api/tournament/list')) {
      const list = tournaments.map(t => ({ Status: 4, ...t }));
      return { ok: true, status: 200, text: async () => JSON.stringify({ Content: list, TotalCount: list.length }) };
    }
    if (url.includes('/api/standing/list/current/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ Content: standings }) };
    }
    if (url.includes('/api/match/list/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ Content: matches }) };
    }
    return { ok: false, status: 404, text: async () => 'Not found' };
  };

  return { mockFetch, calls };
}

function makeMockClient(fetchFn) {
  return class {
    async listTournaments() {
      const r = await fetchFn('https://melee.gg/api/tournament/list');
      return JSON.parse(await r.text());
    }
    async getStandings(id) {
      const r = await fetchFn(`https://melee.gg/api/standing/list/current/${id}`);
      return JSON.parse(await r.text());
    }
    async getMatches(id) {
      const r = await fetchFn(`https://melee.gg/api/match/list/${id}`);
      return JSON.parse(await r.text());
    }
  };
}

describe('triggers/syncFromMelee', () => {
  let db;
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('post-close: syncs data and materializes Champion if cut data arrives after close', async () => {
    const tables = makeTables();
    tables.settings = tables.settings.map(s => {
      if (s.key === 'SEASON_STARTED') return { ...s, value: 'FALSE' };
      if (s.key === 'CURRENT_WEEK') return { ...s, value: 'Season Ended' };
      return s;
    });
    tables.melee_tournaments = [
      { melee_id: 200, season_id: 6, round: 12, name: 'SWU Wednesday league season 6 Top 8', date: '2026-09-09', phase: 'cut' },
    ];
    tables.season_standings = [
      { season_id: 6, round: 12, player_id: 'P005', wins: 4, losses: 1, draws: 0, match_points: 12, rank: 1 },
    ];
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: [] });
    globalThis.fetch = mockFetch;

    const result = await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-09-23T20:15:00Z' });
    assert.equal(result.status, 'post-close-sync');
    const champion = db.getStore().awards.find(a => a.award_name === 'Galactic Champion' && a.season_id === 6);
    assert.ok(champion, 'Champion materialized during post-close sync');
    assert.equal(champion.player_id, 'P005');
    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Season Ended', 'lifecycle untouched');
  });

  it('post-close: no-op when Champion already exists', async () => {
    const tables = makeTables();
    tables.settings = tables.settings.map(s => {
      if (s.key === 'SEASON_STARTED') return { ...s, value: 'FALSE' };
      if (s.key === 'CURRENT_WEEK') return { ...s, value: 'Season Ended' };
      return s;
    });
    tables.awards = [
      { season_id: 6, award_name: 'Galactic Champion', player_id: 'P005', score: 1 },
    ];
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: [] });
    globalThis.fetch = mockFetch;

    const result = await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-09-23T20:15:00Z' });
    assert.equal(result.status, 'post-close-sync');
    const awardsBefore = db.getStore().awards.filter(a => a.season_id === 6).length;
    assert.equal(awardsBefore, 1, 'no extra awards written');
  });

  it('fetches tournaments and stores in melee_tournaments', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const { mockFetch } = buildMockFetch();
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    assert.ok(store.melee_tournaments.length > 0);
    assert.equal(store.melee_tournaments[0].melee_id, 100);
    assert.equal(store.melee_tournaments[0].season_id, 6);
    assert.equal(store.melee_tournaments[0].round, 1);
  });

  it('filters out non-league tournaments', async () => {
    const mixed = [
      { ID: 100, Name: 'SWU Wednesday league season 6 01/01 (week 1)', StartDate: '2026-01-01T19:00:00' },
      { ID: 200, Name: 'SWU TWI Store Championship', StartDate: '2026-01-02T19:00:00' },
      { ID: 201, Name: 'SWU Wednesday league season 6 TOP 8 08/01', StartDate: '2026-01-08T19:00:00' },
      { ID: 202, Name: 'SWU Wednesday league season 6 clone 15/01', StartDate: '2026-01-15T19:00:00' },
    ];
    db = createMockDb(withSeasonStarted(makeTables()));
    const { mockFetch } = buildMockFetch({ tournaments: mixed });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    const ids = store.melee_tournaments.map(t => t.melee_id);
    assert.ok(ids.includes(100), 'league tournament kept');
    assert.ok(!ids.includes(200), 'store championship excluded');
    assert.ok(ids.includes(201), 'TOP 8 included');
    assert.ok(!ids.includes(202), 'clone excluded');
  });

  it('stores standings in season_standings', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    assert.ok(store.season_standings.length > 0);
    const alice = store.season_standings.find(s => s.player_id === 'P001');
    assert.ok(alice);
    assert.equal(alice.wins, 3);
    assert.equal(alice.rank, 1);
  });

  it('stores matches in match_results', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    assert.ok(store.match_results.length > 0);
    const aliceVsBob = store.match_results.find(m =>
      (m.player1_id === 'P001' && m.player2_id === 'P002') ||
      (m.player1_id === 'P002' && m.player2_id === 'P001')
    );
    assert.ok(aliceVsBob);
    assert.equal(aliceVsBob.winner_id, 'P001');
  });

  it('records attendance for players in standings', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    const week1 = store.attendance.filter(a => a.season_id === 6 && a.week === 1);
    assert.ok(week1.length >= 3);
  });

  it('opens voting on first run (VOTING_OPEN=FALSE → TRUE)', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'VOTING_OPEN' ? { ...s, value: 'FALSE' } : s
    );
    tables.attendance.push({ season_id: 6, week: 3, player_id: 'P001' });
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    const lateTime = '2026-07-01T20:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: lateTime });

    const settings = await getSettings(db);
    assert.equal(settings.VOTING_OPEN, 'TRUE');
    assert.equal(settings.CURRENT_WEEK, 'Week 3', 'Week not advanced on first run');
  });

  it('advances week on subsequent runs', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch();
    globalThis.fetch = mockFetch;

    const lateTime = '2026-07-01T20:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: lateTime });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 3');
  });

  it('ends season when nextWeek > season length', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 11' } : s
    );
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch();
    globalThis.fetch = mockFetch;

    const lateTime = '2026-07-01T20:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: lateTime });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Season Ended');
    assert.equal(settings.VOTING_OPEN, 'FALSE');
    assert.equal(settings.SEASON_STARTED, 'FALSE');
  });

  it('advances when few tournaments exist on Melee yet', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    const lateTime = '2026-07-01T21:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: lateTime });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 3', 'must advance, not end — SEASON_LENGTH=11 floors the dynamic count');
    assert.equal(settings.SEASON_STARTED, 'TRUE');
    assert.equal(settings.VOTING_OPEN, 'TRUE');
  });

  it('refreshes awards after sync', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.awards = [];
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const store = db.getStore();
    assert.ok(store.awards.filter(a => a.award_name === 'Galactic Schemer').length > 0);
    assert.ok(store.awards.filter(a => a.award_name === 'Galactic Ambassador').length > 0);
  });

  it('re-activates inactive players who attend', async () => {
    const tables = withSeasonStarted(makeTables());
    db = createMockDb(tables);
    db.getStore().players.find(p => p.id === 'P005').active = 0;

    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const players = db.getStore().players;
    assert.equal(players.find(p => p.id === 'P001').active, 1, 'Alice active (attended)');
    assert.equal(players.find(p => p.id === 'P005').active, 0, 'Eve stays inactive (did not attend)');
  });

  it('stores a new second night as round 2 when round 1 is already synced (no collision)', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 1' } : s
    );
    tables.melee_tournaments = [
      { melee_id: 100, season_id: 6, round: 1, name: TOURNAMENTS[0].Name, date: TOURNAMENTS[0].StartDate, phase: 'regular' },
    ];
    tables.season_standings = [
      { season_id: 6, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
    ];
    tables.match_results = [
      { season_id: 6, round: 1, melee_match_id: 'r1m1', player1_id: 'P001', player2_id: 'P002', winner_id: 'P001', result: '2-0', is_bye: 0 },
    ];
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 2) });
    globalThis.fetch = mockFetch;

    const result = await syncFromMelee({ DB: db }, {
      MeleeClient: makeMockClient(mockFetch),
      now: '2026-07-08T20:15:00Z',
    });

    const store = db.getStore();
    const week2 = store.melee_tournaments.find(t => t.melee_id === 101);
    assert.ok(week2, 'second-night tournament stored');
    assert.equal(week2.round, 2, 'numbered after existing round 1, not collided onto it');
    assert.equal(store.season_standings.filter(s => s.round === 2).length, 3, 'week 2 standings synced');
    assert.equal(store.match_results.filter(m => m.round === 2).length, 3, 'week 2 matches synced');
    assert.ok(store.attendance.some(a => a.week === 2), 'week 2 attendance recorded');
    assert.equal(result.status, 'advanced');
    assert.equal(result.week, 2, 'advance respects the freshly synced round');
  });

  it('listTournaments failure → aborts before advance, no crash, no writes', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    db = createMockDb(tables);
    const failingClient = class {
      async listTournaments() { throw new Error('API down'); }
      async getStandings() { return { Content: [] }; }
      async getMatches() { return { Content: [] }; }
    };

    const lateTime = '2026-07-01T20:15:00Z';
    const result = await syncFromMelee({ DB: db }, { MeleeClient: failingClient, now: lateTime });

    assert.equal(result.status, 'fetch-failed');
    const store = db.getStore();
    assert.equal(store.melee_tournaments.length, 0, 'No tournaments stored');
    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 2', 'Week NOT advanced on list-fetch failure');
    assert.ok(!settings.LAST_ADVANCED, 'LAST_ADVANCED not stamped → backup cron can retry');
  });

  it('getStandings failure → skips tournament, continues', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const partialClient = class {
      async listTournaments() {
        return { Content: [TOURNAMENTS[0]], TotalCount: 1 };
      }
      async getStandings() { throw new Error('Standings API down'); }
      async getMatches() { return { Content: [] }; }
    };

    await syncFromMelee({ DB: db }, { MeleeClient: partialClient });

    const store = db.getStore();
    assert.equal(store.season_standings.length, 0, 'No standings stored');
    assert.equal(store.match_results.length, 0, 'Matches skipped too (continue skips entire tournament)');
  });

  it('getMatches failure → skips matches, continues', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const partialClient = class {
      async listTournaments() {
        return { Content: [{ Status: 4, ...TOURNAMENTS[0] }], TotalCount: 1 };
      }
      async getStandings() {
        return { Content: STANDINGS };
      }
      async getMatches() { throw new Error('Matches API down'); }
    };

    await syncFromMelee({ DB: db }, { MeleeClient: partialClient });

    const store = db.getStore();
    assert.ok(store.season_standings.length > 0, 'Standings still stored');
    assert.equal(store.match_results.length, 0, 'No matches stored');
  });

  it('syncs data only when SEASON_PAUSED=TRUE, no advance/open/close', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'VOTING_OPEN' ? { ...s, value: 'TRUE' } : s
    ).map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 1' } : s
    );
    tables.settings.push({ key: 'SEASON_PAUSED', value: 'TRUE' });
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 1', 'Week not advanced when paused');
    assert.equal(settings.VOTING_OPEN, 'TRUE', 'Voting not opened/closed when paused');
    const store = db.getStore();
    assert.ok(store.season_standings.length > 0, 'Data still synced');
  });

  it('does not advance when shouldAdvance gate rejects (too early)', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    const earlyTime = '2026-07-01T19:00:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: earlyTime });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 2', 'Week not advanced before 22:10 Stockholm');
  });

  it('does not advance when LAST_ADVANCED matches today', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    tables.settings.push({ key: 'LAST_ADVANCED', value: '2026-07-01' });
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    const lateTime = '2026-07-01T20:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: lateTime });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 2', 'Week not advanced when LAST_ADVANCED matches today');
  });

  it('does not advance on a non-league night even after 22:10 (manual triggerWeeklyCycle guard)', async () => {
    const tables = withSeasonStarted(makeTables());
    tables.settings = tables.settings.map(s =>
      s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
    );
    tables.settings.push({ key: 'LAST_ADVANCED', value: '2026-09-09' });
    db = createMockDb(tables);
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    const tuesdayNight = '2026-09-15T20:15:00Z';
    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: tuesdayNight });

    const settings = await getSettings(db);
    assert.equal(settings.CURRENT_WEEK, 'Week 2', 'Week must not advance on a Tuesday, only after a league night');
    assert.equal(settings.LAST_ADVANCED, '2026-09-09', 'LAST_ADVANCED marker untouched by non-league-night run');
  });

  describe('shouldAdvance league-night gate', () => {
    it('advances on Wednesday after 22:10 Stockholm with stale marker', () => {
      assert.equal(shouldAdvance('2026-09-16T20:15:00Z', '2026-09-09'), true);
    });
    it('rejects Tuesday night (S7 week-2 premature-advance incident)', () => {
      assert.equal(shouldAdvance('2026-09-15T20:15:00Z', '2026-09-09'), false);
    });
    it('rejects Thursday even after 22:10', () => {
      assert.equal(shouldAdvance('2026-09-17T20:15:00Z', '2026-09-09'), false);
    });
    it('rejects Wednesday before 22:10', () => {
      assert.equal(shouldAdvance('2026-09-16T19:00:00Z', '2026-09-09'), false);
    });
    it('rejects same-day double advance', () => {
      assert.equal(shouldAdvance('2026-09-16T21:15:00Z', '2026-09-16'), false);
    });
  });

  describe('isPrimaryFire (two-try fire slots, DST-symmetric)', () => {
    it('summer: 20:15Z = 22:15 CEST is try 1; 21:15Z = 23:15 is try 2', () => {
      assert.equal(isPrimaryFire('2026-07-01T20:15:00Z'), true);
      assert.equal(isPrimaryFire('2026-07-01T21:15:00Z'), false);
    });

    it('winter: 21:15Z = 22:15 CET is try 1; 22:15Z = 23:15 is try 2', () => {
      assert.equal(isPrimaryFire('2026-01-07T21:15:00Z'), true);
      assert.equal(isPrimaryFire('2026-01-07T22:15:00Z'), false);
    });

    it('boundary at 23:10 local: before = try 1, at/after = try 2', () => {
      assert.equal(isPrimaryFire('2026-07-01T21:09:00Z'), true);
      assert.equal(isPrimaryFire('2026-07-01T21:10:00Z'), false);
    });
  });

  describe('award lifecycle (fully-synced season)', () => {
    function fullySyncedTables() {
      const tables = withSeasonStarted(makeTables());
      tables.melee_tournaments = [
        { melee_id: 100, season_id: 6, round: 1, name: 'SWU Wednesday league season 6 01/07 (week 1)', date: '2026-07-01', phase: 'regular' },
        { melee_id: 101, season_id: 6, round: 2, name: 'SWU Wednesday league season 6 08/07 (week 2)', date: '2026-07-08', phase: 'regular' },
        { melee_id: 102, season_id: 6, round: 3, name: 'SWU Wednesday league season 6 15/07 (week 3)', date: '2026-07-15', phase: 'regular' },
        { melee_id: 50, season_id: 5, round: 1, name: 'SWU Wednesday league season 5 01/01 (week 1)', date: '2026-01-01', phase: 'regular' },
      ];
      tables.season_standings = [
        { season_id: 6, round: 1, player_id: 'P001', wins: 0, losses: 3, draws: 0, match_points: 10, rank: 1 },
        { season_id: 6, round: 1, player_id: 'P003', wins: 1, losses: 2, draws: 0, match_points: 5, rank: 2 },
        { season_id: 6, round: 1, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 0, rank: 3 },
        { season_id: 6, round: 2, player_id: 'P001', wins: 0, losses: 3, draws: 0, match_points: 10, rank: 1 },
        { season_id: 6, round: 2, player_id: 'P003', wins: 1, losses: 2, draws: 0, match_points: 5, rank: 2 },
        { season_id: 6, round: 2, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 0, rank: 3 },
        { season_id: 6, round: 3, player_id: 'P002', wins: 3, losses: 0, draws: 0, match_points: 12, rank: 1 },
        { season_id: 6, round: 3, player_id: 'P003', wins: 0, losses: 3, draws: 0, match_points: 0, rank: 2 },
        { season_id: 6, round: 3, player_id: 'P001', wins: 0, losses: 3, draws: 0, match_points: 0, rank: 3 },
        { season_id: 5, round: 1, player_id: 'P001', wins: 3, losses: 0, draws: 0, match_points: 9, rank: 1 },
        { season_id: 5, round: 1, player_id: 'P002', wins: 2, losses: 1, draws: 0, match_points: 6, rank: 2 },
        { season_id: 5, round: 1, player_id: 'P003', wins: 1, losses: 2, draws: 0, match_points: 3, rank: 3 },
      ];
      tables.match_results = [
        { season_id: 6, round: 1, melee_match_id: 'bh1', player1_id: 'P004', player2_id: 'P001', winner_id: 'P004', result: '2-1', is_bye: 0 },
        { season_id: 6, round: 2, melee_match_id: 'm2', player1_id: 'P001', player2_id: 'P002', winner_id: 'P001', result: '2-0', is_bye: 0 },
        { season_id: 6, round: 3, melee_match_id: 'm3', player1_id: 'P003', player2_id: 'P001', winner_id: 'P003', result: '2-1', is_bye: 0 },
      ];
      return tables;
    }

    function emptyListClient() {
      return class {
        async listTournaments() { return { Content: [], TotalCount: 0 }; }
        async getStandings() { return { Content: [] }; }
        async getMatches() { return { Content: [] }; }
      };
    }

    it('writes A New Hope climbers, Bounty Hunter, and refreshed Ruler podiums', async () => {
      db = createMockDb(fullySyncedTables());
      const result = await syncFromMelee(
        { DB: db },
        { MeleeClient: emptyListClient(), now: '2026-07-15T21:15:00Z' }
      );
      assert.equal(result.status, 'advanced');
      assert.equal(result.week, 4);

      const awards = db.getStore().awards;
      const newHope = awards.filter(a => a.award_name === 'A New Hope' && a.season_id === 6);
      assert.ok(newHope.length > 0, 'A New Hope podium written (climbers exist)');
      const nhIds = newHope.map(a => a.player_id);
      assert.ok(nhIds.includes('P002') && nhIds.includes('P003'), 'mid→final climbers P002/P003 recognized');
      assert.ok(!nhIds.includes('P001'), 'P001 fell (mid 1 → final 3), not a climber');

      const bh = awards.find(a => a.award_name === 'Bounty Hunter' && a.season_id === 6);
      assert.ok(bh, 'Bounty Hunter podium written');
      assert.equal(bh.player_id, 'P004', 'P004 beat last season top-4 member P001');
      assert.equal(bh.score, 1);

      const ruler = awards.filter(a => a.award_name === 'Galactic Ruler' && a.season_id === 6).sort((a, b) => b.score - a.score);
      assert.equal(ruler[0].player_id, 'P002', 'season-table best-X winner takes Ruler');
      assert.equal(ruler[0].score, 21);
    });

    it('writes Galactic Champion when the season ends after a cut event', async () => {
      const tables = fullySyncedTables();
      tables.settings = tables.settings.map(s =>
        s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 11' } : s
      );
      tables.melee_tournaments.push(
        { melee_id: 200, season_id: 6, round: 12, name: 'SWU Wednesday league season 6 Top 8', date: '2026-09-09', phase: 'cut' }
      );
      tables.season_standings.push(
        { season_id: 6, round: 12, player_id: 'P005', wins: 4, losses: 1, draws: 0, match_points: 12, rank: 1 },
        { season_id: 6, round: 12, player_id: 'P002', wins: 3, losses: 2, draws: 0, match_points: 9, rank: 2 }
      );
      db = createMockDb(tables);
      const result = await syncFromMelee(
        { DB: db },
        { MeleeClient: emptyListClient(), now: '2026-09-09T20:15:00Z' }
      );
      assert.equal(result.status, 'season-ended');
      const champion = db.getStore().awards.find(a => a.award_name === 'Galactic Champion' && a.season_id === 6);
      assert.ok(champion, 'Champion award materialized at close');
      assert.equal(champion.player_id, 'P005');
      const settings = await getSettings(db);
      assert.equal(settings.CURRENT_WEEK, 'Season Ended');
    });

    it('close defers Galactic Champion while the cut event is still running; post-close fire fills it when Ended', async () => {
      const cutStandings = [
        { Rank: 1, Points: 12, MatchWins: 4, MatchDraws: 0, MatchLosses: 1, Team: { Players: [{ Username: 'eve00' }] } },
        { Rank: 2, Points: 9, MatchWins: 3, MatchDraws: 0, MatchLosses: 2, Team: { Players: [{ Username: 'alice42' }] } },
      ];
      const cutTournament = { ID: 200, Name: 'SWU Wednesday league season 6 Top 8', StartDate: '2026-09-09T19:00:00' };

      const tables = fullySyncedTables();
      tables.settings = tables.settings.map(s =>
        s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 11' } : s
      );
      tables.melee_tournaments.push(
        { melee_id: 200, season_id: 6, round: 12, name: 'SWU Wednesday league season 6 Top 8', date: '2026-09-09', phase: 'cut' }
      );
      db = createMockDb(tables);

      const f1 = buildMockFetch({ tournaments: [{ ...cutTournament, Status: 2 }], standings: cutStandings, matches: [] });
      globalThis.fetch = f1.mockFetch;
      const result1 = await syncFromMelee(
        { DB: db },
        { MeleeClient: makeMockClient(f1.mockFetch), now: '2026-09-09T20:15:00Z' }
      );
      assert.equal(result1.status, 'season-ended');
      assert.ok(!db.getStore().awards.find(a => a.award_name === 'Galactic Champion' && a.season_id === 6),
        'Champion must NOT materialize from a mid-bracket snapshot');
      assert.ok(!db.getStore().season_standings.find(s => s.round === 12),
        'a running cut writes nothing — mid-event fetch is what froze night 9 (2026-11-04)');
      assert.equal(f1.calls.filter(u => u.includes('/standing/')).length, 0,
        'not-Ended source is never fetched');

      const f2 = buildMockFetch({ tournaments: [{ ...cutTournament, Status: 4, StatusDescription: 'Ended' }], standings: cutStandings, matches: [] });
      globalThis.fetch = f2.mockFetch;
      const result2 = await syncFromMelee(
        { DB: db },
        { MeleeClient: makeMockClient(f2.mockFetch), now: '2026-09-10T05:00:00Z' }
      );
      assert.equal(result2.status, 'post-close-sync');
      const champion = db.getStore().awards.find(a => a.award_name === 'Galactic Champion' && a.season_id === 6);
      assert.ok(champion, 'Champion materializes once the bracket is Ended');
      assert.equal(champion.player_id, 'P005', 'from the final standings, not the semifinal leader');
    });

    it('race guard skips advance when LAST_ADVANCED changed mid-run', async () => {
      const tables = fullySyncedTables();
      tables.settings = tables.settings.map(s =>
        s.key === 'CURRENT_WEEK' ? { ...s, value: 'Week 2' } : s
      );
      db = createMockDb(tables);
      const store = db.getStore();
      let stamped = false;

      const racingClient = class {
        async listTournaments() {
          if (!stamped) {
            stamped = true;
            store.settings.push({ key: 'LAST_ADVANCED', value: '2026-07-15' });
          }
          return { Content: [], TotalCount: 0 };
        }
        async getStandings() { return { Content: [] }; }
        async getMatches() { return { Content: [] }; }
      };

      const result = await syncFromMelee({ DB: db }, { MeleeClient: racingClient, now: '2026-07-15T20:15:00Z' });
      assert.equal(result.status, 'synced-no-advance');
      assert.equal(result.reason, 'race-guard');
      const settings = await getSettings(db);
      assert.equal(settings.CURRENT_WEEK, 'Week 2', 'stale run must not clobber the concurrent advance');
    });
  });

  describe('retry fire and drift self-heal', () => {
    function emptyClient() {
      return class {
        async listTournaments() { return { Content: [], TotalCount: 0 }; }
        async getStandings() { return { Content: [] }; }
        async getMatches() { return { Content: [] }; }
      };
    }

    function withVoting(tables, open) {
      tables.settings = tables.settings.map(s =>
        s.key === 'VOTING_OPEN' ? { ...s, value: open ? 'TRUE' : 'FALSE' } : s
      );
      return tables;
    }

    function withWeek(tables, week) {
      tables.settings = tables.settings.map(s =>
        s.key === 'CURRENT_WEEK' ? { ...s, value: week } : s
      );
      return tables;
    }

    function regularTournaments(rounds) {
      return rounds.map(r => ({
        melee_id: 300 + r, season_id: 6, round: r,
        name: `SWU Wednesday league season 6 0${r}/07`, date: `2026-07-${String(r).padStart(2, '0')}`, phase: 'regular',
      }));
    }

    function attendanceFor(weeks) {
      return weeks.flatMap(w => ['P001', 'P002'].map(pid => ({ season_id: 6, week: w, player_id: pid })));
    }

    it('Thursday retry fire opens voting once week data exists, without advancing', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 3'), false);
      tables.melee_tournaments = regularTournaments([1, 2, 3]);
      tables.attendance = attendanceFor([1, 2, 3]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-02T07:00:00Z' });

      assert.equal(result.status, 'voting-opened');
      const settings = await getSettings(db);
      assert.equal(settings.VOTING_OPEN, 'TRUE');
      assert.equal(settings.CURRENT_WEEK, 'Week 3', 'retry fire must not advance the week');
    });

    it('Thursday retry fire without week data leaves voting closed', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 3'), false);
      tables.melee_tournaments = regularTournaments([1, 2]);
      tables.attendance = attendanceFor([1, 2]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-02T07:00:00Z' });

      assert.equal(result.status, 'synced-no-advance');
      const settings = await getSettings(db);
      assert.equal(settings.VOTING_OPEN, 'FALSE', 'no data + off-gate time → voting stays closed');
      assert.equal(settings.CURRENT_WEEK, 'Week 3');
    });

    it('Wednesday retry fire still opens voting with no data for the week (fallback)', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 3'), false);
      tables.melee_tournaments = regularTournaments([1, 2]);
      tables.attendance = attendanceFor([1, 2]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T21:15:00Z' });

      assert.equal(result.status, 'voting-opened', 'try 2 opens even without data (late-results fallback)');
    });

    it('retry fire never advances an already-open window', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 2'), true);
      tables.melee_tournaments = regularTournaments([1, 2, 3]);
      tables.attendance = attendanceFor([1, 2, 3]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-02T07:00:00Z' });

      assert.equal(result.status, 'synced-no-advance');
      const settings = await getSettings(db);
      assert.equal(settings.CURRENT_WEEK, 'Week 2', 'Thursday must not advance');
    });

    it('drift self-heal jumps to the latest attended regular round', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 1'), true);
      tables.melee_tournaments = regularTournaments([1, 2, 3]);
      tables.attendance = attendanceFor([1, 2, 3]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

      assert.equal(result.status, 'advanced');
      assert.equal(result.week, 3, 'behind by two nights → realigns in one advance');
      const settings = await getSettings(db);
      assert.equal(settings.CURRENT_WEEK, 'Week 3');
    });

    it('self-heal ignores cut/side attendance — no premature season end', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 10'), true);
      tables.melee_tournaments = [
        ...regularTournaments([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
        { melee_id: 999, season_id: 6, round: 12, name: 'SWU Wednesday league season 6 TOP 4', date: '2026-09-02', phase: 'cut' },
      ];
      tables.attendance = [...attendanceFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])];
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

      assert.equal(result.status, 'advanced');
      assert.equal(result.week, 11, 'advance capped at latest REGULAR attended round');
      const settings = await getSettings(db);
      assert.equal(settings.CURRENT_WEEK, 'Week 11');
      assert.equal(settings.VOTING_OPEN, 'TRUE', 'season not ended by cut attendance at round 12');
    });

    it('self-heal does not jump to created-but-unplayed rounds', async () => {
      const tables = withVoting(withWeek(makeTables(), 'Week 1'), true);
      tables.melee_tournaments = regularTournaments([1, 2, 3]);
      tables.attendance = attendanceFor([1, 2]);
      db = createMockDb(withSeasonStarted(tables));

      const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

      assert.equal(result.status, 'advanced');
      assert.equal(result.week, 2, 'round 3 exists but has no attendance → normal +1 advance only');
    });

    describe('two-try fire (deferral)', () => {
      function openWeek2NoNewData() {
        const tables = withVoting(withWeek(makeTables(), 'Week 2'), true);
        tables.melee_tournaments = regularTournaments([1, 2]);
        tables.attendance = attendanceFor([1, 2]);
        return withSeasonStarted(tables);
      }

      it('defers the advance on try 1 when the just-played round has no data', async () => {
        db = createMockDb(openWeek2NoNewData());

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

        assert.equal(result.status, 'synced-deferred');
        const settings = await getSettings(db);
        assert.equal(settings.CURRENT_WEEK, 'Week 2', 'try 1 without new-round data must not advance');
        assert.ok(!settings.LAST_ADVANCED, 'deferral must not stamp LAST_ADVANCED');
      });

      it('advances on try 2 even with no new data (fallback — never lose the week)', async () => {
        db = createMockDb(openWeek2NoNewData());

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T21:15:00Z' });

        assert.equal(result.status, 'advanced');
        assert.equal(result.week, 3);
        const settings = await getSettings(db);
        assert.equal(settings.CURRENT_WEEK, 'Week 3');
      });

      it('advances on try 1 immediately once the new round has data', async () => {
        const tables = withVoting(withWeek(makeTables(), 'Week 2'), true);
        tables.melee_tournaments = regularTournaments([1, 2, 3]);
        tables.attendance = attendanceFor([1, 2, 3]);
        db = createMockDb(withSeasonStarted(tables));

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

        assert.equal(result.status, 'advanced');
        assert.equal(result.week, 3);
      });

      it('winter symmetry: lone 20:15Z fire is pre-gate, 21:15Z defers, 22:15Z completes', async () => {
        db = createMockDb(openWeek2NoNewData());
        let result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-01-07T20:15:00Z' });
        assert.equal(result.status, 'synced-no-advance', '21:15 local is before the 22:10 gate');

        result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-01-07T21:15:00Z' });
        assert.equal(result.status, 'synced-deferred', '22:15 local try 1 without data defers');

        result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-01-07T22:15:00Z' });
        assert.equal(result.status, 'advanced', '23:15 local try 2 fallback advances');
        const settings = await getSettings(db);
        assert.equal(settings.CURRENT_WEEK, 'Week 3');
      });

      it('defers the first-run open on try 1 when the week has no data', async () => {
        const tables = withVoting(withWeek(makeTables(), 'Week 3'), false);
        tables.melee_tournaments = regularTournaments([1, 2]);
        tables.attendance = attendanceFor([1, 2]);
        db = createMockDb(withSeasonStarted(tables));

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

        assert.equal(result.status, 'synced-deferred');
        const settings = await getSettings(db);
        assert.equal(settings.VOTING_OPEN, 'FALSE', 'voting must not open on a data-less try 1');
      });

      it('opens the first run on try 2 even without data', async () => {
        const tables = withVoting(withWeek(makeTables(), 'Week 3'), false);
        tables.melee_tournaments = regularTournaments([1, 2]);
        tables.attendance = attendanceFor([1, 2]);
        db = createMockDb(withSeasonStarted(tables));

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T21:15:00Z' });

        assert.equal(result.status, 'voting-opened');
      });

      it('never defers the season close', async () => {
        const tables = withVoting(withWeek(makeTables(), 'Week 11'), true);
        tables.melee_tournaments = regularTournaments([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        tables.attendance = attendanceFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        db = createMockDb(withSeasonStarted(tables));

        const result = await syncFromMelee({ DB: db }, { MeleeClient: emptyClient(), now: '2026-07-01T20:15:00Z' });

        assert.equal(result.status, 'season-ended',
          'close-night target is a cut round (no regular attendance ever) — deferral must never block closing');
      });
    });
  });

  it('vote audit flags pre-existing violating votes when a week syncs late', async (t) => {
    const tables = withSeasonStarted(makeTables());
    tables.votes = [
      ...tables.votes,
      { id: 99, timestamp: '2026-07-01T21:00:00.000Z', updated_at: null, season_id: 6, week: 1, player_id: 'P004', leader_id: '1', opponent_id: 'P002' },
    ];
    db = createMockDb(tables);
    const warnSpy = t.mock.method(console, 'warn', () => {});
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T15:00:00Z' });

    const auditCall = warnSpy.mock.calls.find(c => String(c.arguments[0]).includes('[VoteAudit]'));
    assert.ok(auditCall, 'VoteAudit warn emitted when week data lands');
    assert.match(String(auditCall.arguments[0]), /non-attendee 1 \[P004\]/);
    assert.ok(!String(auditCall.arguments[0]).includes('P002'), 'audit line must not carry the nominee');
  });

  it('auto-creates unknown melee players from standings and matches (invariant 4)', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const ghostStandings = [
      { Rank: 1, Points: 9, MatchWins: 3, MatchDraws: 0, MatchLosses: 0, Team: { Players: [{ Username: 'alice42' }] } },
      { Rank: 2, Points: 6, MatchWins: 2, MatchDraws: 0, MatchLosses: 1, Team: { Players: [{ Username: 'ghost_player', DisplayName: 'Ghost Display' }] } },
    ];
    const ghostMatches = [
      { ID: 900, Competitors: [
        { Team: { Players: [{ Username: 'ghost_player', DisplayName: 'Ghost Display' }] }, GameWins: 2 },
        { Team: { Players: [{ Username: 'nobody_here' }] }, GameWins: 0 },
      ], ByeReason: null },
    ];
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1), standings: ghostStandings, matches: ghostMatches });
    globalThis.fetch = mockFetch;

    const result = await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T15:00:00Z' });

    assert.equal(result.status, 'synced-no-advance', 'gate not met at pinned afternoon time');
    const store = db.getStore();
    const ghost = store.players.find(p => p.melee_name === 'ghost_player');
    const nobody = store.players.find(p => p.melee_name === 'nobody_here');
    assert.ok(ghost, 'ghost_player auto-created');
    assert.equal(ghost.name, 'Ghost Display', 'display name preferred over username');
    assert.equal(ghost.active, 1);
    assert.ok(nobody, 'nobody_here auto-created from match');
    assert.equal(nobody.name, 'nobody_here', 'username fallback when no display name');
    assert.ok(store.season_standings.every(r => r.player_id), 'no null-player standings rows');
    assert.equal(store.season_standings.length, 2, 'roster-matched and auto-created standings stored');
    assert.equal(store.season_standings.find(s => s.rank === 2).player_id, ghost.id);
    assert.equal(store.match_results.length, 1, 'match between auto-created players stored');
    assert.equal(store.match_results[0].winner_id, ghost.id);
    const week1 = store.attendance.filter(a => a.season_id === 6 && a.week === 1);
    assert.ok(week1.some(a => a.player_id === ghost.id), 'auto-created player gets attendance');
  });

  it('re-activates a returning player who attends', async () => {
    db = createMockDb(withSeasonStarted(makeTables()));
    db.getStore().players.find(p => p.id === 'P002').active = 0;
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch) });

    assert.equal(db.getStore().players.find(p => p.id === 'P002').active, 1, 'bob55 attended → reactivated');
  });

  it('T3.3 logs auto-created players in the exact current format', async (t) => {
    db = createMockDb(withSeasonStarted(makeTables()));
    const logSpy = t.mock.method(console, 'log', () => {});
    const ghostStandings = [
      { Rank: 1, Points: 9, MatchWins: 3, MatchDraws: 0, MatchLosses: 0, Team: { Players: [{ Username: 'alice42' }] } },
      { Rank: 2, Points: 6, MatchWins: 2, MatchDraws: 0, MatchLosses: 1, Team: { Players: [{ Username: 'ghost_player', DisplayName: 'Ghost Display' }] } },
    ];
    const ghostMatches = [
      { ID: 900, Competitors: [
        { Team: { Players: [{ Username: 'ghost_player', DisplayName: 'Ghost Display' }] }, GameWins: 2 },
        { Team: { Players: [{ Username: 'nobody_here' }] }, GameWins: 0 },
      ], ByeReason: null },
    ];
    const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1), standings: ghostStandings, matches: ghostMatches });
    globalThis.fetch = mockFetch;

    await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T15:00:00Z' });

    const store = db.getStore();
    const ghost = store.players.find(p => p.melee_name === 'ghost_player');
    const nobody = store.players.find(p => p.melee_name === 'nobody_here');
    const autoCreateCall = logSpy.mock.calls
      .map(c => String(c.arguments[0]))
      .find(line => line.includes('Auto-created'));
    assert.ok(autoCreateCall, 'auto-create log emitted');
    assert.equal(
      autoCreateCall,
      `[SyncFromMelee] Auto-created 2 player(s) from Melee data: ${ghost.id} (ghost_player), ${nobody.id} (nobody_here)`
    );
  });

  describe('discovery reporting', () => {
    it('writes a discovery report with matched, skip counts and examples', async () => {
      const tables = withSeasonStarted(makeTables());
      db = createMockDb(tables);
      const mixed = [
        ...TOURNAMENTS.slice(0, 1),
        { ID: 999, Name: 'Random tournament', StartDate: '2026-07-01' },
        { ID: 998, Name: 'SWU Wednesday league season 5 10/6 (week 1)', StartDate: '2026-06-10' },
      ];
      const { mockFetch } = buildMockFetch({ tournaments: mixed });
      globalThis.fetch = mockFetch;

      await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T20:15:00Z' });

      const settings = await getSettings(db);
      assert.ok(settings.LAST_SYNC_REPORT, 'discovery report written');
      const report = JSON.parse(settings.LAST_SYNC_REPORT);
      assert.equal(report.seasonId, 6);
      assert.equal(report.matched, 1);
      assert.equal(report.skipped['not-league'], 1);
      assert.equal(report.skipped['other-season'], 1);
      assert.equal(report.examples.length, 2);
      assert.ok(report.at);
    });

    it('does not abort the lifecycle when the report write fails', async (t) => {
      t.mock.method(console, 'error', () => {});
      const tables = withSeasonStarted(makeTables());
      tables.settings = tables.settings.map(s =>
        s.key === 'VOTING_OPEN' ? { ...s, value: 'FALSE' } : s
      );
      db = createMockDb(tables);
      const baseBatch = db.batch.bind(db);
      db.batch = async (stmts) => {
        if (stmts.some(s => s._params?.includes('LAST_SYNC_REPORT'))) throw new Error('D1 write failed');
        return baseBatch(stmts);
      };
      const { mockFetch } = buildMockFetch({ tournaments: TOURNAMENTS.slice(0, 1) });
      globalThis.fetch = mockFetch;

      const result = await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T20:15:00Z' });

      assert.equal(result.status, 'synced-deferred', 'lifecycle ran after the report write failed');
      assert.equal((await getSettings(db)).VOTING_OPEN, 'FALSE');
    });

    it('warns when the active season has no discoverable tournaments', async (t) => {
      const warnSpy = t.mock.method(console, 'warn', () => {});
      const tables = withSeasonStarted(makeTables());
      db = createMockDb(tables);
      const { mockFetch } = buildMockFetch({
        tournaments: [{ ID: 999, Name: 'Random tournament', StartDate: '2026-07-01' }],
      });
      globalThis.fetch = mockFetch;

      await syncFromMelee({ DB: db }, { MeleeClient: makeMockClient(mockFetch), now: '2026-07-01T20:15:00Z' });

      assert.ok(warnSpy.mock.calls.some(c => String(c.arguments[0]).includes('No tournaments discovered')));
    });
  });
});
