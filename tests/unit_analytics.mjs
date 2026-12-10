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

// opts: { id, protocol, gpc, dnt, saved, mem }
function boot(opts = {}) {
  const mem = opts.mem || new Map();
  if (opts.saved !== undefined) mem.set('ona.progress.v1', opts.saved);
  const scripts = [];
  const head = { appendChild: (n) => { scripts.push(n); return n; } };
  const sandbox = {
    console,
    localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
    location: { protocol: opts.protocol || 'https:', host: 'example.github.io', pathname: '/game/', search: '?player=someone', hash: '#map' },
    navigator: { globalPrivacyControl: opts.gpc, doNotTrack: opts.dnt },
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
  const consent = c.find((x) => x[0] === 'consent' && x[1] === 'default');
  assert.deepEqual(plain(consent[2]), { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  assert.ok(c.indexOf(consent) < c.findIndex((x) => x[0] === 'config'), 'consent default comes before config');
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

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String(e.message).split('\n').slice(0, 8).join('\n       ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} analytics unit tests passed`);
process.exit(failed ? 1 : 0);
