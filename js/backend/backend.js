/* Backend adapter selection + the contract every adapter implements. No network here.
 *
 *   ONA.backend.pick(config, search)  → { kind: 'neon' | 'mock' | null, adapter, reason }
 *     ?backend=mock in the page URL          → the local fake (js/backend/mock.js), whatever the config says
 *     both config URLs set (https)          → Neon (js/backend/neon.js)
 *     anything else (the shipped blank config) → null: the account feature stays hidden
 *   ONA.backend.clampScore(next, prev, nowMs) → the server-side sanity clamps, mirrored by db/migrations/001_init.sql
 *
 * Adapter interface (every method returns a Promise unless noted; errors reject with { code, message }):
 *   init()                     restore a session (after an OAuth redirect too) → session | null
 *   session()                  (sync) the current session { user: { id, name, provider } } | null. `user.email`
 *                              may exist on the provider's side; the game never reads, shows or stores it.
 *   signIn(provider)           'google' | 'github'. Neon redirects the page away (the promise never settles);
 *                              the mock resolves with the new session.
 *   signOut()
 *   loadSave()                 → { state, rev, schema, updatedAt } | null (no cloud save yet)
 *   saveSave(state, baseRev, opts)  compare-and-swap on rev (0 = create). → { ok: true, rev }
 *                              | { conflict: true, state, rev, schema }. opts.keepalive: fire-and-forget on page hide
 *   getProfile()               → { pseudonym, nameMode, realName, showOnLeaderboard } | null
 *   saveProfile(profile)       → the stored profile
 *   submitScore()              refresh my leaderboard entry FROM MY STORED CLOUD SAVE (the server derives and clamps
 *                              the numbers; nothing is claimed by the client) → { ok, clamped, score } | { ok: false, code }
 *   leaderboard(limit)         → { rows: [{ rank, name, xp, stars, worlds, me }], me: {...} | null, total }
 *                              works signed out too (no `me`)
 *   exportData()               → everything stored for this account (JSON)
 *   deleteAccount()            deletes the account and all its rows
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});

  // Keep in step with db/migrations/001_init.sql (app.clamp_score) and the game's XP rules (js/game.js submit):
  // the most one graded answer can earn is (40 + 30 × 3) × streak 3 × overdrive 1.5 + 15 speed bonus = 600 XP;
  // a journey's first completion pays 40 XP. 6 worlds × 3 stars.
  var LIMITS = {
    MAX_XP_PER_ANSWER: 600, JOURNEY_XP: 40, MAX_STARS: 18, MAX_WORLDS: 6, MAX_JOURNEYS: 100,
    MAIN_WORLDS: ['1', '2', '3', '4', '5', '6'],
    ANSWERS_PER_SECOND: 1, ANSWERS_BURST: 500,
    MIN_SUBMIT_SECONDS: 30, MAX_SUBMITS_PER_DAY: 200,
    MAX_XP: 10000000, LEADERBOARD_SIZE: 50
  };

  function int(v, max) { v = Math.floor(Number(v)); return isFinite(v) && v > 0 ? Math.min(v, max) : 0; }
  // The leaderboard numbers of a stored save, computed on the server side (never claimed by the client):
  // app.derive_score() in db/migrations/001_init.sql does exactly this. xp, stars (<= 3 per main world), worlds
  // (main worlds with >= 1 star), answers (sum of seen), journeys (done > 0).
  function deriveScore(state) {
    var s = state && typeof state === 'object' ? state : {}, lv = s.levels || {}, q = s.questions || {}, j = s.journeys || {};
    var stars = 0, worlds = 0, answers = 0, journeys = 0;
    LIMITS.MAIN_WORLDS.forEach(function (id) { var b = int(lv[id] && lv[id].bestStars, 3); stars += b; if (b >= 1) worlds++; });
    Object.keys(q).forEach(function (id) { answers += int(q[id] && q[id].seen, Infinity); });
    Object.keys(j).forEach(function (id) { if (int(j[id] && j[id].done, Infinity) > 0) journeys++; });
    return { xp: int(s.xp, Infinity), stars: stars, worlds: worlds, answers: answers, journeys: journeys };
  }
  // next: the derived numbers; prev: the stored entry ({ xp, answers, updatedAt } or null); createdMs: when the
  // account's profile was created. Answers can grow by at most 1 per second (+ a burst of 500) since the last entry,
  // or since the account was created for the first one: an imported long-time save counts in full after a while,
  // a forged one can't jump the board. Returns the entry to store.
  function clampScore(next, prev, nowMs, createdMs) {
    var L = LIMITS, n = next || {};
    var since = prev ? prev.updatedAt : (createdMs || nowMs);
    var maxAnswers = (prev ? int(prev.answers, Infinity) : 0) + Math.floor(Math.max(0, nowMs - since) / 1000 * L.ANSWERS_PER_SECOND) + L.ANSWERS_BURST;
    var answers = int(n.answers, maxAnswers);
    var journeys = int(n.journeys, L.MAX_JOURNEYS);
    var stars = int(n.stars, L.MAX_STARS);
    var worlds = Math.min(int(n.worlds, L.MAX_WORLDS), stars);
    var xp = Math.min(int(n.xp, L.MAX_XP), answers * L.MAX_XP_PER_ANSWER + journeys * L.JOURNEY_XP);
    // all-time numbers never go down on the board (a device reset can't erase a record)
    if (prev) { xp = Math.max(xp, int(prev.xp, L.MAX_XP)); stars = Math.max(stars, int(prev.stars, L.MAX_STARS)); worlds = Math.max(worlds, int(prev.worlds, L.MAX_WORLDS)); answers = Math.max(answers, int(prev.answers, Infinity)); journeys = Math.max(journeys, int(prev.journeys, L.MAX_JOURNEYS)); }
    var clamped = xp < int(n.xp, Infinity) || answers < int(n.answers, Infinity) || stars < int(n.stars, Infinity) || worlds < int(n.worlds, Infinity) || journeys < int(n.journeys, Infinity);
    return { xp: xp, stars: stars, worlds: worlds, answers: answers, journeys: journeys, clamped: clamped };
  }

  function validUrl(u) { return typeof u === 'string' && /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s'"<>]*)?$/.test(u.trim()); }
  function configured(cfg) { return !!(cfg && validUrl(cfg.neonAuthUrl) && validUrl(cfg.dataApiUrl)); }
  function providers(cfg) {
    var ok = ['google', 'github'], list = cfg && Array.isArray(cfg.providers) ? cfg.providers : ok;
    return list.filter(function (p, i) { return ok.indexOf(p) >= 0 && list.indexOf(p) === i; });
  }

  var adapters = {};
  function pick(cfg, search) {
    var want = /(^|[?&])backend=mock(&|$)/.test(String(search || '')) ? 'mock' : null;
    if (want && adapters.mock) return { kind: 'mock', adapter: adapters.mock(cfg || {}), reason: '?backend=mock' };
    if (configured(cfg) && adapters.neon) return { kind: 'neon', adapter: adapters.neon(cfg), reason: 'config' };
    return { kind: null, adapter: null, reason: cfg && (cfg.neonAuthUrl || cfg.dataApiUrl) ? 'config-invalid' : 'config-blank' };
  }

  function err(code, message) { var e = new Error(message || code); e.code = code; return e; }

  ONA.backend = { pick: pick, register: function (kind, factory) { adapters[kind] = factory; }, configured: configured, providers: providers,
    validUrl: validUrl, clampScore: clampScore, deriveScore: deriveScore, LIMITS: LIMITS, err: err,
    PROVIDER_LABELS: { google: 'Google', github: 'GitHub' } };
})(typeof window !== 'undefined' ? window : this);
