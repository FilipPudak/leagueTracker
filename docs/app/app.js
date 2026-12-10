/* ============================================================================
 * SWU League Voting — static client (Stage 2)
 * Talks directly to the backend /exec endpoint using per-device session tokens.
 * No Google sign-in, no shared secret: identity is a token minted at link time.
 * ============================================================================ */

// Backend deployment URL (Cloudflare Worker with D1 database).
const API_URL = location.hostname === 'localhost'
  ? 'http://localhost:8787'
  : 'https://league-tracker.filip-pudak.workers.dev';

// localStorage keys for the per-device session.
const KEY_TOKEN = 'lt_token';
const KEY_DEVICE = 'lt_deviceId';
const KEY_EMAIL = 'lt_email';
const KEY_PLAYER = 'lt_playerId';
const KEY_BROWSING_SEASON = 'lt_browsingSeason';

// Semantic version of the client build. Bump at every deployment so the deployed
// version is visible in the footer (avoids debugging a stale cache).
const APP_VERSION = '4.25.0';

const appState = {
  status: 'unlinked',
  linkedPlayer: null,
  renameRequest: null,
  votingOpen: false,
  settings: {},
  seasons: [],
  awardsCache: {},
  mystatsCache: {},
  standingsCache: {},
  awardsToken: 0,
  mystatsToken: 0,
  standingsToken: 0,
  awardsInFlight: false,
  awardsInFlightSeason: null,
  mystatsInFlight: false,
  mystatsInFlightSeason: null,
  careerCache: {},
  careerInFlight: false,
  standingsInFlight: false,
  standingsInFlightSeason: null,
  standingsRenderedSeason: null,
  lastView: 'standings-view'
};

/* ---------------------------------------------------------------- session -- */

function getDeviceId() {
  let id = localStorage.getItem(KEY_DEVICE);
  if (!id) {
    id = (crypto.randomUUID
      ? crypto.randomUUID()
      : 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
    localStorage.setItem(KEY_DEVICE, id);
  }
  return id;
}

function getToken() {
  return localStorage.getItem(KEY_TOKEN) || '';
}

function setSession(linkedPlayer, token) {
  localStorage.setItem(KEY_TOKEN, token || '');
  localStorage.setItem(KEY_EMAIL, (linkedPlayer && linkedPlayer.email) || '');
  localStorage.setItem(KEY_PLAYER, (linkedPlayer && linkedPlayer.id) || '');
}

// FIX: Wipe email and player memory on unlink to prevent account prefill leakage
function clearSession() {
  localStorage.removeItem(KEY_TOKEN);
  localStorage.removeItem(KEY_EMAIL);
  localStorage.removeItem(KEY_PLAYER);
}

function readPrefill() {
  return {
    email: localStorage.getItem(KEY_EMAIL) || '',
    playerId: localStorage.getItem(KEY_PLAYER) || ''
  };
}

/* ------------------------------------------------------------- api layer --- */

const IDEMPOTENT_WRITES = ['linkAccount', 'unlinkAccount'];

async function callApi(action, payload = {}, _attempt = 0) {
  const body = Object.assign({ action: action, token: getToken(), deviceId: getDeviceId() }, payload);
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'follow'
    });
  } catch (err) {
    throw new Error('Could not connect to the server. Check your connection and try again.', { cause: err });
  }
  let json;
  try {
    json = await res.json();
  } catch (err) {
    const isIdempotent = IDEMPOTENT_WRITES.indexOf(action) !== -1;
    const isVote = action === 'submitVote';

    if (isVote) {
      const e = new Error('The server is taking a moment. Please click again.');
      e.userMessage = 'The server is taking a moment. Please try again.';
      throw e;
    }

    // FIX: Add exponential backoff delay before retrying warm-up requests
    if (isIdempotent) {
      if (_attempt < 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return callApi(action, payload, _attempt + 1);
      }
      const e = new Error('The server is taking a moment. Please click again.');
      e.userMessage = 'The server is taking a moment. Please try again.';
      throw e;
    }

    if (_attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      return callApi(action, payload, 1);
    }
    throw new Error('The server returned an unexpected response. Please try again.', { cause: err });
  }
  if (!json.success) {
    const e = new Error(json.error || 'Server error.');
    e.userMessage = json.error || '';
    throw e;
  }
  return json.data;
}

/* ------------------------------------------------------------- dom helpers -- */

function $(id) { return document.getElementById(id); }

let spinnerOwner = null;

// FIX: Always allow force-clearing or resetting the spinner owner state safely
function showSpinner(show, owner) {
  if (show) {
    spinnerOwner = owner;
  } else {
    if (owner && owner !== spinnerOwner) return; // a stale owner can't clear an active owner's spinner
  }
  const el = $('loading-spinner');
  if (el) el.style.display = show ? 'block' : 'none';
  if (!show) spinnerOwner = null;
}

function showStatus(msg, isSuccess) {
  const box = $('status-box');
  if (!box) return;
  box.textContent = msg;
  box.className = 'status-msg ' + (isSuccess ? 'status-success' : 'status-error');
  box.style.display = 'block';
}

function clearStatus() {
  const box = $('status-box');
  if (box) box.style.display = 'none';
}

function applyVersion() {
  const el = $('site-version');
  if (el) el.textContent = APP_VERSION;
}

function setActiveView(viewId) {
  const currentTab = document.querySelector('.tab-btn.active');
  const fallbackView = currentTab ? currentTab.getAttribute('aria-controls') : appState.lastView;
  document.querySelectorAll('.view-panel').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.remove('active');
    b.setAttribute('aria-selected', 'false');
  });
  const viewEl = $(viewId);
  if (viewEl) viewEl.classList.add('active');
  const matchedTab = document.querySelector(`.tab-btn[aria-controls="${viewId}"]`);
  const activeTab = matchedTab
    || (fallbackView ? document.querySelector(`.tab-btn[aria-controls="${fallbackView}"]`) : null);
  if (activeTab) {
    activeTab.classList.add('active');
    activeTab.setAttribute('aria-selected', 'true');
  }
  document.querySelectorAll('.tab-btn').forEach((b) => b.setAttribute('tabindex', '-1'));
  const rovingTarget = activeTab || document.querySelector('.tab-btn');
  if (rovingTarget) rovingTarget.setAttribute('tabindex', '0');
}

function renderGuestCopy() {
  document.querySelectorAll('[data-guest-pitch]').forEach((el) => { el.textContent = LeagueCore.GUEST_PITCH; });
}

function updateGuestBanner() {
  const banner = $('guest-banner');
  if (!banner) return;
  const hidden = window.innerWidth >= 1024
    || Boolean(appState.linkedPlayer)
    || sessionStorage.getItem('lt_guestbanner_dismissed') === '1'
    || sessionStorage.getItem('lt_signin_engaged') === '1';
  banner.style.display = hidden ? 'none' : 'flex';
}

function dismissGuestBanner() {
  sessionStorage.setItem('lt_guestbanner_dismissed', '1');
  updateGuestBanner();
}

function showLinkStatus(msg) {
  const box = $('link-modal-error');
  if (!box) {
    showStatus(msg, false);
    return;
  }
  box.textContent = msg;
  box.style.display = 'block';
}

function clearLinkStatus() {
  const box = $('link-modal-error');
  if (box) {
    box.textContent = '';
    box.style.display = 'none';
  }
}

function openSignIn(explicit) {
  const overlay = $('link-modal-overlay');
  if (!overlay) return;
  clearStatus();
  clearLinkStatus();
  showSpinner(false);
  if (explicit === true) {
    sessionStorage.setItem('lt_signin_engaged', '1');
    updateGuestBanner();
  }
  openOverlay('link-modal-overlay');
  const email = $('link-email');
  if (email) email.focus();
}

function closeSignIn(event) {
  if (event && event.target !== event.currentTarget) return;
  closeOverlay('link-modal-overlay');
}

/* ------------------------------------------------------- rename requests -- */

function showRenameStatus(msg, isSuccess) {
  const box = $('rename-modal-status');
  if (!box) return;
  box.textContent = msg;
  box.className = 'status-msg ' + (isSuccess ? 'status-success' : 'status-error');
  box.style.display = 'block';
}

function renderRenameStatus() {
  const box = $('rename-modal-status');
  const input = $('rename-new-name');
  const submit = $('rename-submit');
  if (!box) return;
  box.style.display = 'none';
  box.className = 'status-msg status-error';
  if (input) input.disabled = false;
  if (submit) {
    submit.disabled = false;
    submit.textContent = 'Send Rename Request';
  }
  const req = appState.renameRequest;
  if (!req) return;
  if (req.status === 'pending') {
    box.textContent = 'Request in progress: ' + (req.oldMeleeName || 'current name') + ' → ' + req.newMeleeName
      + '. An admin still has to approve it. Submit again to change it — your profile updates once it is approved.'
      + (req.meleeHint === 'not-found'
        ? ' We could not find that name in the latest Melee standings — double-check the spelling matches Melee exactly.'
        : '');
    box.className = 'status-msg';
    box.style.display = 'block';
    if (input) input.value = req.newMeleeName;
    if (submit) submit.textContent = 'Update Request';
  } else if (req.status === 'approved') {
    box.textContent = 'Approved — your Melee username is now ' + req.newMeleeName + '.';
    box.className = 'status-msg status-success';
    box.style.display = 'block';
  } else if (req.status === 'rejected') {
    box.textContent = 'Your last request (' + req.newMeleeName + ') was not approved. You can submit a new one.'
      + (req.note ? ' Reason: ' + req.note : '');
    box.className = 'status-msg status-error';
    box.style.display = 'block';
  }
}

function openRenameModal() {
  const overlay = $('rename-modal');
  if (!overlay) return;
  const input = $('rename-new-name');
  if (input) input.value = '';
  renderRenameStatus();
  openOverlay('rename-modal');
  if (input && !input.disabled) input.focus();
}

function closeRenameModal(event) {
  if (event && event.target !== event.currentTarget) return;
  closeOverlay('rename-modal');
}

async function submitRenameRequest() {
  const input = $('rename-new-name');
  const submit = $('rename-submit');
  const value = input ? input.value.trim() : '';
  if (!value) {
    showRenameStatus('Enter your new Melee username.', false);
    return;
  }
  if (submit) submit.disabled = true;
  try {
    const result = await callApi('requestRename', { newMeleeName: value });
    appState.renameRequest = {
      status: result.status,
      oldMeleeName: result.oldMeleeName,
      newMeleeName: result.newMeleeName,
      requestedAt: result.requestedAt,
      note: null,
      meleeHint: result.meleeHint || null
    };
    showLinkedPresence(appState.linkedPlayer);
    renderRenameStatus();
  } catch (err) {
    showRenameStatus(err.userMessage || err.message || 'Could not send your request.', false);
    if (submit) submit.disabled = false;
  }
}

/* -------------------------------------------------------------- boot state -- */

function applyBoot(boot) {
  appState.status = boot.status || 'unlinked';
  document.body.classList.toggle('is-linked', boot.status === 'linked');
  appState.settings = LeagueCore.mapSettings(boot.settings);
  appState.linkedPlayer = boot.linkedPlayer || null;
  appState.renameRequest = boot.renameRequest || null;
  appState.votingOpen = Boolean(boot.votingOpen);
  appState.seasons = boot.seasons || [];
  appState.players = boot.players || [];
  appState.roster = boot.roster || boot.players || [];
  appState.playersFiltered = Boolean(boot.facedOnly);
  appState.currentVote = boot.currentVote || null;
  appState.seasonName = boot.seasonName;
  appState.week = boot.week;
  appState.seasonId = boot.seasonId;
  appState.leaders = boot.leaders || [];
  appState.attended = boot.attended;

  const subtitleEl = $('app-subtitle');
  if (subtitleEl) subtitleEl.textContent = LeagueCore.computeSubtitle(boot);

  const badge = $('voting-badge');
  if (badge) {
    badge.style.display = 'inline-block';
    if (boot.votingOpen) {
      badge.textContent = 'Voting Open';
      badge.className = 'badge badge-active';
    } else {
      badge.textContent = 'Voting Closed';
      badge.className = 'badge badge-closed';
    }
  }

  const seasonIds = (boot.seasons || []).map((s) => String(s.id));
  const storedBrowsing = localStorage.getItem(KEY_BROWSING_SEASON) || '';
  const defaultSeasonId = String(seasonIds.includes(storedBrowsing) ? storedBrowsing : (boot.seasonId || ''));
  appState.browsingSeasonId = defaultSeasonId;

  SEASON_SELECTORS.forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    sel.innerHTML = '';
    (boot.seasons || []).forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      if (String(s.id) === defaultSeasonId) opt.selected = true;
      sel.appendChild(opt);
    });
  });

  appState.activeSeasonId = boot.seasonId;
  updateSeasonSummaryText();

  const wpCard = $('weekly-participation-card');
  const wpText = $('weekly-participation-text');
  if (wpCard && wpText) {
    if (boot.weeklyParticipation && boot.weeklyParticipation.total > 0) {
      wpText.textContent = boot.weeklyParticipation.voted + ' of ' + boot.weeklyParticipation.total + ' players have voted this week';
      wpCard.style.display = 'block';
    } else {
      wpCard.style.display = 'none';
    }
  }

  const deadlineCard = $('deadline-copy');
  const deadlineText = $('deadline-text');
  if (deadlineCard && deadlineText) {
    const day = appState.settings.weeklyDeadlineDay;
    const time = appState.settings.weeklyDeadlineTime;
    if (day && time) {
      deadlineText.textContent = 'Voting open until next Wednesday\'s games end';
      deadlineCard.style.display = appState.votingOpen ? 'block' : 'none';
    } else {
      deadlineCard.style.display = 'none';
    }
  }

  const voteCta = $('vote-cta');
  if (voteCta) {
    voteCta.style.display = LeagueCore.shouldShowVoteCta({
      votingOpen: appState.votingOpen,
      linked: boot.status === 'linked',
      alreadyVoted: Boolean(boot.alreadyVoted),
      attended: boot.attended,
    }) ? 'block' : 'none';
  }

  if (boot.status === 'linked') {
    const voteForm = $('vote-form');
    const votedCard = $('already-voted-card');
    if (voteForm) voteForm.style.display = '';
    if (votedCard) votedCard.style.display = 'none';

    showLinkedPresence(appState.linkedPlayer);
    showTabs(true);

    let landedOnVote = false;
    if (sessionStorage.getItem('firstLogin')) {
      sessionStorage.removeItem('firstLogin');
      landedOnVote = true;
      switchTab('vote-view');
    } else {
      normalizeBootHash();
    }

    if (window.innerWidth >= 1024 && appState.linkedPlayer) {
      loadPrivateStats();
      loadCareerStats();
    }

    if (appState.votingOpen) {
      populateVotingDropdowns(boot.leaders, boot.players, appState.linkedPlayer.id);
    }
    if (boot.alreadyVoted) {
      if (voteForm) voteForm.style.display = 'none';
      if (votedCard) votedCard.style.display = 'block';
      const changeBtn = $('btn-change-vote');
      if (changeBtn) changeBtn.style.display = appState.votingOpen ? 'inline-block' : 'none';
      syncVotedNote();
      clearStatus();
    } else if (!appState.votingOpen) {
      if (voteForm) voteForm.style.display = 'none';
      clearStatus();
      if (landedOnVote) showStatus('Voting is currently closed for this week.', false);
    } else if (appState.attended === false) {
      if (voteForm) voteForm.style.display = 'none';
      const notAttendedCard = $('not-attended-card');
      if (notAttendedCard) notAttendedCard.style.display = 'block';
      clearStatus();
    }
  } else {
    showLinkedPresence(null);
    showTabs(false);
    if (boot.status === 'invalid-token') {
      // The row behind this session is gone (unlinked or merged away). Drop the
      // stored identity before the picker prefills a possibly recycled id.
      clearSession();
    }
    populateLinkPicker(LeagueCore.resolvePlayerChoices(boot));
    setLinkMode('email');
    normalizeBootHash();
    updateGuestBanner();
    if (boot.status === 'invalid-token') {
      showLinkStatus('Your session expired. Please sign in again.');
      openSignIn();
    }
  }

  handleHashRoute();
}

function showTabs(show) {
  const tabs = document.querySelector('.nav-tabs');
  if (tabs) tabs.style.display = show ? 'flex' : 'none';
}

const SEASON_SELECTORS = Array.from(document.querySelectorAll('[data-season-sync]'), (sel) => sel.id);

function seasonForBrowsing() {
  return appState.browsingSeasonId || appState.activeSeasonId || appState.seasonId;
}

function seasonContextLabel(sid) {
  if (sid == null || sid === '') return '';
  const s = (appState.seasons || []).find((x) => String(x.id) === String(sid));
  const name = s ? s.name : 'Season ' + sid;
  if (String(sid) === String(appState.activeSeasonId)) {
    return appState.week == null ? name + ' · Final' : name + ' · as of Night ' + appState.week;
  }
  return name + ' · Final';
}

function onSeasonFilterChange(sourceId) {
  const sel = $(sourceId);
  if (!sel || !sel.value) return;
  appState.browsingSeasonId = String(sel.value);
  localStorage.setItem(KEY_BROWSING_SEASON, appState.browsingSeasonId);
  SEASON_SELECTORS.forEach((id) => {
    if (id === sourceId) return;
    const other = $(id);
    if (other && Array.prototype.some.call(other.options, (o) => o.value === appState.browsingSeasonId)) {
      other.value = appState.browsingSeasonId;
    }
  });
  const voteView = $('vote-view');
  const mySeasonView = $('myseason-view');
  const privateVisible = (voteView && voteView.classList.contains('active'))
    || (mySeasonView && mySeasonView.classList.contains('active'));
  if (window.innerWidth >= 1024 || privateVisible) loadPrivateStats();
}

function showLinkedPresence(player) {
  const chip = $('identity-chip');
  if (!chip) return;
  if (!player) {
    chip.style.display = 'none';
    return;
  }
  const chipName = $('chip-name');
  if (chipName) chipName.textContent = player.name;
  const note = $('chip-rename-note');
  if (note) {
    const pending = appState.renameRequest && appState.renameRequest.status === 'pending';
    note.style.display = pending ? 'inline' : 'none';
  }
  chip.style.display = 'flex';
}

let linkPickerPlayers = [];
let linkPickerSelection = '';

function populateLinkPicker(players) {
  linkPickerPlayers = (players || []).filter((p) => p && p.id);
  linkPickerSelection = '';
  const prefill = readPrefill();
  if (prefill.playerId && linkPickerPlayers.some((p) => String(p.id) === String(prefill.playerId))) {
    linkPickerSelection = String(prefill.playerId);
  }
  renderLinkPicker('');
  const emailEl = $('link-email');
  if (prefill.email && emailEl) emailEl.value = prefill.email;
}

function renderLinkPicker(query) {
  const list = $('link-player-select');
  if (!list) return;
  const q = (query || '').toLowerCase().trim();
  const matches = linkPickerPlayers.filter((p) => (p.name || '').toLowerCase().includes(q));
  list.innerHTML = matches.map((p) => {
    const selected = String(p.id) === linkPickerSelection;
    return `<button type="button" aria-pressed="${selected ? 'true' : 'false'}" class="picker-row${selected ? ' selected' : ''}" data-player-id="${escapeHtml(String(p.id))}">${escapeHtml(p.name || p.id)}</button>`;
  }).join('');
  const empty = $('link-picker-empty');
  if (empty) empty.style.display = matches.length > 0 ? 'none' : 'block';
}

function selectLinkPlayer(id) {
  linkPickerSelection = String(id);
  const searchEl = $('link-player-search');
  renderLinkPicker(searchEl ? searchEl.value : '');
}

function filterLinkPicker() {
  const searchEl = $('link-player-search');
  if (!searchEl) return;
  renderLinkPicker(searchEl.value);
}

/* ---------------------------------------------------------------- intents -- */

let linkInFlight = false;
let linkMode = 'email';

function setLinkMode(mode) {
  linkMode = mode;
  const picking = mode === 'pick';
  const picker = $('link-picker-group');
  const hint = $('link-email-hint');
  const toggle = $('link-mode-toggle');
  if (picker) picker.style.display = picking ? '' : 'none';
  if (hint) hint.style.display = picking ? 'none' : '';
  if (toggle) toggle.textContent = picking ? 'Already have an account? Use your email to sign in' : 'First time here? Pick your name from the player list';
}

function toggleLinkMode() {
  setLinkMode(linkMode === 'pick' ? 'email' : 'pick');
}

function submitAccountLink() {
  if (linkInFlight) return;
  const emailEl = $('link-email');
  const email = emailEl ? emailEl.value.trim() : '';
  const playerId = linkMode === 'email' ? '' : linkPickerSelection;

  if (!email) { showLinkStatus('Please enter your email address.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showLinkStatus('Please enter a valid email address.'); return; }
  if (email.length > 254) { showLinkStatus('Email address is too long.'); return; }
  if (linkMode === 'pick' && !playerId) { showLinkStatus('Please select your player name.'); return; }

  linkInFlight = true;
  const submitBtn = $('link-submit');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Signing in…'; }
  showSpinner(true, 'link'); clearStatus(); clearLinkStatus();

  callApi('linkAccount', { playerId: playerId, email: email })
    .then((res) => {
      appState.linkedPlayer = res.linkedPlayer;
      setSession(appState.linkedPlayer, res.token || '');

      const boot = {
        status: 'linked',
        votingOpen: res.votingOpen,
        alreadyVoted: res.alreadyVoted,
        currentVote: res.currentVote || null,
        linkedPlayer: res.linkedPlayer,
        leaders: res.leaders,
        players: res.players,
        roster: res.roster || res.players,
        facedOnly: res.facedOnly,
        settings: appState.settings,
        seasons: appState.seasons,
        seasonName: appState.seasonName,
        week: appState.week,
        seasonId: appState.seasonId,
        weeklyParticipation: res.weeklyParticipation,
        attended: res.attended,
      };
      showSpinner(false);
      linkInFlight = false;
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign In'; }
      sessionStorage.setItem('firstLogin', '1');
      closeSignIn();
      applyBoot(boot);
      if (appState.votingOpen) {
        showStatus('Account linked successfully!', true);
      }
    })
    .catch((err) => {
      showSpinner(false);
      linkInFlight = false;
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign In'; }
      showLinkStatus(err.userMessage || err.message || 'Could not link account.');
    });
}

function unlinkCurrentDevice() {
  const name = appState.linkedPlayer ? appState.linkedPlayer.name : '';
  openUnlinkConfirm('Sign out ' + name + '?', "You'll be signed out on this device. You can sign in again with your email anytime.");
}

function openUnlinkConfirm(title, message) {
  const tEl = $('unlink-confirm-title');
  const msgEl = $('unlink-confirm-text');
  if (tEl) tEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  openOverlay('unlink-confirm');
}

function cancelUnlink() {
  closeOverlay('unlink-confirm');
}

function confirmUnlink() {
  if (unlinkInFlight) return;
  unlinkInFlight = true;
  cancelUnlink();
  const lastView = appState.lastView;
  showTabs(false);
  showLinkedPresence(null);
  clearStatus();
  showStatus('Signing out…', false);
  showSpinner(true, 'unlink');
  const token = getToken();

  callApi('unlinkAccount', { token: token })
    .then(() => {
      unlinkInFlight = false;
      sessionStorage.removeItem('lt_signin_engaged');
      sessionStorage.removeItem('lt_guestbanner_dismissed');
      clearSession();
      appState.linkedPlayer = null;
      appState.status = 'unlinked';
      appState.careerCache = {};
      appState.careerInFlight = false;
      return fetchInitialAppData();
    })
    .catch((err) => {
      showSpinner(false);
      unlinkInFlight = false;
      showStatus(err.userMessage || err.message || 'Could not sign out.', false);
      if (appState.linkedPlayer) {
        showTabs(true);
        showLinkedPresence(appState.linkedPlayer);
        setActiveView(lastView);
      } else {
        showTabs(false);
        switchTab(appState.lastView || 'standings-view');
      }
    });
}

const CAREER_TAB_INDEX = { record: 0, versus: 1, badges: 2 };

function switchCareerTab(tabId) {
  document.querySelectorAll('.career-tab').forEach((b) => {
    b.classList.remove('active');
    b.setAttribute('aria-selected', 'false');
  });
  document.querySelectorAll('.career-panel').forEach((p) => p.classList.remove('active'));
  const idx = CAREER_TAB_INDEX[tabId];
  const tabs = document.querySelectorAll('.career-tab');
  if (tabs[idx]) {
    tabs[idx].classList.add('active');
    tabs[idx].setAttribute('aria-selected', 'true');
  }
  const panel = $('career-tab-' + tabId);
  if (panel) panel.classList.add('active');
}

const PROFILE_TAB_INDEX = { season: 0, career: 1 };

function switchProfileTab(tabId) {
  document.querySelectorAll('.profile-tab').forEach((b) => {
    b.classList.remove('active');
    b.setAttribute('aria-selected', 'false');
  });
  document.querySelectorAll('.profile-panel').forEach((p) => p.classList.remove('active'));
  const idx = PROFILE_TAB_INDEX[tabId];
  const tabs = document.querySelectorAll('.profile-tab');
  if (tabs[idx]) {
    tabs[idx].classList.add('active');
    tabs[idx].setAttribute('aria-selected', 'true');
  }
  const panel = $('profile-tab-' + tabId);
  if (panel) panel.classList.add('active');
}

function initTabKeyboard() {
  const tablist = document.querySelector('.nav-tabs');
  if (!tablist) return;
  tablist.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = Array.from(tablist.querySelectorAll('.tab-btn')).filter((b) => b.offsetParent !== null);
    if (!tabs.length) return;
    e.preventDefault();
    let idx = tabs.indexOf(document.activeElement);
    if (idx === -1) idx = 0;
    else if (e.key === 'ArrowRight') idx = (idx + 1) % tabs.length;
    else idx = (idx + tabs.length - 1) % tabs.length;
    const next = tabs[idx];
    next.focus();
    const view = next.getAttribute('aria-controls');
    if (view) switchTab(view);
  });
}

function switchTab(tabId) {
  if (window.innerWidth >= 1024 && tabId === 'myseason-view') {
    tabId = 'standings-view';
  }

  const targetHash = VIEW_HASHES[tabId];
  if (!routingFromHash && targetHash && window.location.hash.slice(1) !== targetHash) {
    window.location.hash = targetHash;
  }

  if (tabId === 'vote-view') {
    if (appState.linkedPlayer) {
      clearStatus();
      showSpinner(false);
      setActiveView('vote-view');
      const votedCard = $('already-voted-card');
      if (!appState.votingOpen && votedCard && votedCard.style.display !== 'block') {
        showStatus('Voting is currently closed for this week.', false);
      }
      refreshVoteTab();
      loadPrivateStats();
    } else {
      openSignIn();
    }
  } else if (tabId === 'standings-view') {
    clearStatus();
    showSpinner(false);
    setActiveView('standings-view');
    appState.lastView = 'standings-view';
    loadStandingsData();
  } else if (tabId === 'awards-view') {
    if (!appState.linkedPlayer) {
      openSignIn();
      return;
    }
    clearStatus();
    showSpinner(false);
    setActiveView('awards-view');
    appState.lastView = 'awards-view';
    loadAwardsData();
  } else if (tabId === 'myseason-view') {
    if (appState.linkedPlayer) {
      clearStatus();
      showSpinner(false);
      setActiveView('myseason-view');
      appState.lastView = 'myseason-view';
      loadPrivateStats();
      loadCareerStats();
    } else {
      openSignIn();
    }
  }
}

/* ------------------------------------------------------------------ voting -- */

function populateVotingDropdowns(leaders, players, currentUserId) {
  const l1 = $('leader-1');
  const opp = $('favorite-opponent');
  if (!l1 || !opp) return;
  l1.innerHTML = '<option value="">-- Select Leader --</option>';
  opp.innerHTML = '<option value="">-- Select Favorite Opponent --</option>';
  (leaders || []).forEach((l) => l1.appendChild(new Option(LeagueCore.leaderOptionLabel(l), l.id)));
  (players || []).forEach((p) => {
    if (String(p.id) !== String(currentUserId)) opp.appendChild(new Option(p.name, p.id));
  });
  const hint = $('opponent-hint');
  if (hint) {
    hint.textContent = (appState.playersFiltered && appState.week)
      ? `Showing only the opponents you faced on Night ${appState.week}.`
      : "Can't find who you're looking for? Pick the opponent you faced last Wednesday.";
  }
}

function ensureOption(selectId, value, label) {
  const sel = $(selectId);
  if (!sel || !value) return;
  const exists = Array.prototype.some.call(sel.options, (o) => o.value === String(value));
  if (!exists) sel.insertBefore(new Option(label || String(value), value), sel.options[1] || null);
  sel.value = String(value);
}

function restoreVoteSelection() {
  if (!appState.currentVote) return;
  const leader = (appState.leaders || []).find(l => String(l.id) === String(appState.currentVote.leaderId));
  const player = (appState.roster || []).find(p => String(p.id) === String(appState.currentVote.opponentId));
  ensureOption('leader-1', appState.currentVote.leaderId, LeagueCore.leaderOptionLabel(leader));
  ensureOption('favorite-opponent', appState.currentVote.opponentId, player ? player.name : appState.currentVote.opponentId);
}

function changeVote() {
  const voteForm = $('vote-form');
  const votedCard = $('already-voted-card');
  appState.editingVote = true;
  if (voteForm) voteForm.style.display = '';
  if (votedCard) votedCard.style.display = 'none';
  clearStatus();
  restoreVoteSelection();
}

let voteTabRefreshSeq = 0;

function refreshVoteTab() {
  const seq = ++voteTabRefreshSeq;
  callApi('getVoteBootstrap', {}).then((res) => {
    if (seq !== voteTabRefreshSeq) return;
    if (res && res.weeklyParticipation) {
      const wpCard = $('weekly-participation-card');
      const wpText = $('weekly-participation-text');
      if (wpCard && wpText) {
        if (res.weeklyParticipation.total > 0) {
          wpText.textContent = res.weeklyParticipation.voted + ' of ' + res.weeklyParticipation.total + ' players have voted this week';
          wpCard.style.display = 'block';
        } else {
          wpCard.style.display = 'none';
        }
      }
    }
    applyVoteTabRefresh(res);
  }).catch(() => {});
}

function adoptServerVote(res) {
  const next = LeagueCore.resolveServerVote(res.alreadyVoted, res.currentVote);
  if (next !== undefined) appState.currentVote = next;
}

function syncAttendanceCard(notAttendedCard, gated) {
  if (notAttendedCard) notAttendedCard.style.display = gated ? 'block' : 'none';
}

function syncVotedCardView(hasVoted) {
  const voteForm = $('vote-form');
  const votedCard = $('already-voted-card');
  const changeBtn = $('btn-change-vote');
  if (hasVoted) {
    if (!appState.editingVote) {
      if (voteForm) voteForm.style.display = 'none';
      if (votedCard) votedCard.style.display = 'block';
    }
    if (changeBtn) changeBtn.style.display = appState.votingOpen ? 'inline-block' : 'none';
    syncVotedNote();
  } else if (votedCard) {
    votedCard.style.display = 'none';
  }
}

function syncVotedNote() {
  const note = $('already-voted-note');
  if (!note) return;
  note.textContent = appState.votingOpen
    ? 'Your votes for this week are logged — you can still change them until voting closes.'
    : 'Your votes for this week are logged. Check back next week!';
}

function applyVoteTabRefresh(res) {
  if (!res) return;
  const voteForm = $('vote-form');
  const votedCard = $('already-voted-card');
  const notAttendedCard = $('not-attended-card');
  const voteCta = $('vote-cta');

  if (typeof res.votingOpen === 'boolean') appState.votingOpen = res.votingOpen;

  const domHasVoted = votedCard && votedCard.style.display === 'block';
  const hasVoted = LeagueCore.resolveHasVoted(res.alreadyVoted, domHasVoted);

  adoptServerVote(res);

  if (typeof res.attended === 'boolean') appState.attended = res.attended;

  const weekChanged = res.week && appState.week !== res.week;
  const filterChanged = Boolean(res.facedOnly) !== appState.playersFiltered;
  if (res.players && (weekChanged || filterChanged)) {
    appState.players = res.players;
    appState.playersFiltered = Boolean(res.facedOnly);
    appState.week = res.week || appState.week;
    populateVotingDropdowns(appState.leaders, res.players, appState.linkedPlayer.id);
    restoreVoteSelection();
  }

  const canVote = appState.votingOpen && !hasVoted;
  const gated = res.attended === false && canVote;

  if (voteCta) {
    const showCta = LeagueCore.shouldShowVoteCta({
      votingOpen: appState.votingOpen,
      linked: true,
      alreadyVoted: hasVoted,
      attended: res.attended,
    });
    voteCta.style.display = showCta ? 'block' : 'none';
  }
  syncAttendanceCard(notAttendedCard, gated);
  syncVotedCardView(hasVoted);

  if (voteForm && canVote) voteForm.style.display = gated ? 'none' : '';
  if (voteForm && !appState.votingOpen) voteForm.style.display = 'none';
}

let voteInFlight = false;
let unlinkInFlight = false;

function submitVotes(isRetry) {
  if (!appState.votingOpen) {
    showStatus('Voting is currently closed for this week.', false);
    return;
  }
  const l1El = $('leader-1');
  const oppEl = $('favorite-opponent');
  const l1 = l1El ? l1El.value : '';
  const opp = oppEl ? oppEl.value : '';

  if (!l1 || !opp) { showStatus('Please select your Leader and Favorite Opponent.', false); return; }
  if (voteInFlight) return;
  voteInFlight = true;
  const btn = $('btn-vote-submit');
  if (btn) btn.disabled = true;
  showSpinner(true, 'vote'); clearStatus();

  function endFlight() {
    voteInFlight = false;
    if (btn) btn.disabled = false;
    showSpinner(false, 'vote');
  }
  function showVoteRecorded(skipVoteStamp) {
    const vForm = $('vote-form');
    const vCard = $('already-voted-card');
    const voteCta = $('vote-cta');
    if (vForm) vForm.style.display = 'none';
    if (vCard) vCard.style.display = 'block';
    if (voteCta) voteCta.style.display = 'none';
    const changeBtn = $('btn-change-vote');
    if (changeBtn) changeBtn.style.display = appState.votingOpen ? 'inline-block' : 'none';
    syncVotedNote();
    clearStatus();
    appState.editingVote = false;
    appState.awardsCache = {};
    appState.mystatsCache = {};
    if (skipVoteStamp) {
      appState.currentVote = null;
    } else {
      appState.currentVote = { leaderId: l1, opponentId: opp };
    }
  }

  const action = LeagueCore.voteSubmitAction(appState.currentVote);
  callApi(action, { voteData: { leader1Id: l1, opponentId: opp } })
    .then((res) => {
      endFlight();
      showVoteRecorded();
      if (res && res.weeklyParticipation) {
        const wpCard = $('weekly-participation-card');
        const wpText = $('weekly-participation-text');
        if (wpCard && wpText) {
          wpText.textContent = res.weeklyParticipation.voted + ' of ' + res.weeklyParticipation.total + ' players have voted this week';
          wpCard.style.display = 'block';
        }
      }
      loadPrivateStats();
      if (window.innerWidth >= 1024) {
        loadCareerStats();
      }
    })
    .catch((err) => {
      endFlight();
      const msg = err.userMessage || err.message || '';
      if (LeagueCore.shouldRetryAsNewVote(msg, isRetry)) {
        appState.currentVote = null;
        submitVotes(true);
      } else if (LeagueCore.shouldSkipVoteStamp(msg)) {
        showVoteRecorded(true);
        refreshVoteTab();
      } else {
        showStatus(msg || 'Vote submission failed.', false);
      }
    });
}

/* ----------------------------------------------------------- standings --- */

function loadStandingsData() {
  const sel = $('standings-season-filter');
  const roundSel = $('standings-round-filter');
  const selectedSeasonId = sel ? sel.value : '';
  const seasonChanged = String(appState.standingsRenderedSeason || '') !== String(selectedSeasonId);
  const asOfRound = LeagueCore.resolveStandingsAsOf(seasonChanged, roundSel ? roundSel.value : '');

  if (isFreshCache(appState.standingsCache, selectedSeasonId + '-' + asOfRound)) {
    renderStandings(appState.standingsCache[selectedSeasonId + '-' + asOfRound].data);
    return;
  }

  if (appState.standingsInFlight && appState.standingsInFlightSeason === selectedSeasonId + '-' + asOfRound) {
    showSpinner(true, 'standings');
    return;
  }

  const token = ++appState.standingsToken;
  appState.standingsInFlight = true;
  appState.standingsInFlightSeason = selectedSeasonId + '-' + asOfRound;
  showSpinner(true, 'standings');

  const payload = { seasonId: selectedSeasonId };
  if (asOfRound) payload.asOfRound = parseInt(asOfRound, 10);

  callApi('getStandingsData', payload)
    .then((res) => {
      if (token !== appState.standingsToken) return;
      appState.standingsInFlight = false;
      appState.standingsInFlightSeason = null;
      showSpinner(false, 'standings');
      appState.standingsCache[selectedSeasonId + '-' + asOfRound] = { data: res, ts: Date.now() };
      renderStandings(res);
    })
    .catch((err) => {
      if (token !== appState.standingsToken) return;
      appState.standingsInFlight = false;
      appState.standingsInFlightSeason = null;
      showSpinner(false, 'standings');
      showStatus(err.userMessage || err.message || 'Could not load standings.', false);
    });
}

function awardBadge(type, count) {
  const markup = LeagueCore.awardBadgeMarkup(type, count);
  if (!markup) return '';
  const title = LeagueCore.awardBadgeTitle(type, count);
  const cls = type === 'side' ? 'award-badge-mark silver' : 'award-badge-mark';
  return ' <span class="' + cls + '" role="img" aria-label="' + title + '" title="' + title + '">' + markup + '</span>';
}

function renderStandings(res) {
  standingsShowAll = false;
  appState.standingsRenderedSeason = res.seasonId != null ? String(res.seasonId) : '';
  appState.championCounts = res.championCounts || {};
  appState.rulerCounts = res.rulerCounts || {};
  appState.sideEventCounts = res.sideEventCounts || {};
  appState.awardMedals = res.awardMedals || {};
  updateRoundFilter(res.allRegularRounds || res.rounds, res.asOfRound);
  renderStandingsTable(res.table);
  renderRoundResults(res.rounds);
  const content = $('standings-content');
  if (content) content.style.display = 'block';
}

function updateRoundFilter(rounds, asOfRound) {
  const sel = $('standings-round-filter');
  if (!sel) return;
  sel.innerHTML = '';
  (rounds || []).forEach(r => {
    const opt = document.createElement('option');
    opt.value = r.round;
    opt.textContent = 'Night ' + r.round;
    if (String(r.round) === String(asOfRound)) opt.selected = true;
    sel.appendChild(opt);
  });
}

const STANDINGS_PAGE_SIZE = 12;
let standingsShowAll = false;

function renderStandingsTable(table) {
  const tbody = $('standings-table-body');
  if (!tbody) return;
  if (!table || table.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#94a3b8; padding:16px;">No standings data.</td></tr>';
    return;
  }
  const players = appState.roster || [];
  const nameMap = {};
  players.forEach(p => { nameMap[p.id] = p.name; });

  const rows = table.map(row => {
    const rankClass = row.rank <= 3 ? ' rank-' + row.rank : '';
    const playerName = nameMap[row.playerId] || row.playerId;
    return `<tr class="standings-row${rankClass}" ${row.rank > STANDINGS_PAGE_SIZE && !standingsShowAll ? 'style="display:none;"' : ''}>
      <td style="font-weight:700; text-align:left;">${escapeHtml(row.rank)}</td>
      <td style="text-align:left;"><button type="button" class="name-btn" data-player-id="${escapeHtml(row.playerId)}">${escapeHtml(playerName)}</button>${awardBadge('champion', (appState.championCounts || {})[row.playerId])}${awardBadge('ruler', (appState.rulerCounts || {})[row.playerId])}${awardBadge('side', (appState.sideEventCounts || {})[row.playerId])}${awardBadge('medal', (appState.awardMedals || {})[row.playerId])}</td>
      <td style="text-align:center;">${escapeHtml(row.played)}</td>
      <td style="text-align:center;">${escapeHtml(row.won)}</td>
      <td style="text-align:center;">${escapeHtml(row.drawn)}</td>
      <td style="text-align:center;">${escapeHtml(row.lost)}</td>
      <td style="text-align:center; font-weight:700; color:#38bdf8;">${escapeHtml(row.points)}</td>
    </tr>`;
  });
  tbody.innerHTML = rows.join('');

  const wrap = $('standings-table-wrap');
  if (!wrap) return;
  const existing = $('show-more-standings');
  if (existing) existing.remove();

  if (table.length > STANDINGS_PAGE_SIZE) {
    const btn = document.createElement('button');
    btn.id = 'show-more-standings';
    btn.className = 'show-more-btn';
    btn.textContent = standingsShowAll ? 'Show less' : 'Show all ' + table.length + ' players';
    btn.onclick = () => {
      standingsShowAll = !standingsShowAll;
      renderStandingsTable(table);
    };
    wrap.appendChild(btn);
  }
}

function renderRoundResults(rounds) {
  const container = $('round-results-container');
  if (!container) return;
  if (!rounds || rounds.length === 0) {
    container.innerHTML = '<div style="text-align:center; color:#94a3b8; padding:12px;">No round data.</div>';
    return;
  }

  const players = appState.roster || [];
  const nameMap = {};
  players.forEach(p => { nameMap[p.id] = p.name; });

  container.innerHTML = rounds.map(round => {
    const phaseClass = 'round-phase-' + round.phase;
    const isCut = round.phase === 'cut';
    const isSide = round.phase === 'side';
    let baseLabel = 'Night ' + round.round;
    if (isSide) baseLabel = 'Side Event';
    if (isCut) baseLabel = 'Top Cut';
    const phaseLabel = isCut || isSide ? baseLabel : 'Regular';
    const dateStr = formatNightDate(round.date);
    const title = baseLabel + (dateStr ? ' — ' + dateStr : '');
    const playerRows = (round.players || [])
      .sort((a, b) => (a.rank || 999) - (b.rank || 999))
      .map(p => {
        const playerName = nameMap[p.playerId] || p.playerId;
        return `<div class="stats-row" style="padding:6px 10px;">
          <div class="stats-left">
            <div class="rank-pill" style="width:24px; height:24px; font-size:0.65rem;">#${escapeHtml(p.rank || '-')}</div>
            <button type="button" class="name-btn stats-title" style="font-size:0.85rem;" data-player-id="${escapeHtml(p.playerId)}">${escapeHtml(playerName)}</button>
          </div>
          <span class="stats-score" style="font-size:0.8rem;">${escapeHtml(p.points)} pts</span>
        </div>`;
      })
      .join('');

    return `<div class="round-card">
      <div class="round-header" role="button" tabindex="0">
        <span class="round-title">${title}</span>
        <span class="round-phase ${phaseClass}">${escapeHtml(phaseLabel)}</span>
      </div>
      <div class="round-body">${playerRows || '<div style="color:#94a3b8; padding:8px 0;">No standings recorded.</div>'}</div>
    </div>`;
  }).join('');
}

/* ------------------------------------------------------------- awards --- */

function loadAwardsData() {
  const sel = $('season-filter');
  const selectedSeasonId = sel ? sel.value : '';
  if (isFreshCache(appState.awardsCache, selectedSeasonId)) {
    renderAwards(appState.awardsCache[selectedSeasonId].data);
    return;
  }

  if (appState.awardsInFlight && appState.awardsInFlightSeason === selectedSeasonId) {
    showSpinner(true, 'awards');
    return;
  }

  const token = ++appState.awardsToken;
  appState.awardsInFlight = true;
  appState.awardsInFlightSeason = selectedSeasonId;
  showSpinner(true, 'awards');

  callApi('getAwardsData', { seasonId: selectedSeasonId })
    .then((res) => {
      if (token !== appState.awardsToken) return;
      appState.awardsInFlight = false;
      appState.awardsInFlightSeason = null;
      showSpinner(false, 'awards');
      appState.awardsCache[selectedSeasonId] = { data: res, ts: Date.now() };
      renderAwards(res);
    })
    .catch((err) => {
      if (token !== appState.awardsToken) return;
      appState.awardsInFlight = false;
      appState.awardsInFlightSeason = null;
      showSpinner(false, 'awards');
      showStatus(err.userMessage || err.message || 'Could not load awards.', false);
    });
}

function renderAwards(res) {
  listExpanded = {};
  const lpCard = $('awards-participation-card');
  const lpText = $('awards-participation-text');
  if (lpCard && lpText) {
    const p = res.participation;
    if (p && p.totalVotes > 0) {
      lpText.textContent = p.totalVotes + ' votes cast by ' + p.playersWhoVoted + ' players this season';
      lpCard.style.display = 'block';
    } else {
      lpCard.style.display = 'none';
    }
  }

  renderStatsList('most-played-container', res.topLeaders || [], {
    getTitle: (item) => LeagueCore.leaderOptionLabel(item),
    getIcons: (item) => LeagueCore.aspectIconMarkup(item),
    getScore: (item) => item.score,
    getSubtitle: (item) => item.subtitle,
    limit: 5,
    expandable: true
  });
  renderAwardsSection('schemer-section', 'schemer-container', res, 'schemer');
  renderAwardsSection('ambassador-section', 'ambassador-container', res, 'ambassador');
  renderAwardsSection('ruler-section', 'ruler-container', res, 'ruler');
  renderAwardsSection('champion-section', 'champion-container', res, 'champion');
  renderAwardsSection('new-hope-section', 'new-hope-container', res, 'newHope');
  renderAwardsSection('bounty-hunter-section', 'bounty-hunter-container', res, 'bountyHunter');
  const content = $('awards-content');
  if (content) content.style.display = 'block';
}

function renderAwardsSection(sectionId, containerId, res, field) {
  const section = $(sectionId);
  if (!section) return;
  const items = res[field];
  if (items === null || items === undefined) { section.style.display = 'none'; return; }
  section.style.display = '';
  renderStatsList(containerId, items, {
    getTitle: (item) => item.name,
    getScore: (item) => item.score,
    getSubtitle: (item) => item.subtitle,
    expandable: true,
    noun: 'players'
  });
}

/* --------------------------------------------------------------- my stats -- */

let mySeasonRendered = null;

function loadPrivateStats() {
  if (!appState.linkedPlayer) return;
  const seasonId = seasonForBrowsing();
  if (isFreshCache(appState.mystatsCache, seasonId, LeagueCore.PRIVATE_CACHE_TTL_MS)) {
    const res = appState.mystatsCache[seasonId].data;
    renderVoteMilestones(res);
    renderMySeasonStats(res);
    return;
  }
  if (appState.mystatsInFlight && appState.mystatsInFlightSeason === seasonId) return;

  const token = ++appState.mystatsToken;
  appState.mystatsInFlight = true;
  appState.mystatsInFlightSeason = seasonId;

  callApi('getMySeasonStats', { seasonId })
    .then((res) => {
      if (token !== appState.mystatsToken) return;
      appState.mystatsInFlight = false;
      appState.mystatsInFlightSeason = null;
      appState.mystatsCache[seasonId] = { data: res, ts: Date.now() };
      renderVoteMilestones(res);
      renderMySeasonStats(res);
    })
    .catch((err) => {
      if (token !== appState.mystatsToken) return;
      appState.mystatsInFlight = false;
      appState.mystatsInFlightSeason = null;
      console.warn('Private stats load failed:', err);
      const section = $('vote-milestones-section');
      if (section) section.style.display = 'block';
      const milestone = $('vote-milestone-container');
      if (milestone) milestone.style.display = 'none';
      const compliance = $('compliance-container');
      if (compliance) compliance.style.display = 'none';
      const container = $('vote-milestones-container');
      if (container) container.textContent = 'Could not load voting milestones.';
    });
}

function complianceStatusSuffix(compliance, isLive) {
  if (compliance.qualifying) return isLive ? ' — On track!' : ' — Prize earned!';
  if (!isLive) return ' — target not met';
  if (compliance.pct >= compliance.target) return '';
  return ' (need ' + compliance.target + '%)';
}

function renderComplianceCard(res, view) {
  const container = $('compliance-container');
  const bar = $('compliance-bar');
  const text = $('compliance-text');
  const reward = $('compliance-reward');
  if (!container) return;
  const isLive = res.isCurrentSeason !== false && Boolean(appState.week);
  if (view === 'full' && res.compliance && res.compliance.attended > 0 && bar && text) {
    bar.style.width = Math.min(100, res.compliance.pct || 0) + '%';
    text.textContent = res.compliance.voted + ' of ' + res.compliance.attended
      + ' weeks voted — ' + res.compliance.pct + '%' + complianceStatusSuffix(res.compliance, isLive);
    if (reward) {
      reward.textContent = 'Vote in ' + res.compliance.target + '% of the nights you play — an extra prize at season end (min. ' + res.compliance.minVotes + ' votes). Ask in our Discord';
    }
    container.style.display = 'block';
  } else {
    container.style.display = 'none';
  }
}

function complianceSummaryHtml(res) {
  if (!res.compliance || res.compliance.attended <= 0) return '';
  const isLive = res.isCurrentSeason !== false && Boolean(appState.week);
  const status = complianceStatusSuffix(res.compliance, isLive);
  return `<div style="margin-top:6px;"><span style="color:#94a3b8; font-size:0.8rem;">80% rule:</span> <span style="font-size:0.85rem;">${escapeHtml(res.compliance.voted)} of ${escapeHtml(res.compliance.attended)} weeks — ${escapeHtml(res.compliance.pct)}%${escapeHtml(status)}</span></div>`;
}

function milestoneCountLabel(milestone) {
  const actual = milestone.votes || 0;
  const votes = Math.min(actual, milestone.target);
  const cast = milestone.complete && actual > milestone.target ? ' (' + actual + ' cast)' : '';
  return votes + ' of ' + milestone.target + ' votes' + (milestone.complete ? ' — Prize earned!' : '') + cast;
}

function gamificationHtml(res, view, streaks, raffle) {
  let html = '';
  html += `<div><span style="color:#94a3b8;">Raffle tickets:</span> <strong style="color:#fbbf24;">${escapeHtml(raffle)}</strong> <span style="font-size:0.8rem; color:#64748b;">— every vote earns one ticket for the end-of-season raffle</span></div>`;
  if (view === 'full' && (streaks.currentStreak > 0 || streaks.bestStreak > 0)) {
    html += `<div style="margin-top:6px;"><span style="color:#94a3b8; font-size:0.8rem;">Streak:</span> <span style="font-size:0.85rem;">${escapeHtml(streaks.currentStreak)} current &bull; ${escapeHtml(streaks.bestStreak)} best</span></div>`;
  } else if (view === 'summary' && streaks.bestStreak > 0) {
    html += `<div style="margin-top:6px;"><span style="color:#94a3b8; font-size:0.8rem;">Streak:</span> <span style="font-size:0.85rem;">${escapeHtml(streaks.bestStreak)} best (season record)</span></div>`;
  }
  if (view === 'summary' && res.milestone) {
    html += `<div style="margin-top:6px;"><span style="color:#94a3b8; font-size:0.8rem;">Milestone:</span> <span style="font-size:0.85rem;">${escapeHtml(milestoneCountLabel(res.milestone))}</span></div>`;
  }
  if (view === 'summary') html += complianceSummaryHtml(res);
  return html;
}

function renderVoteMilestones(res) {
  const section = $('vote-milestones-section');
  if (!section) return;
  const context = $('vote-milestones-context');
  if (context) context.textContent = seasonContextLabel(seasonForBrowsing());
  const container = $('vote-milestones-container');
  const streaks = res.streaks || {};
  const raffle = res.raffleTickets || 0;
  const view = LeagueCore.gamificationViewFor(res.isCurrentSeason !== false, res.hasVoteData !== false);

  const milestoneContainer = $('vote-milestone-container');
  const milestoneBar = $('milestone-bar');
  const milestoneText = $('milestone-text');
  if (milestoneContainer) {
    if (view === 'full' && res.milestone && milestoneBar && milestoneText) {
      const votes = res.milestone.votes || 0;
      const target = res.milestone.target;
      const pct = Math.min(100, Math.round((votes / target) * 100));
      milestoneBar.style.width = pct + '%';
      milestoneText.textContent = milestoneCountLabel(res.milestone);
      const milestoneReward = $('milestone-reward');
      if (milestoneReward) {
        milestoneReward.textContent = target + ' votes earn you a prize — ask in our Discord';
      }
      milestoneContainer.style.display = 'block';
    } else {
      milestoneContainer.style.display = 'none';
    }
  }

  renderComplianceCard(res, view);

  if (container) {
    if (view === 'hidden') {
      container.textContent = 'Voting started in Season 7 — nothing to show here';
    } else {
      container.innerHTML = gamificationHtml(res, view, streaks, raffle);
    }
  }
  section.style.display = 'block';
}

function renderMySeasonStats(res) {
  if (!res || !res.season) return;
  mySeasonRendered = res;
  const container = $('myseason-season-container');
  if (!container) return;
  container.innerHTML = '<div class="card card-tight">' + playerSeasonHtml(res.season, {
    surface: 'myseason',
    playerId: appState.linkedPlayer && appState.linkedPlayer.id,
  }) + '</div>';
}

function loadCareerStats() {
  if (!appState.linkedPlayer) return;
  const cacheKey = 'career';
  if (isFreshCache(appState.careerCache, cacheKey)) {
    renderCareerStats(appState.careerCache[cacheKey].data);
    return;
  }
  if (appState.careerInFlight) return;
  appState.careerInFlight = true;
  callApi('getMyCareerStats', {})
    .then((res) => {
      appState.careerInFlight = false;
      appState.careerCache = { [cacheKey]: { data: res, ts: Date.now() } };
      renderCareerStats(res);
    })
    .catch((err) => {
      appState.careerInFlight = false;
      console.warn('Career stats load failed:', err);
      const section = $('career-details');
      const empty = $('career-empty');
      if (section) section.style.display = 'block';
      if (empty) { empty.textContent = 'Could not load career stats.'; empty.style.display = 'block'; }
    });
}

function careerFinalsHtml(f) {
  const fm = f.matches;
  const winPct = f.winPct == null ? '—' : f.winPct + '%';
  const bestFinish = f.bestFinish == null ? '—' : ordinal(f.bestFinish);
  return `
    <div class="section-heading">Finals &amp; Side Events</div>
    <div class="career-record-grid">
      <div><span style="color:#94a3b8;">Nights</span><br><strong style="color:#f8fafc;">${escapeHtml(f.nights)}</strong></div>
      <div><span style="color:#94a3b8;">Matches</span><br><strong style="color:#f8fafc;">${escapeHtml(fm.played)}</strong></div>
      <div><span style="color:#94a3b8;">W-D-L</span><br><strong style="color:#f8fafc;">${escapeHtml(fm.wins)}-${escapeHtml(fm.draws)}-${escapeHtml(fm.losses)}</strong></div>
      <div><span style="color:#94a3b8;">Win %</span><br><strong style="color:#f8fafc;">${escapeHtml(winPct)}</strong></div>
      <div><span style="color:#94a3b8;">Best finish</span><br><strong style="color:#f8fafc;">${escapeHtml(bestFinish)}</strong></div>
    </div>`;
}

function renderFinalsCard(card, finals) {
  const hasFinals = Boolean(finals && (finals.nights > 0 || finals.matches.played > 0));
  card.innerHTML = hasFinals ? careerFinalsHtml(finals) : '';
  card.style.display = hasFinals ? 'block' : 'none';
}

function renderCareerStats(res) {
  const section = $('career-details');
  const empty = $('career-empty');
  const recordCard = $('career-record-card');
  const rivalryCard = $('career-rivalry-card');
  const progressionCard = $('career-progression-card');
  const finalsCard = $('career-finals-card');
  const badgesContainer = $('career-badges-container');
  if (!section) return;

  if (!res || !res.hasCareerData) {
    section.style.display = 'block';
    empty.style.display = 'block';
    recordCard.style.display = 'none';
    rivalryCard.style.display = 'none';
    progressionCard.style.display = 'none';
    finalsCard.style.display = 'none';
    if (badgesContainer) badgesContainer.innerHTML = '';
    return;
  }

  section.style.display = 'block';
  empty.style.display = 'none';

  if (!res.record || !res.rivalry || res.progression == null) {
    empty.textContent = 'Career data incomplete.';
    empty.style.display = 'block';
    recordCard.style.display = 'none';
    rivalryCard.style.display = 'none';
    progressionCard.style.display = 'none';
    finalsCard.style.display = 'none';
    return;
  }

  const r = res.record;
  const rec = r.matches;
  const pct = (v) => v == null ? '—' : v + '%';
  const recordHtml = `
    <div class="section-heading">Career Record${r.sinceSeason ? ' — since Season ' + escapeHtml(r.sinceSeason) : ''}</div>
    <div class="career-record-grid">
      <div><span style="color:#94a3b8;">Nights</span><br><strong style="color:#f8fafc;">${escapeHtml(r.nights)}</strong></div>
      <div><span style="color:#94a3b8;">Matches</span><br><strong style="color:#f8fafc;">${escapeHtml(rec.played)}</strong></div>
      <div><span style="color:#94a3b8;">W-D-L</span><br><strong style="color:#f8fafc;">${escapeHtml(rec.wins)}-${escapeHtml(rec.draws)}-${escapeHtml(rec.losses)}</strong></div>
      <div><span style="color:#94a3b8;">Win %</span><br><strong style="color:#f8fafc;">${pct(r.winPct)}</strong></div>
      <div><span style="color:#94a3b8;">Game win %</span><br><strong style="color:#f8fafc;">${pct(r.games.winPct)}</strong></div>
      <div><span style="color:#94a3b8;">Sweeps (2-0s)</span><br><strong style="color:#f8fafc;">${escapeHtml(r.sweeps.count)}${r.sweeps.pctOfWins != null ? ' (' + r.sweeps.pctOfWins + '%)' : ''}</strong></div>
      <div><span style="color:#94a3b8;">Undefeated nights</span><br><strong style="color:#f8fafc;">${escapeHtml(r.undefeated)}${r.nights > 0 ? ' (' + Math.round(r.undefeated / r.nights * 100) + '%)' : ''}</strong></div>
      <div><span style="color:#94a3b8;">Game diff</span><br><strong style="color:#f8fafc;">${r.gameDiff > 0 ? '+' : ''}${escapeHtml(r.gameDiff)}</strong></div>
      <div><span style="color:#94a3b8;">Avg pts/night</span><br><strong style="color:#f8fafc;">${escapeHtml(r.avgPtsPerNight)}</strong></div>
    </div>`;
  recordCard.innerHTML = recordHtml;
  recordCard.style.display = 'block';

  const nem = res.rivalry.nemesis;
  const vic = res.rivalry.victim;
  let rivalryHtml = '';
  if (nem.length === 0 && vic.length === 0 && res.rivalry.headToHead.length === 0) {
    rivalryHtml = '<div style="color:#94a3b8; font-size:0.85rem;">No rivalries yet — they appear after you face someone at least twice.</div>';
  } else {
    if (nem.length > 0) {
      const names = nem.map(n => escapeHtml(n.name)).join(' & ');
      rivalryHtml += `<div style="margin-bottom:6px;"><span style="color:#ef4444; font-weight:700;">Nemesis:</span> <span style="color:#f8fafc;">${names}</span> <span style="color:#94a3b8; font-size:0.85rem;">— beat you ${escapeHtml(nem[0].count)}×</span></div>`;
    }
    if (vic.length > 0) {
      const names = vic.map(v => escapeHtml(v.name)).join(' & ');
      rivalryHtml += `<div style="margin-bottom:6px;"><span style="color:#22c55e; font-weight:700;">Bounty:</span> <span style="color:#f8fafc;">${names}</span> <span style="color:#94a3b8; font-size:0.85rem;">— you beat them ${escapeHtml(vic[0].count)}×</span></div>`;
    }
    rivalryHtml += '<div id="career-h2h-container" style="margin-top:8px;"></div>';
  }
  rivalryCard.innerHTML = rivalryHtml;
  rivalryCard.style.display = 'block';

  if (res.rivalry.headToHead.length > 0) {
    renderStatsList('career-h2h-container', res.rivalry.headToHead, {
      getTitle: (item) => `${item.name} — ${item.wins}W ${item.losses}L${item.draws ? ' ' + item.draws + 'D' : ''}`,
      getScore: (item) => `${item.played}×`,
      limit: 3,
      expandable: true,
      noun: 'matchup'
    });
  }

  const prog = res.progression || [];
    progressionCard.innerHTML = seasonProgressionHtml(prog, res.peak);
  progressionCard.style.display = 'block';

  renderFinalsCard(finalsCard, res.finals);

  const badges = res.badges || [];
  if (badgesContainer) {
    if (badges.length > 0) {
      badgesContainer.innerHTML = badges.map(b => {
        const iconPath = 'icons/' + b.icon + '.svg';
        let tierClass = 'badge-locked';
        let tierLabel = '';
        let tooltipHtml = escapeHtml(b.tooltip || '');
        if (b.earned) {
          if (b.type === 'tiered' && b.tier) {
            tierClass = 'badge-' + b.tier;
            tierLabel = b.tier.charAt(0).toUpperCase() + b.tier.slice(1);
          } else if (b.type === 'flat') {
            tierClass = 'badge-gold';
            tierLabel = 'Earned';
          }
        } else if (b.type === 'tiered' && b.nextThreshold) {
          tooltipHtml += '<br>' + b.value + '/' + b.nextThreshold + ' to ' + b.nextTier.charAt(0).toUpperCase() + b.nextTier.slice(1);
        }
        return '<div class="badge-medal ' + tierClass + '">' +
          '<div class="badge-icon"><img src="' + iconPath + '" alt="' + escapeHtml(b.name) + '"></div>' +
          '<div class="badge-name">' + escapeHtml(b.name) + '</div>' +
          '<div class="badge-tier">' + tierLabel + '</div>' +
          '<div class="badge-tooltip">' + tooltipHtml + '</div>' +
        '</div>';
      }).join('');
    } else {
      badgesContainer.innerHTML = '<div style="color:#94a3b8; font-size:0.85rem; width:100%; text-align:center; padding:16px;">No badges earned yet — play league nights to unlock achievements!</div>';
    }
  }
}

/* -------------------------------------------------------------- utilities -- */

function ordinal(n) {
  const suffix = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (suffix[(v - 20) % 10] || suffix[v] || suffix[0]);
}

function formatNightDate(iso) {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'numeric' });
  } catch { return null; }
}

function isFreshCache(viewCache, seasonId, ttl) {
  return LeagueCore.isFreshCache(viewCache, seasonId, Date.now(), ttl);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statTile(value, label) {
  return `<div class="player-modal-stat"><div class="player-modal-stat-value">${escapeHtml(value)}</div><div class="player-modal-stat-label">${escapeHtml(label)}</div></div>`;
}

// One renderer for the season-progression chain, shared by My Stats and the
// player profile (asOf detail renders when the data carries it).
// When opts.wrapCard is true, wraps in a card (profile path); otherwise raw HTML.
function seasonProgressionHtml(prog, peak, opts) {
  const heading = '<div class="section-heading">Season Progression</div>';
  let inner = '';
  if (peak && peak.length > 0) {
    const peakStr = peak.map((p) => 'Season ' + p.seasonId).join(', ');
    inner += `<div style="margin-bottom:8px;"><span style="color:#fbbf24;">Peak:</span> <span style="color:#f8fafc;">#${escapeHtml(peak[0].rank)} (${escapeHtml(peakStr)})</span></div>`;
  }
  inner += (prog || []).map((p) => {
    if (p.rank == null && !p.isCurrent) return null;
    const rank = p.rank != null ? '#' + p.rank : '—';
    const pts = p.points != null ? p.points + ' pts' : '';
    const currentMark = p.isCurrent ? ' (current)' : '';
    const detail = [pts].filter(Boolean).join(', ');
    return `<span style="color:${p.isCurrent ? '#38bdf8' : '#94a3b8'}; font-size:0.85rem;">Season ${escapeHtml(p.seasonId)} ${escapeHtml(rank)}${detail ? ' · ' + escapeHtml(detail) : ''}${currentMark}</span>`;
  }).filter(Boolean).join('<span style="color:#475569; margin:0 6px;">→</span>');
  if (!inner) return '';
  if (opts && opts.wrapCard) {
    return '<div class="card card-tight">' + heading + inner + '</div>';
  }
  return heading + inner;
}

let listExpanded = {};

function renderStatsList(containerId, items, config) {
  const container = $(containerId);
  if (!container) return;
  if (!items || items.length === 0) {
    container.innerHTML = '<div style="text-align:center; color:#94a3b8; padding:12px; font-size: 0.85rem;">No statistics recorded.</div>';
    return;
  }
  const limit = config.limit !== undefined ? config.limit : 3;
  const expanded = config.expandable && !!listExpanded[containerId];
  const shown = LeagueCore.visibleListSlice(items, limit, expanded);
  let html = '<div class="stats-list">';
  shown.forEach((item, i) => {
    if (config.getRowHtml) {
      html += config.getRowHtml(item, i);
      return;
    }
    const rankNumber = item.displayRank !== undefined ? item.displayRank : (i + 1);
    const safeRank = Math.floor(Number(rankNumber)) || 0;
    const title = config.getTitle(item, i);
    const icons = config.getIcons ? config.getIcons(item) : '';
    const subtitle = config.getSubtitle ? config.getSubtitle(item, i) : null;
    const score = config.getScore(item);
    html += `
      <div class="stats-row rank-${safeRank}">
        <div class="stats-left">
          <div class="rank-pill">#${safeRank}</div>
          <div class="stats-info">
            <span class="stats-title">${icons}${escapeHtml(title)}</span>
            ${subtitle ? `<span class="stats-subtitle">${escapeHtml(subtitle)}</span>` : ''}
          </div>
        </div>
        <div class="stats-score">${escapeHtml(score)}</div>
      </div>`;
  });
  html += '</div>';
  container.innerHTML = html;
  if (config.expandable && items.length > limit) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'show-more-btn';
    btn.textContent = LeagueCore.listToggleLabel(items.length, limit, expanded, config.noun);
    btn.onclick = () => {
      listExpanded[containerId] = !expanded;
      renderStatsList(containerId, items, config);
    };
    container.appendChild(btn);
  }
}

/* ------------------------------------------------------------- boot / init -- */

let bootRetry = true;

async function fetchInitialAppData() {
  appState.awardsInFlight = false;
  appState.awardsInFlightSeason = null;
  appState.mystatsInFlight = false;
  appState.mystatsInFlightSeason = null;
  appState.awardsToken = 0;
  appState.mystatsToken = 0;
  showSpinner(true); clearStatus();
  try {
    const boot = await callApi('getAppData', {});
    showSpinner(false);
    applyBoot(boot);
  } catch (err) {
    showSpinner(false);
    if (bootRetry) {
      bootRetry = false;
      setTimeout(fetchInitialAppData, 800);
      return;
    }
    showStatus(err.userMessage || err.message || 'Error connecting to server.', false);
    const retryBtn = $('retry-load');
    if (retryBtn) retryBtn.style.display = 'block';
  }
}

function wireBackdrop(el, closeFn) {
  if (el) el.addEventListener('click', (e) => closeFn(e));
}

function wireEvents() {
  const on = (id, type, fn) => {
    const el = $(id);
    if (el) el.addEventListener(type, fn);
  };

  on('chip-unlink', 'click', () => unlinkCurrentDevice());
  on('chip-rename', 'click', openRenameModal);
  on('signin-cta', 'click', () => openSignIn(true));
  on('guest-pitch-signin', 'click', () => openSignIn(true));
  on('guest-banner-close', 'click', dismissGuestBanner);
  on('vote-cta-btn', 'click', () => switchTab('vote-view'));
  on('retry-load-btn', 'click', () => fetchInitialAppData());
  on('btn-change-vote', 'click', () => changeVote());
  on('profile-back-btn', 'click', () => switchTab(appState.lastView || 'standings-view'));
  on('cancel-unlink-btn', 'click', () => cancelUnlink());
  on('confirm-unlink-btn', 'click', () => confirmUnlink());
  on('player-modal-close', 'click', () => closePlayerModal());
  on('link-modal-close', 'click', () => closeSignIn());
  on('rename-modal-close', 'click', () => closeRenameModal());
  on('link-mode-toggle', 'click', () => toggleLinkMode());
  on('link-player-search', 'input', () => filterLinkPicker());
  on('player-modal-profile-link', 'click', openPlayerProfile);
  wireBackdrop($('player-modal-overlay'), closePlayerModal);
  wireBackdrop($('link-modal-overlay'), closeSignIn);
  wireBackdrop($('rename-modal'), closeRenameModal);

  on('vote-form', 'submit', (e) => {
    e.preventDefault();
    submitVotes();
  });
  on('rename-form', 'submit', (e) => {
    e.preventDefault();
    submitRenameRequest();
  });
  on('link-form', 'submit', (e) => {
    e.preventDefault();
    submitAccountLink();
  });

  document.querySelectorAll('.nav-tabs [data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.view));
  });
  document.querySelectorAll('.profile-tabs [data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchProfileTab(btn.dataset.tab));
  });
  document.querySelectorAll('.career-tabs [data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchCareerTab(btn.dataset.tab));
  });

  const seasonReload = {
    'standings-season-filter': loadStandingsData,
    'season-filter': loadAwardsData,
    'profile-season-filter': loadProfileSeason,
    'myseason-season-filter': loadPrivateStats,
    'vote-milestones-season-filter': loadPrivateStats,
  };
  document.querySelectorAll('[data-season-sync]').forEach((sel) => {
    sel.addEventListener('change', () => {
      onSeasonFilterChange(sel.id);
      (seasonReload[sel.id] || (() => {}))();
    });
  });
  const rerenderNights = (rerender) => (e) => {
    const toggle = e.target.closest('[data-nights-toggle]');
    if (!toggle || !toggle.dataset.nightsKey) return;
    const key = toggle.dataset.nightsKey;
    listExpanded[key] = !listExpanded[key];
    rerender();
  };
  on('player-modal-content', 'click', rerenderNights(() => renderPlayerModal(playerModalData)));
  on('profile-season-content', 'click', rerenderNights(() => renderProfileSeason(profileData)));
  on('myseason-season-container', 'click', rerenderNights(() => {
    if (mySeasonRendered) renderMySeasonStats(mySeasonRendered);
  }));
  on('standings-round-filter', 'change', () => loadStandingsData());

  on('standings-table-body', 'click', (e) => {
    const name = e.target.closest('[data-player-id]');
    if (name) openPlayerModal(name.dataset.playerId);
  });
  on('link-player-select', 'click', (e) => {
    const row = e.target.closest('[data-player-id]');
    if (row) selectLinkPlayer(row.dataset.playerId);
  });
  on('round-results-container', 'click', (e) => {
    const name = e.target.closest('[data-player-id]');
    if (name) {
      openPlayerModal(name.dataset.playerId);
      return;
    }
    const header = e.target.closest('.round-header');
    if (header) header.nextElementSibling.classList.toggle('open');
  });
  on('round-results-container', 'keydown', (e) => {
    const header = e.target.closest('.round-header');
    if (!header || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    header.nextElementSibling.classList.toggle('open');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  applyVersion();
  renderGuestCopy();
  wireEvents();
  fetchInitialAppData();
  initCollapsibles();
  initBadgeTooltips();
  initTabKeyboard();
  initModalKeys();
  window.addEventListener('hashchange', handleHashRoute);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!appState.linkedPlayer) return;
    if (window.location.hash !== '#vote') return;
    refreshVoteTab();
  });

  const desktopQuery = window.matchMedia('(min-width: 1024px)');
  desktopQuery.addEventListener('change', (e) => {
    if (e.matches && appState.linkedPlayer) {
      loadPrivateStats();
      loadCareerStats();
    }
    if (e.matches && appState.lastView === 'myseason-view') {
      appState.lastView = 'standings-view';
    }
    if (appState.lastView) setActiveView(appState.lastView);
    updateGuestBanner();
  });
});

function initModalKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const pm = $('player-modal-overlay');
      if (pm && pm.style.display === 'flex') {
        closePlayerModal();
        return;
      }
      const lm = $('link-modal-overlay');
      if (lm && lm.style.display === 'flex') {
        closeSignIn();
        return;
      }
      const rm = $('rename-modal');
      if (rm && rm.style.display === 'flex') {
        closeRenameModal();
        return;
      }
      const uc = $('unlink-confirm');
      if (uc && uc.style.display === 'flex') cancelUnlink();
      return;
    }
    if (e.key === 'Tab') {
      ['player-modal-overlay', 'link-modal-overlay', 'unlink-confirm', 'rename-modal'].forEach((id) => {
        const el = $(id);
        if (el && el.style.display === 'flex') trapFocus(e, el);
      });
    }
  });
}

function trapFocus(e, overlay) {
  const focusables = overlay.querySelectorAll('button, a[href], input, select, [tabindex]:not([tabindex="-1"])');
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function updateBodyScrollLock() {
  const anyOpen = Array.prototype.some.call(
    document.querySelectorAll('.modal-overlay'),
    (o) => o.style.display === 'flex'
  );
  document.body.style.overflow = anyOpen ? 'hidden' : '';
  const shell = document.querySelector('.app-container');
  if (shell) shell.inert = anyOpen;
}

function initCollapsibles() {
  const careerDetails = $('career-details');
  const seasonDetails = $('season-details');

  if (careerDetails) {
    careerDetails.open = localStorage.getItem('career-details-open') === 'true';
    careerDetails.addEventListener('toggle', () => {
      localStorage.setItem('career-details-open', careerDetails.open);
    });
  }
  if (seasonDetails) {
    seasonDetails.open = localStorage.getItem('season-details-open') !== 'false';
    seasonDetails.addEventListener('toggle', () => {
      localStorage.setItem('season-details-open', seasonDetails.open);
    });
  }
}

function updateSeasonSummaryText() {
  const summary = $('season-summary');
  if (!summary) return;
  summary.textContent = 'Seasons';
}

function initBadgeTooltips() {
  const grid = $('career-badges-container');
  if (!grid) return;
  function positionTooltip(tooltip, medal) {
    const r = medal.getBoundingClientRect();
    const tw = Math.min(220, window.innerWidth - 32);
    let left = r.left + r.width / 2 - tw / 2;
    if (left < 8) left = 8;
    if (left + tw > window.innerWidth - 8) left = window.innerWidth - tw - 8;
    tooltip.style.left = left + 'px';
    tooltip.style.width = tw + 'px';
    const th = tooltip.offsetHeight;
    const placeBelow = r.top - 8 - th < 8;
    if (placeBelow) {
      tooltip.style.top = (r.bottom + 8) + 'px';
      tooltip.style.transform = 'none';
      tooltip.classList.add('below');
    } else {
      tooltip.style.top = (r.top - 8) + 'px';
      tooltip.style.transform = 'translateY(-100%)';
      tooltip.classList.remove('below');
    }
  }
  grid.addEventListener('mouseover', (e) => {
    const medal = e.target.closest('.badge-medal');
    if (!medal) return;
    const tooltip = medal.querySelector('.badge-tooltip');
    if (!tooltip) return;
    positionTooltip(tooltip, medal);
    tooltip.classList.add('visible');
  });
  grid.addEventListener('mouseout', (e) => {
    const medal = e.target.closest('.badge-medal');
    if (!medal) return;
    const tooltip = medal.querySelector('.badge-tooltip');
    if (tooltip && e.relatedTarget && tooltip.contains(e.relatedTarget)) return;
    if (tooltip) tooltip.classList.remove('visible');
  });
  grid.addEventListener('click', (e) => {
    const medal = e.target.closest('.badge-medal');
    if (!medal) {
      grid.querySelectorAll('.badge-tooltip.visible').forEach(t => t.classList.remove('visible'));
      return;
    }
    const tooltip = medal.querySelector('.badge-tooltip');
    if (!tooltip) return;
    const wasVisible = tooltip.classList.contains('visible');
    grid.querySelectorAll('.badge-tooltip.visible').forEach(t => t.classList.remove('visible'));
    if (!wasVisible) {
      positionTooltip(tooltip, medal);
      tooltip.classList.add('visible');
    }
  });
  grid.addEventListener('touchstart', (e) => {
    const medal = e.target.closest('.badge-medal');
    if (!medal) return;
    const startX = e.touches[0].clientX;
    const startY = e.touches[0].clientY;
    let moved = false;
    function onTouchMove(ev) {
      const dx = Math.abs(ev.touches[0].clientX - startX);
      const dy = Math.abs(ev.touches[0].clientY - startY);
      if (dx > 10 || dy > 10) moved = true;
    }
    function detachTouch() {
      grid.removeEventListener('touchmove', onTouchMove);
      grid.removeEventListener('touchend', onTouchEnd);
      grid.removeEventListener('touchcancel', onTouchCancel);
    }
    function onTouchEnd(ev) {
      detachTouch();
      if (moved) return;
      ev.preventDefault();
      const tooltip = medal.querySelector('.badge-tooltip');
      if (!tooltip) return;
      const wasVisible = tooltip.classList.contains('visible');
      grid.querySelectorAll('.badge-tooltip.visible').forEach(t => t.classList.remove('visible'));
      if (!wasVisible) {
        positionTooltip(tooltip, medal);
        tooltip.classList.add('visible');
      }
    }
    function onTouchCancel() {
      detachTouch();
    }
    grid.addEventListener('touchmove', onTouchMove, { passive: true });
    grid.addEventListener('touchend', onTouchEnd, { passive: false });
    grid.addEventListener('touchcancel', onTouchCancel, { passive: true });
  }, { passive: true });
  grid.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.badge-medal')) e.preventDefault();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.badges-grid')) {
      grid.querySelectorAll('.badge-tooltip.visible').forEach(t => t.classList.remove('visible'));
    }
  });
  function dismissTooltips() {
    const visible = grid.querySelectorAll('.badge-tooltip.visible');
    if (!visible.length) return;
    visible.forEach(t => t.classList.remove('visible'));
  }
  window.addEventListener('scroll', dismissTooltips, { passive: true });
  window.addEventListener('resize', dismissTooltips, { passive: true });
}

/* --------------------------------------------------------- routing/hash -- */

const VIEW_HASHES = { 'vote-view': 'vote', 'standings-view': 'standings', 'awards-view': 'awards', 'myseason-view': 'mystats' };
const HASH_VIEWS = { vote: 'vote-view', standings: 'standings-view', awards: 'awards-view', mystats: 'myseason-view' };
const OVERLAY_IDS = ['player-modal-overlay', 'link-modal-overlay', 'unlink-confirm', 'rename-modal'];
let routingFromHash = false;
let overlayProgrammaticPop = false;

function normalizeBootHash() {
  const h = window.location.hash.slice(1);
  if (!h || (!HASH_VIEWS[h] && !h.startsWith('player/'))) {
    history.replaceState(null, '', '#standings');
  }
}

const overlayReturnFocus = {};

function openOverlay(id) {
  const el = $(id);
  overlayReturnFocus[id] = document.activeElement;
  if (el) el.style.display = 'flex';
  history.pushState({ ...(history.state || {}), overlay: id }, '');
  updateBodyScrollLock();
}

function forceCloseOverlay(id) {
  const el = $(id);
  if (el) el.style.display = 'none';
  updateBodyScrollLock();
  const returnTo = overlayReturnFocus[id];
  delete overlayReturnFocus[id];
  if (returnTo && typeof returnTo.focus === 'function') returnTo.focus();
  if (id === 'player-modal-overlay') {
    playerModalData = null;
    modalRequestToken++;
  }
}

function closeOverlay(id) {
  forceCloseOverlay(id);
  if (history.state && history.state.overlay === id) {
    overlayProgrammaticPop = true;
    history.back();
  }
}

function topOpenOverlay() {
  const open = OVERLAY_IDS.filter((id) => {
    const el = $(id);
    return el && el.style.display === 'flex';
  });
  return open[open.length - 1] || null;
}

window.addEventListener('popstate', (e) => {
  if (overlayProgrammaticPop) {
    overlayProgrammaticPop = false;
    return;
  }
  const top = topOpenOverlay();
  if (top && (e.state || {}).overlay !== top) {
    forceCloseOverlay(top);
  }
  handleHashRoute();
});

/* --------------------------------------------------------- player profile -- */

let playerModalData = null;
let profileData = null;
let profileCurrentSeasonId = null;
let modalRequestToken = 0;

function handleHashRoute() {
  const hash = window.location.hash.slice(1);
  if (hash.startsWith('player/')) {
    const playerId = hash.split('/')[1];
    if (playerId) {
      loadPlayerProfile(playerId);
    }
    return;
  }
  if (HASH_VIEWS[hash]) {
    const view = HASH_VIEWS[hash];
    if (view !== 'standings-view' && !appState.linkedPlayer) {
      history.replaceState(null, '', '#standings');
      routingFromHash = true;
      try {
        switchTab('standings-view');
      } finally {
        routingFromHash = false;
      }
      return;
    }
    const viewEl = $(view);
    if (!viewEl || !viewEl.classList.contains('active')) {
      routingFromHash = true;
      try {
        switchTab(view);
      } finally {
        routingFromHash = false;
      }
    }
    return;
  }
  if ($('player-profile-view') && $('player-profile-view').classList.contains('active')) {
    switchTab(appState.lastView || 'standings-view');
  }
}

async function openPlayerModal(playerId) {
  const overlay = $('player-modal-overlay');
  const nameEl = $('player-modal-name');
  const content = $('player-modal-content');
  if (!overlay || !content) return;

  const token = ++modalRequestToken;
  const seasonId = seasonForBrowsing();
  nameEl.textContent = 'Loading…';
  const seasonEl = $('player-modal-season');
  if (seasonEl) seasonEl.textContent = seasonContextLabel(seasonId);
  content.innerHTML = '<div class="player-modal-loading">Loading stats…</div>';
  openOverlay('player-modal-overlay');
  const closeBtn = $('player-modal-close');
  if (closeBtn) closeBtn.focus();

  try {
    const data = await callApi('getPlayerProfile', { playerId, seasonId });
    if (token !== modalRequestToken) return;
    playerModalData = data;
    renderPlayerModal(data);
  } catch {
    if (token !== modalRequestToken) return;
    content.innerHTML = '<div class="player-modal-empty" style="color:#f87171;">Could not load player.</div>';
  }
}

function closePlayerModal(event) {
  if (event && event.target !== event.currentTarget) return;
  closeOverlay('player-modal-overlay');
}

function playerSeasonHtml(s, opts = {}) {
  const headingTag = opts.headingTag === 'h3' ? 'h3' : 'div';
  const head = (text) => `<${headingTag} class="section-heading">${text}</${headingTag}>`;
  const surface = opts.surface || 'modal';
  const playerId = opts.playerId || '';
  const key = surface + ':' + playerId;
  const expanded = Boolean(listExpanded[key]);

  const statsHtml = (s.rank != null || s.nightsAttended > 0 || (s.nights && s.nights.length > 0))
    ? `
    <div class="player-modal-stats">
      <div class="player-modal-stat">
        <div class="player-modal-stat-value">${escapeHtml(s.rank != null ? '#' + s.rank : '—')}</div>
        <div class="player-modal-stat-label">Rank</div>
      </div>
      <div class="player-modal-stat">
        <div class="player-modal-stat-value">${escapeHtml(s.points)}</div>
        <div class="player-modal-stat-label">Points</div>
      </div>
      <div class="player-modal-stat">
        <div class="player-modal-stat-value">${escapeHtml(s.nightsAttended)}<span style="color:#94a3b8; font-size:0.8rem;">/${escapeHtml(s.totalNights)}</span></div>
        <div class="player-modal-stat-label">Nights</div>
      </div>
      <div class="player-modal-stat">
        <div class="player-modal-stat-value">${escapeHtml(s.won)}-${escapeHtml(s.drawn)}-${escapeHtml(s.lost)}</div>
        <div class="player-modal-stat-label">W-D-L</div>
      </div>
    </div>`
    : '<div class="player-modal-empty">No season results yet.</div>';

  let nightsHtml = '';
  if (s.nights && s.nights.length > 0) {
    const sorted = LeagueCore.nightsNewestFirst(s.nights);
    const shown = LeagueCore.visibleListSlice(sorted, 3, expanded);
    nightsHtml = head('Night-by-night') +
      '<div class="player-modal-items">' +
      shown.map(n =>
        `<div class="player-modal-item">
          <span>Night ${escapeHtml(n.round)}</span>
          <span>${escapeHtml(n.wins)}W ${escapeHtml(n.draws)}D ${escapeHtml(n.losses)}L · ${escapeHtml(n.points)} pts · #${escapeHtml(n.rank)}</span>
        </div>`
      ).join('') +
      '</div>';
    if (sorted.length > 3) {
      nightsHtml += `<button type="button" class="btn-ghost" style="margin-top:8px;" data-nights-toggle data-nights-key="${escapeHtml(key)}">${escapeHtml(LeagueCore.listToggleLabel(sorted.length, 3, expanded, 'nights'))}</button>`;
    }
  }

  let leadersHtml = '';
  if (s.leaders && s.leaders.length > 0) {
    leadersHtml = head('Leaders Played') +
      '<div class="stats-list">' +
      s.leaders.map(l => leaderRowHtml(l)).join('') +
      '</div>';
  }

  let awardsHtml = '';
  if (s.awards && s.awards.length > 0) {
    awardsHtml = head('Awards') +
      '<div class="player-modal-items">' +
      s.awards.map(a => `<div class="player-modal-award"><strong style="color:#fbbf24;">${escapeHtml(a.award_name)}</strong></div>`).join('') +
      '</div>';
  }

  return statsHtml + awardsHtml + nightsHtml + leadersHtml;
}

function leaderRowHtml(leader) {
  const stats = [
    escapeHtml(`${leader.plays} plays`),
    escapeHtml(`${leader.wins}W ${leader.draws}D ${leader.losses}L`)
  ];
  if (leader.winPct != null) {
    stats.push(`<strong style="color:#38bdf8;">${escapeHtml(leader.winPct)}%</strong>`);
  }
  return `<div class="leader-row">
          <div class="leader-row-name">${LeagueCore.aspectIconMarkup(leader)}${escapeHtml(LeagueCore.leaderOptionLabel(leader))}</div>
          <div class="leader-row-stats">${stats.join(' · ')}</div>
        </div>`;
}

function renderPlayerModal(data) {
  const nameEl = $('player-modal-name');
  const content = $('player-modal-content');
  if (!nameEl || !content) return;

  nameEl.innerHTML = escapeHtml(data.playerName || data.playerId)
    + awardBadge('champion', data.career && data.career.championCount)
    + awardBadge('ruler', data.career && data.career.rulerCount)
    + awardBadge('side', data.career && data.career.sideEventWins)
    + awardBadge('medal', data.career && data.career.hasAward);
  content.innerHTML = playerSeasonHtml(data.season, { surface: 'modal', playerId: data.playerId });
}

function openPlayerProfile(event) {
  event.preventDefault();
  const playerId = playerModalData && playerModalData.playerId;
  if (!playerId) return;
  profileData = playerModalData;
  profileCurrentSeasonId = appState.activeSeasonId || appState.seasonId;
  forceCloseOverlay('player-modal-overlay');
  const target = '#player/' + playerId;
  if (window.location.hash === target) {
    handleHashRoute();
  } else {
    history.replaceState(null, '', target);
    handleHashRoute();
  }
}

async function loadPlayerProfile(playerId) {
  const viewEl = $('player-profile-view');
  const loadingEl = $('profile-loading');
  const contentEl = $('profile-content');
  if (!viewEl) return;

  setActiveView('player-profile-view');

  if (loadingEl) loadingEl.style.display = 'block';
  if (contentEl) contentEl.style.display = 'none';

  try {
    const seasonId = seasonForBrowsing();
    if (!(profileData && profileData.playerId === playerId && String(profileCurrentSeasonId) === String(seasonId))) {
      profileData = await callApi('getPlayerProfile', { playerId, seasonId });
      profileCurrentSeasonId = seasonId;
    }

    const titleEl = $('profile-title');
    if (titleEl) {
      titleEl.innerHTML = escapeHtml(profileData.playerName || playerId)
        + awardBadge('champion', profileData.career && profileData.career.championCount)
        + awardBadge('ruler', profileData.career && profileData.career.rulerCount)
        + awardBadge('side', profileData.career && profileData.career.sideEventWins)
        + awardBadge('medal', profileData.career && profileData.career.hasAward);
    }

    const seasonSel = $('profile-season-filter');
    if (seasonSel) {
      seasonSel.innerHTML = '';
      (appState.seasons || []).forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        if (String(s.id) === String(seasonId)) opt.selected = true;
        seasonSel.appendChild(opt);
      });
    }

    renderProfileSeason(profileData);
    renderProfileCareer(profileData);

    if (loadingEl) loadingEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'block';
  } catch {
    if (loadingEl) loadingEl.innerHTML = '<div style="color:#f87171;">Could not load profile.</div>';
  }
}

async function loadProfileSeason() {
  const sel = $('profile-season-filter');
  if (!sel || !profileData) return;
  const seasonId = Number(sel.value);
  if (String(seasonId) === String(profileCurrentSeasonId)) return;

  const container = $('profile-season-content');
  if (container) container.innerHTML = '<div class="player-modal-loading">Loading…</div>';

  try {
    profileData = await callApi('getPlayerProfile', { playerId: profileData.playerId, seasonId });
    profileCurrentSeasonId = seasonId;
    renderProfileSeason(profileData);
  } catch {
    if (container) container.innerHTML = '<div class="player-modal-empty" style="color:#f87171;">Could not load season data.</div>';
  }
}

function renderProfileSeason(data) {
  const container = $('profile-season-content');
  if (!container) return;
  const raw = playerSeasonHtml(data.season, { headingTag: 'h3', surface: 'profile', playerId: data.playerId });
  container.innerHTML = '<div class="card card-tight">' + raw + '</div>';
}

function renderProfileCareer(data) {
  const container = $('profile-career-content');
  if (!container) return;
  const c = data.career;

  if (!c || (!c.nightsPlayed && c.nightsPlayed !== 0)) {
    container.innerHTML = '<div style="color:#94a3b8; padding:12px;">No career data available.</div>';
    return;
  }

  const wdll = c.totalWDLL;
  const recordHtml = `
    <div class="card card-tight">
      <div class="section-heading">Career Record</div>
      <div class="player-modal-stats">
        ${statTile(c.nightsPlayed, 'Nights')}
        ${statTile(wdll.won + '-' + wdll.drawn + '-' + wdll.lost, 'W-D-L')}
        ${statTile((c.gameDiff > 0 ? '+' : '') + c.gameDiff, 'Game diff')}
        ${statTile(c.avgPtsPerNight, 'Avg pts/night')}
      </div>
    </div>`;

  let progHtml = '';
  if (c.progression && c.progression.length > 0) {
    progHtml = seasonProgressionHtml(c.progression, c.peak, { wrapCard: true });
  }

  let badgesHtml = '';
  if (c.badges && c.badges.length > 0) {
    badgesHtml = '<div class="section-heading">Badges</div>' +
      '<div class="badges-grid">' +
      c.badges.map(b => {
        const iconPath = 'icons/' + b.icon + '.svg';
        let tierClass = 'badge-gold';
        let tierLabel;
        if (b.type === 'tiered' && b.tier) {
          tierClass = 'badge-' + b.tier;
          tierLabel = b.tier.charAt(0).toUpperCase() + b.tier.slice(1);
        } else {
          tierLabel = 'Earned';
        }
        return '<div class="badge-medal ' + tierClass + '">' +
          '<div class="badge-icon"><img src="' + iconPath + '" alt="' + escapeHtml(b.name) + '"></div>' +
          '<div class="badge-name">' + escapeHtml(b.name) + '</div>' +
          '<div class="badge-tier">' + tierLabel + '</div>' +
        '</div>';
      }).join('') +
      '</div>';
  }

  container.innerHTML = recordHtml + progHtml + badgesHtml;
}