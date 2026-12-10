/* Usage analytics (Google Analytics 4), optional and fail-safe. No personal data from the game is sent.
 *
 *   ONA.analytics.track(name, params)   send one allowlisted event (no-op unless analytics is active)
 *   ONA.analytics.sync()                re-read the id, the privacy signals and the Settings switch
 *   ONA.analytics.status()              'on' | 'no-id' | 'file' | 'gpc' | 'dnt' | 'off' | 'failed'
 *
 * Runs only when all of these hold: js/analytics-config.js sets GA_MEASUREMENT_ID, the page is served over
 * http(s), the browser sends neither Global Privacy Control nor Do Not Track, and Settings → Share anonymous
 * usage stats is on. Otherwise nothing is loaded and nothing is sent. gtag.js loads async, after boot; if it is
 * blocked or fails, the game carries on. Every call is wrapped so analytics can never throw into the game.
 *
 * Privacy: only the events in EVENTS are sent, each with only its listed params. Values must be small integers,
 * booleans or short identifier tokens (e.g. a topic tag like 'dbx-pl-aws'); anything else (free text, question
 * text, typed answers) is dropped. The one page_view is sent explicitly (send_page_view: false) with a clean
 * page_location, a fixed page_title and an empty page_referrer. Turn GA4 Enhanced Measurement OFF on the web
 * stream, or GA adds events of its own (scrolls, outbound clicks, site search, ...). Consent Mode: ad_storage /
 * ad_user_data / ad_personalization are always denied; analytics_storage is granted only while the switch is on.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});

  // event name → { param: kind }. kind: 'int' (0..100000), 'bool', 'id' (identifier token, ≤40 chars)
  var EVENTS = {
    game_start: {},
    world_start: { world_id: 'int' },
    world_complete: { world_id: 'int', stars: 'int', accuracy_pct: 'int' },
    question_answered: { world_id: 'int', question_type: 'id', topic: 'id', correct: 'bool' },
    journey_open: { journey_id: 'id', source: 'id' },
    journey_complete: { journey_id: 'id', first_try: 'bool' },
    repair_run_start: {},
    ship_disabled: { world_id: 'int' },
    settings_change: { setting: 'id' }
  };
  var ID_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
  var MEASUREMENT_ID = /^G-[A-Z0-9]{4,20}$/;
  var GTAG_URL = 'https://www.googletagmanager.com/gtag/js?id=';
  var PAGE_TITLE = 'Brickonaut Networking Academy';

  function pageLocation() { var l = root.location; return l.protocol + '//' + l.host + l.pathname; }

  var loaded = false, granted = false, failed = false, gtag = null;

  function measurementId() {
    var id = typeof root.GA_MEASUREMENT_ID === 'string' ? root.GA_MEASUREMENT_ID.trim() : '';
    return MEASUREMENT_ID.test(id) ? id : '';
  }
  function served() {
    var p = root.location && root.location.protocol;
    return p === 'http:' || p === 'https:';
  }
  function gpc() { var n = root.navigator; return !!(n && n.globalPrivacyControl === true); }
  function dnt() {
    var n = root.navigator || {}, v = n.doNotTrack || root.doNotTrack || n.msDoNotTrack;
    return v === '1' || v === 'yes';
  }
  function settingOn() {
    var s = ONA.store && ONA.store.state && ONA.store.state.settings;
    return !s || s.analytics !== false;
  }
  function status() {
    if (!measurementId()) return 'no-id';
    if (!served()) return 'file';
    if (gpc()) return 'gpc';
    if (dnt()) return 'dnt';
    if (!settingOn()) return 'off';
    if (failed) return 'failed';
    return 'on';
  }

  // Keep only allowlisted params whose values are small numbers, booleans or identifier tokens.
  function clean(name, params) {
    var spec = EVENTS[name], out = {};
    params = params && typeof params === 'object' ? params : {};
    Object.keys(spec).forEach(function (k) {
      var v = params[k], kind = spec[k];
      if (kind === 'int' && typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100000) out[k] = Math.round(v);
      else if (kind === 'bool' && typeof v === 'boolean') out[k] = v;
      else if (kind === 'id' && (typeof v === 'string' || typeof v === 'number') && ID_TOKEN.test(String(v))) out[k] = String(v);
    });
    return out;
  }

  function load(id) {
    var doc = root.document;
    if (!doc || !doc.createElement) return false;
    var dl = (root.dataLayer = root.dataLayer || []);
    gtag = function () { dl.push(arguments); };
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('set', 'ads_data_redaction', true);
    gtag('js', new Date());
    // The automatic page view is off (it would carry document.referrer and document.title). One explicit page_view
    // goes out instead, and every event inherits the same fixed page fields: origin + path only (no query string or
    // hash), a fixed title, and an empty referrer.
    var page = { page_location: pageLocation(), page_title: PAGE_TITLE, page_referrer: '' };
    gtag('config', id, {
      send_page_view: false,
      page_location: page.page_location,
      page_title: page.page_title,
      page_referrer: page.page_referrer,
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    gtag('event', 'page_view', page);
    var s = doc.createElement('script');
    s.async = true;
    s.src = GTAG_URL + encodeURIComponent(id);
    s.onerror = function () { failed = true; };      // blocked or offline: stop queueing events
    (doc.head || doc.documentElement).appendChild(s);
    loaded = true;
    return true;
  }

  function sync() {
    try {
      var want = status() === 'on';
      if (want && !loaded) { granted = load(measurementId()); return; }
      if (loaded && want !== granted) {
        gtag('consent', 'update', { analytics_storage: want ? 'granted' : 'denied' });
        granted = want;
      }
    } catch (e) { /* analytics is optional */ }
  }

  function track(name, params) {
    try {
      if (!EVENTS.hasOwnProperty(name) || !loaded || !granted || failed || status() !== 'on') return false;
      gtag('event', name, clean(name, params));
      return true;
    } catch (e) { return false; }
  }

  ONA.analytics = { track: track, sync: sync, status: status, EVENTS: EVENTS, _clean: clean };
})(typeof window !== 'undefined' ? window : this);
