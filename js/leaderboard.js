/* Leaderboard screen (#screen-leaderboard): all-time XP, top 50 + your rank.
 *
 *   ONA.leaderboard.html(view)   pure HTML for one state (tests/unit_account.mjs renders every state):
 *     view.mode  'off' (no backend configured: "coming soon") | 'loading' | 'error' | 'ready'
 *     view.data  { rows: [{ rank, name, xp, stars, worlds, me }], me, total }   (from ONA.account.leaderboard)
 *     view.signedIn, view.showOnBoard, view.publicName, view.providers, view.mock
 *   ONA.leaderboard.render({ force })   fetch (60 s cache in js/account.js, no polling) + draw + wire the buttons
 * Every name is escaped (U.esc): names come from other players.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var STAR = '<svg viewBox="0 0 24 24" class="lb-star" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>';
  var TROPHY = '<svg viewBox="0 0 64 64" class="lb-art" aria-hidden="true"><circle cx="32" cy="32" r="30" class="lb-art-halo"/><path d="M20 12h24v10a12 12 0 0 1-24 0z" class="lb-art-cup"/><path d="M20 15h-7a7 7 0 0 0 9 9M44 15h7a7 7 0 0 1-9 9M32 34v8M24 50h16l-2-8H26z" class="lb-art-line"/><circle cx="50" cy="10" r="2" class="lb-art-sat"/></svg>';

  function esc(s) { return ONA.util ? ONA.util.esc(s) : String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function n(x) { return (Number(x) || 0).toLocaleString('en-US'); }
  function plural(k, one, many) { return k + ' ' + (k === 1 ? one : many); }

  function head(sub) {
    return '<div class="page-head"><div><div class="eyebrow">Fleet rankings</div><h1 class="page-title">Leaderboard</h1>' +
      '<p class="page-sub">' + sub + '</p></div>' +
      '<div class="log-actions"><button class="btn ghost" data-go-map type="button">Galaxy map</button></div></div>';
  }
  function signInButtons(providers) {
    var L = (ONA.backend && ONA.backend.PROVIDER_LABELS) || {};
    return '<div class="lb-signin">' + (providers || []).map(function (p) {
      return '<button class="btn primary" type="button" data-signin="' + esc(p) + '">Sign in with ' + esc(L[p] || p) + '</button>';
    }).join('') + '</div>';
  }
  function row(r) {
    var medal = r.rank <= 3 ? ' medal-' + r.rank : '';
    return '<li class="lb-row' + (r.me ? ' me' : '') + medal + '"' + (r.me ? ' aria-current="true"' : '') + '>' +
      '<span class="lb-rank" aria-label="Rank ' + r.rank + '">' + r.rank + '</span>' +
      '<span class="lb-name">' + esc(r.name) + (r.me ? ' <span class="chip lb-you">You</span>' : '') + '</span>' +
      '<span class="lb-stars" aria-label="' + plural(r.stars, 'star', 'stars') + '">' + STAR + r.stars + '</span>' +
      '<span class="lb-worlds" aria-label="' + plural(r.worlds, 'world', 'worlds') + ' cleared">' + r.worlds + '<small>/' + ((ONA.backend && ONA.backend.LIMITS.MAX_WORLDS) || 6) + '</small></span>' +
      '<span class="lb-xp">' + n(r.xp) + '<small> XP</small></span></li>';
  }
  function toggle(on) {
    return '<label class="set-row lb-toggle" for="lb-show"><div><b>Show me on the leaderboard</b>' +
      '<span>Only your public name, XP, stars and worlds are shown. Turn it off any time; your progress still saves.</span></div>' +
      '<input type="checkbox" class="switch" id="lb-show" ' + (on ? 'checked' : '') + '></label>';
  }

  function html(v) {
    v = v || {};
    var sub = 'All-time XP across the fleet: the top 50 pilots, with stars and worlds cleared.';
    if (v.mode === 'off') {
      return '<div class="page lb-page">' + head(sub) +
        '<section class="glass corners empty-state lb-soon">' + TROPHY + '<h3>Coming soon</h3>' +
        '<p>Fleet rankings are being wired up. Keep flying: your progress is saved on this device, and pilots who sign in will appear here.</p></section></div>';
    }
    var h = '<div class="page lb-page">' + head(sub);
    if (v.mock) h += '<p class="lb-mock chip ghost">Mock backend (dev): fake data on this device only</p>';
    if (v.mode === 'loading') return h + '<section class="glass card lb-card lb-loading" aria-busy="true"><p class="empty">Contacting fleet command…</p></section></div>';
    if (v.mode === 'error') {
      return h + '<section class="glass card lb-card lb-error"><p class="empty">' + (v.authOnly ? 'Sign in to see the fleet rankings.' : 'Can\'t reach fleet command right now. Your progress is safe on this device.') + '</p>' +
        (v.authOnly && !v.signedIn ? signInButtons(v.providers) : '<button class="btn" type="button" data-lb-retry>Try again</button>') + '</section></div>';
    }
    var d = v.data || { rows: [], me: null, total: 0 };
    // you: rank strip (signed in), or the sign-in prompt (guest)
    if (v.signedIn) {
      var me = d.me;
      h += '<section class="glass card lb-me">' +
        '<div class="lb-me-main"><span class="eyebrow">Your rank</span><b class="lb-me-name">' + esc(v.publicName || (me && me.name) || '') + '</b>' +
        '<span class="lb-me-stats">' + (me && me.visible !== false && me.rank ? '#' + me.rank + ' of ' + n(d.total) + ' · ' : me && me.visible === false ? 'Hidden from the board · ' : 'Not on the board yet · ') +
        n(me ? me.xp : 0) + ' XP</span></div>' + toggle(v.showOnBoard !== false) + '</section>';
    } else {
      h += '<section class="glass card lb-guest"><p><b>Want your name up here?</b> Sign in to save your progress to the cloud and join the board under a generated space pseudonym.</p>' +
        signInButtons(v.providers) + '</section>';
    }
    h += '<section class="glass card lb-card"><h3 class="card-title">Top pilots <span class="muted">' + plural(d.total, 'pilot', 'pilots') + ' on the board</span></h3>';
    h += d.rows.length ? '<ol class="lb-list" aria-label="Top pilots by XP">' + d.rows.map(row).join('') + '</ol>' : '<p class="empty">No pilots on the board yet. Be the first!</p>';
    h += '</section><p class="lb-note">The board lists public names only (a generated pseudonym unless a pilot chose otherwise), never an email address. ' +
      '<button class="linkish" type="button" data-privacy>Privacy</button></p></div>';
    return h;
  }

  var seq = 0;
  function render(o) {
    o = o || {};
    var host = root.document && root.document.getElementById('screen-leaderboard');
    if (!host) return Promise.resolve();
    var A = ONA.account, st = A ? A.state() : { enabled: false };
    var base = { signedIn: !!st.user, showOnBoard: !(st.profile && st.profile.showOnLeaderboard === false), publicName: st.publicName, providers: st.providers, mock: st.kind === 'mock' };
    var draw = function (v) { host.innerHTML = html(Object.assign({}, base, v)); bind(host); };
    if (!st.enabled) { draw({ mode: 'off' }); return Promise.resolve(); }
    var my = ++seq;
    var shown = false, t = setTimeout(function () { if (my === seq && !shown) draw({ mode: 'loading' }); }, 150);
    return A.leaderboard({ force: o.force }).then(function (data) {
      shown = true; clearTimeout(t); if (my !== seq) return; draw({ mode: 'ready', data: data });
    }, function (e) {
      shown = true; clearTimeout(t); if (my !== seq) return; draw({ mode: 'error', authOnly: !!(e && e.code === 'auth') });
    });
  }

  function bind(host) {
    var G = ONA.game, UI = ONA.accountUI;
    var q = function (s) { return host.querySelectorAll(s); };
    Array.prototype.forEach.call(q('[data-go-map]'), function (b) { b.addEventListener('click', function () { if (G) G.show('map'); }); });
    Array.prototype.forEach.call(q('[data-lb-retry]'), function (b) { b.addEventListener('click', function () { render({ force: true }); }); });
    Array.prototype.forEach.call(q('[data-signin]'), function (b) { b.addEventListener('click', function () { if (UI) UI.signIn(b.dataset.signin); }); });
    Array.prototype.forEach.call(q('[data-privacy]'), function (b) { b.addEventListener('click', function () { if (UI) UI.privacy(); }); });
    var sw = host.querySelector('#lb-show');
    if (sw) sw.addEventListener('change', function () { if (UI) UI.setShow(sw.checked).then(function () { render({ force: true }); }); });
  }

  ONA.leaderboard = { html: html, render: render };
})(typeof window !== 'undefined' ? window : this);
