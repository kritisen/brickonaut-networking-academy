/* Usage analytics (Google Analytics 4), optional and fail-safe. No personal data from the game is sent.
 *
 *   ONA.analytics.track(name, params)   send one allowlisted event (no-op unless analytics is active)
 *   ONA.analytics.sync()                re-read the id, the privacy signals and the Settings switch
 *   ONA.analytics.status()              'on' | 'no-id' | 'file' | 'gpc' | 'dnt' | 'ask' | 'off' | 'failed'
 *   ONA.analytics.wanted()              the player's choice as the Settings switch shows it (true = share)
 *   ONA.analytics.consentRegion()       true if the browser's time zone is in the EU/EEA, UK or Switzerland
 *
 * Runs only when all of these hold: js/analytics-config.js sets GA_MEASUREMENT_ID, the page is served over
 * http(s), the browser sends neither Global Privacy Control nor Do Not Track, and the player allows it.
 * Otherwise nothing is loaded and nothing is sent. gtag.js loads async, after boot; if it is blocked or fails,
 * the game carries on. Every call is wrapped so analytics can never throw into the game.
 *
 * Who decides: outside the consent region, Settings → Share anonymous usage stats (on by default). Inside it
 * (decided from the time zone, see consentRegion: no network lookup), the player is asked first; status() is 'ask'
 * until they answer (js/game.js shows the prompt), and nothing at all is loaded or sent until they say yes. The
 * answer is saved as settings.analyticsConsent ('granted' | 'denied' | null = not asked yet), which the Settings
 * switch also writes. GA's own region-specific consent default (CONSENT_REGIONS, by Google's IP lookup) applies
 * on top: it denies analytics storage there unless the player said yes in the game.
 *
 * Privacy: only the events in EVENTS are sent, each with only its listed params. Values must be small integers,
 * booleans or short identifier tokens (e.g. a topic tag like 'dbx-pl-aws'); anything else (free text, question
 * text, typed answers) is dropped. The one page_view is sent explicitly (send_page_view: false) with a clean
 * page_location, a fixed page_title and an empty page_referrer. Turn GA4 Enhanced Measurement OFF on the web
 * stream, or GA adds events of its own (scrolls, outbound clicks, site search, ...). Consent Mode: ad_storage /
 * ad_user_data / ad_personalization are always denied; analytics_storage is granted only while the player allows
 * it (and, by GA's region default, denied for EU/EEA/UK/CH IP addresses unless they said yes in the game).
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});

  // event name → { param: kind }. kind: 'int' (0..100000), 'bool', 'id' (identifier token, ≤40 chars)
  var EVENTS = {
    game_start: {},
    world_start: { world_id: 'int' },
    track_jump: { world_id: 'int' },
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

  // GA Consent Mode region default (ISO 3166-1 codes, matched by Google against the visitor's IP): EU member states,
  // the EU regions that have their own codes (the outermost regions, Åland), the rest of the EEA (IS, LI, NO), the UK and Switzerland.
  var CONSENT_REGIONS = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT',
    'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'GF', 'GP', 'MQ', 'RE', 'YT', 'MF', 'AX', 'IS', 'LI', 'NO', 'GB', 'CH'];

  // The in-game prompt is decided from the browser's IANA time zone alone (no network geolocation): every Europe/*
  // zone, except those that are only used by countries clearly outside the EU/EEA/UK/CH (Russia, Belarus, Turkey,
  // Ukraine, Moldova), plus EU/EEA zones outside Europe/* (Atlantic islands, Svalbard, Cyprus, the outermost regions)
  // and old aliases browsers may still report. Balkan zones stay in (Europe/Belgrade, ...): some EU zones are aliases
  // of them, so they err on the side of asking. A heuristic: a VPN or a travelling laptop can be wrong either way;
  // GA's IP-based region default (CONSENT_REGIONS) is the second layer.
  var NON_EU_EUROPE = /^Europe\/(Moscow|Kaliningrad|Samara|Volgograd|Saratov|Ulyanovsk|Astrakhan|Kirov|Minsk|Istanbul|Kiev|Kyiv|Simferopol|Uzhgorod|Zaporozhye|Chisinau|Tiraspol)$/;
  // Outside Europe/*: Iceland, Spain (Canaries; Ceuta & Melilla = Africa/Ceuta), Portugal (Madeira, Azores), the Faroes,
  // Norway (Jan Mayen, Svalbard), Cyprus, France's outermost regions (Réunion, Mayotte, Guadeloupe, Martinique,
  // French Guiana, Saint-Martin), old country aliases, and the legacy European rule zones (CET, MET, WET, EET).
  var EU_ZONES_OUTSIDE_EUROPE = ['Atlantic/Reykjavik', 'Atlantic/Canary', 'Africa/Ceuta', 'Atlantic/Madeira', 'Atlantic/Azores', 'Atlantic/Faroe',
    'Atlantic/Faeroe', 'Atlantic/Jan_Mayen', 'Arctic/Longyearbyen', 'Asia/Nicosia', 'Asia/Famagusta', 'Indian/Reunion', 'Indian/Mayotte',
    'America/Guadeloupe', 'America/Martinique', 'America/Cayenne', 'America/Marigot',
    'GB', 'GB-Eire', 'Eire', 'Iceland', 'Portugal', 'Poland', 'CET', 'MET', 'WET', 'EET'];
  function inConsentZone(tz) {
    if (typeof tz !== 'string' || !tz) return false;
    if (/^Europe\/[A-Za-z_]+(\/[A-Za-z_]+)?$/.test(tz)) return !NON_EU_EUROPE.test(tz);
    return EU_ZONES_OUTSIDE_EUROPE.indexOf(tz) >= 0;
  }
  function timeZone() {
    try { return root.Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }
  var regionCache = null;
  function consentRegion() { if (regionCache === null) regionCache = inConsentZone(timeZone()); return regionCache; }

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
  function settings() { return (ONA.store && ONA.store.state && ONA.store.state.settings) || {}; }
  function answer() { var c = settings().analyticsConsent; return c === 'granted' || c === 'denied' ? c : null; }
  // The player's choice. Consent region: only an explicit yes. Elsewhere: the switch (on unless turned off).
  function wanted() { return consentRegion() ? answer() === 'granted' : settings().analytics !== false; }
  function status() {
    if (!measurementId()) return 'no-id';
    if (!served()) return 'file';
    if (gpc()) return 'gpc';
    if (dnt()) return 'dnt';
    if (consentRegion() && answer() === null) return 'ask';
    if (!wanted()) return 'off';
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
    // Region-specific default first (GA applies it to EU/EEA/UK/CH IP addresses), then the global default.
    gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
      region: CONSENT_REGIONS.slice(), wait_for_update: 500 });
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    // In the consent region this only runs after the player said yes: record that, so it overrides the region default.
    if (consentRegion()) gtag('consent', 'update', { analytics_storage: 'granted' });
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

  ONA.analytics = { track: track, sync: sync, status: status, wanted: wanted, consentRegion: consentRegion, EVENTS: EVENTS,
    CONSENT_REGIONS: CONSENT_REGIONS, _clean: clean, _inConsentZone: inConsentZone };
})(typeof window !== 'undefined' ? window : this);
