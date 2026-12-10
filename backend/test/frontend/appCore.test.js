import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from '../helpers/read-source.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_DIR = join(__dirname, '../../../docs/app');

function loadCore() {
  const src = readSource(join(APP_DIR, 'app-core.js'));
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const raw = sandbox.LeagueCore;
  const wrapped = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === 'function') {
      wrapped[name] = (...args) => {
        const result = value(...args);
        return result === undefined ? undefined : structuredClone(result);
      };
    } else {
      wrapped[name] = value;
    }
  }
  return wrapped;
}

const core = loadCore();

describe('frontend/app-core', () => {
  it('core is DOM-free and side-effect-free (testable in a bare sandbox)', () => {
    const src = readSource(join(APP_DIR, 'app-core.js'));
    assert.ok(!/\bdocument\b|\bwindow\b|\blocalStorage\b/.test(src), 'app-core.js must not touch DOM globals');
    assert.equal(typeof core.mapSettings, 'function');
    assert.equal(typeof core.computeSubtitle, 'function');
    assert.equal(typeof core.isFreshCache, 'function');
    assert.equal(typeof core.resolvePlayerChoices, 'function');
    assert.equal(typeof core.leaderOptionLabel, 'function');
  });

  describe('leaderOptionLabel', () => {
    it('joins name and set with a hyphen', () => {
      assert.equal(core.leaderOptionLabel({ name: 'Admiral Ackbar', set: 'JTL' }), 'Admiral Ackbar - JTL');
    });

    it('plain name when set is missing', () => {
      assert.equal(core.leaderOptionLabel({ name: 'Yoda', set: null }), 'Yoda');
      assert.equal(core.leaderOptionLabel({ name: 'Yoda' }), 'Yoda');
    });

    it('empty for null leader', () => {
      assert.equal(core.leaderOptionLabel(null), '');
    });
  });

  describe('shouldShowVoteCta (vote-CTA visibility gate)', () => {
    it('shows when voting is open, linked, not yet voted, and player attended', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: false, attended: true }), true);
    });

    it('hides when player did not attend (attended false)', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: false, attended: false }), false);
    });

    it('shows when attendance is unknown (null) — grace mirrors validateVote', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: false, attended: null }), true);
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: false, attended: undefined }), true);
    });

    it('hides when voting is closed', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: false, linked: true, alreadyVoted: false, attended: true }), false);
    });

    it('hides when not linked', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: false, alreadyVoted: false, attended: true }), false);
    });

    it('hides when already voted', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: true, attended: true }), false);
    });

    it('hides for non-attendee even when other conditions pass', () => {
      assert.equal(core.shouldShowVoteCta({ votingOpen: true, linked: true, alreadyVoted: false, attended: false }), false,
        'this is the reported bug: CTA must not show for a non-attendee');
    });

    it('treats missing state object safely', () => {
      assert.equal(core.shouldShowVoteCta(), false);
      assert.equal(core.shouldShowVoteCta(null), false);
    });
  });

  describe('list expansion helpers (most-played leaders)', () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: String(i + 1) }));

    it('collapses to the limit, expands to all', () => {
      assert.equal(core.visibleListSlice(seven, 5, false).length, 5);
      assert.equal(core.visibleListSlice(seven, 5, true).length, 7);
    });

    it('non-array input yields empty slice', () => {
      assert.deepEqual(core.visibleListSlice(null, 5, false), []);
    });

    it('toggle labels mirror the standings pattern', () => {
      assert.equal(core.listToggleLabel(7, 5, false), 'Show all 7 leaders');
      assert.equal(core.listToggleLabel(7, 5, true), 'Show less');
    });

    it('toggle labels carry a custom noun for podium lists', () => {
      assert.equal(core.listToggleLabel(8, 3, false, 'players'), 'Show all 8 players');
      assert.equal(core.listToggleLabel(8, 3, true, 'players'), 'Show less');
    });
  });

  describe('mapSettings (backend sends UPPER_SNAKE keys)', () => {
    it('maps WEEKLY_DEADLINE_DAY/TIME and TIMEZONE to camelCase', () => {
      const mapped = core.mapSettings({
        WEEKLY_DEADLINE_DAY: 'Wednesday',
        WEEKLY_DEADLINE_TIME: '17:45',
        TIMEZONE: 'Europe/Stockholm',
      });
      assert.equal(mapped.weeklyDeadlineDay, 'Wednesday');
      assert.equal(mapped.weeklyDeadlineTime, '17:45');
      assert.equal(mapped.timezone, 'Europe/Stockholm');
    });

    it('passes through already-camelCase keys (backward compat)', () => {
      const mapped = core.mapSettings({ weeklyDeadlineDay: 'Thursday', weeklyDeadlineTime: '18:00' });
      assert.equal(mapped.weeklyDeadlineDay, 'Thursday');
      assert.equal(mapped.weeklyDeadlineTime, '18:00');
    });

    it('returns empty strings for missing settings', () => {
      assert.deepEqual(core.mapSettings(undefined), { weeklyDeadlineDay: '', weeklyDeadlineTime: '', timezone: '' });
      assert.deepEqual(core.mapSettings({}), { weeklyDeadlineDay: '', weeklyDeadlineTime: '', timezone: '' });
    });
  });

  describe('computeSubtitle (Season Ended handling)', () => {
    it('renders week for live season', () => {
      assert.equal(core.computeSubtitle({ seasonName: 'Season 7', week: 3 }), 'Season 7 • Night 3');
    });

    it('renders night with season length when the active season row carries one', () => {
      assert.equal(
        core.computeSubtitle({
          seasonName: 'Season 7',
          week: 3,
          seasonId: 7,
          seasons: [{ id: 7, name: 'Season 7', length: 11 }, { id: 6, name: 'Season 6', length: 11 }]
        }),
        'Season 7 • Night 3 / 11'
      );
    });

    it('falls back to plain week when season length is missing or invalid', () => {
      assert.equal(
        core.computeSubtitle({ seasonName: 'Season 8', week: 2, seasonId: 8, seasons: [{ id: 8, name: 'Season 8' }] }),
        'Season 8 • Night 2'
      );
      assert.equal(
        core.computeSubtitle({ seasonName: 'Season 8', week: 2, seasonId: 8, seasons: [{ id: 8, length: 0 }] }),
        'Season 8 • Night 2'
      );
    });

    it('renders Season Complete when week is null', () => {
      assert.equal(core.computeSubtitle({ seasonName: 'Season 6', week: null }), 'Season 6 — Season Complete');
    });

    it('renders empty subtitle when no season name', () => {
      assert.equal(core.computeSubtitle({ seasonName: null, week: 2 }), '');
      assert.equal(core.computeSubtitle({}), '');
      assert.equal(core.computeSubtitle(null), '');
    });
  });

  describe('isFreshCache', () => {
    it('fresh within TTL', () => {
      const cache = { s6: { ts: 1000, data: {} } };
      assert.equal(core.isFreshCache(cache, 's6', 1000 + core.CACHE_TTL_MS - 1), true);
    });

    it('stale at or past TTL', () => {
      const cache = { s6: { ts: 1000, data: {} } };
      assert.equal(core.isFreshCache(cache, 's6', 1000 + core.CACHE_TTL_MS), false);
    });

    it('missing key or cache is never fresh', () => {
      assert.equal(core.isFreshCache({}, 's6', Date.now()), false);
      assert.equal(core.isFreshCache(null, 's6', Date.now()), false);
    });

    it('honours a custom TTL (private stats cache runs longer than the public 15s)', () => {
      const cache = { s6: { ts: 1000, data: {} } };
      assert.equal(core.isFreshCache(cache, 's6', 1000 + 20_000, 30_000), true);
      assert.equal(core.isFreshCache(cache, 's6', 1000 + 30_000, 30_000), false);
      assert.equal(core.isFreshCache(cache, 's6', 1000 + 20_000), false, 'default stays 15s');
    });
  });

  describe('cache TTL constants', () => {
    it('public cache is 15s and the private payload cache is 30s', () => {
      assert.equal(core.CACHE_TTL_MS, 15_000);
      assert.equal(core.PRIVATE_CACHE_TTL_MS, 30_000);
      assert.ok(core.PRIVATE_CACHE_TTL_MS > core.CACHE_TTL_MS,
        'private stats are fetched more often per view, so their cache lives twice as long');
    });
  });

  describe('nightsNewestFirst (shared night-by-night display order)', () => {
    it('empty and null input yields an empty array', () => {
      assert.deepEqual(core.nightsNewestFirst([]), []);
      assert.deepEqual(core.nightsNewestFirst(null), []);
      assert.deepEqual(core.nightsNewestFirst(undefined), []);
    });

    it('a single night is returned as-is', () => {
      const one = [{ round: 3, wins: 1 }];
      assert.deepEqual(core.nightsNewestFirst(one), one);
    });

    it('sorts descending by round, newest first', () => {
      const nights = [{ round: 1 }, { round: 3 }, { round: 2 }];
      assert.deepEqual(core.nightsNewestFirst(nights).map(n => n.round), [3, 2, 1]);
    });

    it('does not mutate the input array', () => {
      const nights = [{ round: 1 }, { round: 3 }, { round: 2 }];
      const sorted = core.nightsNewestFirst(nights);
      assert.notEqual(sorted, nights, 'must be a new array');
      assert.deepEqual(nights.map(n => n.round), [1, 3, 2], 'original order untouched');
    });

    it('tolerates string round numbers from D1', () => {
      const nights = [{ round: '2' }, { round: '10' }, { round: '1' }];
      assert.deepEqual(core.nightsNewestFirst(nights).map(n => n.round), ['10', '2', '1']);
    });
  });

  describe('resolvePlayerChoices (link picker shows full roster)', () => {
    it('uses the full players roster', () => {
      const boot = { players: [{ id: 'P001', name: 'Alice' }, { id: 'P003', name: 'Charlie' }], unlinkedPlayers: [{ id: 'P004', name: 'Diana' }] };
      assert.equal(core.resolvePlayerChoices(boot).length, 2);
      assert.equal(core.resolvePlayerChoices(boot)[0].id, 'P001');
    });

    it('falls back to unlinkedPlayers when roster missing', () => {
      const boot = { unlinkedPlayers: [{ id: 'P004', name: 'Diana' }] };
      assert.deepEqual(core.resolvePlayerChoices(boot), [{ id: 'P004', name: 'Diana' }]);
    });

    it('missing everything returns empty list', () => {
      assert.deepEqual(core.resolvePlayerChoices({}), []);
      assert.deepEqual(core.resolvePlayerChoices(null), []);
    });
  });

  describe('gamificationViewFor (historical vs live season display)', () => {
    it('active season always gets the full view, even before any votes', () => {
      assert.equal(core.gamificationViewFor(true, false), 'full');
      assert.equal(core.gamificationViewFor(true, true), 'full');
    });

    it('closed season with vote data gets summary', () => {
      assert.equal(core.gamificationViewFor(false, true), 'summary');
    });

    it('closed pre-voting era season is hidden, not zeroed', () => {
      assert.equal(core.gamificationViewFor(false, false), 'hidden');
    });
  });

  describe('vote action selection across week boundaries', () => {
    it('picks updateVote only when a current vote is held', () => {
      assert.equal(core.voteSubmitAction(null), 'submitVote');
      assert.equal(core.voteSubmitAction(undefined), 'submitVote');
      assert.equal(core.voteSubmitAction({ leaderId: '1', opponentId: 'P002' }), 'updateVote');
    });

    it('retries once as new vote when the stale tab gets 404 after week advance', () => {
      assert.equal(core.shouldRetryAsNewVote('No vote to update. Use submitVote instead.', false), true);
      assert.equal(core.shouldRetryAsNewVote('No vote to update. Use submitVote instead.', true), false, 'single retry only');
      assert.equal(core.shouldRetryAsNewVote('Voting is currently closed for this week.', false), false);
      assert.equal(core.shouldRetryAsNewVote(null, false), false);
    });

    it('skips vote stamp on 409 duplicate-vote conflict', () => {
      assert.equal(core.shouldSkipVoteStamp('You have already submitted votes for this week.'), true);
      assert.equal(core.shouldSkipVoteStamp('No vote to update. Use submitVote instead.'), false);
      assert.equal(core.shouldSkipVoteStamp(''), false);
      assert.equal(core.shouldSkipVoteStamp(null), false);
      assert.equal(core.shouldSkipVoteStamp(undefined), false);
    });
  });

  describe('resolveHasVoted', () => {
    it('server boolean wins over DOM state', () => {
      assert.equal(core.resolveHasVoted(true, false), true);
      assert.equal(core.resolveHasVoted(false, true), false);
    });

    it('falls back to DOM when server omits alreadyVoted', () => {
      assert.equal(core.resolveHasVoted(undefined, true), true);
      assert.equal(core.resolveHasVoted(undefined, false), false);
      assert.equal(core.resolveHasVoted(null, true), true);
      assert.equal(core.resolveHasVoted('yes', true), true);
    });

    it('handles both falsy', () => {
      assert.equal(core.resolveHasVoted(false, false), false);
      assert.equal(core.resolveHasVoted(undefined, false), false);
    });
  });

  describe('resolveServerVote', () => {
    const vote = { leaderId: '1', opponentId: 'P002' };

    it('sets currentVote when server says voted with a vote object', () => {
      assert.deepEqual(core.resolveServerVote(true, vote), vote);
    });

    it('clears currentVote when server says voted but has no vote object', () => {
      assert.equal(core.resolveServerVote(true, null), null);
      assert.equal(core.resolveServerVote(true, undefined), null);
    });

    it('clears currentVote when server says not voted', () => {
      assert.equal(core.resolveServerVote(false, vote), null);
    });

    it('returns undefined (no change) when alreadyVoted is not a boolean', () => {
      assert.equal(core.resolveServerVote(undefined, vote), undefined);
      assert.equal(core.resolveServerVote(null, vote), undefined);
      assert.equal(core.resolveServerVote('yes', vote), undefined);
    });
  });
});

describe('frontend wiring', () => {
  const html = readSource(join(APP_DIR, 'index.html'));
  const app = readSource(join(APP_DIR, 'app.js'));

  it('index.html loads app-core.js before app.js', () => {
    const corePos = html.indexOf('app-core.js');
    const appPos = html.indexOf('<script src="app.js');
    assert.ok(corePos > -1, 'app-core.js script tag present');
    assert.ok(appPos > -1, 'app.js script tag present');
    assert.ok(corePos < appPos, 'core loads first');
  });

  it('app.js consumes LeagueCore and no longer compares week to the never-sent Season Ended string', () => {
    assert.ok(app.includes('LeagueCore.'), 'app.js wired to core');
    assert.ok(!app.includes("=== 'Season Ended'"), 'stale season-ended comparison removed (R9)');
  });

  it('confirmUnlink resets its reentrancy flag in the success path (R8)', () => {
    assert.match(app, /callApi\('unlinkAccount'[\s\S]{0,250}?unlinkInFlight = false;/);
  });

  it('deadline banner reads camelCase settings that mapSettings produces (R7)', () => {
    assert.match(app, /appState\.settings\.weeklyDeadlineDay/);
    assert.match(app, /LeagueCore\.mapSettings/);
  });

  it('80% compliance rule is scoped to the Vote tab and view mode is wired', () => {
    assert.match(app, /res\.compliance/, 'Vote tab renders the compliance payload');
    assert.equal((app.match(/renderComplianceCard\(/g) || []).length, 2,
      'compliance card helper is defined once and called once');
    assert.match(html, /id="compliance-container"/, 'compliance card exists');
    assert.ok(html.indexOf('id="vote-view"') < html.indexOf('id="compliance-container"')
      && html.indexOf('id="compliance-container"') < html.indexOf('id="standings-view"'),
    'compliance card lives inside the Vote tab only');
    assert.match(app, /LeagueCore\.gamificationViewFor/);
  });

  it('standings name resolution uses the full roster, leader dropdown uses set labels', () => {
    assert.match(app, /appState\.roster = boot\.roster \|\| boot\.players/);
    assert.match(app, /LeagueCore\.leaderOptionLabel/);
    assert.ok(!/new Option\(l\.name, l\.id\)/.test(app), 'no bare-name leader options left');
  });

  it('vote dropdowns are populated whenever voting is open, even with a vote already cast', () => {
    assert.match(app, /if \(appState\.votingOpen\) \{\s*\n\s*populateVotingDropdowns/);
  });

  it('stale stored votes stay editable and caches/reload stay honest', () => {
    assert.match(app, /function ensureOption\(/, 'missing stored values get injected as options');
    assert.match(app, /appState\.mystatsCache = \{\}/, 'vote success clears My Stats cache');
    assert.ok(!/showVoteRecorded\(\); fetchInitialAppData\(\)/.test(app), 'vote success does not trigger full boot refresh');
  });

  it('every leader list carries the set label and most-played is expandable at 5', () => {
    assert.ok((app.match(/LeagueCore\.leaderOptionLabel/g) || []).length >= 3, 'dropdown + most-played + my-stats');
    assert.match(app, /limit: 5,\s*\n\s*expandable: true/);
  });

  it('every leader list renders through one shared leader row builder', () => {
    assert.equal((app.match(/function leaderRowHtml\(/g) || []).length, 1, 'exactly one leader-row template');
    assert.ok(app.includes('s.leaders.map(l => leaderRowHtml(l))'), 'the shared season builder renders every leader list');
    assert.equal((app.match(/s\.leaders\.map\(l => leaderRowHtml\(l\)\)/g) || []).length, 1,
      'one call site now serves modal, profile and My Stats');
  });

  it('award podiums expand per-container with a players label', () => {
    assert.ok(!/mostPlayedExpanded/.test(app), 'no shared expansion flag left');
    assert.match(app, /let listExpanded = \{\};/);
    assert.match(app, /listExpanded\[containerId\] = !expanded;/);
    const sectionBody = app.slice(app.indexOf('function renderAwardsSection'));
    assert.match(sectionBody.slice(0, 700), /expandable: true,\s*\n\s*noun: 'players'/);
  });

  it('link view exposes the pick/email dual mode for multi-device relinking', () => {
    assert.ok(html.includes('id="link-picker-group"'), 'picker group wraps name search+select');
    assert.ok(html.includes('id="link-mode-toggle"'), 'toggle button present');
    assert.ok(html.includes('id="link-email-hint"'), 'email-mode hint present');
    assert.match(app, /function toggleLinkMode\(/);
    assert.match(app, /setLinkMode\('email'\)/, 'email is the default link mode');
    assert.match(app, /linkMode === 'email' \? '' :/);
  });
});

describe('resolveStandingsAsOf', () => {
  it('drops the stale round when the season changed', () => {
    assert.equal(core.resolveStandingsAsOf(true, '5'), '');
  });

  it('keeps the picked round within a season', () => {
    assert.equal(core.resolveStandingsAsOf(false, '5'), '5');
  });

  it('normalizes missing picker values to empty', () => {
    assert.equal(core.resolveStandingsAsOf(false, null), '');
    assert.equal(core.resolveStandingsAsOf(false, undefined), '');
    assert.equal(core.resolveStandingsAsOf(false, ''), '');
  });
});

describe('award badge rendering', () => {
  it('empty for zero, null and garbage counts', () => {
    assert.equal(core.awardBadgeMarkup('champion', 0), '');
    assert.equal(core.awardBadgeMarkup('champion', null), '');
    assert.equal(core.awardBadgeMarkup('champion', 'x'), '');
    assert.equal(core.awardBadgeMarkup('ruler', 0), '');
    assert.equal(core.awardBadgeMarkup('ruler', null), '');
  });

  it('single badge per type — no repeats', () => {
    assert.equal(core.awardBadgeMarkup('champion', 1), '🏆');
    assert.equal(core.awardBadgeMarkup('champion', 3), '🏆');
    assert.equal(core.awardBadgeMarkup('champion', 5), '🏆');
    assert.equal(core.awardBadgeMarkup('ruler', 1), '★');
    assert.equal(core.awardBadgeMarkup('ruler', 2), '★');
  });

  it('unknown type returns empty', () => {
    assert.equal(core.awardBadgeMarkup('unknown', 1), '');
  });

  it('title text', () => {
    assert.equal(core.awardBadgeTitle('champion', 2), '2× Galactic Champion');
    assert.equal(core.awardBadgeTitle('ruler', 1), 'Galactic Ruler');
    assert.equal(core.awardBadgeTitle('ruler', 3), '3× Galactic Ruler');
    assert.equal(core.awardBadgeTitle('champion', 0), '');
    assert.equal(core.awardBadgeTitle('ruler', 0), '');
  });

  it('side-event wins use the same star glyph with a career-count title', () => {
    assert.equal(core.awardBadgeMarkup('side', 1), '★');
    assert.equal(core.awardBadgeMarkup('side', 3), '★');
    assert.equal(core.awardBadgeMarkup('side', 0), '');
    assert.equal(core.awardBadgeMarkup('side', null), '');
    assert.equal(core.awardBadgeTitle('side', 1), 'Side Event Winner');
    assert.equal(core.awardBadgeTitle('side', 2), '2× Side Event Winner');
    assert.equal(core.awardBadgeTitle('side', 0), '');
  });

  it('any award recipient gets a flat medal with no count', () => {
    assert.equal(core.awardBadgeMarkup('medal', 1), '🏅');
    assert.equal(core.awardBadgeMarkup('medal', 5), '🏅');
    assert.equal(core.awardBadgeMarkup('medal', 0), '');
    assert.equal(core.awardBadgeMarkup('medal', null), '');
    assert.equal(core.awardBadgeTitle('medal', 1), 'Award Winner');
    assert.equal(core.awardBadgeTitle('medal', 5), 'Award Winner');
    assert.equal(core.awardBadgeTitle('medal', 0), '');
  });
});

describe('aspect icon markup', () => {
  it('renders one same-origin img per known aspect with alt text', () => {
    const html = core.aspectIconMarkup({ aspects: 'Villainy,Aggression' });
    assert.equal(html,
      '<img class="swu-icon" src="img/swu/SWH_Aspects_Villainy.png" alt="Villainy">' +
      '<img class="swu-icon" src="img/swu/SWH_Aspects_Aggression.png" alt="Aggression">');
  });

  it('empty string for missing, blank or unknown-only aspects', () => {
    assert.equal(core.aspectIconMarkup(null), '');
    assert.equal(core.aspectIconMarkup({}), '');
    assert.equal(core.aspectIconMarkup({ aspects: null }), '');
    assert.equal(core.aspectIconMarkup({ aspects: '' }), '');
    assert.equal(core.aspectIconMarkup({ aspects: 'Valor,Honor' }), '');
  });

  it('drops unknowns, dedupes, keeps catalog order, caps at two', () => {
    const html = core.aspectIconMarkup({ aspects: 'Command,Command,Cunning,Vigilance' });
    assert.equal(html,
      '<img class="swu-icon" src="img/swu/SWH_Aspects_Command.png" alt="Command">' +
      '<img class="swu-icon" src="img/swu/SWH_Aspects_Cunning.png" alt="Cunning">');
  });

  it('whitelists src names — hostile aspect strings cannot inject markup', () => {
    const html = core.aspectIconMarkup({ aspects: '<img onerror=x>,Villainy' });
    assert.ok(!html.includes('onerror'), 'no handler strings may leak into markup');
    assert.ok(html.includes('alt="Villainy"'), 'valid aspect still renders');
    assert.equal((html.match(/<img/g) || []).length, 1, 'only the whitelisted aspect renders');
  });

  it('accepts arrays of aspect names as well as comma-joined strings', () => {
    const html = core.aspectIconMarkup({ aspects: ['Heroism', 'Command'] });
    assert.ok(html.includes('alt="Heroism"'));
    assert.ok(html.includes('alt="Command"'));
  });
});
