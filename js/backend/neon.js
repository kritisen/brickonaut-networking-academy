/* Neon adapter: Neon Auth (managed Better Auth) for sign-in + the Neon Data API (PostgREST-compatible) for data,
 * called straight from the static site. Security is Postgres row-level security + the RPC functions in
 * db/migrations/001_init.sql; this file holds no secrets (only the two public URLs from js/backend-config.js).
 *
 * Written against the documented HTTP endpoints, NOT the @neondatabase/neon-js SDK: the game has no build step and
 * this build was made without network access to fetch and vendor the SDK. Everything marked
 * "VERIFY (Phase 0)" must be checked against a real Neon project before the config is filled in
 * (see README → Accounts → Phase 0 checklist). Until then the shipped config is blank and this file never runs.
 *
 * Auth flow (Better Auth HTTP API under the Neon Auth URL):
 *   POST {auth}/sign-in/social  { provider, callbackURL }  → { url, redirect }   then the page navigates to `url`
 *   (provider → Neon Auth callback {auth}/callback/{provider} → back to callbackURL = this page)
 *   GET  {auth}/get-session                                 → { session, user } | null
 *   GET  {auth}/token                                       → { token }   (JWT for the Data API, ~15 min)
 *   POST {auth}/sign-out
 * Data: POST {dataApi}/rpc/<function> with Authorization: Bearer <JWT>, schema `app` via Accept-/Content-Profile.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var B = ONA.backend;
  // Token handling (threat model in README → Privacy → Tokens on this device):
  //   * the Data API JWT lives in memory only (never in storage), is refetched 60 s before it expires, and is
  //     dropped on any 401/403;
  //   * a bearer SESSION token is stored in localStorage only if Neon Auth hands one out instead of a cookie (VERIFY),
  //     because the session must survive reloads; it is removed on sign-out, on account deletion and on any 401
  //     from either Neon Auth or the Data API (a Data API 403 only drops the JWT).
  //   Anything stored in localStorage is readable by script on this origin, so an XSS bug = session theft: the game
  //   loads no third-party script while analytics is off, escapes every player-supplied name, and never puts a
  //   name into innerHTML unescaped.
  var BEARER_KEY = 'bna.v2.auth.bearer';
  var SCHEMA = 'app';

  function neon(cfg, opts) {
    opts = opts || {};
    var fetchFn = opts.fetch || (root.fetch ? root.fetch.bind(root) : null);
    var ls = opts.storage || root.localStorage;
    var loc = opts.location || root.location;
    var auth = String(cfg.neonAuthUrl).trim().replace(/\/+$/, '');
    var api = String(cfg.dataApiUrl).trim().replace(/\/+$/, '');
    var me = null, jwt = null, jwtExp = 0;
    var A = { kind: 'neon', now: function () { return Date.now(); } };

    function bearer() { try { return ls.getItem(BEARER_KEY); } catch (e) { return null; } }
    function setBearer(t) { try { if (t) ls.setItem(BEARER_KEY, t); else ls.removeItem(BEARER_KEY); } catch (e) { /* private mode */ } }

    // Auth requests. VERIFY (Phase 0): Neon Auth's session is a cookie on the Neon Auth domain (cross-site from
    // kritisen.github.io; Safari blocks third-party cookies) unless the bearer plugin is on. Both are supported here:
    // credentials: 'include' sends the cookie, and a `set-auth-token` response header (Better Auth bearer plugin) is
    // kept and sent back as Authorization. If Safari fails both ways → PLAN.md Option B (first-party proxy).
    function authFetch(path, init) {
      if (!fetchFn) return Promise.reject(B.err('network', 'fetch unavailable'));
      init = init || {};
      var headers = { Accept: 'application/json' };
      if (init.body) headers['Content-Type'] = 'application/json';
      var t = bearer(); if (t) headers.Authorization = 'Bearer ' + t;
      return fetchFn(auth + path, { method: init.method || 'GET', headers: headers, body: init.body ? JSON.stringify(init.body) : undefined, credentials: 'include', mode: 'cors' })
        .catch(function (e) { throw B.err('network', e && e.message); })
        .then(function (r) {
          var nt = r.headers && r.headers.get && r.headers.get('set-auth-token');
          if (nt) setBearer(nt);
          var jt = r.headers && r.headers.get && r.headers.get('set-auth-jwt');        // VERIFY: JWT plugin header
          if (jt) { jwt = jt; jwtExp = expOf(jt); }
          // 401 = the session is gone (expired, revoked, signed out elsewhere): drop the stored bearer token at once
          if (r.status === 401) { setBearer(null); jwt = null; jwtExp = 0; return null; }
          if (!r.ok) throw B.err('http_' + r.status, 'Auth ' + path + ' failed (' + r.status + ')');
          return r.status === 204 ? null : r.text().then(function (s) { return s ? JSON.parse(s) : null; });
        });
    }
    function expOf(token) {
      try {
        var p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return (JSON.parse(root.atob(p + '==='.slice((p.length + 3) % 4))).exp || 0) * 1000;
      } catch (e) { return 0; }
    }
    function token() {
      if (jwt && jwtExp - 60000 > A.now()) return Promise.resolve(jwt);
      // VERIFY (Phase 0): the JWT endpoint path (Better Auth JWT plugin: GET /token → { token }).
      return authFetch('/token').then(function (j) {
        if (!j || !j.token) throw B.err('auth', 'No Data API token (signed out?)');
        jwt = j.token; jwtExp = expOf(jwt) || A.now() + 10 * 60000;
        return jwt;
      });
    }

    // Data API RPC. VERIFY (Phase 0): the RPC path, the schema headers (PostgREST Accept-/Content-Profile, with
    // `app` listed under the Data API's exposed schemas), CORS for https://kritisen.github.io, and whether anonymous
    // calls (no JWT → role `anon`) are allowed for app.leaderboard(). If anon is not supported, guests see the
    // "sign in to see the leaderboard" state (the client handles code 'auth').
    function rpc(fn, args, o) {
      o = o || {};
      if (!fetchFn) return Promise.reject(B.err('network', 'fetch unavailable'));
      var go = function (t) {
        var headers = { Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Profile': SCHEMA, 'Content-Profile': SCHEMA };
        if (t) headers.Authorization = 'Bearer ' + t;
        return fetchFn(api + '/rpc/' + fn, { method: 'POST', headers: headers, body: JSON.stringify(args || {}), mode: 'cors', credentials: 'omit', keepalive: !!o.keepalive })
          .catch(function (e) { throw B.err('network', e && e.message); })
          .then(function (r) {
            // 401 = the token/session is no longer valid: forget both the JWT and the stored bearer, so the player
            // is cleanly signed out instead of retrying with a dead session. 403 = this call isn't allowed (e.g. a
            // guest on a signed-in function): the session itself may be fine, so only the JWT is dropped.
            if (r.status === 401) { jwt = null; jwtExp = 0; setBearer(null); throw B.err('auth', 'Not signed in (401)'); }
            if (r.status === 403) { jwt = null; jwtExp = 0; throw B.err('auth', 'Not allowed (403)'); }
            return r.text().then(function (s) {
              var body = null; try { body = s ? JSON.parse(s) : null; } catch (e) { body = null; }
              if (!r.ok) {
                // PostgREST error shape { code, message }: our functions RAISE with a fixed message as the code
                var m = body && body.message ? String(body.message) : 'HTTP ' + r.status;
                throw B.err(/^[a-z_]+$/.test(m) ? m : 'http_' + r.status, m);
              }
              return body;
            });
          });
      };
      if (o.anon && !me) return go(null);
      return token().then(go, function (e) { if (o.anon) return go(null); throw e; });
    }

    function toSession(j) {
      var u = j && j.user;
      if (!u || !u.id) return null;
      // VERIFY (Phase 0): where Better Auth reports the provider (accounts list vs. user record). Only used for the
      // "use my name from Google/GitHub" label; the email in `u.email` is never copied anywhere.
      return { user: { id: String(u.id), name: typeof u.name === 'string' ? u.name : '', provider: u.provider || null } };
    }

    // Strip OAuth / verifier query params so they never end up in a bookmark, a share, or analytics.
    // VERIFY (Phase 0): Neon Auth's callback may add a one-time `neon_auth_session_verifier` param that must be sent
    // to get-session once (neon-js does this); the exact name and exchange are taken from the SDK source.
    function callbackParams() {
      var q = loc && loc.search ? loc.search : '', m = /[?&]neon_auth_session_verifier=([^&]+)/.exec(q);
      var dirty = /[?&](neon_auth_session_verifier|code|state|error)=/.test(q);
      if (dirty && root.history && root.history.replaceState) {
        var keep = q.replace(/^\?/, '').split('&').filter(function (kv) { return kv && !/^(neon_auth_session_verifier|code|state|error)=/.test(kv); });
        try { root.history.replaceState(null, '', loc.pathname + (keep.length ? '?' + keep.join('&') : '') + (loc.hash || '')); } catch (e) { /* ignore */ }
      }
      return m ? decodeURIComponent(m[1]) : null;
    }

    A.init = function () {
      var verifier = callbackParams();
      var path = '/get-session' + (verifier ? '?neon_auth_session_verifier=' + encodeURIComponent(verifier) : '');
      return authFetch(path).then(function (j) { me = toSession(j); return me; });
    };
    A.session = function () { return me ? JSON.parse(JSON.stringify(me)) : null; };
    A.signIn = function (provider) {
      var back = loc.origin + loc.pathname;           // trusted domain in Neon Auth: https://kritisen.github.io
      return authFetch('/sign-in/social', { method: 'POST', body: { provider: provider, callbackURL: back } }).then(function (j) {
        if (!j || !j.url) throw B.err('auth', 'Sign-in did not return a redirect');
        loc.assign(j.url);
        return new Promise(function () { /* the page navigates away */ });
      });
    };
    A.signOut = function () {
      var done = function () { me = null; jwt = null; jwtExp = 0; setBearer(null); return true; };
      return authFetch('/sign-out', { method: 'POST', body: {} }).then(done, done);
    };
    A.loadSave = function () {
      return rpc('load_game').then(function (r) {
        r = Array.isArray(r) ? r[0] : r;
        return r && r.state ? { state: r.state, rev: Number(r.rev) || 0, schema: Number(r.schema_version) || 1, updatedAt: r.updated_at } : null;
      });
    };
    A.saveSave = function (state, baseRev, o) {
      return rpc('save_game', { p_state: state, p_base_rev: baseRev || 0, p_schema: state && state.version }, { keepalive: o && o.keepalive }).then(function (r) {
        r = Array.isArray(r) ? r[0] : r;
        if (r && r.conflict) return { conflict: true, state: r.state, rev: Number(r.rev) || 0, schema: Number(r.schema_version) || 1 };
        return { ok: true, rev: Number(r && r.rev) || 0 };
      });
    };
    function fromRow(r) {
      r = Array.isArray(r) ? r[0] : r;
      return r ? { pseudonym: r.pseudonym, nameMode: r.name_mode === 'real' ? 'real' : 'pseudonym', realName: r.real_name || null, showOnLeaderboard: r.show_on_leaderboard !== false } : null;
    }
    A.getProfile = function () { return rpc('get_profile').then(fromRow); };
    A.saveProfile = function (p) {
      return rpc('save_profile', { p_pseudonym: p.pseudonym, p_name_mode: p.nameMode === 'real' ? 'real' : 'pseudonym',
        p_real_name: p.nameMode === 'real' ? p.realName || null : null, p_show: p.showOnLeaderboard !== false }).then(fromRow);
    };
    // No arguments: the server derives the numbers from the stored cloud save (app.submit_score).
    A.submitScore = function () {
      return rpc('submit_score', {}).then(function (r) {
        r = Array.isArray(r) ? r[0] : r;
        return { ok: true, clamped: !!(r && r.clamped), score: r && { xp: r.xp, stars: r.stars, worlds: r.worlds } };
      }, function (e) { if (e.code === 'rate_limited') return { ok: false, code: 'rate_limited' }; throw e; });
    };
    A.leaderboard = function (limit) {
      return rpc('leaderboard', { p_limit: limit || B.LIMITS.LEADERBOARD_SIZE }, { anon: true }).then(function (r) {
        r = r || {};
        var rows = (r.rows || []).map(function (x) { return { rank: Number(x.rank), name: String(x.public_name || ''), xp: Number(x.xp) || 0, stars: Number(x.stars) || 0, worlds: Number(x.worlds) || 0, me: !!x.is_me }; });
        var m = r.me ? { rank: Number(r.me.rank), name: String(r.me.public_name || ''), xp: Number(r.me.xp) || 0, stars: Number(r.me.stars) || 0, worlds: Number(r.me.worlds) || 0, visible: r.me.visible !== false } : null;
        return { rows: rows, me: m, total: Number(r.total) || rows.length };
      });
    };
    A.exportData = function () { return rpc('export_my_data'); };
    // VERIFY (Phase 0): delete_my_account() also removes the neon_auth user (needs the function owner to have
    // DELETE on neon_auth tables; see db/README.md). Then the session is gone server-side too.
    A.deleteAccount = function () { return rpc('delete_my_account').then(function () { me = null; jwt = null; setBearer(null); return true; }); };
    return A;
  }

  if (B) B.register('neon', neon);
  ONA.neonBackend = { create: neon, BEARER_KEY: BEARER_KEY };
})(typeof window !== 'undefined' ? window : this);
