/* Accounts: sign-in state, cloud save sync, public identity, leaderboard cache. No DOM here (UI: js/account-ui.js).
 *
 *   ONA.account.init({ config, search, storage })   once at boot, after ONA.store.init(). → Promise
 *   ONA.account.enabled()   false with the shipped blank config (no ?backend=mock): then nothing below does anything,
 *                           no listener is attached and no request is ever made — the game is guest-only, as before.
 *   ONA.account.state()     { enabled, kind, status, user, profile, publicName, lastSyncAt, error }
 *   signIn(provider) / signOut({ clearDevice }) / setProfile(patch) / reroll()
 *   boundary(reason)        session boundaries from the game: 'run-end', 'journey', 'hide', 'online'
 *   sync(reason)            load → per-entity merge (ONA.store.merge) → write back if needed → submit score
 *   leaderboard({ force })  cached for 60 s (no polling: fetched only when the screen opens)
 *   exportData() / deleteAccount()
 *   onChange(fn)            UI listeners (topbar, settings, leaderboard)
 *
 * localStorage stays the source of truth while playing: answers only mark the cloud copy stale (store.onSave);
 * syncing waits for a boundary (a world or journey finished, the page hidden, coming back online, sign-in, reload).
 * Offline or failing syncs are retried at the next boundary; play is never blocked on the network.
 * Meta (per device): localStorage 'bna.v2.account' = { userId, rev, dirty, lastSyncAt, profile, lastScore }.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var META_KEY = 'bna.v2.account', BACKUP_KEY = 'bna.v2.progress.backup', CACHE_MS = 60000;
  var listeners = [];
  var S = { enabled: false, kind: null, adapter: null, status: 'off', user: null, profile: null, error: null, ready: null,
    busy: null, again: false, lb: null, ls: null, providers: [] };
  var meta = {};

  function store() { return ONA.store; }
  function now() { return Date.now(); }
  function readMeta() { try { var m = JSON.parse(S.ls.getItem(META_KEY) || '{}'); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; } }
  function writeMeta() { try { S.ls.setItem(META_KEY, JSON.stringify(meta)); } catch (e) { /* private mode: in memory only */ } }
  function emit() { listeners.slice().forEach(function (fn) { try { fn(state()); } catch (e) { /* a listener must not break sync */ } }); }
  function setStatus(s, e) { S.status = s; S.error = e || null; emit(); }
  function signedIn() { return S.enabled && !!S.user; }

  function publicName() { return S.profile && ONA.identity ? ONA.identity.publicName(S.profile, S.user && S.user.name) : ''; }
  function state() {
    return { enabled: S.enabled, kind: S.kind, status: S.status, providers: S.providers.slice(),
      user: S.user ? { id: S.user.id, name: S.user.name || '', provider: S.user.provider || null } : null,   // never the email
      profile: S.profile ? JSON.parse(JSON.stringify(S.profile)) : null, publicName: publicName(),
      lastSyncAt: meta.lastSyncAt || 0, dirty: !!meta.dirty, localChanges: S.localChanges || 0, error: S.error ? String(S.error.code || S.error.message || S.error) : null };
  }

  function init(opts) {
    opts = opts || {};
    S.ls = opts.storage || root.localStorage;
    var picked = ONA.backend ? ONA.backend.pick(opts.config || root.BACKEND_CONFIG, opts.search != null ? opts.search : (root.location && root.location.search)) : { kind: null };
    if (!picked.adapter) { S.enabled = false; S.status = 'off'; S.ready = Promise.resolve(state()); return S.ready; }
    S.enabled = true; S.kind = picked.kind; S.adapter = picked.adapter;
    S.providers = ONA.backend.providers(opts.config || root.BACKEND_CONFIG);
    meta = readMeta();
    S.profile = meta.profile || null;
    store().onSave = function (kind) { if (kind !== 'settings' && kind !== 'sync') { if (!meta.dirty) { meta.dirty = true; writeMeta(); } } };
    if (!opts.noListeners && root.addEventListener) {
      if (root.document && root.document.addEventListener) root.document.addEventListener('visibilitychange', function () { if (root.document.visibilityState === 'hidden') boundary('hide'); });
      root.addEventListener('pagehide', function () { boundary('hide'); });
      root.addEventListener('online', function () { boundary('online'); });
    }
    setStatus('restoring');
    S.ready = S.adapter.init().then(function (session) {
      if (!session) {
        if (meta.pendingSignIn) { delete meta.pendingSignIn; writeMeta(); }      // the player backed out of the provider page
        S.user = null; setStatus('guest'); return state();
      }
      return onSignedIn(session, !!meta.pendingSignIn).then(state);
    }, function (e) { S.user = null; setStatus(meta.userId ? 'offline' : 'guest', e); return state(); });
    return S.ready;
  }

  // After a sign-in (fresh: the player just pressed Sign in) or a restored session (reload).
  function onSignedIn(session, fresh) {
    S.user = session.user;
    var switched = meta.userId && meta.userId !== S.user.id;
    if (switched) { meta = { userId: S.user.id }; S.profile = null; }
    meta.userId = S.user.id; delete meta.pendingSignIn; writeMeta();
    setStatus('syncing');
    return ensureProfile().then(function () { return sync(fresh ? 'sign-in' : 'restore', { switched: switched }); })
      .then(function () { S.fresh = fresh; emit(); }, function (e) { setStatus(isNetwork(e) ? 'offline' : 'error', e); });
  }

  // First sign-in: a generated pseudonym, shown on the leaderboard (the player can turn that off in one tap).
  function ensureProfile() {
    return S.adapter.getProfile().then(function (p) {
      if (p && p.pseudonym) { S.profile = p; meta.profile = p; writeMeta(); return p; }
      var fresh = { pseudonym: ONA.identity.pseudonym(), nameMode: 'pseudonym', realName: null, showOnLeaderboard: true };
      return S.adapter.saveProfile(fresh).then(function (saved) { S.profile = saved; meta.profile = saved; S.newProfile = true; writeMeta(); return saved; });
    });
  }

  function isNetwork(e) { return !!e && (e.code === 'network' || /network|fetch|offline/i.test(String(e.message || ''))); }
  function backup(s) { try { S.ls.setItem(BACKUP_KEY, JSON.stringify({ ts: now(), state: s })); } catch (e) { /* best effort */ } }

  // Merge local + cloud, write back whichever side is behind. One sync at a time; a request during a sync re-runs it.
  function sync(reason, o) {
    o = o || {};
    if (!signedIn()) return Promise.resolve(state());
    if (S.busy) { S.again = true; return S.busy; }
    var st = store();
    setStatus('syncing');
    var write = function (merged, rev, tries) {
      return S.adapter.saveSave(merged, rev).then(function (r) {
        if (r.ok) return r.rev;
        if (r.conflict && tries > 0) {                           // another device wrote in between: merge again
          if (r.schema > st.VERSION) throw Object.assign(new Error('update'), { code: 'update' });
          var again = st.merge(st.state, r.state);
          if (!st.sameProgress(again, st.state)) { backup(st.state); st.replace(again); S.localChanges = (S.localChanges || 0) + 1; }
          return write(st.state, r.rev, tries - 1);
        }
        throw Object.assign(new Error('conflict'), { code: 'conflict' });
      });
    };
    S.busy = S.adapter.loadSave().then(function (cloud) {
      if (!cloud) return write(st.state, 0, 2);
      if (cloud.schema > st.VERSION || (cloud.state && cloud.state.version > st.VERSION)) throw Object.assign(new Error('update'), { code: 'update' });
      // Another account used this device last: its local progress is not merged into this account (backed up).
      var merged = o.switched ? st.normalize(cloud.state) : st.merge(st.state, cloud.state);
      if (!st.sameProgress(merged, st.state)) { backup(st.state); st.replace(merged); S.localChanges = (S.localChanges || 0) + 1; }
      if (st.sameProgress(st.state, cloud.state)) return cloud.rev;
      return write(st.state, cloud.rev, 2);
    }).then(function (rev) {
      meta.rev = rev; meta.dirty = false; meta.lastSyncAt = now(); writeMeta();
      return submitScore();
    }).then(function () {
      S.busy = null; setStatus('synced');
      if (S.again) { S.again = false; if (meta.dirty) return sync('again'); }
      return state();
    }, function (e) {
      S.busy = null; S.again = false;
      setStatus(e && e.code === 'update' ? 'update' : isNetwork(e) ? 'offline' : 'error', e);
      return state();
    });
    return S.busy;
  }

  // Leaderboard numbers go up only when they changed, the player is shown on the board, and not too often
  // (the server also rate-limits: 'rate_limited' just waits for the next boundary).
  function submitScore() {
    if (!S.profile || S.profile.showOnLeaderboard === false) return Promise.resolve();
    var sum = store().summary(store().state), key = JSON.stringify(sum);
    if (meta.lastScore === key) return Promise.resolve();
    return S.adapter.submitScore(sum).then(function (r) {
      if (r && r.ok) { meta.lastScore = key; writeMeta(); S.lb = null; }
    }, function (e) { if (isNetwork(e)) throw e; /* score errors never fail the save sync */ });
  }

  function boundary(reason) {
    if (!signedIn() || !meta.dirty) return Promise.resolve(state());
    if (reason === 'hide') {
      // page going away: one compare-and-swap write with keepalive (no read first). A conflict is merged on the
      // next load; nothing is lost because the local save stays as it is.
      if (S.busy) return S.busy;
      return S.adapter.saveSave(store().state, meta.rev || 0, { keepalive: true }).then(function (r) {
        if (r && r.ok) { meta.rev = r.rev; meta.dirty = false; meta.lastSyncAt = now(); writeMeta(); emit(); }
        return state();
      }, function () { return state(); });
    }
    return sync(reason);
  }

  function signIn(provider) {
    if (!S.enabled) return Promise.reject(new Error('Accounts are not configured'));
    meta.pendingSignIn = true; writeMeta();
    setStatus('signing-in');
    return S.adapter.signIn(provider).then(function (session) {
      return onSignedIn(session, true).then(state);
    }, function (e) { delete meta.pendingSignIn; writeMeta(); setStatus('guest', e); throw e; });
  }

  // Keeps the local save (it's the player's) unless clearDevice. Pending changes get one last push first.
  function signOut(o) {
    o = o || {};
    if (!signedIn()) return Promise.resolve(state());
    var flush = meta.dirty ? sync('sign-out').catch(function () { /* offline: the local save still has it */ }) : Promise.resolve();
    return flush.then(function () { return S.adapter.signOut(); }).catch(function () { /* still sign out locally */ }).then(function () {
      S.user = null; S.profile = null; S.lb = null;
      meta = {}; writeMeta();
      if (o.clearDevice) { store().clearDevice(); try { S.ls.removeItem(BACKUP_KEY); } catch (e) { /* ignore */ } }
      setStatus('guest');
      return state();
    });
  }

  function setProfile(patch) {
    if (!signedIn() || !S.profile) return Promise.reject(new Error('Not signed in'));
    var next = JSON.parse(JSON.stringify(S.profile));
    Object.keys(patch || {}).forEach(function (k) { next[k] = patch[k]; });
    if (next.nameMode === 'real') {
      next.realName = ONA.identity.cleanName(S.user && S.user.name);
      if (!next.realName) next.nameMode = 'pseudonym';
    } else next.realName = null;                       // the real name is stored only while it's the chosen name
    return S.adapter.saveProfile(next).then(function (saved) {
      var shown = S.profile.showOnLeaderboard !== false;
      S.profile = saved; meta.profile = saved; S.lb = null;
      if (saved.showOnLeaderboard !== false && !shown) delete meta.lastScore;       // re-joined: submit again
      writeMeta(); emit();
      return saved.showOnLeaderboard !== false ? submitScore().catch(function () {}).then(state) : state();
    });
  }
  function reroll() { return setProfile({ pseudonym: ONA.identity.pseudonym(), nameMode: 'pseudonym' }); }

  function leaderboard(o) {
    o = o || {};
    if (!S.enabled) return Promise.resolve({ off: true, rows: [], me: null, total: 0 });
    var who = S.user ? S.user.id : '';
    if (!o.force && S.lb && S.lb.who === who && now() - S.lb.at < CACHE_MS) return Promise.resolve(S.lb.data);
    return S.adapter.leaderboard(ONA.backend.LIMITS.LEADERBOARD_SIZE).then(function (data) {
      S.lb = { at: now(), who: who, data: data };
      return data;
    });
  }

  function exportData() {
    if (!signedIn()) return Promise.reject(new Error('Not signed in'));
    return S.adapter.exportData().then(function (cloud) {
      return { exportedAt: new Date().toISOString(), game: 'Brickonaut Networking Academy v2', account: cloud, thisDevice: store().state };
    });
  }
  function deleteAccount() {
    if (!signedIn()) return Promise.reject(new Error('Not signed in'));
    return S.adapter.deleteAccount().then(function () {
      S.user = null; S.profile = null; S.lb = null; meta = {}; writeMeta();
      setStatus('guest');
      return state();
    });
  }

  ONA.account = {
    init: init, enabled: function () { return S.enabled; }, state: state, signedIn: signedIn, ready: function () { return S.ready || Promise.resolve(state()); },
    signIn: signIn, signOut: signOut, setProfile: setProfile, reroll: reroll, sync: sync, boundary: boundary,
    leaderboard: leaderboard, exportData: exportData, deleteAccount: deleteAccount,
    onChange: function (fn) { listeners.push(fn); }, consumeFresh: function () { var f = { fresh: !!S.fresh, newProfile: !!S.newProfile }; S.fresh = false; S.newProfile = false; return f; },
    adapter: function () { return S.adapter; }, META_KEY: META_KEY, BACKUP_KEY: BACKUP_KEY, CACHE_MS: CACHE_MS,
    _reset: function () { listeners = []; S = { enabled: false, kind: null, adapter: null, status: 'off', user: null, profile: null, error: null, ready: null, busy: null, again: false, lb: null, ls: null, providers: [] }; meta = {}; }
  };
})(typeof window !== 'undefined' ? window : this);
