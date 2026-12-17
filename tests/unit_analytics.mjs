#!/usr/bin/env node
// Unit tests for js/analytics.js (anonymous GA4 usage stats): no-op without an id, over file://, with Global
// Privacy Control or Do Not Track, or with the Settings switch off; Consent Mode; and event param shapes.
// Usage: node tests/unit_analytics.mjs   (no deps; runs the real browser scripts in a vm sandbox, no network)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { isGoogleUrl, googleHost, GOOGLE_BLOCK_PATTERNS } from './google_hosts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_ID = 'G-TEST12345';

// opts: { id, protocol, gpc, dnt, saved, mem, tz }   tz = the browser's IANA time zone (default: outside the EU/UK)
function boot(opts = {}) {
  const mem = opts.mem || new Map();
  if (opts.saved !== undefined) mem.set('bna.v2.progress', opts.saved);
  const scripts = [];
  const head = { appendChild: (n) => { scripts.push(n); return n; } };
  const sandbox = {
    console,
    localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
    location: { protocol: opts.protocol || 'https:', host: 'example.github.io', pathname: '/game/', search: '?player=someone', hash: '#map' },
    navigator: { globalPrivacyControl: opts.gpc, doNotTrack: opts.dnt },
    // the time zone the consent-region heuristic reads (never the machine's own)
    Intl: opts.intl || { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: opts.tz ?? 'America/Chicago' }) }) },
    // a referrer with another site's query string and a page title: neither may reach GA
    document: { head, referrer: 'https://other.example/search?q=private+words', title: 'Some other title', createElement: (tag) => ({ tagName: tag.toUpperCase() }) }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ['data/questions.js', 'data/journeys.js', 'js/util.js', 'js/store.js', 'js/analytics-config.js']) {
    vm.runInContext(readFileSync(join(root, f), 'utf8'), sandbox, { filename: f });
  }
  sandbox.GA_MEASUREMENT_ID = opts.id ?? '';     // tests never use the real id, whatever the config file holds
  vm.runInContext(readFileSync(join(root, 'js/analytics.js'), 'utf8'), sandbox, { filename: 'js/analytics.js' });
  const ONA = sandbox.ONA;
  ONA.store.init();
  ONA.analytics.sync();                         // what boot does (game.init → applySettings)
  const calls = () => (sandbox.dataLayer || []).map((a) => Array.from(a));
  const events = () => calls().filter((c) => c[0] === 'event' && c[1] !== 'page_view');
  const pageViews = () => calls().filter((c) => c[0] === 'event' && c[1] === 'page_view');
  return { ONA, A: ONA.analytics, store: ONA.store, sandbox, scripts, calls, events, pageViews, mem };
}
const plain = (o) => JSON.parse(JSON.stringify(o));


const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the config file is one GA_MEASUREMENT_ID assignment: empty or a G- id', () => {
  const src = readFileSync(join(root, 'js/analytics-config.js'), 'utf8');
  const lines = src.split('\n').filter((l) => /GA_MEASUREMENT_ID\s*=/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^var GA_MEASUREMENT_ID = '(G-[A-Z0-9]{4,20})?';$/);
});

test('the shipped id (if set) is accepted over https and stays off over file://', () => {
  const shipped = readFileSync(join(root, 'js/analytics-config.js'), 'utf8').match(/^var GA_MEASUREMENT_ID = '([^']*)';$/m)[1];
  if (!shipped) return;                          // a fork that blanked it: covered by the empty-id tests
  const on = boot({ id: shipped });
  assert.equal(on.A.status(), 'on');
  assert.equal(on.scripts.length, 1);
  assert.equal(on.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=' + shipped);
  assert.equal(on.pageViews().length, 1);
  const file = boot({ id: shipped, protocol: 'file:' });
  assert.equal(file.A.status(), 'file');
  assert.equal(file.scripts.length, 0);
  assert.equal(file.sandbox.dataLayer, undefined);
});

test('empty id: complete no-op (no script, no dataLayer, track returns false)', () => {
  const t = boot();
  assert.equal(t.A.status(), 'no-id');
  assert.equal(t.scripts.length, 0);
  assert.equal(t.sandbox.dataLayer, undefined);
  assert.equal(t.A.track('game_start'), false);
  assert.equal(t.A.track('world_start', { world_id: 1 }), false);
  t.A.sync();
  assert.equal(t.sandbox.dataLayer, undefined);
});

test('malformed ids are ignored like an empty one', () => {
  for (const id of ['UA-12345-1', 'G-', 'g-abc12345', 'G-ABC123"><script>', '  ']) {
    const t = boot({ id });
    assert.equal(t.A.status(), 'no-id', id);
    assert.equal(t.scripts.length, 0, id);
  }
});

test('file:// never loads analytics, even with an id', () => {
  const t = boot({ id: TEST_ID, protocol: 'file:' });
  assert.equal(t.A.status(), 'file');
  assert.equal(t.scripts.length, 0);
  assert.equal(t.A.track('game_start'), false);
});

test('Global Privacy Control: no-op', () => {
  const t = boot({ id: TEST_ID, gpc: true });
  assert.equal(t.A.status(), 'gpc');
  assert.equal(t.scripts.length, 0);
  assert.equal(t.sandbox.dataLayer, undefined);
  assert.equal(t.A.track('game_start'), false);
});

test('Do Not Track: no-op', () => {
  for (const dnt of ['1', 'yes']) {
    const t = boot({ id: TEST_ID, dnt });
    assert.equal(t.A.status(), 'dnt');
    assert.equal(t.scripts.length, 0);
    assert.equal(t.A.track('game_start'), false);
  }
  const off = boot({ id: TEST_ID, dnt: '0' });
  assert.equal(off.A.status(), 'on');
});

test('with an id over https: one async gtag script, ad consent denied, clean page_location', () => {
  const t = boot({ id: TEST_ID, protocol: 'https:' });
  assert.equal(t.A.status(), 'on');
  assert.equal(t.scripts.length, 1);
  assert.equal(t.scripts[0].async, true);
  assert.equal(t.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=' + TEST_ID);
  const c = t.calls();
  const defaults = c.filter((x) => x[0] === 'consent' && x[1] === 'default');
  assert.equal(defaults.length, 2, 'a region default, then the global default');
  const [region, consent] = defaults;
  assert.deepEqual(plain(region[2]), { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
    region: plain(t.A.CONSENT_REGIONS), wait_for_update: 500 });
  assert.deepEqual(plain(consent[2]), { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  assert.ok(c.indexOf(region) < c.indexOf(consent), 'region default comes before the global default');
  assert.ok(c.indexOf(consent) < c.findIndex((x) => x[0] === 'config'), 'consent default comes before config');
  assert.equal(c.filter((x) => x[0] === 'consent' && x[1] === 'update').length, 0, 'outside the consent region: no update at boot');
  const config = c.find((x) => x[0] === 'config');
  assert.equal(config[1], TEST_ID);
  assert.equal(config[2].page_location, 'https://example.github.io/game/', 'no query string or hash');
  assert.equal(config[2].allow_google_signals, false);
  assert.equal(config[2].allow_ad_personalization_signals, false);
  t.A.sync(); t.A.sync();
  assert.equal(t.scripts.length, 1, 'sync never loads twice');
});

test('http (local server) also works; events are queued with their params', () => {
  const t = boot({ id: TEST_ID, protocol: 'http:' });
  assert.equal(t.A.track('world_start', { world_id: 3 }), true);
  assert.equal(t.A.track('repair_run_start'), true);
  assert.deepEqual(plain(t.events()), [['event', 'world_start', { world_id: 3 }], ['event', 'repair_run_start', {}]]);
});

test('track_jump (galaxy map "Start Databricks track"): only the world id goes out', () => {
  const t = boot({ id: TEST_ID, protocol: 'http:' });
  assert.deepEqual(plain(t.A.EVENTS.track_jump), { world_id: 'int' });
  assert.equal(t.A.track('track_jump', { world_id: 4, track: 'databricks', name: 'Mars Colony' }), true);
  assert.deepEqual(plain(t.events()), [['event', 'track_jump', { world_id: 4 }]]);
  assert.deepEqual(plain(t.A._clean('track_jump', { world_id: 'Mars Colony' })), {});
  assert.deepEqual(plain(t.A._clean('track_jump', { world_id: -4 })), {});
});

test('track_jump is off like every other event: over file:// and with no id', () => {
  assert.equal(boot({ id: TEST_ID, protocol: 'file:' }).A.track('track_jump', { world_id: 4 }), false);
  assert.equal(boot({ protocol: 'http:' }).A.track('track_jump', { world_id: 4 }), false);
});

test('unknown events are dropped', () => {
  const t = boot({ id: TEST_ID });
  assert.equal(t.A.track('purchase', { value: 9 }), false);
  assert.equal(t.A.track('page_view'), false, 'track() cannot send another page_view');
  assert.equal(t.events().length, 0);
  assert.equal(t.pageViews().length, 1);
});

const PAGE = { page_location: 'https://example.github.io/game/', page_title: 'Brickonaut Networking Academy', page_referrer: '' };

test('page view: automatic one off, exactly one explicit page_view with clean page fields', () => {
  const t = boot({ id: TEST_ID });
  const config = t.calls().find((x) => x[0] === 'config');
  assert.equal(config[2].send_page_view, false, 'automatic page view is off');
  for (const k of Object.keys(PAGE)) assert.equal(config[2][k], PAGE[k], 'config ' + k);
  const pv = t.pageViews();
  assert.equal(pv.length, 1, 'exactly one page_view');
  assert.deepEqual(plain(pv[0][2]), PAGE);
  const c = t.calls();
  assert.ok(c.findIndex((x) => x[0] === 'config') < c.findIndex((x) => x[0] === 'event' && x[1] === 'page_view'), 'page_view after config');
  // referrer and real title never appear anywhere in the dataLayer
  const all = JSON.stringify(plain(t.calls()));
  assert.ok(!/other\.example|private|Some other title|player=someone|#map/.test(all), 'referrer, title, query or hash leaked: ' + all);
  // more syncs, toggles and events don't add page views
  t.A.sync(); t.A.track('game_start');
  t.store.setting('analytics', false); t.A.sync(); t.store.setting('analytics', true); t.A.sync();
  assert.equal(t.pageViews().length, 1, 'still one page_view');
});

test('page view: none at all when analytics is off for any reason', () => {
  const first = boot({ id: TEST_ID }); first.store.setting('analytics', false);
  for (const [why, t] of [['no-id', boot()], ['file', boot({ id: TEST_ID, protocol: 'file:' })], ['gpc', boot({ id: TEST_ID, gpc: true })],
    ['dnt', boot({ id: TEST_ID, dnt: '1' })], ['off', boot({ id: TEST_ID, mem: first.mem })]]) {
    assert.equal(t.A.status(), why);
    assert.equal(t.pageViews().length, 0, why);
    assert.equal(t.calls().length, 0, why);
  }
});

test('Google host classifier: parsed hostname, subdomains included', () => {
  for (const u of ['https://www.googletagmanager.com/gtag/js?id=G-X', 'https://region1.google-analytics.com/g/collect?v=2',
    'https://www.google-analytics.com/g/collect', 'https://analytics.google.com/g/collect', 'https://www.google.com/g/collect',
    'https://google.com/', 'https://stats.g.doubleclick.net/j/collect', 'https://ad.doubleclick.net/x', 'https://www.googleadservices.com/pagead/conversion',
    'https://pagead2.googlesyndication.com/x', 'https://www.gstatic.com/x.js', 'https://fonts.googleapis.com/css', 'https://www.google.co.uk/x',
    'https://www.google.de/x', 'https://WWW.GOOGLE.COM./g/collect']) {
    assert.ok(isGoogleUrl(u), 'should be Google: ' + u);
  }
  assert.equal(googleHost('https://region1.google-analytics.com/g/collect'), 'region1.google-analytics.com');
  for (const u of ['file:///x/index.html', 'http://127.0.0.1:9000/', 'https://kritisen.github.io/brickonaut-networking-academy/',
    'https://docs.databricks.com/aws/en/security/network/', 'https://notgoogle.com/', 'https://google.com.evil.example/',
    'https://example.com/?u=https://www.google-analytics.com/', 'data:text/plain,google.com', 'not a url']) {
    assert.ok(!isGoogleUrl(u), 'should not be Google: ' + u);
  }
  assert.ok(GOOGLE_BLOCK_PATTERNS.includes('*://*.google-analytics.com/*') && GOOGLE_BLOCK_PATTERNS.includes('*://*.google.com/*'));
});

test('toggle off: no further events and analytics_storage denied; back on: granted again', () => {
  const t = boot({ id: TEST_ID });
  t.A.track('game_start');
  t.store.setting('analytics', false); t.A.sync();
  assert.equal(t.A.status(), 'off');
  const upd = t.calls().filter((x) => x[0] === 'consent' && x[1] === 'update');
  assert.deepEqual(plain(upd), [['consent', 'update', { analytics_storage: 'denied' }]]);
  const n = t.calls().length;
  assert.equal(t.A.track('world_start', { world_id: 1 }), false);
  assert.equal(t.A.track('settings_change', { setting: 'analytics' }), false);
  assert.equal(t.calls().length, n, 'nothing pushed while off');
  t.A.sync();
  assert.equal(t.calls().length, n, 'no repeated consent updates');
  t.store.setting('analytics', true); t.A.sync();
  assert.deepEqual(plain(t.calls().at(-1)), ['consent', 'update', { analytics_storage: 'granted' }]);
  assert.equal(t.A.track('world_start', { world_id: 1 }), true);
  assert.equal(t.scripts.length, 1);
});

test('toggle off in a saved game: gtag is never loaded on the next visit', () => {
  const first = boot({ id: TEST_ID });
  first.store.setting('analytics', false);
  const t = boot({ id: TEST_ID, mem: first.mem });
  assert.equal(t.store.state.settings.analytics, false);
  assert.equal(t.A.status(), 'off');
  assert.equal(t.scripts.length, 0);
  assert.equal(t.sandbox.dataLayer, undefined);
});

test('saves from before analytics keep working and default the switch on', () => {
  const old = JSON.stringify({ version: 1, settings: { freeRoam: true, muted: true, motion: 'reduce' }, xp: 120, levels: {}, questions: {}, sessions: [] });
  const t = boot({ saved: old });
  assert.equal(t.store.state.settings.analytics, true);
  assert.equal(t.store.state.settings.muted, true);
  assert.equal(t.store.state.xp, 120);
  t.store.setting('analytics', 'nope');
  assert.equal(t.store.state.settings.analytics, true, 'non-boolean values are coerced to the default');
});

test('a blocked or failed gtag script stops events and never throws', () => {
  const t = boot({ id: TEST_ID });
  t.scripts[0].onerror();
  assert.equal(t.A.status(), 'failed');
  const n = t.calls().length;
  assert.equal(t.A.track('game_start'), false);
  assert.equal(t.calls().length, n);
});

test('track never throws, even if the dataLayer is broken', () => {
  const t = boot({ id: TEST_ID });
  t.sandbox.dataLayer.push = () => { throw new Error('blocked'); };
  assert.doesNotThrow(() => t.A.track('game_start'));
  assert.equal(t.A.track('game_start'), false);
  assert.doesNotThrow(() => { t.store.setting('analytics', false); t.A.sync(); });
});

test('param shapes: only listed params, ints / booleans / identifier tokens; free text is dropped', () => {
  const { A, ONA } = boot();
  const q = ONA.QUESTIONS[0];
  assert.deepEqual(plain(A._clean('question_answered', {
    world_id: q.level, question_type: q.type, topic: q.topic, correct: false,
    prompt: q.prompt, answer: '10.0.0.0/16', email: 'a@b.c'
  })), { world_id: q.level, question_type: q.type, topic: q.topic, correct: false });
  // free text in an allowed slot is dropped, not truncated
  assert.deepEqual(plain(A._clean('question_answered', { topic: q.prompt, question_type: 'my answer is 42', correct: 'yes', world_id: -1 })), {});
  assert.deepEqual(plain(A._clean('settings_change', { setting: 'x'.repeat(41) })), {});
  assert.deepEqual(plain(A._clean('world_complete', { world_id: 2, stars: 3, accuracy_pct: 91.6, name: 'Cadet' })), { world_id: 2, stars: 3, accuracy_pct: 92 });
  assert.deepEqual(plain(A._clean('world_start', { world_id: Infinity })), {});
  assert.deepEqual(plain(A._clean('game_start', { anything: 1 })), {});
});

test('param shapes: every event and param name is snake_case and small', () => {
  const { A } = boot();
  for (const [name, spec] of Object.entries(A.EVENTS)) {
    assert.match(name, /^[a-z][a-z0-9_]{0,39}$/, name);
    assert.ok(Object.keys(spec).length <= 4, name + ' has too many params');
    for (const [k, kind] of Object.entries(spec)) {
      assert.match(k, /^[a-z][a-z0-9_]{0,39}$/, name + '.' + k);
      assert.ok(['int', 'bool', 'id'].includes(kind), name + '.' + k + ' kind ' + kind);
    }
  }
});

test('param shapes: every real topic, question type, world and journey survives as a token', () => {
  const { A, ONA } = boot();
  for (const q of ONA.QUESTIONS) {
    const p = { world_id: q.level, question_type: q.type, topic: q.topic, correct: true };
    assert.deepEqual(plain(A._clean('question_answered', p)), p, q.id);
  }
  for (const j of ONA.JOURNEYS) {
    for (const source of ['library', 'feedback', 'hint']) {
      assert.deepEqual(plain(A._clean('journey_open', { journey_id: j.id, source })), { journey_id: j.id, source }, j.id);
    }
  }
});

test('call sites: every track() name is an allowlisted event, and every event has a call site', () => {
  const { A } = boot();
  const names = new Set();
  for (const f of ['js/game.js', 'js/journeys.js', 'js/main.js']) {
    for (const m of readFileSync(join(root, f), 'utf8').matchAll(/\btrack\('([^']+)'/g)) names.add(m[1]);
  }
  for (const n of names) assert.ok(Object.hasOwn(A.EVENTS, n), 'unknown event at a call site: ' + n);
  for (const n of Object.keys(A.EVENTS)) assert.ok(names.has(n), 'event without a call site: ' + n);
});

test('no request is ever made to Google without an id (all hosts, all statuses)', () => {
  for (const o of [{}, { protocol: 'http:' }, { protocol: 'file:' }, { gpc: true }, { dnt: '1' }]) {
    const t = boot(o);
    t.A.track('game_start');
    assert.equal(t.scripts.filter((s) => isGoogleUrl(s.src || '')).length, 0, JSON.stringify(o));
  }
});

// ---------------------------------------------------------------- EU/EEA/UK/CH consent prompt
const EU = 'Europe/Berlin';

test('region heuristic: EU/EEA/UK/CH time zones ask; clearly non-EU Europe/* and the rest of the world do not', () => {
  const { A } = boot();
  for (const tz of ['Europe/Berlin', 'Europe/London', 'Europe/Dublin', 'Europe/Paris', 'Europe/Zurich', 'Europe/Oslo', 'Europe/Vaduz',
    'Europe/Lisbon', 'Europe/Helsinki', 'Europe/Mariehamn', 'Europe/Ljubljana', 'Europe/Belgrade', 'Europe/Isle_of_Man', 'Europe/Nicosia',
    'Atlantic/Reykjavik', 'Atlantic/Canary', 'Atlantic/Madeira', 'Atlantic/Azores', 'Atlantic/Faroe', 'Arctic/Longyearbyen',
    'Africa/Ceuta', 'Atlantic/Jan_Mayen', 'Asia/Nicosia', 'Asia/Famagusta', 'Indian/Reunion', 'Indian/Mayotte', 'America/Martinique',
    'America/Guadeloupe', 'America/Cayenne', 'America/Marigot', 'GB', 'Eire', 'CET', 'WET']) {
    assert.equal(A._inConsentZone(tz), true, tz);
  }
  for (const tz of ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Minsk', 'Europe/Istanbul', 'Europe/Kyiv', 'Europe/Kiev', 'Europe/Chisinau',
    'America/Chicago', 'America/New_York', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney', 'Africa/Cairo', 'Africa/Casablanca', 'Atlantic/Bermuda',
    'UTC', 'Etc/UTC', 'Etc/GMT+1', '', null, undefined, 42, 'Europe', 'Europe/', 'europe/berlin']) {
    assert.equal(A._inConsentZone(tz), false, String(tz));
  }
  assert.equal(boot({ tz: EU }).A.consentRegion(), true);
  assert.equal(boot({ tz: 'America/Chicago' }).A.consentRegion(), false);
  // a broken Intl never throws and never asks
  const broken = boot({ id: TEST_ID, intl: { DateTimeFormat: () => { throw new Error('no Intl'); } } });
  assert.equal(broken.A.consentRegion(), false);
  assert.equal(broken.A.status(), 'on');
});

test('GA region default lists the EEA, UK and Switzerland', () => {
  const { A } = boot();
  const r = new Set(A.CONSENT_REGIONS);
  for (const c of ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
    'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH',
    'AX', 'GF', 'GP', 'MQ', 'RE', 'YT', 'MF']) assert.ok(r.has(c), c);
  for (const c of ['US', 'RU', 'TR', 'UA', 'IN', 'UK', 'EU']) assert.ok(!r.has(c), c);
  for (const c of A.CONSENT_REGIONS) assert.match(c, /^[A-Z]{2}$/);
});

test('consent region, unanswered: status ask, nothing loaded, no consent granted, no events', () => {
  const t = boot({ id: TEST_ID, tz: EU });
  assert.equal(t.A.status(), 'ask');
  assert.equal(t.A.wanted(), false, 'the Settings switch shows off until they say yes');
  assert.equal(t.scripts.length, 0);
  assert.equal(t.sandbox.dataLayer, undefined, 'no consent call, no page_view, nothing queued');
  for (const n of ['game_start', 'world_start', 'settings_change']) assert.equal(t.A.track(n, {}), false);
  t.A.sync(); t.A.sync();
  assert.equal(t.sandbox.dataLayer, undefined);
  assert.equal(t.store.state.settings.analyticsConsent, null, 'syncing never answers for the player');
});

test('consent region, Yes: consent update granted, then exactly one page_view, then events', () => {
  const t = boot({ id: TEST_ID, tz: EU });
  t.store.setting('analyticsConsent', 'granted'); t.A.sync();
  assert.equal(t.A.status(), 'on');
  assert.equal(t.scripts.length, 1);
  const c = t.calls();
  const iRegion = c.findIndex((x) => x[0] === 'consent' && x[1] === 'default' && x[2].region);
  const iGlobal = c.findIndex((x) => x[0] === 'consent' && x[1] === 'default' && !x[2].region);
  const iUpdate = c.findIndex((x) => x[0] === 'consent' && x[1] === 'update');
  const iConfig = c.findIndex((x) => x[0] === 'config');
  const iPv = c.findIndex((x) => x[0] === 'event' && x[1] === 'page_view');
  assert.ok(iRegion >= 0 && iRegion < iGlobal && iGlobal < iUpdate && iUpdate < iConfig && iConfig < iPv, JSON.stringify([iRegion, iGlobal, iUpdate, iConfig, iPv]));
  assert.deepEqual(plain(c[iUpdate]), ['consent', 'update', { analytics_storage: 'granted' }]);
  assert.equal(t.pageViews().length, 1);
  assert.equal(t.A.track('game_start'), true);
  assert.deepEqual(plain(t.events()), [['event', 'game_start', {}]]);
  t.A.sync();
  assert.equal(t.pageViews().length, 1, 'still one page_view');
  assert.equal(t.calls().filter((x) => x[0] === 'consent' && x[1] === 'update').length, 1);
});

test('consent region, No: nothing loaded or sent, now or on the next visit', () => {
  const t = boot({ id: TEST_ID, tz: EU });
  t.store.setting('analyticsConsent', 'denied'); t.A.sync();
  assert.equal(t.A.status(), 'off');
  assert.equal(t.A.track('game_start'), false);
  assert.equal(t.scripts.length, 0);
  assert.equal(t.sandbox.dataLayer, undefined);
  const again = boot({ id: TEST_ID, tz: EU, mem: t.mem });
  assert.equal(again.A.status(), 'off', 'answered: not asked again');
  assert.equal(again.sandbox.dataLayer, undefined);
});

test('consent region, Yes saved: the next visit loads straight away, with the consent update', () => {
  const first = boot({ id: TEST_ID, tz: EU });
  first.store.setting('analyticsConsent', 'granted');
  const t = boot({ id: TEST_ID, tz: EU, mem: first.mem });
  assert.equal(t.A.status(), 'on');
  assert.equal(t.pageViews().length, 1);
  assert.deepEqual(plain(t.calls().filter((x) => x[0] === 'consent' && x[1] === 'update')), [['consent', 'update', { analytics_storage: 'granted' }]]);
});

test('consent region: the Settings switch and the prompt answer are the same value', () => {
  const t = boot({ id: TEST_ID, tz: EU });
  t.store.setting('analytics', true); t.A.sync();             // switching it on in Settings answers yes
  assert.equal(t.store.state.settings.analyticsConsent, 'granted');
  assert.equal(t.A.wanted(), true); assert.equal(t.A.status(), 'on'); assert.equal(t.pageViews().length, 1);
  t.store.setting('analytics', false); t.A.sync();            // and off answers no: storage denied, events stop
  assert.equal(t.store.state.settings.analyticsConsent, 'denied');
  assert.equal(t.A.status(), 'off'); assert.equal(t.A.wanted(), false);
  assert.deepEqual(plain(t.calls().at(-1)), ['consent', 'update', { analytics_storage: 'denied' }]);
  assert.equal(t.A.track('game_start'), false);
  t.store.setting('analyticsConsent', 'granted'); t.A.sync(); // the prompt's Yes flips the switch back on
  assert.equal(t.store.state.settings.analytics, true);
  assert.deepEqual(plain(t.calls().at(-1)), ['consent', 'update', { analytics_storage: 'granted' }]);
  assert.equal(t.pageViews().length, 1);
});

test('outside the consent region: unchanged (on by default, never asks, the switch still turns it off)', () => {
  const t = boot({ id: TEST_ID, tz: 'America/Chicago' });
  assert.equal(t.store.state.settings.analyticsConsent, null);
  assert.equal(t.A.status(), 'on'); assert.equal(t.A.wanted(), true);
  assert.equal(t.pageViews().length, 1);
  assert.equal(t.A.track('game_start'), true);
  t.store.setting('analytics', false); t.A.sync();
  assert.equal(t.A.status(), 'off'); assert.equal(t.A.wanted(), false);
  assert.equal(t.store.state.settings.analyticsConsent, 'denied');
});

test('never asks when analytics is inactive anyway: no id, file://, GPC, DNT', () => {
  for (const [why, o] of [['no-id', {}], ['file', { id: TEST_ID, protocol: 'file:' }], ['gpc', { id: TEST_ID, gpc: true }], ['dnt', { id: TEST_ID, dnt: '1' }]]) {
    const t = boot({ ...o, tz: EU });
    assert.equal(t.A.status(), why);
    assert.equal(t.sandbox.dataLayer, undefined, why);
  }
});

test('consent region, old save with the switch off: treated as No (not asked)', () => {
  const old = JSON.stringify({ version: 1, settings: { analytics: false }, xp: 0, levels: {}, questions: {}, sessions: [] });
  const t = boot({ id: TEST_ID, tz: EU, saved: old });
  assert.equal(t.A.status(), 'off');
  const on = JSON.stringify({ version: 1, settings: { analytics: true }, xp: 0, levels: {}, questions: {}, sessions: [] });
  assert.equal(boot({ id: TEST_ID, tz: EU, saved: on }).A.status(), 'ask', 'switch still on (the old default): asked once');
});

test('game wiring: the prompt card exists with Yes / No / Details and is hidden by default', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const card = html.match(/<aside id="consent"[\s\S]*?<\/aside>/);
  assert.ok(card, 'consent card in index.html');
  assert.match(card[0], /\shidden>/);
  assert.match(card[0], /Share anonymous usage stats\?/);
  assert.match(card[0], /No personal data from the game is sent\./);
  assert.match(card[0], /id="consent-yes"[^>]*>Yes</);
  assert.match(card[0], /id="consent-no"[^>]*>No</);
  // the details link is the site's own privacy page (privacy.html), which covers usage stats and accounts
  assert.match(card[0], /href="privacy\.html"/);
  assert.ok(html.indexOf('id="consent"') > html.indexOf('</main>'), 'outside #app (never inert with the screens)');
  const game = readFileSync(join(root, 'js/game.js'), 'utf8');
  assert.match(game, /store\.setting\('analyticsConsent', yes \? 'granted' : 'denied'\)/);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String(e.message).split('\n').slice(0, 8).join('\n       ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} analytics unit tests passed`);
process.exit(failed ? 1 : 0);
