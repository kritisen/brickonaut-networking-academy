/* Mock backend: a localStorage fake with the same interface and rules as the Neon adapter (js/backend/backend.js).
 * Used by the tests and by the ?backend=mock dev switch. No network, ever.
 *
 * Fake database: localStorage 'bna.v2.mock.db'. Session: 'bna.v2.mock.session' (survives reloads, like a real
 * sign-in). Row-level security is mimicked: every call only touches the signed-in user's rows, and the leaderboard
 * returns public fields only (public name, XP, stars, worlds). A few seeded rival pilots keep the board from being
 * empty. Test hooks: adapter._setOffline(true) makes every call fail like a dropped connection;
 * adapter._db() returns the raw fake database; adapter.now() can be overridden.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var B = ONA.backend;
  var DB_KEY = 'bna.v2.mock.db', SESSION_KEY = 'bna.v2.mock.session';
  // Clearly fake provider identities. The email exists only so tests can prove the game never shows or stores it.
  var USERS = {
    google: { id: 'mock-google-1', name: 'Ada Lovelace', email: 'ada.lovelace@example.com', provider: 'google' },
    github: { id: 'mock-github-1', name: 'Grace Hopper', email: 'grace.hopper@example.com', provider: 'github' }
  };
  var RIVALS = [['Admiral Lyra Nebula', 52400, 18, 6], ['Captain Orion Pulsar', 31250, 17, 6], ['Commander Vega-42', 22800, 15, 6],
    ['Lieutenant Quasar-7', 14900, 12, 5], ['Navigator Juno Zenith', 9800, 10, 4], ['Pilot Rigel Comet', 6100, 8, 3],
    ['Ensign Astra Photon', 3300, 5, 2], ['Cadet Kepler Orbit', 1200, 3, 1]];

  function mock(cfg, opts) {
    opts = opts || {};
    var ls = opts.storage || root.localStorage;
    var offline = false, me = null;
    var A = { kind: 'mock', now: function () { return Date.now(); } };

    function load() {
      var db = null;
      try { db = JSON.parse(ls.getItem(DB_KEY) || 'null'); } catch (e) { db = null; }
      if (!db || typeof db !== 'object') db = seed();
      ['users', 'profiles', 'saves', 'scores'].forEach(function (k) { if (!db[k] || typeof db[k] !== 'object') db[k] = {}; });
      return db;
    }
    function seed() {
      var db = { users: {}, profiles: {}, saves: {}, scores: {} };
      RIVALS.forEach(function (r, i) {
        var id = 'rival-' + (i + 1);
        db.profiles[id] = { pseudonym: r[0], nameMode: 'pseudonym', realName: null, showOnLeaderboard: true };
        db.scores[id] = { xp: r[1], stars: r[2], worlds: r[3], answers: Math.ceil(r[1] / 100), journeys: 3, updatedAt: Date.UTC(2026, 10, 1 + i), day: '', count: 0 };
      });
      return db;
    }
    function store(db) { ls.setItem(DB_KEY, JSON.stringify(db)); }
    function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
    // every call: async, fails while "offline", and needs a session unless anon
    function call(fn, anon) {
      return new Promise(function (res, rej) {
        var run = function () {
          if (offline) return rej(B.err('network', 'Mock backend offline'));
          if (!anon && !me) return rej(B.err('auth', 'Not signed in'));
          try { res(fn(load())); } catch (e) { rej(e); }
        };
        if (opts.latency) setTimeout(run, opts.latency); else Promise.resolve().then(run);
      });
    }
    function uid() { return me.user.id; }
    function publicName(p) { return ONA.identity ? ONA.identity.publicName(p) : (p && p.pseudonym) || 'Pilot'; }
    function today(ms) { return new Date(ms).toISOString().slice(0, 10); }

    A.init = function () {
      return call(function (db) {
        var id = ls.getItem(SESSION_KEY);
        var u = id && db.users[id];
        me = u ? { user: { id: u.id, name: u.name, email: u.email, provider: u.provider } } : null;
        return clone(me);
      }, true);
    };
    A.session = function () { return clone(me); };
    A.signIn = function (provider) {
      return call(function (db) {
        var u = USERS[provider]; if (!u) throw B.err('provider', 'Unknown provider ' + provider);
        db.users[u.id] = clone(u); store(db);
        ls.setItem(SESSION_KEY, u.id);
        me = { user: clone(u) };
        return clone(me);
      }, true);
    };
    A.signOut = function () { return call(function () { ls.removeItem(SESSION_KEY); me = null; return true; }, true); };
    A.loadSave = function () {
      return call(function (db) { var s = db.saves[uid()]; return s ? clone(s) : null; });
    };
    A.saveSave = function (state, baseRev) {
      state = state && typeof state === 'object' ? clone(state) : state;     // serialized at call time, like a request body
      return call(function (db) {
        var id = uid(), cur = db.saves[id], rev = cur ? cur.rev : 0;
        if (!state || typeof state !== 'object' || Array.isArray(state)) throw B.err('invalid', 'Save must be an object');
        if (JSON.stringify(state).length > 262144) throw B.err('too_large', 'Save over 256 KB');
        if ((baseRev || 0) !== rev) return { conflict: true, state: clone(cur.state), rev: rev, schema: cur.schema };
        db.saves[id] = { state: clone(state), rev: rev + 1, schema: state.version, updatedAt: A.now() };
        store(db);
        return { ok: true, rev: rev + 1 };
      });
    };
    A.getProfile = function () { return call(function (db) { return publicProfile(db.profiles[uid()]); }); };
    A.saveProfile = function (p) {
      return call(function (db) {
        var I = ONA.identity, ps = I.cleanName(p && p.pseudonym), mode = p && p.nameMode === 'real' ? 'real' : 'pseudonym';
        if (!ps) throw B.err('invalid', 'Pseudonym required');
        var real = mode === 'real' ? I.cleanName(p.realName) || null : null;    // stored only while chosen
        var old = db.profiles[uid()];
        db.profiles[uid()] = { pseudonym: ps, nameMode: real ? 'real' : 'pseudonym', realName: real, showOnLeaderboard: !(p && p.showOnLeaderboard === false),
          createdAt: old && old.createdAt ? old.createdAt : A.now() };
        store(db);
        return publicProfile(db.profiles[uid()]);
      });
    };
    function publicProfile(p) { if (!p) return null; p = clone(p); delete p.createdAt; return p; }
    // Like app.submit_score(): the numbers come from the STORED cloud save (derived + clamped here), not the caller.
    A.submitScore = function () {
      return call(function (db) {
        var id = uid(), now = A.now(), prev = db.scores[id] || null, L = B.LIMITS, prof = db.profiles[id];
        if (!prof) throw B.err('no_profile', 'Create a profile first');
        if (!db.saves[id]) throw B.err('no_save', 'Save the game first');
        if (prev && now - prev.updatedAt < L.MIN_SUBMIT_SECONDS * 1000) return { ok: false, code: 'rate_limited' };
        var day = today(now), count = prev && prev.day === day ? prev.count : 0;
        if (count >= L.MAX_SUBMITS_PER_DAY) return { ok: false, code: 'rate_limited' };
        var c = B.clampScore(B.deriveScore(db.saves[id].state), prev, now, prof.createdAt || now);
        db.scores[id] = { xp: c.xp, stars: c.stars, worlds: c.worlds, answers: c.answers, journeys: c.journeys, updatedAt: now, day: day, count: count + 1 };
        store(db);
        return { ok: true, clamped: c.clamped, score: { xp: c.xp, stars: c.stars, worlds: c.worlds } };
      });
    };
    A.leaderboard = function (limit) {
      return call(function (db) {
        var n = Math.max(1, Math.min(B.LIMITS.LEADERBOARD_SIZE, limit || B.LIMITS.LEADERBOARD_SIZE));
        var all = Object.keys(db.scores).filter(function (id) { return db.profiles[id]; }).map(function (id) {
          var s = db.scores[id]; return { id: id, name: publicName(db.profiles[id]), xp: s.xp, stars: s.stars, worlds: s.worlds, at: s.updatedAt, visible: db.profiles[id].showOnLeaderboard !== false };
        });
        var order = function (a, b) { return b.xp - a.xp || b.stars - a.stars || a.at - b.at || (a.id < b.id ? -1 : 1); };
        var vis = all.filter(function (r) { return r.visible; }).sort(order);
        // competition ranking: equal XP and stars share a rank
        var ranked = vis, rank = 0;
        ranked.forEach(function (r, i) { if (i === 0 || r.xp !== ranked[i - 1].xp || r.stars !== ranked[i - 1].stars) rank = i + 1; r.rank = rank; });
        var mine = me && all.filter(function (r) { return r.id === uid(); })[0];
        var meOut = null;
        if (mine) {
          var better = vis.filter(function (r) { return r.id !== mine.id && (r.xp > mine.xp || (r.xp === mine.xp && r.stars > mine.stars)); }).length;
          meOut = { rank: better + 1, name: mine.name, xp: mine.xp, stars: mine.stars, worlds: mine.worlds, visible: mine.visible };
        }
        return {
          rows: ranked.slice(0, n).map(function (r) { return { rank: r.rank, name: r.name, xp: r.xp, stars: r.stars, worlds: r.worlds, me: !!(me && r.id === uid()) }; }),
          me: meOut, total: vis.length
        };
      }, true);
    };
    A.exportData = function () {
      return call(function (db) {
        var id = uid(), u = db.users[id] || {};
        // same shape as app.export_my_data(): auth identity + sessions (without tokens) + every game row
        return { account: { id: id, provider: u.provider, name: u.name, email: u.email }, sessions: me ? [{ provider: u.provider, current: true }] : [],
          profile: clone(db.profiles[id] || null), save: clone(db.saves[id] || null), leaderboard: clone(db.scores[id] || null) };
      });
    };
    A.deleteAccount = function () {
      return call(function (db) {
        var id = uid();
        ['users', 'profiles', 'saves', 'scores'].forEach(function (k) { delete db[k][id]; });
        store(db); ls.removeItem(SESSION_KEY); me = null;
        return true;
      });
    };
    A._setOffline = function (v) { offline = !!v; };
    A._db = function () { return load(); };
    return A;
  }

  if (B) B.register('mock', mock);
  ONA.mockBackend = { create: mock, DB_KEY: DB_KEY, SESSION_KEY: SESSION_KEY, USERS: USERS };
})(typeof window !== 'undefined' ? window : this);
