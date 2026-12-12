/* Accounts: sign-in state, cloud save sync, public identity, leaderboard cache. No DOM here (UI: js/account-ui.js).
 *
 *   ONA.account.init({ config, search, storage })   once at boot, after ONA.store.init(). → Promise
 *   ONA.account.enabled()   false with the shipped blank config (no ?backend=mock): then nothing below does anything,
 *                           no listener is attached and no request is ever made — the game is guest-only, as before.
 *   ONA.account.state()     { enabled, kind, status, user, profile, publicName, lastSyncAt, dirty, scorePending, error }
 *   signIn(provider) / signOut({ clearDevice }) / setProfile(patch) / reroll()
 *   boundary(reason)        session boundaries from the game: 'run-end', 'journey', 'hide', 'online'
 *   sync(reason)            load → per-entity merge (ONA.store.merge) → write back if needed → refresh the score
 *   leaderboard({ force })  cached for 60 s (no polling: fetched only when the screen opens)
 *   exportData() / deleteAccount()
 *   onChange(fn)            UI listeners (topbar, settings, leaderboard)
 *
 * localStorage stays the source of truth while playing: answers only bump a local change counter (store.onSave);
 * syncing waits for a boundary (a world or journey finished, the page hidden, coming back online, sign-in, reload).
 * Offline or failing syncs are retried at the next boundary; play is never blocked on the network.
 *
 * Per-device keys:
 *   'bna.v2.account'  { userId, rev, gen, syncedGen, scorePending, lastSyncAt, profile }: this sign-in. gen counts
 *                     local changes; the save is clean only when the change a sync uploaded is still the latest one
 *                     (syncedGen === gen), so a change made while a sync is in flight stays dirty.
 *   'bna.v2.owner'    { userId }: the account this device's save belongs to. Survives sign-out and account deletion.
 *                     Signing in with a DIFFERENT account never merges or uploads this save: it is backed up
 *                     locally ('bna.v2.progress.backup') and the other account's cloud save is adopted (or, if it
 *                     has none, the device starts fresh for it). Guest progress no account ever owned is uploaded
 *                     on the first sign-in.
 *   'bna.v2.device'   a random id for this browser: the key of this device's entry in the save's ledger (store.js).
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var META_KEY = 'bna.v2.account', OWNER_KEY = 'bna.v2.owner', DEVICE_KEY = 'bna.v2.device', BACKUP_KEY = 'bna.v2.progress.backup', CACHE_MS = 60000;
  var listeners = [];
  var S = fresh();
  var meta = {};
  function fresh() {
    return { enabled: false, kind: null, adapter: null, status: 'off', user: null, profile: null, error: null, ready: null,
      busy: null, again: false, lb: null, ls: null, providers: [], localChanges: 0 };
  }

  function store() { return ONA.store; }
  function now() { return Date.now(); }
  function readJson(k) { try { var m = JSON.parse(S.ls.getItem(k) || 'null'); return m && typeof m === 'object' ? m : null; } catch (e) { return null; } }
  function writeJson(k, v) { try { if (v == null) S.ls.removeItem(k); else S.ls.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: in memory only */ } }
  function writeMeta() { writeJson(META_KEY, meta); }
  function owner() { var o = readJson(OWNER_KEY); return o && o.userId ? String(o.userId) : null; }
  function setOwner(id) { writeJson(OWNER_KEY, id ? { userId: id, ts: now() } : null); }
  function deviceId() {
    var id = null; try { id = S.ls.getItem(DEVICE_KEY); } catch (e) { id = null; }
    if (!id) {
      var c = root.crypto, r = '';
      if (c && c.getRandomValues) { var a = new Uint32Array(3); c.getRandomValues(a); r = Array.prototype.map.call(a, function (x) { return x.toString(36); }).join(''); }
      else r = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      id = 'd-' + r.slice(0, 18);
      try { S.ls.setItem(DEVICE_KEY, id); } catch (e) { /* in memory only */ }
    }
    return id;
  }
  function dirty() { return (meta.gen || 0) !== (meta.syncedGen || 0); }
  function emit() { listeners.slice().forEach(function (fn) { try { fn(state()); } catch (e) { /* a listener must not break sync */ } }); }
  function setStatus(s, e) { S.status = s; S.error = e || null; emit(); }
  function signedIn() { return S.enabled && !!S.user; }

  function publicName() { return S.profile && ONA.identity ? ONA.identity.publicName(S.profile, S.user && S.user.name) : ''; }
  function state() {
    return { enabled: S.enabled, kind: S.kind, status: S.status, providers: S.providers.slice(),
      user: S.user ? { id: S.user.id, name: S.user.name || '', provider: S.user.provider || null } : null,   // never the email
      profile: S.profile ? JSON.parse(JSON.stringify(S.profile)) : null, publicName: publicName(),
      lastSyncAt: meta.lastSyncAt || 0, dirty: dirty(), scorePending: !!meta.scorePending, localChanges: S.localChanges,
      error: S.error ? String(S.error.code || S.error.message || S.error) : null };
  }

  function init(opts) {
    opts = opts || {};
    S.ls = opts.storage || root.localStorage;
    var picked = ONA.backend ? ONA.backend.pick(opts.config || root.BACKEND_CONFIG, opts.search != null ? opts.search : (root.location && root.location.search)) : { kind: null };
    if (!picked.adapter) { S.enabled = false; S.status = 'off'; S.ready = Promise.resolve(state()); return S.ready; }
    S.enabled = true; S.kind = picked.kind; S.adapter = picked.adapter;
    S.providers = ONA.backend.providers(opts.config || root.BACKEND_CONFIG);
    meta = readJson(META_KEY) || {};
    S.profile = meta.profile || null;
    store().onSave = function (kind) { if (kind !== 'settings' && kind !== 'sync') { meta.gen = (meta.gen || 0) + 1; writeMeta(); } };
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
    if (meta.userId && meta.userId !== S.user.id) { meta = { gen: meta.gen || 0 }; S.profile = null; }   // a different session
    meta.userId = S.user.id; delete meta.pendingSignIn; writeMeta();
    setStatus('syncing');
    return ensureProfile().then(function () { return sync(fresh ? 'sign-in' : 'restore'); })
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
  function backup(s, ownerId) { try { S.ls.setItem(BACKUP_KEY, JSON.stringify({ ts: now(), owner: ownerId || null, state: s })); } catch (e) { /* best effort */ } }
  function err(code) { var e = new Error(code); e.code = code; return e; }

  // Merge local + cloud and write back whichever side is behind. One sync at a time; a request during a sync re-runs it.
  function sync() {
    if (!signedIn()) return Promise.resolve(state());
    if (S.busy) { S.again = true; return S.busy; }
    var st = store(), uid = S.user.id, me = deviceId(), gen = 0, wrote = false;
    setStatus('syncing');
    var replaced = function (s) { backup(st.state, owner()); st.replace(s); S.localChanges++; };
    var write = function (rev, tries) {
      gen = meta.gen || 0;                                      // the local change this upload carries
      st.claim(st.state, me);                                   // a pre-ledger save becomes the baseline first
      return S.adapter.saveSave(st.state, rev).then(function (r) {
        if (r.ok) { wrote = true; return r.rev; }
        if (r.conflict && tries > 0) {                          // another device wrote in between: merge again
          if (r.schema > st.VERSION) throw err('update');
          var again = st.merge(st.state, r.state);
          if (!st.sameProgress(again, st.state)) replaced(again);
          return write(r.rev, tries - 1);
        }
        throw err('conflict');
      });
    };
    S.busy = S.adapter.loadSave().then(function (cloud) {
      if (cloud && (cloud.schema > st.VERSION || (cloud.state && cloud.state.version > st.VERSION))) throw err('update');
      var prev = owner();
      if (prev && prev !== uid) {
        // This device's save belongs to another account: keep it as a local backup, never mix it into this one.
        replaced(cloud ? st.normalize(cloud.state) : resetProgress(st.state));
        setOwner(uid); S.switched = true;
        if (cloud) { gen = meta.gen || 0; meta.scorePending = true; return cloud.rev; }
        return write(0, 2);
      }
      setOwner(uid);                                            // guest progress (or already ours) now belongs to uid
      gen = meta.gen || 0;
      // Credit this device only with changes since its ledgered save last merged. A pre-ledger local save (guest,
      // v1 import) is NOT credited here: store.merge reconciles it with the cloud copy as one shared baseline.
      if (st.hasLedger(st.state)) st.attribute(st.state, me);
      if (!cloud) return write(0, 2);
      var merged = st.merge(st.state, cloud.state);
      if (!st.sameProgress(merged, st.state)) replaced(merged);
      // a pre-ledger cloud copy is always written back once, migrated (same totals, with its baseline ledger)
      if (st.hasLedger(cloud.state) && st.sameProgress(st.state, cloud.state)) return cloud.rev;
      return write(cloud.rev, 2);
    }).then(function (rev) {
      meta.rev = rev; meta.syncedGen = gen; meta.lastSyncAt = now();
      if (wrote) meta.scorePending = true;
      writeMeta();
      return submitScore();
    }).then(function () {
      S.busy = null; setStatus('synced');
      if (S.again) { S.again = false; if (dirty()) return sync(); }
      return state();
    }, function (e) {
      S.busy = null; S.again = false;
      setStatus(e && e.code === 'update' ? 'update' : isNetwork(e) ? 'offline' : 'error', e);
      return state();
    });
    return S.busy;
  }
  // A fresh save that keeps this device's settings (the other account's progress stays only in the backup).
  function resetProgress(cur) { var f = store()._fresh(); f.settings = cur.settings; return f; }

  // The server derives the leaderboard numbers from the stored cloud save (app.submit_score); the client only asks
  // for a refresh after a save was written. Pending until it succeeds: a failure (offline, rate limit) is retried at
  // the next boundary, even when the save itself has nothing new.
  function submitScore() {
    if (!meta.scorePending || !S.profile || S.profile.showOnLeaderboard === false) return Promise.resolve();
    return S.adapter.submitScore().then(function (r) {
      if (r && r.ok) { meta.scorePending = false; writeMeta(); S.lb = null; }
    }, function (e) { if (isNetwork(e)) throw e; /* other score errors never fail the save sync; still pending */ });
  }

  function boundary(reason) {
    if (!signedIn()) return Promise.resolve(state());
    if (!dirty()) {
      if (!meta.scorePending || S.busy || reason === 'hide') return Promise.resolve(state());
      return submitScore().then(function () { emit(); return state(); }, function () { return state(); });
    }
    if (reason === 'hide') {
      // page going away: one compare-and-swap write with keepalive (no read first). A conflict is merged on the
      // next load; nothing is lost because the local save stays as it is. Only for a save this account owns that
      // has been through a full sync (has a ledger): a pre-ledger save must be reconciled by a merge first.
      if (S.busy || owner() !== S.user.id || !store().hasLedger(store().state)) return S.busy || Promise.resolve(state());
      var g = meta.gen || 0;
      store().attribute(store().state, deviceId());
      return S.adapter.saveSave(store().state, meta.rev || 0, { keepalive: true }).then(function (r) {
        if (r && r.ok) { meta.rev = r.rev; meta.syncedGen = g; meta.scorePending = true; meta.lastSyncAt = now(); writeMeta(); emit(); }
        return state();
      }, function () { return state(); });
    }
    return sync();
  }

  function signIn(provider) {
    if (!S.enabled) return Promise.reject(new Error('Accounts are not configured'));
    meta.pendingSignIn = true; writeMeta();
    setStatus('signing-in');
    return S.adapter.signIn(provider).then(function (session) {
      return onSignedIn(session, true).then(state);
    }, function (e) { delete meta.pendingSignIn; writeMeta(); setStatus('guest', e); throw e; });
  }

  // Keeps the local save (it's the player's; the owner id stays, so another account never absorbs it) unless
  // clearDevice. Pending changes get one last push first.
  function signOut(o) {
    o = o || {};
    if (!signedIn()) return Promise.resolve(state());
    var flush = dirty() ? sync().catch(function () { /* offline: the local save still has it */ }) : Promise.resolve();
    return flush.then(function () { return S.adapter.signOut(); }).catch(function () { /* still sign out locally */ }).then(function () {
      S.user = null; S.profile = null; S.lb = null;
      meta = { gen: meta.gen || 0, syncedGen: meta.gen || 0 }; writeMeta();
      if (o.clearDevice) {
        store().clearDevice(); setOwner(null);
        meta.syncedGen = meta.gen; writeMeta();
        try { S.ls.removeItem(BACKUP_KEY); } catch (e) { /* ignore */ }
      }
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
      if (saved.showOnLeaderboard !== false && !shown) meta.scorePending = true;      // re-joined: refresh the entry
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
  // The local save stays (and stays marked as the deleted account's, so a later account never absorbs it).
  function deleteAccount() {
    if (!signedIn()) return Promise.reject(new Error('Not signed in'));
    return S.adapter.deleteAccount().then(function () {
      S.user = null; S.profile = null; S.lb = null; meta = { gen: meta.gen || 0, syncedGen: meta.gen || 0 }; writeMeta();
      setStatus('guest');
      return state();
    });
  }

  ONA.account = {
    init: init, enabled: function () { return S.enabled; }, state: state, signedIn: signedIn, ready: function () { return S.ready || Promise.resolve(state()); },
    signIn: signIn, signOut: signOut, setProfile: setProfile, reroll: reroll, sync: sync, boundary: boundary,
    leaderboard: leaderboard, exportData: exportData, deleteAccount: deleteAccount,
    onChange: function (fn) { listeners.push(fn); }, consumeFresh: function () { var f = { fresh: !!S.fresh, newProfile: !!S.newProfile, switched: !!S.switched }; S.fresh = false; S.newProfile = false; S.switched = false; return f; },
    adapter: function () { return S.adapter; }, owner: function () { return S.ls ? owner() : null; }, deviceId: function () { return deviceId(); },
    META_KEY: META_KEY, OWNER_KEY: OWNER_KEY, DEVICE_KEY: DEVICE_KEY, BACKUP_KEY: BACKUP_KEY, CACHE_MS: CACHE_MS,
    _reset: function () { listeners = []; S = fresh(); meta = {}; }
  };
})(typeof window !== 'undefined' ? window : this);
