/* Account UI: the top-bar pilot button, sign-in, the Pilot ID panel (public name, leaderboard toggle, sync status,
 * download / delete / sign out) in Settings and its own modal, and the in-game privacy note.
 * Uses ONA.game's modal / confirmBox / toast. With accounts disabled (blank config) nothing here renders.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var U = ONA.util;
  function A() { return ONA.account; }
  function G() { return ONA.game; }
  function esc(s) { return U.esc(s == null ? '' : s); }
  function on() { return !!(A() && A().enabled()); }
  function label(p) { return (ONA.backend.PROVIDER_LABELS || {})[p] || p; }
  function toast(t, k) { if (G() && G().toast) G().toast(t, k); }

  // the sign-in providers actually offered (BACKEND_CONFIG.providers via the account state), e.g. "Google" or "Google or GitHub"
  function providerNames() {
    var st = A() && A().state ? A().state() : null;
    var list = st && st.providers && st.providers.length ? st.providers : ONA.backend.providers(root.BACKEND_CONFIG);
    return list.map(label).join(' or ') || 'Google';
  }
  function privacyHtml() { return '<h2 class="modal-title">Privacy</h2>' +
    '<p class="modal-text"><b>Playing as a guest</b> keeps your progress on this device (browser storage). No account is created, and only anonymous usage stats leave it, if you allow them (see below).</p>' +
    '<p class="modal-text"><b>If you sign in</b> (' + esc(providerNames()) + ', optional), the game stores: your account id and the name and email address the provider shares (to sign you in; Neon Auth keeps them), ' +
    'a copy of your game progress (to restore it on any device), and your public profile: a generated space pseudonym, or your provider name only if you choose it. Your email address is never shown or published.</p>' +
    '<p class="modal-text"><b>Leaderboard:</b> signed-in pilots are listed under their public name with all-time XP, stars and worlds cleared. On by default under your pseudonym; turn it off any time in Pilot ID.</p>' +
    '<p class="modal-text"><b>Your data:</b> Settings → Pilot account has <i>Download my data</i> (what the game\'s database holds for your account, as JSON: sign-in record, linked providers, session details without tokens, profile, cloud save and leaderboard entry) and <i>Delete account</i> (removes your account, cloud save, profile and leaderboard entry). Signing out keeps this device\'s progress unless you choose to clear it.</p>' +
    '<p class="modal-text"><b>Where:</b> accounts and saves are stored with Neon (Postgres), the game\'s database provider, in its US East region (AWS us-east-2, United States). Usage stats, if you allow them, go to Google Analytics and never include your account, name or email.</p>' +
    '<p class="modal-text"><a href="privacy.html" target="_blank" rel="noopener">Full privacy note</a></p>' +
    '<div class="modal-actions"><button class="btn primary" data-close data-autofocus>Done</button></div>'; }

  function ago(ts) {
    if (!ts) return 'not synced yet';
    var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    return s < 45 ? 'synced just now' : s < 3600 ? 'synced ' + Math.round(s / 60) + ' min ago' : 'synced ' + new Date(ts).toLocaleString();
  }
  function statusText(st) {
    return { restoring: 'Restoring your session…', 'signing-in': 'Signing in…', syncing: 'Syncing…', offline: 'Offline: progress is saved here and syncs when you\'re back',
      error: 'Sync failed: retrying at the next world or journey', update: 'Your cloud save is from a newer version: reload the page to update' }[st.status] || ago(st.lastSyncAt);
  }

  // ------------------------------------------------------------------ panel (Settings section + Pilot ID modal)
  function panelHtml() {
    var st = A().state();
    var h = '<h3 class="modal-sub">Pilot account</h3><div class="acct-panel" id="acct-panel">';
    if (st.kind === 'mock') h += '<p class="acct-mock chip ghost">Mock backend (dev): nothing leaves this device</p>';
    if (!st.user) {
      h += '<p class="modal-text">Optional: sign in to keep your progress in the cloud on any device and to join the leaderboard. Guests keep playing as they are.</p>' +
        '<div class="acct-signin">' + st.providers.map(function (p) { return '<button class="btn primary" type="button" data-signin="' + esc(p) + '">Sign in with ' + esc(label(p)) + '</button>'; }).join('') + '</div>' +
        '<p class="acct-note">You\'ll show up under a generated space pseudonym. Your email is never shown. <button class="linkish" type="button" data-privacy>Privacy</button></p>';
      if (st.status === 'signing-in') h += '<p class="acct-status" role="status">Signing in…</p>';
      if (st.error && st.status === 'guest') h += '<p class="acct-status bad" role="status">Sign-in didn\'t finish. Try again.</p>';
      return h + '</div>';
    }
    var p = st.profile || {}, real = ONA.identity.cleanName(st.user.name), mode = p.nameMode === 'real' && real ? 'real' : 'pseudonym';
    h += '<div class="acct-id"><span class="eyebrow">Public name</span><b id="acct-name">' + esc(st.publicName) + '</b>' +
      '<span class="acct-status" id="acct-status" role="status">Signed in' + (st.user.provider ? ' with ' + esc(label(st.user.provider)) : '') + ' · ' + esc(statusText(st)) + '</span></div>' +
      '<div class="set-row acct-mode"><div><b>Show my name as</b><span>Your pseudonym is the default. Your provider name is only used if you pick it.</span></div>' +
      '<div class="seg" role="radiogroup" aria-label="Public name"><button role="radio" type="button" data-name-mode="pseudonym" aria-checked="' + (mode === 'pseudonym') + '" class="' + (mode === 'pseudonym' ? 'on' : '') + '">Pseudonym</button>' +
      '<button role="radio" type="button" data-name-mode="real" aria-checked="' + (mode === 'real') + '" class="' + (mode === 'real' ? 'on' : '') + '"' + (real ? '' : ' disabled') + '>' + (real ? esc(real) : 'No name from provider') + '</button></div></div>' +
      '<div class="acct-actions"><button class="btn" type="button" id="acct-reroll">New pseudonym</button><button class="btn ghost" type="button" id="acct-sync">Sync now</button></div>' +
      '<label class="set-row" for="acct-show"><div><b>Show me on the leaderboard</b><span>Lists your public name, XP, stars and worlds. Off = you play and sync as usual, just not on the board.</span></div>' +
      '<input type="checkbox" class="switch" id="acct-show" ' + (p.showOnLeaderboard !== false ? 'checked' : '') + '></label>' +
      '<div class="acct-actions"><button class="btn ghost" type="button" id="acct-export">Download my data</button><button class="btn ghost" type="button" id="acct-signout">Sign out</button>' +
      '<button class="btn danger ghost" type="button" id="acct-delete">Delete account</button></div>' +
      '<p class="acct-note">Your email is never shown or published. <button class="linkish" type="button" data-privacy>Privacy</button></p>';
    return h + '</div>';
  }

  function bindPanel(box) {
    if (!box) return;
    var q = function (s) { return box.querySelector(s); };
    Array.prototype.forEach.call(box.querySelectorAll('[data-signin]'), function (b) { b.addEventListener('click', function () { signIn(b.dataset.signin); }); });
    Array.prototype.forEach.call(box.querySelectorAll('[data-privacy]'), function (b) { b.addEventListener('click', privacy); });
    Array.prototype.forEach.call(box.querySelectorAll('[data-name-mode]'), function (b) {
      b.addEventListener('click', function () { if (b.disabled) return; A().setProfile({ nameMode: b.dataset.nameMode }).then(refresh, fail('Couldn\'t change your name')); });
    });
    var r = q('#acct-reroll'); if (r) r.addEventListener('click', function () { A().reroll().then(function () { refresh(); toast('New pseudonym: ' + A().state().publicName); }, fail('Couldn\'t re-roll your pseudonym')); });
    var s = q('#acct-sync'); if (s) s.addEventListener('click', function () { A().sync('manual').then(refresh); });
    var sh = q('#acct-show'); if (sh) sh.addEventListener('change', function () { setShow(sh.checked); });
    var ex = q('#acct-export'); if (ex) ex.addEventListener('click', downloadData);
    var so = q('#acct-signout'); if (so) so.addEventListener('click', signOutFlow);
    var de = q('#acct-delete'); if (de) de.addEventListener('click', deleteFlow);
  }
  function fail(msg) { return function () { toast(msg + ' · check your connection', 'bad'); refresh(); }; }

  // Redraw the panel in place if it is on screen (Settings or the Pilot ID modal), plus the top bar.
  function refresh() {
    syncTopbar();
    var old = root.document.getElementById('acct-panel');
    if (old && old.previousElementSibling && old.previousElementSibling.classList.contains('modal-sub')) {
      var wrap = root.document.createElement('div'); wrap.innerHTML = panelHtml();
      var focusId = root.document.activeElement && old.contains(root.document.activeElement) ? root.document.activeElement.id || null : null;
      var sub = old.previousElementSibling;
      sub.replaceWith(wrap.firstChild); old.replaceWith(wrap.lastChild);
      var neu = root.document.getElementById('acct-panel'); bindPanel(neu);
      var f = focusId && root.document.getElementById(focusId);
      if (f) f.focus({ preventScroll: true });
    }
    if (G() && G().screen === 'leaderboard' && ONA.leaderboard) ONA.leaderboard.render();
  }

  function syncTopbar() {
    var b = root.document.getElementById('tb-account'); if (!b) return;
    if (!on()) { b.hidden = true; return; }
    var st = A().state();
    b.hidden = false;
    b.classList.toggle('signed-in', !!st.user);
    var name = st.user ? st.publicName : '';
    b.setAttribute('aria-label', st.user ? 'Pilot ID: ' + name : 'Sign in');
    b.title = st.user ? 'Pilot ID · ' + name : 'Sign in';
  }

  // ------------------------------------------------------------------ flows
  function signIn(provider) {
    if (!on()) return Promise.resolve();
    refresh();
    return A().signIn(provider).then(function () {
      var f = A().consumeFresh(), st = A().state();
      refresh();
      if (f.switched) toast('Loaded this account\'s own progress · the previous pilot\'s save stays backed up on this device', 'good');
      if (f.newProfile) openAccount({ welcome: true });
      else if (!f.switched) toast('Signed in as ' + st.publicName + ' · progress synced', 'good');
    }, function () { refresh(); toast('Sign-in didn\'t finish. Try again.', 'bad'); });
  }
  function openAccount(o) {
    if (!on()) return;
    o = o || {};
    G().modal((o.welcome ? '<h2 class="modal-title">Welcome aboard, pilot</h2><p class="modal-text">Your progress now syncs to the cloud. Here is your generated public name: keep it, re-roll it, or hide yourself from the leaderboard.</p>'
      : '<h2 class="modal-title">Pilot ID</h2>') + panelHtml() + '<div class="modal-actions"><button class="btn primary" data-close data-autofocus>Done</button></div>');
    bindPanel(root.document.getElementById('acct-panel'));
  }
  function signInMenu() {
    if (!on()) return;
    G().modal('<h2 class="modal-title">Sign in</h2>' + panelHtml() + '<div class="modal-actions"><button class="btn ghost" data-close>Not now</button></div>');
    bindPanel(root.document.getElementById('acct-panel'));
  }
  function privacy() { G().modal(privacyHtml()); }
  function setShow(v) {
    return A().setProfile({ showOnLeaderboard: !!v }).then(function () {
      refresh(); toast(v ? 'You\'re on the leaderboard as ' + A().state().publicName : 'Hidden from the leaderboard');
    }, fail('Couldn\'t change the leaderboard setting'));
  }
  function downloadData() {
    return A().exportData().then(function (data) {
      U.download('brickonaut-my-data-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data, null, 2));
      toast('Your data was downloaded');
    }, fail('Couldn\'t download your data'));
  }
  function signOutFlow() {
    G().modal('<h2 class="modal-title">Sign out?</h2><p class="modal-text">Your progress stays on this device and in your cloud save.</p>' +
      '<label class="set-row" for="so-clear"><div><b>Also clear this device</b><span>For a shared computer: removes this device\'s progress. Your cloud save keeps it.</span></div><input type="checkbox" class="switch" id="so-clear"></label>' +
      '<div class="modal-actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" type="button" id="so-go" data-autofocus>Sign out</button></div>');
    root.document.getElementById('so-go').addEventListener('click', function () {
      var clear = root.document.getElementById('so-clear').checked;
      A().signOut({ clearDevice: clear }).then(function () {
        G().closeModal(); afterProgressChange();
        toast(clear ? 'Signed out · this device was cleared' : 'Signed out · your progress stays on this device');
      });
    });
  }
  function deleteFlow() {
    G().confirmBox('Delete your account?', 'This permanently removes your account, cloud save, public profile and leaderboard entry. This device keeps its progress (you can reset it in the Captain\'s Log). Download your data first if you want a copy.', 'Delete account', true).then(function (yes) {
      if (!yes) return;
      A().deleteAccount().then(function () { refresh(); toast('Account deleted'); }, fail('Couldn\'t delete your account'));
    });
  }
  // progress changed under the player's feet (a cloud merge, or "clear this device"): redraw what shows it
  function afterProgressChange() {
    var g = G(); if (!g) return;
    if (g.renderTopbar) g.renderTopbar();
    if (g.screen && ['map', 'bay', 'log'].indexOf(g.screen) >= 0 && !g.run) { var s = g.screen; g.screen = null; g.show(s); }
    refresh();
  }

  function init() {
    if (!on()) return;
    var b = root.document.getElementById('tb-account');
    if (b) b.addEventListener('click', function () { if (A().state().user) openAccount(); else signInMenu(); });
    var seen = 0;
    A().onChange(function (st) {
      syncTopbar();
      var p = root.document.getElementById('acct-status');
      if (p && st.user) p.textContent = 'Signed in' + (st.user.provider ? ' with ' + label(st.user.provider) : '') + ' · ' + statusText(st);
      if (st.localChanges !== seen) { seen = st.localChanges; afterProgressChange(); }     // a merge changed this device's save
    });
    syncTopbar();
    // a redirect sign-in (Neon) comes back as a restored session with `fresh` set
    A().ready().then(function () {
      var f = A().consumeFresh();
      if (f.switched) toast('Loaded this account\'s own progress · the previous pilot\'s save stays backed up on this device', 'good');
      if (f.newProfile) openAccount({ welcome: true }); else if (f.fresh && !f.switched) toast('Signed in as ' + A().state().publicName, 'good');
    });
  }

  ONA.accountUI = { init: init, settingsHtml: function () { return on() ? panelHtml() : ''; }, bindSettings: function () { if (on()) bindPanel(root.document.getElementById('acct-panel')); },
    signIn: signIn, openAccount: openAccount, signInMenu: signInMenu, privacy: privacy, setShow: setShow, refresh: refresh, privacyHtml: privacyHtml };
})(typeof window !== 'undefined' ? window : this);
