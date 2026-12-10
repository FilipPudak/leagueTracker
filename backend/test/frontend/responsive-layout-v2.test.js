import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from '../helpers/read-source.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CSS_FILE = join(__dirname, '../../../docs/app/styles.css');
const JS_FILE = join(__dirname, '../../../docs/app/app.js');
const HTML_FILE = join(__dirname, '../../../docs/app/index.html');

function readCSS() { return readSource(CSS_FILE); }
function readJS() { return readSource(JS_FILE); }
function readHTML() { return readSource(HTML_FILE); }

describe('Header: identity chip in status row', () => {
  it('identity-chip is inside header', () => {
    const html = readHTML();
    const chipIdx = html.indexOf('id="identity-chip"');
    const headerStart = html.indexOf('class="header"');
    const tabsIdx = html.indexOf('class="nav-tabs"');
    assert.ok(chipIdx > headerStart && chipIdx < tabsIdx, 'identity-chip must be inside .header');
  });

  it('identity-chip shares .header-status row with the voting badge', () => {
    const html = readHTML();
    const statusIdx = html.indexOf('class="header-status"');
    const badgeIdx = html.indexOf('id="voting-badge"');
    const chipIdx = html.indexOf('id="identity-chip"');
    assert.ok(statusIdx !== -1, '.header-status wrapper must exist');
    assert.ok(badgeIdx > statusIdx && chipIdx > statusIdx, 'badge and chip must be inside .header-status');
  });

  it('identity-chip has no "Voting as" label', () => {
    const html = readHTML();
    assert.ok(!html.includes('Voting as'), 'chip must not carry the "Voting as" label');
    assert.ok(!html.includes('chip-label'), 'chip-label element must be removed');
  });

  it('.header-status is a centered wrapping flex row', () => {
    const css = readCSS();
    const match = css.match(/\.header-status\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*center/);
    assert.ok(match, '.header-status must be a centered flex row');
    assert.ok(css.match(/\.header-status\s*\{[^}]*flex-wrap:\s*wrap/), '.header-status must wrap');
  });

  it('.identity-chip is flat (no box) and nowrap', () => {
    const css = readCSS();
    const block = css.match(/\.identity-chip\s*\{[^}]*\}/);
    assert.ok(block, '.identity-chip rule must exist');
    assert.ok(!block[0].includes('background'), 'chip must have no background box');
    assert.ok(!block[0].includes('border'), 'chip must have no border box');
    assert.ok(block[0].includes('white-space: nowrap'), 'chip must be nowrap');
  });
});

describe('Layout: desktop 2-panel', () => {
  it('desktop uses a two-item grid of column wrappers', () => {
    const css = readCSS();
    const desktop = css.match(/\.desktop-columns\s*\{[^}]*display:\s*grid[^}]*grid-template-columns/);
    assert.ok(desktop, '.desktop-columns must be the 2-column grid');
    assert.ok(css.match(/\.col-left\s*\{[^}]*grid-column:\s*1/), '.col-left must be column 1');
    assert.ok(css.match(/\.col-right\s*\{[^}]*grid-column:\s*2/), '.col-right must be column 2');
  });

  it('both wrappers pinned to grid-row 1 (auto-placement cursor must not push col-left to row 2)', () => {
    const css = readCSS();
    assert.ok(css.match(/\.col-left\s*\{[^}]*grid-row:\s*1/), '.col-left must have explicit grid-row: 1');
    assert.ok(css.match(/\.col-right\s*\{[^}]*grid-row:\s*1/), '.col-right must have explicit grid-row: 1');
  });

  it('wrappers collapse to invisible on mobile (display: contents)', () => {
    const css = readCSS();
    assert.ok(
      css.match(/\.desktop-columns,\s*\.col-right,\s*\.col-left\s*\{\s*display:\s*contents/),
      'all three wrappers must be display:contents at base so mobile flow is unchanged'
    );
  });

  it('tabs, status, retry, spinner and profile panels live inside .col-right', () => {
    const html = readHTML();
    const right = html.indexOf('class="col-right"');
    const left = html.indexOf('class="col-left"');
    ['class="nav-tabs"', 'id="status-box"', 'id="retry-load"', 'id="loading-spinner"', 'id="vote-view"', 'id="standings-view"', 'id="awards-view"', 'id="player-profile-view"'].forEach((marker) => {
      const idx = html.indexOf(marker);
      assert.ok(idx > right && idx < left, `${marker} must be inside .col-right`);
    });
  });

  it('guest pitch card lives inside .col-left beside My Stats', () => {
    const html = readHTML();
    const left = html.indexOf('class="col-left"');
    const pitch = html.indexOf('id="guest-pitch"');
    const myseason = html.indexOf('id="myseason-view"');
    assert.ok(pitch > left, 'guest-pitch must be inside .col-left');
    assert.ok(pitch < myseason, 'guest-pitch must precede myseason-view in the left column');
  });

  it('myseason panel is the single item inside .col-left', () => {
    const html = readHTML();
    const left = html.indexOf('class="col-left"');
    const panel = html.indexOf('id="myseason-view"');
    assert.ok(panel > left, 'myseason-view must be inside .col-left');
    const css = readCSS();
    const block = css.match(/#myseason-view\s*\{[^}]*\}/);
    assert.ok(block && !block[0].includes('grid-row'), '#myseason-view must not be pinned to a grid row (columns are independent now)');
  });

  it('nav-tabs and heading share equal chrome heights on desktop', () => {
    const css = readCSS();
    assert.ok(css.match(/\.myseason-heading\s*\{[^}]*min-height:/), 'heading must have min-height matching the tab bar');
    const headingBg = css.match(/\.myseason-heading\s*\{[^}]*background(?:-color)?:\s*([^;}]+)/);
    const tabsBg = css.match(/\.nav-tabs\s*\{[^}]*background(?:-color)?:\s*([^;}]+)/);
    assert.ok(headingBg && tabsBg, 'heading and nav-tabs must both declare a background');
    assert.strictEqual(headingBg[1].trim(), tabsBg[1].trim(), 'heading must use the tab-bar pill background');
    assert.ok(/--surface-card:\s*#/.test(css), 'shared card surface token must be declared in :root');
  });

  it('My Stats tab hidden from nav-tabs on desktop', () => {
    const css = readCSS();
    const match = css.match(/\.nav-tabs\s+\.tab-btn\[aria-controls="myseason-view"\]\s*\{[^}]*display:\s*none/);
    assert.ok(match, 'My Stats tab must have display:none in .nav-tabs at desktop');
  });

  it('no .nav-tabs-minimal class exists', () => {
    const css = readCSS();
    assert.ok(!css.includes('.nav-tabs-minimal'), '.nav-tabs-minimal must be removed');
  });
});

describe('Boot: flow', () => {
  it('standings loads via switchTab (fetches data), not bare setActiveView', () => {
    const js = readJS();
    assert.ok(
      js.includes('normalizeBootHash()') && js.includes('function handleHashRoute'),
      'applyBoot must normalize the hash and route through handleHashRoute so standings data loads'
    );
    assert.ok(
      js.includes("sessionStorage.getItem('firstLogin')"),
      'applyBoot must check firstLogin before choosing view'
    );
  });

  it('firstLogin path goes to vote-view', () => {
    const js = readJS();
    assert.ok(js.includes("switchTab('vote-view')"), 'applyBoot must route firstLogin to vote-view');
  });

  it('desktop boot loads My Stats data (persistent panel)', () => {
    const js = readJS();
    assert.ok(
      js.includes('innerWidth >= 1024') && js.includes('loadPrivateStats()') && js.includes('loadCareerStats()'),
      'applyBoot must load season + career stats on desktop where the panel is always visible'
    );
  });

  it('firstLogin flag is set on account link success', () => {
    const js = readJS();
    assert.ok(
      js.includes("sessionStorage.setItem('firstLogin'") || js.includes('sessionStorage.setItem("firstLogin"'),
      'submitAccountLink must set firstLogin flag in sessionStorage'
    );
  });
});

describe('Tabs: no hardcoded active tab in HTML', () => {
  it('no tab button is active by default in HTML', () => {
    const html = readHTML();
    const tabsStart = html.indexOf('class="nav-tabs"');
    const tabsEnd = html.indexOf('id="status-box"');
    const tabsBlock = html.slice(tabsStart, tabsEnd);
    assert.ok(!tabsBlock.includes('tab-btn active'), 'no tab may carry hardcoded active class');
    assert.ok(!tabsBlock.includes('aria-selected="true"'), 'no tab may carry hardcoded aria-selected=true');
  });

  it('setActiveView has no viewport special-casing', () => {
    const js = readJS();
    const fn = js.match(/function setActiveView\(viewId\)\s*\{[\s\S]*?\n\}/);
    assert.ok(fn, 'setActiveView must exist');
    assert.ok(!fn[0].includes('innerWidth'), 'setActiveView must not special-case viewport');
  });
});

describe('Layout: gap fix', () => {
  it('header margin-bottom is reduced', () => {
    const css = readCSS();
    const match = css.match(/\.header\s*\{[^}]*margin-bottom:\s*(\d+)px/);
    if (match) {
      const val = parseInt(match[1]);
      assert.ok(val <= 12, `.header margin-bottom should be <=12px, got ${val}px`);
    }
  });

  it('nav-tabs margin-bottom is reduced on desktop', () => {
    const css = readCSS();
    const match = css.match(/\.nav-tabs\s*\{\s*margin-bottom:\s*(\d+)px\s*;?\s*\}/);
    assert.ok(match, 'desktop .nav-tabs margin-bottom must be set');
    assert.ok(parseInt(match[1]) <= 12, 'desktop .nav-tabs margin-bottom should be <=12px');
  });
});

describe('My Stats: panel heading', () => {
  it('myseason-view has a heading as its first child', () => {
    const html = readHTML();
    const panelIdx = html.indexOf('id="myseason-view"');
    const headingIdx = html.indexOf('class="myseason-heading"');
    const careerIdx = html.indexOf('id="career-details"');
    assert.ok(panelIdx !== -1 && headingIdx > panelIdx && headingIdx < careerIdx, '.myseason-heading must be first child of #myseason-view');
    assert.ok(html.includes('>My Stats</span></h3>'), 'heading must read "My Stats"');
    assert.ok(html.match(/myseason-heading[^>]*>[\s\S]{0,40}<svg/), 'heading must carry the person icon from the My Stats tab');
  });

  it('heading is hidden below desktop, shown at desktop', () => {
    const css = readCSS();
    const base = css.match(/\.myseason-heading\s*\{[^}]*display:\s*none/);
    assert.ok(base, '.myseason-heading must default to display: none');
    assert.ok(css.match(/\.myseason-heading\s*\{[^}]*display:\s*flex/), 'desktop media query must show the heading as a flex bar');
  });
});

describe('Desktop: unlinked view', () => {
  it('applyBoot toggles is-linked body class from boot status', () => {
    const js = readJS();
    assert.ok(
      js.includes("classList.toggle('is-linked'") && js.includes("boot.status === 'linked'"),
      'applyBoot must toggle is-linked body class'
    );
  });

  it('guest left column shows the pitch card, never an empty My Stats', () => {
    const css = readCSS();
    assert.ok(css.match(/body:not\(\.is-linked\)\s+#guest-pitch\s*\{[^}]*display:\s*block/), '#guest-pitch must be visible for guests on desktop');
    assert.ok(css.match(/body:not\(\.is-linked\)\s+#myseason-view\s*\{[^}]*display:\s*none/), '#myseason-view must stay hidden for guests on desktop (empty-panel leak guard)');
    assert.ok(!css.includes('#link-view'), 'legacy link view rules must be gone');
    assert.ok(!css.includes('#link-back'), 'legacy link back button rules must be gone');
  });

  it('sign-in CTA pill lives in the header and hides on desktop', () => {
    const css = readCSS();
    const html = readHTML();
    assert.ok(html.includes('id="signin-cta"'), 'header must carry the Sign in pill');
    assert.ok(css.match(/\.signin-cta\s*\{[^}]*display:\s*none/), 'cta hidden by default');
    assert.ok(css.match(/body:not\(\.is-linked\)\s+\.signin-cta\s*\{[^}]*display:\s*inline-block/), 'cta shown for guests');
    const desktop = css.match(/\/\* Desktop \(1024px\+\) \*\/[\s\S]*?\n\}\n/);
    assert.ok(desktop && /body:not\(\.is-linked\)\s+\.signin-cta\s*\{[^}]*display:\s*none/.test(desktop[0]), 'cta hidden again on desktop');
  });

  it('guest boot lands on standings with tabs hidden; invalid-token opens the sign-in modal', () => {
    const js = readJS();
    const unlinkedBranch = js.match(/\} else \{[\s\S]*?\n {2}\}\n\n {2}handleHashRoute/);
    assert.ok(unlinkedBranch, 'applyBoot unlinked branch must exist');
    assert.ok(unlinkedBranch[0].includes('showTabs(false)'), 'guests never see the tab bar');
    assert.ok(unlinkedBranch[0].includes('normalizeBootHash()'), 'guest boot normalizes the hash so the default view routes and loads');
    assert.ok(unlinkedBranch[0].includes('openSignIn()'), 'invalid-token opens the sign-in modal on every viewport');
    assert.ok(!unlinkedBranch[0].includes("setActiveView('link-view')"), 'legacy link view routing must be gone');
  });

  it('arrow-key tablist navigation with roving tabindex exists', () => {
    const js = readJS();
    assert.ok(js.includes('function initTabKeyboard'), 'initTabKeyboard must exist');
    assert.ok(js.includes("'ArrowRight'") && js.includes("'ArrowLeft'"), 'arrow keys handled');
    assert.ok(js.includes("setAttribute('tabindex', '-1')") && js.includes("setAttribute('tabindex', '0')"), 'setActiveView syncs roving tabindex');
    const html = readHTML();
    assert.ok(/tabindex="\d+"/.test(html), 'tab buttons carry initial tabindex');
  });
});

describe('Review guards: layout regressions', () => {
  it('vote-cta uses a real design-system class (no phantom .btn/.btn-primary)', () => {
    const html = readHTML();
    assert.ok(!html.includes('btn btn-primary'), 'no button may use undefined .btn/.btn-primary classes');
    const cta = html.match(/id="vote-cta"[\s\S]*?<button[^>]*class="([\w-]+)"/);
    assert.ok(cta && cta[1] === 'btn-submit', 'vote-cta button must use .btn-submit');
  });

  it('desktop never activates myseason-view as a tab view', () => {
    const js = readJS();
    assert.ok(
      /function switchTab\(tabId\)\s*\{[\s\S]{0,200}innerWidth >= 1024 && tabId === 'myseason-view'/.test(js),
      'switchTab must redirect myseason-view to standings-view on desktop'
    );
    assert.ok(
      js.includes("appState.lastView === 'myseason-view'"),
      'resize listener must normalize lastView when growing to desktop'
    );
  });

  it('no setActiveView call passes the dead second argument', () => {
    const js = readJS();
    assert.ok(!/setActiveView\('[^']+',\s*\d/.test(js), 'setActiveView must be called with a single argument');
  });
});

describe('Assets: cache-busting stamps', () => {
  it('all local asset links carry a ?v= stamp', () => {
    const html = readHTML();
    ['styles.css', 'boot.js', 'app-core.js', 'app.js'].forEach((asset) => {
      assert.ok(
        html.includes(`${asset}?v=`),
        `${asset} link must carry a ?v= cache-busting stamp`
      );
    });
  });

  it('stamp equals APP_VERSION so releases always fetch fresh assets', () => {
    const html = readHTML();
    const js = readJS();
    const version = js.match(/APP_VERSION\s*=\s*'([^']+)'/)[1];
    const stamps = [...html.matchAll(/[?&]v=([\d.]+)/g)].map((m) => m[1]);
    assert.ok(stamps.length >= 3, 'at least three stamped links expected');
    stamps.forEach((s) => assert.equal(s, version, 'each asset stamp must equal APP_VERSION'));
  });
});

describe('Accessibility: aria-labelledby targets exist', () => {
  it('every panel aria-labelledby id matches a tab button id', () => {
    const html = readHTML();
    const labels = [...html.matchAll(/aria-labelledby="(tab-[\w-]+)"/g)].map((m) => m[1]);
    assert.ok(labels.length >= 4, 'panels must reference tab labels');
    labels.forEach((id) => {
      assert.ok(html.includes(`id="${id}"`), `referenced id "${id}" must exist on a tab button`);
    });
  });
});

describe('Style: symmetry pins', () => {
  it('global .not-you base rule exists (no more unstyled browser-default buttons)', () => {
    const css = readCSS();
    const block = css.match(/\.not-you\s*\{[^}]*\}/);
    assert.ok(block, '.not-you base rule must exist');
    assert.ok(block[0].includes('background: none'), 'must strip native button background');
    assert.ok(block[0].includes('border: none'), 'must strip native button border');
    assert.ok(block[0].includes('min-height: var(--touch-target-min)'), 'must meet touch target');
  });

  it('listbox selects escape the dropdown chevron and min-height', () => {
    const css = readCSS();
    const block = css.match(/select\[size\],[^}]*\{[^}]*\}/);
    assert.ok(block, 'select[size] override rule must exist');
    assert.ok(block[0].includes('background-image: none'), 'no chevron on listboxes');
    assert.ok(block[0].includes('min-height: 0'), 'no dropdown min-height on listboxes');
  });

  it('badge grid columns are 3 on mobile, 4 on tablet and desktop', () => {
    const css = readCSS();
    assert.ok(css.match(/:root\s*\{[^}]*--badge-grid-columns:\s*3/), 'mobile = 3 columns');
    const tablet = css.match(/\/\* Tablet \(768px\+\) \*\/[\s\S]*?--badge-grid-columns:\s*(\d+)/);
    const desktop = css.match(/\/\* Desktop \(1024px\+\) \*\/[\s\S]*?--badge-grid-columns:\s*(\d+)/);
    assert.ok(tablet && tablet[1] === '4', 'tablet portrait = 4 columns');
    assert.ok(desktop && desktop[1] === '4', 'desktop = 4 columns (12 badges => 4x3, no ragged rows)');
  });

  it('desktop columns are equal width for symmetric chrome bars', () => {
    const css = readCSS();
    assert.ok(css.match(/\.desktop-columns\s*\{[^}]*grid-template-columns:\s*1fr 1fr/), 'grid must use 1fr 1fr');
  });
});

describe('Modal & profile: UX guards', () => {
  it('player modal is a dialog with close affordances', () => {
    const html = readHTML();
    assert.ok(html.includes('id="player-modal-overlay" class="modal-overlay" role="dialog" aria-modal="true"'), 'overlay must declare dialog semantics');
    assert.ok(html.includes('aria-label="Close player summary"'), 'close button needs an accessible name');
    assert.ok(html.includes('id="player-modal-close"'), 'close button needs a stable id for focus handling');
  });

  it('modal box sizing lives in CSS, not inline styles (desktop 640px rule must apply)', () => {
    const html = readHTML();
    const css = readCSS();
    assert.ok(!html.includes('max-width:480px; max-height:80vh'), 'no inline sizing on the modal box');
    assert.ok(css.includes('.player-modal-box'), '.player-modal-box class must exist');
    assert.ok(css.includes('position: sticky'), 'modal header must be sticky');
  });

  it('Escape closes the player modal', () => {
    const js = readJS();
    assert.ok(js.includes("e.key === 'Escape'"), 'a global Escape handler must exist');
    assert.ok(js.includes('function initModalKeys'), 'Escape wiring must live in initModalKeys');
  });

  it('modal shows an empty state instead of zero-filled tiles', () => {
    const js = readJS();
    assert.ok(js.includes('No season results yet.'), 'empty-state copy must exist');
    assert.ok(js.includes('player-modal-empty'), 'empty-state class must exist');
  });

  it('player names are real buttons everywhere they open the modal', () => {
    const js = readJS();
    assert.equal((js.match(/class="name-btn/g) || []).length, 2, 'standings cell and round rows must both use name-btn');
  });

  it('one section-heading atom replaces the inline heading idioms', () => {
    const html = readHTML();
    const css = readCSS();
    const js = readJS();
    assert.ok(css.includes('.section-heading'), 'shared heading class must exist');
    assert.ok(!css.includes('.player-modal-section-title'), 'outlier bordered heading class must be gone');
    assert.ok(!/<h3 style=/.test(html), 'no inline-styled h3 headings in the markup');
    assert.ok(!js.includes('headingStyle'), 'heading-style opts machinery must be gone');
  });
});

describe('Flow & accessibility: guards', () => {
  it('vote opponent hint reflects faced-only filtering', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(html.includes('id="opponent-hint"'), 'hint must have a stable id');
    assert.ok(js.includes('appState.playersFiltered'), 'client must track the facedOnly flag');
    assert.ok(js.includes('Showing only the opponents you faced on Night'), 'filtered hint copy must exist');
  });

  it('season selectors share one browsing state', () => {
    const html = readHTML();
    const js = readJS();
    assert.equal((html.match(/data-season-sync=/g) || []).length, 5, 'all five season selects must sync');
    assert.ok(js.includes("localStorage.setItem(KEY_BROWSING_SEASON"), 'browsing season must persist');
    assert.ok(js.includes('function seasonForBrowsing'), 'shared season getter must exist');
  });

  it('tab state and async feedback are announced', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(js.includes("setAttribute('aria-selected', 'true')"), 'aria-selected must track activation');
    assert.ok(html.includes('id="status-box" class="status-msg" role="status" aria-live="polite"'), 'status box must be a live region');
    assert.ok(html.includes('<div class="career-tabs" role="tablist"'), 'career segments must expose tablist semantics');
    assert.ok(html.includes('<div class="profile-tabs" role="tablist"'), 'profile segments must expose tablist semantics');
  });

  it('phones get the fixed bottom tab bar too', () => {
    const css = readCSS();
    const phone = css.match(/@media \(max-width: 767px\)\s*\{[\s\S]*?\n\}/);
    assert.ok(phone && phone[0].includes('.nav-tabs') && phone[0].includes('position: fixed'), 'nav must be fixed at bottom below 768px');
  });

  it('fixed bottom nav keeps its own compositing layer (Firefox Android missed-repaint guard)', () => {
    const css = readCSS();
    const blocks = (css.match(/\.nav-tabs\s*\{[^}]*\}/g) || []).filter((b) => b.includes('position: fixed'));
    assert.equal(blocks.length, 2, 'tablet and phone fixed .nav-tabs blocks must both exist');
    blocks.forEach((b) => {
      assert.ok(b.includes('transform: translateZ(0)'), 'fixed nav must declare transform: translateZ(0) — without its own layer Firefox Android stops repainting the tab labels/icons until a touch or scroll');
    });
    assert.ok(!/\.tab-btn\s*\{[^}]*transition:\s*all/.test(css), 'tab-btn transition must stay narrowed to background-color/color/box-shadow (transition: all churns layers)');
  });

  it('link picker renders accessible rows with an empty state', () => {
    const html = readHTML();
    const js = readJS();
    const css = readCSS();
    assert.ok(html.includes('role="group"'), 'picker must expose group semantics');
    assert.ok(html.includes('id="link-picker-empty"'), 'no-match state must exist');
    assert.ok(js.includes('function renderLinkPicker'), 'row renderer must exist');
    assert.ok(!js.includes('select.value = prefill.playerId'), 'legacy select wiring must be gone');
    assert.ok(css.includes('.picker-row'), 'picker row styling must exist');
  });
});

describe('Badges & modal: tap target and a11y', () => {
  it('badge tap suppresses the synthetic click that used to re-toggle the tooltip', () => {
    const js = readJS();
    assert.match(js, /function onTouchEnd\(ev\)/, 'touchend handler must receive its own event');
    assert.ok(js.includes('ev.preventDefault();'), 'preventDefault must run on the touchend event');
    assert.ok(js.includes("grid.removeEventListener('touchcancel', onTouchCancel)"), 'touchcancel must detach listeners');
  });

  it('badge tooltip flips below when near the viewport top', () => {
    const js = readJS();
    const css = readCSS();
    assert.ok(js.includes('placeBelow'), 'tooltip must support below placement');
    assert.ok(css.includes('.badge-tooltip.below::after'), 'arrow must flip for below placement');
  });

  it('open modals lock body scroll and trap tab focus', () => {
    const js = readJS();
    assert.ok(js.includes('function updateBodyScrollLock'), 'scroll lock helper must exist');
    assert.match(js, /function openOverlay\([\s\S]*?updateBodyScrollLock\(\);/, 'openOverlay must lock scroll');
    assert.match(js, /function forceCloseOverlay\([\s\S]*?updateBodyScrollLock\(\);/, 'force-close path must unlock scroll');
    assert.ok(js.includes('function trapFocus'), 'focus trap must exist');
    assert.ok(js.includes('trapFocus(e, el)'), 'Tab must be routed through the trap');
  });
});

describe('Tooltips & modal: lifecycle and season context', () => {
  it('badge tooltips dismiss on scroll or resize', () => {
    const js = readJS();
    assert.ok(js.includes("window.addEventListener('scroll', dismissTooltips"), 'scroll must dismiss tooltips');
    assert.ok(js.includes("window.addEventListener('resize', dismissTooltips"), 'resize must dismiss tooltips');
  });

  it('player modal shows which season it is summarizing', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(html.includes('id="player-modal-season"'), 'modal must have a season context element');
    assert.ok(js.includes('function seasonContextLabel'), 'season context formatter must exist');
    assert.ok(js.includes("' · as of Night '"), 'active season context must show the week marker');
  });

  it('player modal follows the browsed season, not just the active one', () => {
    const js = readJS();
    const modalOpen = js.match(/async function openPlayerModal[\s\S]*?seasonForBrowsing\(\);/);
    assert.ok(modalOpen, 'openPlayerModal must resolve the browsing season');
  });
});

describe('Season switch: lands on the latest night', () => {
  it('standings request drops the stale round on season change', () => {
    const js = readJS();
    assert.ok(js.includes('LeagueCore.resolveStandingsAsOf('), 'request must go through the as-of resolver');
    assert.ok(js.includes('standingsRenderedSeason'), 'rendered season must be tracked');
    assert.ok(js.includes('String(appState.standingsRenderedSeason'), 'season comparison must be normalized');
  });
});

describe('Sign-in & guest: modal, banner, header sizing', () => {
  it('sign-in is a dialog with full dismissal affordances', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(html.includes('id="link-modal-overlay" class="modal-overlay" role="dialog" aria-modal="true"'), 'sign-in must be a dialog');
    assert.ok(html.includes('aria-label="Close sign in"'), 'sign-in close needs an accessible name');
    assert.ok(js.includes("wireBackdrop($('link-modal-overlay'), closeSignIn)"), 'backdrop tap must close sign-in');
  });

  it('link form messages surface inside the modal, not behind the backdrop', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(html.includes('id="link-modal-error"'), 'in-modal error slot must exist');
    assert.ok(js.includes('function showLinkStatus'), 'link messages must route to the modal');
    assert.ok(!js.includes("showStatus('Please enter your email address.', false)"), 'validation must not use the hidden global status box');
  });

  it('guest pitch copy is single-sourced from LeagueCore', () => {
    const js = readJS();
    const core = readSource(join(__dirname, '../../../docs/app/app-core.js'));
    assert.ok(core.includes("const GUEST_PITCH = 'Standings are open to everyone"), 'canonical sentence must live in app-core');
    assert.ok(js.includes('LeagueCore.GUEST_PITCH'), 'surfaces must render the shared constant');
    assert.ok(js.includes('function renderGuestCopy'), 'copy renderer must exist');
  });

  it('guest banner informs and dismisses; the header pill is the CTA', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(!html.includes('guest-banner-cta'), 'banner must not carry its own sign-in button');
    assert.ok(html.includes('aria-label="Dismiss sign-in reminder"'), 'banner close needs an accessible name');
    assert.ok(html.includes('id="signin-cta" class="signin-cta"'), 'header pill is the explicit CTA');
    assert.ok(js.includes("sessionStorage.setItem('lt_guestbanner_dismissed'"), 'dismissal is per session');
    assert.ok(js.includes('if (explicit === true)'), 'engagement flag must be explicit-only');
    assert.ok(js.includes("sessionStorage.removeItem('lt_signin_engaged')"), 'sign-out restarts the guest funnel');
  });

  it('sign-in modal submits on Enter and never lets the page behind it take focus', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(html.includes('<form id="link-form" novalidate>'), 'sign-in must be a real form');
    assert.ok(html.includes('type="submit" id="link-submit"'), 'submit button must be type=submit');
    assert.ok(js.includes('shell.inert = anyOpen'), 'background must be inert while an overlay is open');
  });

  it('desktop pitch card states the value once', () => {
    const html = readHTML();
    assert.ok(!html.includes('guest-pitch-list'), 'no bullet list duplicating the pitch sentence');
    assert.ok(html.includes('guest-pitch-note'), 'trust footnote must exist');
    assert.ok(html.includes('the league runs on Melee results'), 'footnote content is the honor-claim model');
  });

  it('sign-in pill matches badge height visually while keeping a 44px hit area', () => {
    const css = readCSS();
    assert.ok(css.match(/\.signin-cta\s*\{[^}]*padding:\s*4px 12px/), 'cta visual padding matches the badge');
    assert.ok(css.includes('.signin-cta::after'), 'invisible hit-area extension must exist');
    assert.ok(css.match(/\.signin-cta::after\s*\{[^}]*inset:\s*-10px/), 'hit area must extend at least 10px');
    assert.ok(!css.match(/\.signin-cta\s*\{[^}]*min-height:\s*var\(--touch-target-min\)/), 'cta must not grow a tall visual box again');
  });

  it('tabs are hash routes so the phone back gesture walks views', () => {
    const js = readJS();
    assert.ok(js.includes("'standings-view': 'standings'"), 'view-hash route table must exist');
    assert.ok(js.includes("'awards-view': 'awards'"), 'awards must be addressable');
    assert.ok(js.includes('function normalizeBootHash'), 'boot must seed the hash entry');
    assert.ok(js.includes('routingFromHash'), 'hash-driven switchTab must be loop-guarded');
  });

  it('deep links cannot bypass the guest wall (CONTEXT: Awards requires linking)', () => {
    const js = readJS();
    assert.ok(
      js.includes("if (view !== 'standings-view' && !appState.linkedPlayer)"),
      'gated deep links must fall back to standings for guests'
    );
    const lb = js.match(/else if \(tabId === 'awards-view'\)\s*\{[\s\S]{0,90}/);
    assert.ok(lb && lb[0].includes('openSignIn'), 'awards route must gate guests to sign-in');
    const ms = js.match(/else if \(tabId === 'myseason-view'\)\s*\{[\s\S]{0,90}/);
    assert.ok(ms && ms[0].includes('linkedPlayer'), 'myseason route must stay guarded');
  });

  it('View Full Profile replaces the modal history entry so back never reopens the modal', () => {
    const js = readJS();
    const opp = js.match(/function openPlayerProfile[\s\S]*?\n\}/);
    assert.ok(opp && opp[0].includes("history.replaceState(null, '', target)"), 'profile nav must replace the overlay sentinel');
    assert.ok(opp && !opp[0].includes('window.location.hash = '), 'no push-style hash write from the modal');
  });

  it('back closes any open overlay before it leaves the site', () => {
    const js = readJS();
    assert.ok(js.includes("history.pushState({ ...(history.state || {}), overlay: id }"), 'overlay opens must push a sentinel entry');
    assert.ok(js.includes("overlayProgrammaticPop = true"), 'explicit closes must consume the sentinel');
    assert.ok(js.includes("window.addEventListener('popstate'"), 'popstate must intercept the back gesture');
    assert.equal((js.match(/openOverlay\('/g) || []).length, 4, 'all four overlays route through openOverlay');
    assert.ok((js.match(/closeOverlay\('/g) || []).length >= 4, 'all four overlays route through closeOverlay');
  });
});

describe('Award stars, shared atoms, overlay focus', () => {
  it('award badges appear at the three identity surfaces', () => {
    const js = readJS();
    const css = readCSS();
    assert.ok(js.includes('function awardBadge'), 'award badge helper must exist');
    assert.ok(js.includes('appState.championCounts = res.championCounts'), 'champion counts feed the badge');
    assert.ok(js.includes('appState.rulerCounts = res.rulerCounts'), 'ruler counts feed the badge');
    assert.ok(js.includes('appState.sideEventCounts = res.sideEventCounts'), 'side-event counts feed the badge');
    assert.ok(js.includes('appState.awardMedals = res.awardMedals'), 'award recipients feed the medal');
    assert.equal((js.match(/awardBadge\(/g) || []).length, 13, 'helper plus twelve call sites: 4 per surface');
    assert.equal((js.match(/awardBadge\('side'/g) || []).length, 3, 'silver star on standings, modal and profile');
    assert.equal((js.match(/awardBadge\('medal'/g) || []).length, 3, 'award medal on standings, modal and profile');
    const badgeOrder = (block) => [...block.matchAll(/awardBadge\('(\w+)'/g)].map(m => m[1]);
    const cellStart = js.indexOf('class="name-btn"');
    const cell = js.slice(cellStart, js.indexOf('</tr>', cellStart));
    assert.deepEqual(badgeOrder(cell), ['champion', 'ruler', 'side', 'medal'], 'standings order');
    const modal = js.slice(js.indexOf('function renderPlayerModal'), js.indexOf('function openPlayerProfile'));
    assert.deepEqual(badgeOrder(modal), ['champion', 'ruler', 'side', 'medal'], 'modal order');
    const profile = js.slice(js.indexOf('titleEl.innerHTML = escapeHtml(profileData.playerName'), js.indexOf("const seasonSel = $('profile-season-filter')"));
    assert.deepEqual(badgeOrder(profile), ['champion', 'ruler', 'side', 'medal'], 'profile order');
    assert.ok(css.includes('.award-badge-mark'), 'gold star styling must exist');
    assert.ok(css.includes('.award-badge-mark.silver'), 'silver star styling must exist');
  });

  it('season progression renders from one shared function', () => {
    const js = readJS();
    assert.ok(js.includes('function seasonProgressionHtml'), 'shared progression renderer must exist');
    assert.equal((js.match(/seasonProgressionHtml\(/g) || []).length, 3, 'definition plus both consumers');
    assert.ok(!js.includes("' (after Night '"), '(after Night X) dropped from progression');
    assert.ok(js.includes("' (current)'"), 'current marker preserved');
  });

  it('every overlay returns focus to its opener', () => {
    const js = readJS();
    assert.ok(js.includes('const overlayReturnFocus = {}'), 'focus memory must be per-overlay');
    assert.ok(js.includes('overlayReturnFocus[id] = document.activeElement'), 'open captures the opener');
    assert.ok(js.includes('returnTo.focus()'), 'close restores the opener');
    assert.ok(!js.includes('modalReturnFocus'), 'player-only bespoke focus variable must be gone');
  });

  it('my-stats and profile cards share the card-tight atom', () => {
    const html = readHTML();
    const js = readJS();
    assert.ok(!/style="padding: ?14px/.test(html), 'no inline 14px card clones left in markup');
    assert.ok(js.includes('statTile(c.nightsPlayed,'), 'profile career uses the tile idiom');
    assert.ok(js.includes('function statTile') && js.match(/function statTile[\s\S]*?escapeHtml\(value\)/), 'statTile must escape internally (safe shared seam)');
    assert.ok(js.includes('<div class="section-heading">Career Record'), 'headings use the shared atom');
  });

  it('profile career record keeps only the four headline stats', () => {
    const js = readJS();
    const career = js.match(/function renderProfileCareer[\s\S]*?container\.innerHTML = recordHtml/);
    assert.ok(career, 'career renderer must exist');
    assert.ok(career[0].includes('player-modal-stats'), 'headline stats render as tiles');
    assert.ok(!career[0].includes('career-record-grid'), 'grid dialect not duplicated in the profile');
  });
});
