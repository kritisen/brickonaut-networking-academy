#!/usr/bin/env node
// Unit tests for v2 accounts: pseudonyms + public names (js/identity.js), the cloud-save merge (js/store.js merge),
// the one-time v1 save import, the backend adapter contract (js/backend/mock.js; js/backend/neon.js request shapes
// against a fake fetch, no network), account sync (js/account.js), blank config = guest-only game, and leaderboard
// rendering (js/leaderboard.js).
// Usage: node tests/unit_account.mjs   (no deps; runs the real browser scripts in vm sandboxes)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { isNeonUrl, neonHost, NEON_BLOCK_PATTERNS } from './neon_hosts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const plain = (o) => JSON.parse(JSON.stringify(o));
const CORE = ['data/questions.js', 'data/journeys.js', 'js/util.js', 'js/store.js', 'js/brand.js', 'js/ship.js'];
const ACCOUNT = ['js/identity.js', 'js/backend/backend.js', 'js/backend/mock.js', 'js/backend/neon.js', 'js/account.js', 'js/leaderboard.js'];

// A localStorage over a Map. `shared` (optional) holds the mock backend's keys, so two "devices" (two sandboxes
// with their own storage) can talk to one fake database, like two browsers talking to one Neon project.
function storage(mem = new Map(), shared = null) {
  const pick = (k) => (shared && /^bna\.v2\.mock\.db$/.test(k) ? shared : mem);
  const log = [];
  return {
    mem, log,
    getItem: (k) => (pick(k).has(k) ? pick(k).get(k) : null),
    setItem: (k, v) => { log.push(['set', k]); pick(k).set(k, String(v)); },
    removeItem: (k) => { log.push(['remove', k]); pick(k).delete(k); },
    key: (i) => [...mem.keys()][i] ?? null,
    get length() { return mem.size; }
  };
}

function boot({ ls = storage(), files = CORE.concat(ACCOUNT), config = { neonAuthUrl: '', dataApiUrl: '', providers: ['google', 'github'] }, search = '', fetch = null, init = true } = {}) {
  const listeners = [];
  const fetches = [];
  const sandbox = {
    console, localStorage: ls, setTimeout, clearTimeout, Promise, JSON, Date, Math, URL,
    location: { protocol: 'https:', host: 'kritisen.github.io', origin: 'https://kritisen.github.io', pathname: '/brickonaut-networking-academy/', search, hash: '', assign() {} },
    history: { replaceState() {} },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    fetch: (url, opts) => { fetches.push({ url, opts }); if (fetch) return fetch(url, opts); return Promise.reject(new Error('no network in tests')); },
    addEventListener: (t) => listeners.push(t),
    document: { addEventListener: (t) => listeners.push('document:' + t), visibilityState: 'visible', getElementById: () => null }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  sandbox.BACKEND_CONFIG = config;
  vm.createContext(sandbox);
  for (const f of files) vm.runInContext(readFileSync(join(root, f), 'utf8'), sandbox, { filename: f });
  if (config) sandbox.BACKEND_CONFIG = config;
  const ONA = sandbox.ONA;
  let clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  ONA.store.now = () => clock;
  if (init) ONA.store.init();
  return { ONA, sandbox, ls, listeners, fetches, tick: (ms) => { clock += ms; } };
}
// answer a few questions (progress the way the game records it)
function play(ONA, ids, score = 1) {
  ids.forEach((id) => ONA.store.recordAnswer(ONA.util.qById(id), score, 1500));
  ONA.store.state.xp += 100 * ids.length;
  ONA.store.save();
}
const someIds = (ONA, n, from = 0) => ONA.QUESTIONS.slice(from, from + n).map((q) => q.id);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ------------------------------------------------------------------ identity
test('pseudonym: both shapes, <= 32 chars, from the word lists only, re-rolls differ', () => {
  const { ONA } = boot();
  const I = ONA.identity;
  const re = new RegExp('^(' + I.RANKS.join('|') + ') ((' + I.FIRST.join('|') + ') (' + I.LAST.join('|') + ')|(' + I.LAST.join('|') + ')-([1-9]\\d?))$');
  const seen = new Set();
  for (let i = 0; i < 400; i++) { const p = I.pseudonym(); assert.match(p, re); assert.ok(p.length <= I.MAX_LEN, p); seen.add(p); }
  assert.ok(seen.size > 300, 'random, not deterministic: ' + seen.size + ' distinct of 400');
  assert.equal(I.pseudonym(() => 0), 'Cadet Nova Vega');         // rng 0 → first rank, < 0.6 → 'Rank First Last'
  assert.equal(I.pseudonym(() => 0.7), 'Admiral Galaxy-70');     // 0.7 ≥ 0.6 → 'Rank Last-N'
});

test('pseudonym word lists: every possible combination passes the length cap and the word filter', () => {
  const { ONA } = boot();
  const I = ONA.identity;
  let n = 0;
  for (const r of I.RANKS) {
    for (const f of I.FIRST) for (const l of I.LAST) { if (f === l) continue; const s = r + ' ' + f + ' ' + l; n++; assert.ok(I.safe(s), 'filtered: ' + s); assert.ok(s.length <= 32, 'too long: ' + s); }
    for (const l of I.LAST) for (let d = 1; d <= 99; d++) { const s = r + ' ' + l + '-' + d; n++; assert.ok(I.safe(s), 'filtered: ' + s); assert.ok(s.length <= 32); }
  }
  assert.ok(n > 10000, n + ' combinations checked');
  for (const bad of ['Captain Shit', 'Ensign F u c k', 'Major Nazi-1', 'kill-er']) assert.equal(I.safe(bad), false, bad);
  assert.equal(I.safe('Titan'), true); assert.equal(I.safe('tit'), false);
});

test('public name: pseudonym by default; real name only when chosen and present; never an email', () => {
  const { ONA } = boot();
  const I = ONA.identity;
  assert.equal(I.publicName({ pseudonym: 'Captain Nova Vega' }, 'Ada Lovelace'), 'Captain Nova Vega');
  assert.equal(I.publicName({ pseudonym: 'Captain Nova Vega', nameMode: 'real' }, 'Ada Lovelace'), 'Ada Lovelace');
  assert.equal(I.publicName({ pseudonym: 'Captain Nova Vega', nameMode: 'real' }, ''), 'Captain Nova Vega');
  assert.equal(I.publicName({ pseudonym: 'Captain Nova Vega', nameMode: 'real' }, 'ada@example.com'), 'Captain Nova Vega', 'an email-like name is never shown');
  const ch = (c) => String.fromCharCode(c);   // NUL, right-to-left override, zero-width space
  assert.equal(I.cleanName('  Ada' + ch(0) + ' ' + ch(0x202e) + 'Love' + ch(0x200b) + 'lace  '), 'Ada Lovelace');
  assert.equal(I.cleanName('x'.repeat(50)).length, 32);
});

// ------------------------------------------------------------------ merge
// saveWith(ONA, fn, 'A') = a ledgered save whose progress device A earned; without a device = a pre-ledger save.
function saveWith(ONA, fn, device) { const s = ONA.store._fresh(); s.created = 1000; fn(s); return device ? ONA.store.attribute(s, device) : s; }
const legacy = (ONA, fn) => saveWith(ONA, fn);
test('merge: two independent devices ADD their counters; best-of fields keep the max; commutative + idempotent', () => {
  const { ONA } = boot();
  const S = ONA.store;
  const a = saveWith(ONA, (s) => {
    s.xp = 500; s.bestStreak = 4; s.created = 2000; s.settings.musicVol = 0.1;
    s.levels[1] = { bestStars: 3, bestScore: 900, bestAccuracy: 0.9, plays: 2 }; s.levels[2] = { bestStars: 1, bestScore: 100, bestAccuracy: 0.5, plays: 1 };
    s.questions.q1 = { seen: 3, correct: 2, wrong: 1, earned: 2, possible: 3, totalMs: 9000, last: 50, box: 2, due: 70 };
    s.journeys.dns = { done: 1, firstTs: 40, lastTs: 40, firstTry: false, hints: 0 };
    s.sessions = [{ id: 'a1', ts: 10, xp: 100 }, { id: 'a2', ts: 30, xp: 400 }]; s.ship = { tier: 1, repairs: 2 };
  }, 'A');
  const b = saveWith(ONA, (s) => {
    s.xp = 300; s.bestStreak = 9; s.created = 1500; s.settings.musicVol = 0.9;
    s.levels[1] = { bestStars: 2, bestScore: 1200, bestAccuracy: 0.95, plays: 5 }; s.levels[3] = { bestStars: 2, bestScore: 300, bestAccuracy: 0.8, plays: 1 };
    s.questions.q1 = { seen: 5, correct: 1, wrong: 4, earned: 1, possible: 5, totalMs: 4000, last: 80, box: 1, due: 80 };
    s.questions.q2 = { seen: 1, correct: 1, wrong: 0, earned: 1, possible: 1, totalMs: 1000, last: 20, box: 0, due: 0 };
    s.journeys.dns = { done: 2, firstTs: 60, lastTs: 90, firstTry: true, hints: 3 };
    s.sessions = [{ id: 'a1', ts: 10, xp: 100 }, { id: 'b1', ts: 20, xp: 50 }]; s.ship = { tier: 2, repairs: 1 };
  }, 'B');
  const ab = S.merge(a, b), ba = S.merge(b, a);
  assert.ok(S.sameProgress(ab, ba), 'commutative apart from settings / device');
  assert.equal(ab.settings.musicVol, 0.1, 'local settings win'); assert.equal(ba.settings.musicVol, 0.9);
  assert.ok(S.sameProgress(S.merge(ab, ab), ab), 'idempotent');
  assert.ok(S.sameProgress(S.merge(ab, a), ab) && S.sameProgress(S.merge(ab, b), ab), 'merging an input again adds nothing');
  assert.ok(S.sameProgress(S.merge(a, a), S.attribute(S.normalize(a), 'A')), 'merge(a, a) = a');
  assert.deepEqual([ab.xp, ab.bestStreak, ab.created], [800, 9, 1500], 'xp added, streak max, created min');
  assert.deepEqual(plain(ab.levels[1]), { bestStars: 3, bestScore: 1200, bestAccuracy: 0.95, plays: 7 }, 'bests max, plays added');
  assert.ok(ab.levels[2] && ab.levels[3], 'levels from both sides');
  assert.deepEqual(plain(ab.questions.q1), { seen: 8, correct: 3, wrong: 5, earned: 3, possible: 8, totalMs: 13000, last: 80, box: 1, due: 80 }, 'counters added, Leitner from the newer attempt');
  assert.ok(ab.questions.q2);
  assert.deepEqual(plain(ab.journeys.dns), { done: 3, firstTs: 40, lastTs: 90, firstTry: true, hints: 3 });
  assert.deepEqual(plain(ab.sessions.map((s) => s.id)), ['a1', 'b1', 'a2'], 'sessions: union by (id, ts), in time order');
  assert.deepEqual(plain(ab.ship), { tier: 2, repairs: 3 });
  // monotone: nothing in the merge is below either input
  for (const src of [a, b]) {
    assert.ok(ab.xp >= src.xp && ab.bestStreak >= src.bestStreak);
    for (const id of Object.keys(src.questions)) for (const k of ['seen', 'correct', 'wrong', 'earned', 'possible', 'totalMs', 'last']) assert.ok(ab.questions[id][k] >= src.questions[id][k], id + '.' + k);
    for (const id of Object.keys(src.levels)) for (const k of ['bestStars', 'bestScore', 'bestAccuracy', 'plays']) assert.ok(ab.levels[id][k] >= src.levels[id][k]);
  }
  assert.equal(a.xp, 500, 'inputs untouched'); assert.equal(b.questions.q1.box, 1);
});

test('merge: random saves keep the properties (200 rounds), sessions capped at MAX_SESSIONS', () => {
  const { ONA } = boot();
  const S = ONA.store, ids = someIds(ONA, 12);
  let seed = 7; const r = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const rand = (device) => saveWith(ONA, (s) => {
    s.xp = r(5000); s.bestStreak = r(30); s.created = 1 + r(100);
    ids.forEach((id) => { if (r(2)) s.questions[id] = { seen: r(9), correct: r(5), wrong: r(5), earned: r(5) / 3, possible: r(9), totalMs: r(9e4), last: r(1000), box: r(6), due: r(1000) }; });
    [1, 2, 3, 4, 5, 6].forEach((l) => { if (r(2)) s.levels[l] = { bestStars: r(4), bestScore: r(3000), bestAccuracy: r(100) / 100, plays: r(9) }; });
    s.sessions = Array.from({ length: r(150) }, (_, i) => ({ id: 's' + r(400), ts: i * 10 + r(5), xp: r(500) }));
  }, device);
  for (let i = 0; i < 200; i++) {
    const a = rand('A'), b = rand('B'), m = S.merge(a, b);
    assert.ok(S.sameProgress(m, S.merge(b, a)), 'commutative');
    assert.ok(S.sameProgress(S.merge(m, a), m) && S.sameProgress(S.merge(m, b), m), 'absorbs its own inputs (no double counting)');
    assert.ok(S.sameProgress(S.merge(S.merge(m, a), b), m), 'repeated merges are stable');
    assert.ok(m.sessions.length <= S.MAX_SESSIONS);
    assert.equal(m.xp, a.xp + b.xp, 'xp of two devices adds up');
    for (const id of ids) {
      const want = (a.questions[id] ? a.questions[id].seen : 0) + (b.questions[id] ? b.questions[id].seen : 0);
      assert.equal(m.questions[id] ? m.questions[id].seen : 0, want, id + '.seen adds up');
    }
  }
});

// The reviewer's case: 100 XP shared, A earns 50 and B earns 60 → 210 on both, however often they sync.
test('merge: shared baseline, both devices earn XP / answers / plays / journeys / repairs: both contributions survive, idempotent', () => {
  const { ONA } = boot();
  const S = ONA.store, q = someIds(ONA, 2);
  const base = S.attribute(saveWith(ONA, (s) => {
    s.xp = 100; s.levels[1] = { bestStars: 1, bestScore: 100, bestAccuracy: 0.5, plays: 1 };
    s.questions[q[0]] = { seen: 2, correct: 1, wrong: 1, earned: 1, possible: 2, totalMs: 4000, last: 10, box: 1, due: 10 };
    s.journeys.dns = { done: 1, firstTs: 5, lastTs: 5, firstTry: false, hints: 1 }; s.ship.repairs = 1;
  }), 'A');                                                // device A played the baseline and synced it
  const A = JSON.parse(JSON.stringify(base)), B = JSON.parse(JSON.stringify(base));   // B adopted the cloud copy
  B.device = 'B';
  // A: +50 XP, q0 answered twice more (1 right), level 1 replayed, dns done again
  A.xp += 50; Object.assign(A.questions[q[0]], { seen: 4, correct: 2, wrong: 2, earned: 2, possible: 4, totalMs: 7000, last: 20, box: 2, due: 50 });
  A.levels[1].plays = 2; A.journeys.dns.done = 2; A.journeys.dns.lastTs = 20;
  // B: +60 XP, q0 once more (wrong), q1 new, level 1 replayed with 3 stars, dns done again with a hint, a repair
  B.xp += 60; Object.assign(B.questions[q[0]], { seen: 3, correct: 1, wrong: 2, earned: 1, possible: 3, totalMs: 6000, last: 30, box: 1, due: 30 });
  B.questions[q[1]] = { seen: 1, correct: 1, wrong: 0, earned: 1, possible: 1, totalMs: 900, last: 31, box: 0, due: 0 };
  B.levels[1] = { bestStars: 3, bestScore: 900, bestAccuracy: 1, plays: 2 }; B.journeys.dns.done = 2; B.journeys.dns.hints = 2; B.ship.repairs = 2;
  const syncA = S.merge(A, B), syncB = S.merge(B, A);
  for (const m of [syncA, syncB]) {
    assert.equal(m.xp, 210, '100 + 50 + 60');
    assert.deepEqual(plain(m.questions[q[0]]), { seen: 5, correct: 2, wrong: 3, earned: 2, possible: 5, totalMs: 9000, last: 30, box: 1, due: 30 }, 'answers: 2 + 2 + 1');
    assert.equal(m.questions[q[1]].seen, 1);
    assert.deepEqual([m.levels[1].plays, m.levels[1].bestStars, m.levels[1].bestScore], [3, 3, 900], 'plays 1 + 1 + 1, bests max');
    assert.deepEqual([m.journeys.dns.done, m.journeys.dns.hints], [3, 2], 'journey runs 1 + 1 + 1, hints 1 + 0 + 1');
    assert.equal(m.ship.repairs, 2, 'repairs 1 + 0 + 1');
  }
  assert.ok(S.sameProgress(syncA, syncB), 'both devices end up with the same progress');
  // the same saves syncing again and again (both directions, through the cloud copy) never double count
  let cloud = syncA, a2 = syncA, b2 = syncB;
  for (let i = 0; i < 5; i++) { a2 = S.merge(a2, cloud); cloud = S.merge(cloud, a2); b2 = S.merge(b2, cloud); cloud = S.merge(cloud, b2); }
  for (const m of [a2, b2, cloud]) { assert.equal(m.xp, 210); assert.equal(m.questions[q[0]].seen, 5); assert.equal(m.levels[1].plays, 3); assert.equal(m.journeys.dns.done, 3); }
  // and new play after the merge keeps adding on top: A answers once more and earns 10
  a2 = JSON.parse(JSON.stringify(a2)); a2.device = 'A'; a2.xp += 10; a2.questions[q[0]].seen += 1;
  const after = S.merge(b2, a2);
  assert.equal(after.xp, 220); assert.equal(after.questions[q[0]].seen, 6);
});

// ---- pre-ledger saves: reconciled ONCE as a shared baseline (old max / union), never added up
const progressOf = (s) => ({ xp: s.xp, seen: Object.fromEntries(Object.keys(s.questions).sort().map((k) => [k, s.questions[k].seen])),
  plays: Object.fromEntries(Object.keys(s.levels).sort().map((k) => [k, s.levels[k].plays])), done: Object.fromEntries(Object.keys(s.journeys).sort().map((k) => [k, s.journeys[k].done])), repairs: s.ship.repairs });
const legacyBase = (ONA, q) => legacy(ONA, (s) => {
  s.xp = 100; s.levels[1] = { bestStars: 1, bestScore: 100, bestAccuracy: 0.5, plays: 2 }; s.ship.repairs = 1;
  s.questions[q] = { seen: 3, correct: 2, wrong: 1, earned: 2, possible: 3, totalMs: 6000, last: 10, box: 1, due: 10 };
  s.journeys.dns = { done: 1, firstTs: 5, lastTs: 5, firstTry: true, hints: 0 };
});
test('legacy (1): identical ledgerless local + cloud copies are unchanged by the migration (no 100 + 100 = 200)', () => {
  const { ONA } = boot();
  const S = ONA.store, q = someIds(ONA, 1)[0];
  const local = legacyBase(ONA, q), cloud = JSON.parse(JSON.stringify(local));
  local.device = 'A';                                    // even if the local copy names this device, it isn't credited
  const m = S.merge(local, cloud);
  assert.deepEqual(plain(progressOf(m)), plain(progressOf(local)), 'same totals as before the migration');
  assert.deepEqual(plain(Object.keys(m.dev)), ['baseline'], 'one shared baseline entry, no device credited');
  assert.equal(S.merge(cloud, local).xp, 100, 'either direction');
});

test('legacy (2): ledgerless copies that diverged from a shared baseline don\'t double-count it (old max / union)', () => {
  const { ONA } = boot();
  const S = ONA.store, [q, q2] = someIds(ONA, 2);
  const a = legacyBase(ONA, q), b = JSON.parse(JSON.stringify(a));
  a.xp = 150; a.questions[q].seen = 5; a.levels[1].plays = 3;                       // 100 → 150 on one copy
  b.xp = 160; b.questions[q].seen = 4; b.journeys.dns.done = 2;                     // 100 → 160 on the other
  b.questions[q2] = { seen: 1, correct: 1, wrong: 0, earned: 1, possible: 1, totalMs: 500, last: 20, box: 0, due: 0 };
  const m = S.merge(a, b);
  assert.deepEqual(plain(progressOf(m)), { xp: 160, seen: plain(Object.fromEntries([[q, 5], [q2, 1]].sort())), plays: { 1: 3 }, done: { dns: 2 }, repairs: 1 },
    'max per counter, union of entries: the shared 100 counted once (never 310)');
  assert.ok(S.sameProgress(m, S.merge(b, a)), 'commutative');
  // a ledgerless copy meeting an already-migrated save is reconciled the same way (its excess joins the baseline)
  const migrated = S.merge(a, a);
  assert.equal(S.merge(migrated, b).xp, 160); assert.equal(S.merge(b, migrated).xp, 160);
  assert.equal(S.merge(migrated, a).xp, 150, 'the same legacy copy again adds nothing');
});

test('legacy (3) + (4): after the migration, syncing again is idempotent and new play on two devices adds up', () => {
  const { ONA } = boot();
  const S = ONA.store, q = someIds(ONA, 1)[0];
  const old = legacyBase(ONA, q);
  let cloud = S.merge(old, JSON.parse(JSON.stringify(old)));          // first sync: the shared baseline (100 XP)
  let A = JSON.parse(JSON.stringify(cloud)), B = JSON.parse(JSON.stringify(cloud));
  for (let i = 0; i < 4; i++) { A = S.merge(A, cloud); cloud = S.merge(cloud, A); B = S.merge(B, cloud); cloud = S.merge(cloud, B); }
  for (const s of [A, B, cloud]) assert.deepEqual(plain(progressOf(s)), plain(progressOf(old)), '(3) repeated syncs change nothing');
  // (4) each device plays on (the game only touches the totals), then they sync through the cloud
  A = S.claim(A, 'devA'); B = S.claim(B, 'devB');                    // what js/account.js does before uploading
  A.xp += 50; A.questions[q].seen += 2; A.levels[1].plays += 1; A.journeys.dns.done += 1;
  B.xp += 60; B.questions[q].seen += 1; B.levels[1].plays += 1; B.ship.repairs += 1;
  A = S.claim(A, 'devA'); cloud = S.merge(cloud, A);
  B = S.claim(B, 'devB'); cloud = S.merge(cloud, B);
  A = S.merge(A, cloud); B = S.merge(B, cloud);
  const want = { xp: 210, seen: { [q]: 6 }, plays: { 1: 4 }, done: { dns: 2 }, repairs: 2 };
  for (const s of [A, B, cloud]) assert.deepEqual(plain(progressOf(s)), want, 'baseline 100 + 50 + 60, every counter');
  for (let i = 0; i < 3; i++) { A = S.merge(A, cloud); B = S.merge(B, A); cloud = S.merge(cloud, B); }
  assert.deepEqual(plain(progressOf(cloud)), want, 'and stays there');
  assert.deepEqual(plain(Object.keys(cloud.dev).sort()), ['baseline', 'devA', 'devB']);
});

test('merge: a ledgerless save meeting a ledgered cloud save adds only what exceeds it; unknown keys survive', () => {
  const { ONA } = boot();
  const old = { version: 1, created: 5, xp: 40, levels: {}, questions: { q: { seen: 1, correct: 1, wrong: 0, totalMs: 100, last: 3, box: 0, due: 0 } }, sessions: [] };
  const mine = saveWith(ONA, (s) => { s.xp = 10; s.futureThing = { a: 1 }; }, 'A');
  const m = ONA.store.merge(mine, old);
  assert.equal(m.xp, 40, 'max(10, 40): the ledgerless copy may contain the ledgered progress'); assert.equal(m.questions.q.earned, 1);
  assert.deepEqual(plain(m.futureThing), { a: 1 });
  assert.equal(ONA.store.merge(m, old).xp, 40, 'idempotent');
  assert.throws(() => ONA.store.merge(mine, { version: 2 }), /v1 save/);
});

// ------------------------------------------------------------------ v1 save import
test('v1 import: copied once into v2\'s own key; the v1 key is never written or deleted', () => {
  const ls = storage();
  const v1 = boot({ files: CORE, init: false });
  const old = v1.ONA.store._fresh(); old.xp = 1234; old.levels[1] = { bestStars: 2, bestScore: 1, bestAccuracy: 1, plays: 1 };
  const raw = JSON.stringify(old);
  ls.mem.set('ona.progress.v1', raw);
  const a = boot({ ls });
  assert.equal(a.ONA.store.importedV1, true);
  assert.equal(a.ONA.store.state.xp, 1234);
  assert.ok(ls.mem.has('bna.v2.progress') && ls.mem.has('bna.v2.importedV1'));
  play(a.ONA, someIds(a.ONA, 3));
  a.ONA.store.setting('musicVol', 0.2);
  a.ONA.store.reset();
  assert.equal(ls.mem.get('ona.progress.v1'), raw, 'v1 save byte-identical');
  assert.ok(!ls.log.some(([op, k]) => k === 'ona.progress.v1'), 'no write/delete on the v1 key: ' + JSON.stringify(ls.log));
  // cleared device: v1 is NOT imported again
  a.ONA.store.clearDevice(); ls.mem.delete('bna.v2.progress');
  const b = boot({ ls });
  assert.equal(b.ONA.store.importedV1, false); assert.equal(b.ONA.store.state.xp, 0);
});

test('v1 import: skipped when v2 has its own save; an unreadable v1 save starts fresh (and is left alone)', () => {
  const ls = storage();
  ls.mem.set('ona.progress.v1', JSON.stringify({ version: 1, xp: 999 }));
  ls.mem.set('bna.v2.progress', JSON.stringify(Object.assign(boot({ files: CORE, init: false }).ONA.store._fresh(), { xp: 7 })));
  assert.equal(boot({ ls }).ONA.store.state.xp, 7);
  const bad = storage(); bad.mem.set('ona.progress.v1', '{not json');
  const t = boot({ ls: bad });
  assert.equal(t.ONA.store.state.xp, 0); assert.equal(bad.mem.get('ona.progress.v1'), '{not json');
  assert.equal(JSON.parse(bad.mem.get('bna.v2.importedV1')).ok, false);
  const none = storage(); boot({ ls: none });
  assert.ok(!none.mem.has('bna.v2.importedV1'), 'no v1 save: no mark, nothing written');
});

// v2 now serves at v1's URL (same origin and path), so a returning v1 player's browser holds a save written by v1's
// own store.js. Run that exact code (pinned at 94ffc9d, the last v1 release) to write the save, then start v2 on
// the same localStorage: the whole save arrives once, intact, the v1 key is never touched, and the analytics
// consent answer (and the usage-stats switch) carries over, so EU/UK players are not asked again.
const V1_STORE_SHA = '94ffc9d';
const v1StoreSource = () => execFileSync('git', ['show', V1_STORE_SHA + ':js/store.js'], { cwd: root, encoding: 'utf8' });
function bootV1(ls, storeSrc) {
  const sandbox = { console, localStorage: ls, setTimeout, clearTimeout, Promise, JSON, Date, Math, URL };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of CORE) vm.runInContext(f === 'js/store.js' ? storeSrc : readFileSync(join(root, f), 'utf8'), sandbox, { filename: f });
  const ONA = sandbox.ONA;
  ONA.store.now = () => Date.UTC(2026, 10, 30, 9, 0, 0);
  ONA.store.init();
  return ONA;
}
for (const consent of ['denied', 'granted']) {
  test(`v1 release save at the same URL: imported once without loss, v1 key untouched, consent '${consent}' kept`, () => {
    const src = v1StoreSource();
    assert.match(src, /var KEY = 'ona\.progress\.v1';/, 'pinned v1 store writes the v1 key');
    const ls = storage();
    const v1 = bootV1(ls, src);
    const ids = v1.QUESTIONS.slice(0, 6).map((q) => q.id);
    ids.forEach((id, i) => v1.store.recordAnswer(v1.util.qById(id), i % 3 ? 1 : 0, 1200 + i));
    v1.store.levelRec(1).bestStars = 2; v1.store.levelRec(1).plays = 3;
    v1.store.addSession({ id: 'run-1', ts: Date.UTC(2026, 10, 30), level: 1, score: 4, total: 6 });
    v1.store.completeJourney(v1.JOURNEYS ? v1.JOURNEYS[0].id : 'dns', true);
    v1.store.state.xp = 2468; v1.store.state.bestStreak = 5;
    v1.store.setting('musicVol', 0.3); v1.store.setting('freeRoam', false);
    v1.store.setting('analyticsConsent', consent);                // what the EU/UK prompt stores (js/game.js)
    v1.store.save();
    const raw = ls.mem.get('ona.progress.v1');
    assert.ok(raw && !ls.mem.has('bna.v2.progress'), 'v1 wrote only its own key');
    const v1State = JSON.parse(raw);
    assert.equal(v1State.settings.analyticsConsent, consent);
    const logFrom = ls.log.length;

    const a = boot({ ls });
    assert.equal(a.ONA.store.importedV1, true);
    assert.deepEqual(plain(a.ONA.store.state), v1State, 'every field of the v1 save arrives unchanged');
    assert.deepEqual(JSON.parse(ls.mem.get('bna.v2.progress')), v1State, 'and is written to v2\'s key');
    assert.equal(a.ONA.store.state.settings.analyticsConsent, consent, 'consent answer preserved');
    assert.equal(a.ONA.store.state.settings.analytics, consent === 'granted', 'usage-stats switch follows the answer');
    assert.equal(a.ONA.store.state.xp, 2468);

    // keeps playing in v2; restarting never re-imports (v2 has its own save now) and never touches v1's key
    play(a.ONA, someIds(a.ONA, 2, 10));
    const b = boot({ ls });
    assert.equal(b.ONA.store.importedV1, false, 'imported only once');
    assert.equal(b.ONA.store.state.xp, 2468 + 200, 'v2 progress kept on top of the import');
    assert.equal(b.ONA.store.state.settings.analyticsConsent, consent);
    assert.equal(ls.mem.get('ona.progress.v1'), raw, 'v1 save byte-identical');
    assert.ok(!ls.log.slice(logFrom).some(([, k]) => k === 'ona.progress.v1'), 'v2 never writes or deletes the v1 key');
    // the pinned v1 code still reads its own save from the same storage
    assert.equal(bootV1(ls, src).store.state.xp, 2468);
  });
}

// ------------------------------------------------------------------ blank config = guest-only, same as before
test('blank config: accounts disabled, no listeners, no network, no hooks, Settings unchanged', async () => {
  const t = boot();
  const st = await t.ONA.account.init();
  assert.equal(st.enabled, false); assert.equal(t.ONA.account.enabled(), false);
  assert.equal(t.ONA.store.onSave, null, 'no save hook');
  assert.deepEqual(t.listeners, [], 'no window/document listeners');
  play(t.ONA, someIds(t.ONA, 4));
  await t.ONA.account.boundary('run-end'); await t.ONA.account.sync('x');
  const lb = await t.ONA.account.leaderboard();
  assert.equal(lb.off, true);
  assert.equal(t.fetches.length, 0, 'zero fetch calls');
  assert.ok(![...t.ls.mem.keys()].some((k) => /^bna\.v2\.(account|mock|auth)/.test(k)), 'no account keys: ' + [...t.ls.mem.keys()]);
  assert.equal(t.ONA.leaderboard.html({ mode: 'off' }).includes('Coming soon'), true);
  // invalid / partial config is treated as blank
  for (const cfg of [{ neonAuthUrl: 'http://x.example', dataApiUrl: 'https://y.example' }, { neonAuthUrl: 'https://x.example' }, { neonAuthUrl: 'javascript:alert(1)', dataApiUrl: 'https://y' }]) {
    assert.equal(t.ONA.backend.pick(cfg, '').kind, null, JSON.stringify(cfg));
  }
  assert.equal(t.ONA.backend.pick({ neonAuthUrl: 'https://a.example/auth', dataApiUrl: 'https://b.example/rest/v1' }, '').kind, 'neon');
  assert.equal(t.ONA.backend.pick({}, '?x=1&backend=mock').kind, 'mock');
});

test('blank config: the same play produces the same save as a build without the account scripts', async () => {
  const run = async (files) => {
    const t = boot({ files });
    if (t.ONA.account) await t.ONA.account.init();
    play(t.ONA, someIds(t.ONA, 6)); play(t.ONA, someIds(t.ONA, 2), 0);
    t.ONA.store.completeJourney('dns', true); t.ONA.store.setting('motion', 'reduce');
    const s = plain(t.ONA.store.state); delete s.created;
    return { s, keys: [...t.ls.mem.keys()].sort() };
  };
  const without = await run(CORE), withAcc = await run(CORE.concat(ACCOUNT));
  assert.deepEqual(withAcc.s, without.s);
  assert.deepEqual(withAcc.keys, without.keys);
});

// ------------------------------------------------------------------ adapter contract (mock)
async function contract(make) {
  const A = make();
  assert.equal(await A.init(), null, 'no session at first');
  await assert.rejects(A.loadSave(), (e) => e.code === 'auth', 'data calls need a session');
  const s = await A.signIn('google');
  assert.ok(s.user.id && s.user.name);
  assert.equal(plain(A.session()).user.id, s.user.id);
  const again = make(); assert.equal((await again.init()).user.id, s.user.id, 'session survives a reload');
  assert.equal(await A.loadSave(), null);
  const st = { version: 1, xp: 5 };
  const w1 = await A.saveSave(st, 0); assert.deepEqual(plain(w1), { ok: true, rev: 1 });
  const stale = await A.saveSave({ version: 1, xp: 6 }, 0); assert.equal(stale.conflict, true); assert.equal(stale.rev, 1); assert.equal(stale.state.xp, 5);
  assert.equal((await A.saveSave({ version: 1, xp: 6 }, 1)).rev, 2);
  assert.equal((await A.loadSave()).state.xp, 6);
  await assert.rejects(A.saveSave({ version: 1, blob: 'x'.repeat(300000) }, 2), (e) => e.code === 'too_large');
  assert.equal(await A.getProfile(), null);
  const p = await A.saveProfile({ pseudonym: 'Captain Nova Vega', nameMode: 'pseudonym', realName: 'Ada Lovelace', showOnLeaderboard: true });
  assert.equal(p.realName, null, 'real name stored only while it is the chosen name');
  return A;
}
test('mock adapter: the adapter contract (session restore, CAS saves, profiles)', async () => {
  const ls = storage();
  const t = boot({ ls });
  await contract(() => t.ONA.mockBackend.create({}, { storage: ls }));
});

test('mock adapter: score clamps, rate limit and daily cap (mirrors app.submit_score)', async () => {
  const ls = storage(), t = boot({ ls });
  const A = t.ONA.mockBackend.create({}, { storage: ls });
  let now = Date.UTC(2026, 11, 11, 9); A.now = () => now;
  let rev = 0;
  const save = async (xp, stars, answers, journeys) => {
    const st = { version: 1, xp, levels: {}, questions: { q: { seen: answers } }, journeys: journeys ? { dns: { done: 1 } } : {} };
    for (let l = 1; l <= 7; l++) st.levels[l] = { bestStars: stars };          // world 7 is not a main world: ignored
    const r = await A.saveSave(st, rev); rev = r.rev;
  };
  await A.signIn('github');
  await assert.rejects(A.submitScore(), (e) => e.code === 'no_profile');
  await A.saveProfile({ pseudonym: 'Pilot Ion-3' });
  await assert.rejects(A.submitScore(), (e) => e.code === 'no_save', 'the score comes from the stored save');
  await save(1e9, 9, 10, 1);                                                  // a forged save
  const r1 = await A.submitScore({ xp: 5, stars: 0 });                        // what the client says is ignored
  assert.equal(r1.clamped, true);
  assert.deepEqual(plain(r1.score), { xp: 10 * 600 + 40, stars: 18, worlds: 6 }, 'derived from the save, xp <= answers x 600 + journeys x 40, stars <= 18');
  assert.equal((await A.submitScore()).code, 'rate_limited', 'second refresh inside 30 s');
  now += 31e3; await save(100, 1, 5, 0);
  assert.equal((await A.submitScore()).score.xp, 6040, 'all-time numbers never go down');
  now += 60e3; await save(1e7, 3, 1e6, 1);
  const r3 = await A.submitScore();
  assert.equal(r3.score.xp, (10 + 60 + 500) * 600 + 40, 'answers grow at most 1/s + burst since the last entry (10 stored, +60 s)');
  for (let i = 0; i < 300; i++) { now += 31e3; await A.submitScore(); }
  const db = A._db(); assert.ok(db.scores['mock-github-1'].count <= 200, 'daily cap');
});

test('mock adapter: no big first-submission allowance: a new account counts answers at 1/s since it was created', async () => {
  const ls = storage(), t = boot({ ls });
  const A = t.ONA.mockBackend.create({}, { storage: ls });
  let now = Date.UTC(2026, 11, 11, 9); A.now = () => now;
  await A.signIn('google'); await A.saveProfile({ pseudonym: 'Pilot Ion-4' });
  const big = { version: 1, xp: 5e6, levels: {}, questions: { q: { seen: 100000 } }, journeys: {} };
  await A.saveSave(big, 0);
  assert.equal((await A.submitScore()).score.xp, 500 * 600, 'brand-new account: at most 500 answers count');
  now += 3600e3;
  assert.equal((await A.submitScore()).score.xp, (500 + 3600 + 500) * 600, 'an hour later: +1 answer per second');
});

test('mock adapter: leaderboard shows public fields only, ranks, hidden pilots, guests', async () => {
  const ls = storage(), t = boot({ ls });
  const A = t.ONA.mockBackend.create({}, { storage: ls });
  const guest = await A.leaderboard(50);
  assert.equal(guest.me, null); assert.ok(guest.rows.length >= 8);
  let now = Date.now(); A.now = () => now;
  await A.signIn('google');
  await A.saveProfile({ pseudonym: 'Captain Nova Vega' });
  const lv = {}; [3, 3, 3, 3, 2, 0].forEach((s, i) => { lv[i + 1] = { bestStars: s }; });
  await A.saveSave({ version: 1, xp: 20000, levels: lv, questions: { q: { seen: 200 } }, journeys: { dns: { done: 1 }, tcp: { done: 2 } } }, 0);
  await A.submitScore();
  const lb = await A.leaderboard(50);
  const me = lb.rows.find((r) => r.me);
  assert.equal(me.name, 'Captain Nova Vega'); assert.equal(me.rank, 4); assert.equal(lb.me.rank, 4);
  const json = JSON.stringify(lb);
  assert.ok(!/@|example\.com|Ada|mock-google|rival-/.test(json), 'no email, real name or ids: ' + json);
  for (const r of lb.rows) assert.deepEqual(Object.keys(r).sort(), ['me', 'name', 'rank', 'stars', 'worlds', 'xp']);
  const xps = plain(lb.rows.map((r) => r.xp));
  assert.deepEqual(xps, [...xps].sort((a, b) => b - a), 'ordered by XP');
  await A.saveProfile({ pseudonym: 'Captain Nova Vega', nameMode: 'real', realName: 'Ada Lovelace' });
  assert.equal((await A.leaderboard()).rows.find((r) => r.me).name, 'Ada Lovelace', 'real name only once chosen');
  await A.saveProfile({ pseudonym: 'Captain Nova Vega', showOnLeaderboard: false });
  const hidden = await A.leaderboard();
  assert.ok(!hidden.rows.some((r) => r.me) && hidden.me.visible === false && hidden.total === guest.total);
  // top 50 only
  const db = A._db();
  for (let i = 0; i < 70; i++) { db.profiles['x' + i] = { pseudonym: 'Pilot Ion-' + i, showOnLeaderboard: true }; db.scores['x' + i] = { xp: i, stars: 0, worlds: 0, updatedAt: i }; }
  ls.setItem('bna.v2.mock.db', JSON.stringify(db));
  assert.equal((await A.leaderboard(50)).rows.length, 50);
  const all = await A.exportData(); assert.equal(all.account.id, 'mock-google-1'); assert.ok(all.save && all.profile && all.sessions.length === 1);
  await A.deleteAccount();
  assert.equal(A.session(), null);
  const after = A._db(); assert.ok(!after.users['mock-google-1'] && !after.profiles['mock-google-1'] && !after.scores['mock-google-1']);
  A._setOffline(true); await assert.rejects(A.leaderboard(), (e) => e.code === 'network');
});

// ------------------------------------------------------------------ the shipped config (live Neon) never reaches tests
test('shipped config: live MAIN branch URLs (https, neon.tech), Google only, no secrets; tests never load it', async () => {
  const src = readFileSync(join(root, 'js/backend-config.js'), 'utf8');
  const box = {}; vm.runInNewContext(src + '\n;this.out = BACKEND_CONFIG;', box);
  const cfg = box.out;
  assert.equal(cfg.neonAuthUrl, 'https://ep-damp-tree-bdzlfcn7.neonauth.c-8.us-east-2.aws.neon.tech/neondb/auth');
  assert.equal(cfg.dataApiUrl, 'https://ep-damp-tree-bdzlfcn7.apirest.c-8.us-east-2.aws.neon.tech/neondb/rest/v1');
  assert.deepEqual([...cfg.providers], ['google'], 'GitHub stays off until its OAuth app is configured');
  assert.ok(isNeonUrl(cfg.neonAuthUrl) && isNeonUrl(cfg.dataApiUrl), 'both URLs are Neon hosts');
  assert.ok(!/postgres(ql)?:\/\/|npg_|apikey|api_key|client_secret|secret\s*[:=]|password\s*[:=]|Bearer\s+\w/i.test(src), 'no connection string, key or secret in the config');
  // the unit sandbox never evaluates js/backend-config.js: boot() injects its own (blank by default) config
  assert.ok(!CORE.concat(ACCOUNT).includes('js/backend-config.js'));
  const t = boot();
  assert.equal(t.ONA.backend.pick(t.sandbox.BACKEND_CONFIG, '').kind, null, 'default test config is blank');
  await t.ONA.account.init(); await t.ONA.account.leaderboard();
  assert.equal(t.fetches.length, 0, 'zero fetch calls with the default test config');
});

test('neon hosts: classifier + CDP block patterns cover every *.neon.tech endpoint', () => {
  for (const u of ['https://ep-damp-tree-bdzlfcn7.neonauth.c-8.us-east-2.aws.neon.tech/neondb/auth/get-session',
    'https://ep-damp-tree-bdzlfcn7.apirest.c-8.us-east-2.aws.neon.tech/neondb/rest/v1/rpc/leaderboard', 'https://console.neon.tech/', 'https://neon.tech/x', 'https://neon.com/docs']) {
    assert.ok(isNeonUrl(u), u);
  }
  for (const u of ['https://kritisen.github.io/', 'https://notneon.tech/', 'https://neon.tech.evil.example/', 'file:///x/index.html', 'not a url']) {
    assert.ok(!isNeonUrl(u), u);
  }
  assert.equal(neonHost('https://EP-X.ApiRest.C-8.us-east-2.aws.NEON.tech./a'), 'ep-x.apirest.c-8.us-east-2.aws.neon.tech');
  assert.ok(NEON_BLOCK_PATTERNS.includes('*://*.neon.tech/*') && NEON_BLOCK_PATTERNS.includes('*://neon.tech/*'));
});

// ------------------------------------------------------------------ neon adapter (request shapes, fake fetch)
test('neon adapter: only the configured hosts, Bearer JWT, schema `app`, CAS save mapping, no secrets', async () => {
  const cfg = { neonAuthUrl: 'https://ep-test.neonauth.example/neondb/auth/', dataApiUrl: 'https://ep-test.apirest.example/neondb/rest/v1', providers: ['google'] };
  const jwt = 'h.' + Buffer.from(JSON.stringify({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.s';
  const calls = [];
  const res = (status, body, headers = {}) => Promise.resolve({ status, ok: status < 300, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: () => Promise.resolve(body == null ? '' : JSON.stringify(body)) });
  const fake = (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body && JSON.parse(opts.body), credentials: opts.credentials, keepalive: opts.keepalive });
    if (url.endsWith('/get-session')) return res(200, { session: { id: 's' }, user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' } });
    if (url.endsWith('/token')) return res(200, { token: jwt });
    if (url.endsWith('/rpc/load_game')) return res(200, [{ state: { version: 1, xp: 3 }, rev: 4, schema_version: 1 }]);
    if (url.endsWith('/rpc/save_game')) return res(200, calls.at(-1).body.p_base_rev === 4 ? { ok: true, rev: 5 } : { conflict: true, rev: 4, state: { version: 1 }, schema_version: 1 });
    if (url.endsWith('/rpc/submit_score')) return res(400, { code: 'P0001', message: 'rate_limited' });
    if (url.endsWith('/rpc/leaderboard')) return res(200, { rows: [{ rank: 1, public_name: 'Captain Nova Vega', xp: 9, stars: 1, worlds: 1, is_me: true }], me: { rank: 1, public_name: 'Captain Nova Vega', xp: 9, stars: 1, worlds: 1, visible: true }, total: 1 });
    return res(404, null);
  };
  const t = boot({ config: cfg, fetch: fake });
  const pick = t.ONA.backend.pick(cfg, '');
  assert.equal(pick.kind, 'neon');
  const A = pick.adapter;
  const s = await A.init();
  assert.deepEqual(plain(s), { user: { id: 'u1', name: 'Ada Lovelace', provider: null } }, 'the email is not carried into the session');
  const save = await A.loadSave(); assert.equal(save.rev, 4); assert.equal(save.state.xp, 3);
  assert.deepEqual(plain(await A.saveSave({ version: 1 }, 4)), { ok: true, rev: 5 });
  assert.equal((await A.saveSave({ version: 1 }, 2, { keepalive: true })).conflict, true);
  assert.equal((await A.submitScore()).code, 'rate_limited');
  assert.deepEqual(plain(calls.find((c) => c.url.endsWith('/rpc/submit_score')).body), {}, 'no score is claimed by the client');
  const lb = await A.leaderboard(); assert.equal(lb.rows[0].name, 'Captain Nova Vega'); assert.equal(lb.rows[0].me, true);
  for (const c of calls) {
    assert.ok(c.url.startsWith('https://ep-test.neonauth.example/neondb/auth/') || c.url.startsWith('https://ep-test.apirest.example/neondb/rest/v1/rpc/'), c.url);
    assert.ok(!/\/\/[^/]*\/\//.test(c.url.replace('https://', '')), 'no double slashes: ' + c.url);
  }
  const rpcs = calls.filter((c) => c.url.includes('/rpc/'));
  for (const c of rpcs) {
    assert.equal(c.headers.Authorization, 'Bearer ' + jwt);
    assert.equal(c.headers['Accept-Profile'], 'app'); assert.equal(c.headers['Content-Profile'], 'app');
    assert.equal(c.credentials, 'omit', 'Data API calls carry the JWT, not cookies');
  }
  assert.equal(calls.filter((c) => c.url.endsWith('/token')).length, 1, 'JWT cached until it expires');
  assert.equal(rpcs.find((c) => c.url.endsWith('save_game') && c.keepalive).body.p_base_rev, 2);
  const src = readFileSync(join(root, 'js/backend/neon.js'), 'utf8') + readFileSync(join(root, 'js/backend-config.js'), 'utf8');
  assert.ok(!/postgres(ql)?:\/\/|npg_|apikey|client_secret|password\s*[:=]/i.test(src), 'no connection strings / keys / secrets in the frontend');
});

test('neon adapter: a bearer token is kept from set-auth-token and dropped on any 401; the JWT is never stored', async () => {
  const cfg = { neonAuthUrl: 'https://a.example/auth', dataApiUrl: 'https://b.example/rest/v1' };
  const jwt = 'h.' + Buffer.from(JSON.stringify({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.s';
  let mode = 'ok';
  const res = (status, body, headers = {}) => Promise.resolve({ status, ok: status < 300, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: () => Promise.resolve(body == null ? '' : JSON.stringify(body)) });
  const seen = [];
  const fake = (url, opts) => {
    seen.push(opts.headers.Authorization || null);
    if (mode === 'expired') return res(401, null);
    if (url.endsWith('/get-session')) return res(200, { user: { id: 'u1', name: 'Ada' } }, { 'set-auth-token': 'sess-abc', 'set-auth-jwt': jwt });
    return res(404, null);
  };
  const ls = storage();
  const t = boot({ ls, config: cfg, fetch: fake });
  const A = t.ONA.backend.pick(cfg, '').adapter;
  assert.equal((await A.init()).user.id, 'u1');
  assert.equal(ls.mem.get('bna.v2.auth.bearer'), 'sess-abc', 'bearer session token kept (session survives reloads)');
  assert.ok(![...ls.mem.values()].some((v) => v.includes(jwt)), 'the Data API JWT is memory-only');
  mode = 'expired';
  assert.equal(await A.init(), null);
  assert.equal(seen.at(-1), 'Bearer sess-abc');
  assert.ok(!ls.mem.has('bna.v2.auth.bearer'), 'a 401 removes the stored bearer token at once');
});

test('neon adapter: a Data API 401 signs out cleanly (bearer removed); a 403 keeps the session', async () => {
  const cfg = { neonAuthUrl: 'https://a.example/auth', dataApiUrl: 'https://b.example/rest/v1' };
  const jwt = 'h.' + Buffer.from(JSON.stringify({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.s';
  let dataStatus = 403;
  const res = (status, body, headers = {}) => Promise.resolve({ status, ok: status < 300, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: () => Promise.resolve(body == null ? '' : JSON.stringify(body)) });
  const fake = (url) => {
    if (url.endsWith('/get-session')) return res(200, { user: { id: 'u1', name: 'Ada' } }, { 'set-auth-token': 'sess-abc' });
    if (url.endsWith('/token')) return res(200, { token: jwt });
    return res(dataStatus, { message: 'denied' });
  };
  const ls = storage();
  const t = boot({ ls, config: cfg, fetch: fake });
  const A = t.ONA.backend.pick(cfg, '').adapter;
  await A.init();
  await assert.rejects(A.loadSave(), (e) => e.code === 'auth');
  assert.equal(ls.mem.get('bna.v2.auth.bearer'), 'sess-abc', '403: the session stays');
  dataStatus = 401;
  await assert.rejects(A.loadSave(), (e) => e.code === 'auth');
  assert.ok(!ls.mem.has('bna.v2.auth.bearer'), '401: the stored bearer token is removed');
});

// ------------------------------------------------------------------ account sync (mock backend, two devices)
async function device(shared, { search = '?backend=mock' } = {}) {
  const ls = storage(new Map(), shared);
  const t = boot({ ls, search });
  await t.ONA.account.init({ noListeners: true });
  return t;
}
test('account: sign-in uploads local progress when the cloud is empty; pseudonym profile by default', async () => {
  const shared = new Map();
  const a = await device(shared);
  assert.equal(a.ONA.account.state().status, 'guest');
  play(a.ONA, someIds(a.ONA, 5));
  const xp = a.ONA.store.state.xp;
  const st = await a.ONA.account.signIn('google');
  assert.equal(st.user.id, 'mock-google-1');
  assert.match(st.publicName, /^(Cadet|Ensign|Lieutenant|Commander|Captain|Navigator|Pilot|Admiral|Major|Specialist) /);
  assert.equal(st.profile.showOnLeaderboard, true);
  assert.equal(st.profile.nameMode, 'pseudonym');
  const db = a.ONA.account.adapter()._db();
  assert.equal(db.saves['mock-google-1'].state.xp, xp);
  assert.equal(db.scores['mock-google-1'].xp, xp, 'score submitted under the pseudonym');
  // migration: the guest save had no ledger; with an empty cloud its totals become the shared baseline exactly
  const dev = db.saves['mock-google-1'].state.dev;
  assert.deepEqual(plain(Object.keys(dev)), ['baseline']); assert.equal(dev.baseline.xp, xp);
  assert.equal(Object.keys(dev.baseline.q).length, 5);
  // later play on this device is credited to the device, on top of the baseline
  play(a.ONA, someIds(a.ONA, 1, 40)); await a.ONA.account.boundary('run-end');
  const dev2 = a.ONA.account.adapter()._db().saves['mock-google-1'].state.dev, me = a.ONA.account.deviceId();
  assert.equal(dev2.baseline.xp, xp); assert.equal(dev2[me].xp, 100); assert.equal(a.ONA.store.state.xp, xp + 100);
  // nothing on the device (outside the fake server's own table) holds the email
  for (const [k, v] of a.ls.mem) assert.ok(!/example\.com/.test(v), 'email stored on the device in ' + k);
  assert.ok(!JSON.stringify(st).includes('example.com'));
});

test('account: a second device\'s pre-ledger guest save is reconciled with the cloud (max / union, never double-counted), then both add up', async () => {
  const shared = new Map();
  const a = await device(shared);
  play(a.ONA, someIds(a.ONA, 4, 0)); a.ONA.store.levelRec(1).bestStars = 3; a.ONA.store.save();
  await a.ONA.account.signIn('google');
  const b = await device(shared);
  play(b.ONA, someIds(b.ONA, 4, 20)); b.ONA.store.levelRec(2).bestStars = 2; b.ONA.store.save();
  await b.ONA.account.signIn('google');                  // guest progress no account owned: merged in, as before
  const qb = Object.keys(b.ONA.store.state.questions).sort();
  assert.deepEqual(plain(qb), plain([...someIds(a.ONA, 4, 0), ...someIds(a.ONA, 4, 20)].sort()), 'device B now has both devices\' questions');
  assert.deepEqual([b.ONA.store.levelRec(1).bestStars, b.ONA.store.levelRec(2).bestStars], [3, 2]);
  assert.equal(b.ONA.store.state.xp, 400, 'pre-ledger guest XP reconciled by max (it could be a copy of the cloud progress)');
  assert.ok(b.ls.mem.has('bna.v2.progress.backup'), 'the pre-merge local copy is backed up');
  // A plays on; at its next boundary it picks up B's progress too
  play(a.ONA, someIds(a.ONA, 1, 40));
  await a.ONA.account.boundary('run-end');
  assert.equal(a.ONA.store.levelRec(2).bestStars, 2);
  assert.equal(Object.keys(a.ONA.store.state.questions).length, 9);
  assert.equal(a.ONA.store.state.xp, 500);
  assert.equal(a.ONA.account.adapter()._db().saves['mock-google-1'].rev, 3);
  await b.ONA.account.sync();
  assert.equal(b.ONA.store.state.xp, 500, 'and B catches up to the same total');
  // from here on both devices are ledgered: new play on each adds up
  play(b.ONA, someIds(b.ONA, 1, 80)); await b.ONA.account.boundary('run-end');
  play(a.ONA, someIds(a.ONA, 1, 81)); await a.ONA.account.boundary('run-end'); await b.ONA.account.sync();
  assert.equal(a.ONA.store.state.xp, 700); assert.equal(b.ONA.store.state.xp, 700);
});

test('legacy (1), through sync(): identical ledgerless local + cloud (pre-ledger client) stay at 100 XP, not 200', async () => {
  const shared = new Map();
  const d = await device(shared), A = d.ONA.account, q = someIds(d.ONA, 1)[0];
  await A.signIn('google');                                        // empty account; then simulate a pre-ledger world:
  const st = legacyBase(d.ONA, q);
  const db = A.adapter()._db();
  db.saves['mock-google-1'] = { state: JSON.parse(JSON.stringify(st)), rev: 7, schema: 1, updatedAt: 1 };   // ledgerless cloud copy
  d.ls.setItem('bna.v2.mock.db', JSON.stringify(db));
  d.ONA.store.replace(st); delete d.ONA.store.state.dev; d.ONA.store.save();                                // the same, ledgerless, locally
  await A.sync();
  const cloud = A.adapter()._db().saves['mock-google-1'].state;
  for (const s of [d.ONA.store.state, cloud]) assert.deepEqual(plain(progressOf(s)), plain(progressOf(st)), 'unchanged by the migration');
  assert.deepEqual(plain(Object.keys(cloud.dev)), ['baseline']);
  await A.sync(); await A.sync();
  assert.equal(d.ONA.store.state.xp, 100); assert.equal(A.adapter()._db().saves['mock-google-1'].state.xp, 100);
});

test('legacy (5): a v1-imported save + an empty cloud = exactly the v1 totals, in the cloud and on the device', async () => {
  const shared = new Map();
  const ls = storage(new Map(), shared);
  const v1 = boot({ files: CORE, init: false });
  const old = v1.ONA.store._fresh(); const q = someIds(v1.ONA, 2);
  old.xp = 4321; old.levels[1] = { bestStars: 3, bestScore: 900, bestAccuracy: 1, plays: 7 }; old.ship = { tier: 1, repairs: 3 };
  old.questions[q[0]] = { seen: 9, correct: 6, wrong: 3, earned: 6.5, possible: 9, totalMs: 12345, last: 1, box: 2, due: 5 };
  old.questions[q[1]] = { seen: 1, correct: 1, wrong: 0, earned: 1, possible: 1, totalMs: 900, last: 2, box: 0, due: 0 };
  old.journeys.dns = { done: 4, firstTs: 1, lastTs: 9, firstTry: true, hints: 2 };
  ls.mem.set('ona.progress.v1', JSON.stringify(old));
  const t = boot({ ls, search: '?backend=mock' });
  assert.equal(t.ONA.store.importedV1, true);
  await t.ONA.account.init({ noListeners: true });
  await t.ONA.account.signIn('google');
  const cloud = t.ONA.account.adapter()._db().saves['mock-google-1'].state;
  for (const s of [t.ONA.store.state, cloud]) assert.deepEqual(plain(progressOf(s)), plain(progressOf(old)), 'v1 totals exactly');
  assert.equal(cloud.questions[q[0]].earned, 6.5);
  // and a second sync (or a reload) doesn't move them
  await t.ONA.account.sync(); await t.ONA.account.sync();
  assert.deepEqual(plain(progressOf(t.ONA.store.state)), plain(progressOf(old)));
  assert.equal(ls.mem.get('ona.progress.v1'), JSON.stringify(old), 'the v1 key is still untouched');
});

test('account: shared baseline, both devices earn on the same question / level / journey: both survive every sync, no double counting', async () => {
  const shared = new Map();
  const a = await device(shared), S = a.ONA.store, q = someIds(a.ONA, 1)[0];
  play(a.ONA, [q]); S.levelRec(1).plays = 1; S.completeJourney('dns', true);           // baseline: 100 + 40 XP
  await a.ONA.account.signIn('google');
  const b = await device(shared);
  await b.ONA.account.signIn('google');                                                  // B adopts the baseline
  assert.equal(b.ONA.store.state.xp, 140);
  const both = (t, xp) => { play(t.ONA, [q]); t.ONA.store.state.xp += xp; t.ONA.store.levelRec(1).plays++; t.ONA.store.completeJourney('dns', false); t.ONA.store.save(); };
  both(a, 50); both(b, 60);                                                              // both play offline from 140
  await a.ONA.account.boundary('run-end'); await b.ONA.account.boundary('run-end'); await a.ONA.account.sync();
  const want = { xp: 140 + (100 + 50) + (100 + 60), seen: 3, plays: 3, done: 3 };
  for (const t of [a, b]) {
    const s = t.ONA.store.state;
    assert.deepEqual({ xp: s.xp, seen: s.questions[q].seen, plays: s.levels[1].plays, done: s.journeys.dns.done }, want, 'both contributions survive');
  }
  for (let i = 0; i < 4; i++) { await a.ONA.account.sync(); await b.ONA.account.sync(); }
  const cloud = a.ONA.account.adapter()._db().saves['mock-google-1'].state;
  for (const s of [a.ONA.store.state, b.ONA.store.state, cloud]) {
    assert.deepEqual({ xp: s.xp, seen: s.questions[q].seen, plays: s.levels[1].plays, done: s.journeys.dns.done }, want, 'repeated syncs are idempotent');
  }
});

test('account: same device, second account WITH a cloud save: A\'s local save is backed up, B\'s cloud save adopted, nothing mixed', async () => {
  const shared = new Map();
  const other = await device(shared);                                    // B (GitHub) has a cloud save from elsewhere
  play(other.ONA, someIds(other.ONA, 2, 30)); await other.ONA.account.signIn('github');
  const bXp = other.ONA.store.state.xp, bQs = plain(Object.keys(other.ONA.store.state.questions).sort());
  const d = await device(shared), A = d.ONA.account;
  play(d.ONA, someIds(d.ONA, 5, 0)); await A.signIn('google');              // A (Google) on this device
  const aXp = d.ONA.store.state.xp;
  assert.equal(A.owner(), 'mock-google-1');
  await A.signOut();                                                       // keep this device's progress
  assert.equal(d.ONA.store.state.xp, aXp); assert.equal(A.owner(), 'mock-google-1', 'the owner survives sign-out');
  play(d.ONA, someIds(d.ONA, 1, 60));                                      // some guest play after sign-out
  const before = plain(d.ONA.store.state);
  await A.signIn('github');
  const s = d.ONA.store.state, db = A.adapter()._db();
  assert.equal(s.xp, bXp, 'this device now shows B\'s cloud save');
  assert.deepEqual(plain(Object.keys(s.questions).sort()), bQs, 'none of A\'s answers mixed in');
  assert.equal(db.saves['mock-github-1'].state.xp, bXp, 'B\'s cloud save untouched by A\'s progress');
  assert.equal(db.saves['mock-google-1'].state.xp, aXp, 'A\'s cloud save untouched');
  const bk = JSON.parse(d.ls.mem.get('bna.v2.progress.backup'));
  assert.equal(bk.owner, 'mock-google-1'); assert.equal(bk.state.xp, before.xp, 'A\'s local save (with the guest play) is in the backup');
  assert.equal(A.owner(), 'mock-github-1');
  // and back to A: B's progress is not merged into A either
  await A.signOut(); await A.signIn('google');
  assert.equal(d.ONA.store.state.xp, aXp); assert.equal(A.adapter()._db().saves['mock-github-1'].state.xp, bXp);
});

test('account: same device, second account with an EMPTY cloud: B starts fresh, A\'s progress is not uploaded as B\'s', async () => {
  const shared = new Map();
  const d = await device(shared), A = d.ONA.account;
  play(d.ONA, someIds(d.ONA, 4)); await A.signIn('google');
  const aXp = d.ONA.store.state.xp;
  d.ONA.store.setting('musicVol', 0.25);
  await A.signOut();
  await A.signIn('github');
  const db = A.adapter()._db();
  assert.equal(d.ONA.store.state.xp, 0, 'B starts fresh on this device');
  assert.equal(Object.keys(d.ONA.store.state.questions).length, 0);
  assert.equal(d.ONA.store.state.settings.musicVol, 0.25, 'device settings kept');
  assert.equal(db.saves['mock-github-1'].state.xp, 0, 'B\'s new cloud save is empty, not A\'s progress');
  assert.ok(!db.scores['mock-github-1'] || db.scores['mock-github-1'].xp === 0);
  assert.equal(JSON.parse(d.ls.mem.get('bna.v2.progress.backup')).state.xp, aXp, 'A\'s progress kept in the local backup');
  // deleting an account doesn't release its save to the next account either
  play(d.ONA, someIds(d.ONA, 2, 50)); await A.boundary('run-end');
  const gh = d.ONA.store.state.xp;
  await A.deleteAccount();
  assert.equal(A.owner(), 'mock-github-1', 'the owner survives deletion');
  await A.signIn('google');
  assert.equal(d.ONA.store.state.xp, aXp, 'A gets A\'s cloud save back, not the deleted account\'s progress');
  assert.ok(gh > 0);
});

test('account: a failed leaderboard refresh is retried at the next boundary even with nothing new to save', async () => {
  const shared = new Map();
  const a = await device(shared), A = a.ONA.account, ad = A.adapter();
  let now = Date.now(); ad.now = () => now;
  await A.signIn('google');
  play(a.ONA, someIds(a.ONA, 3));
  const real = ad.submitScore; let fail = true, calls = 0;
  ad.submitScore = (...x) => { calls++; if (fail) return Promise.reject(Object.assign(new Error('offline'), { code: 'network' })); return real(...x); };
  now += 31e3;
  const st = await A.boundary('run-end');
  assert.equal(st.dirty, false, 'the save itself synced'); assert.equal(st.scorePending, true, 'the score refresh is still pending');
  fail = false; now += 31e3;
  const st2 = await A.boundary('online');
  assert.equal(st2.scorePending, false); assert.equal(calls, 2);
  assert.equal(ad._db().scores['mock-google-1'].xp, a.ONA.store.state.xp, 'the board caught up');
  assert.equal((await A.boundary('online')).scorePending, false); assert.equal(calls, 2, 'nothing pending: no extra request');
});

test('account: a change made while a sync is in flight stays dirty (generation counter)', async () => {
  const shared = new Map();
  const a = await device(shared), A = a.ONA.account, ad = A.adapter();
  await A.signIn('google');
  const W = ad.saveSave;
  let midflight = true;
  ad.saveSave = (...x) => { const p = W(...x); if (midflight) { midflight = false; play(a.ONA, someIds(a.ONA, 1, 70)); } return p; };
  play(a.ONA, someIds(a.ONA, 2));
  const st = await A.boundary('run-end');
  assert.equal(st.dirty, true, 'the answer given during the upload is not marked as synced');
  const cloudXp = () => ad._db().saves['mock-google-1'].state.xp;
  assert.ok(cloudXp() < a.ONA.store.state.xp);
  const st2 = await A.boundary('run-end');
  assert.equal(st2.dirty, false); assert.equal(cloudXp(), a.ONA.store.state.xp, 'the next boundary uploads it');
});

test('account: answers only mark the save stale; syncing waits for a boundary; settings never sync', async () => {
  const shared = new Map();
  const a = await device(shared);
  await a.ONA.account.signIn('github');
  const adapter = a.ONA.account.adapter(), n = { load: 0, save: 0 };
  const L = adapter.loadSave, W = adapter.saveSave;
  adapter.loadSave = (...x) => { n.load++; return L(...x); }; adapter.saveSave = (...x) => { n.save++; return W(...x); };
  a.ONA.store.setting('musicVol', 0.3);
  await a.ONA.account.boundary('run-end');
  assert.deepEqual(n, { load: 0, save: 0 }, 'a settings change is not a cloud change');
  play(a.ONA, someIds(a.ONA, 3));
  assert.equal(a.ONA.account.state().dirty, true);
  assert.deepEqual(n, { load: 0, save: 0 }, 'no request per answer');
  await a.ONA.account.boundary('run-end');
  assert.deepEqual(n, { load: 1, save: 1 });
  assert.equal(a.ONA.account.state().dirty, false);
  play(a.ONA, someIds(a.ONA, 1, 9));
  await a.ONA.account.boundary('hide');
  assert.deepEqual(n, { load: 1, save: 2 }, 'page hide: one keepalive write, no read');
  assert.equal(adapter._db().saves['mock-github-1'].state.settings.musicVol, a.ONA.store.state.settings.musicVol, 'snapshot carries settings but they are never applied from the cloud');
});

test('account: offline keeps playing, then catches up; session restores after a reload', async () => {
  const shared = new Map();
  const a = await device(shared);
  await a.ONA.account.signIn('google');
  a.ONA.account.adapter()._setOffline(true);
  play(a.ONA, someIds(a.ONA, 2));
  const st = await a.ONA.account.boundary('run-end');
  assert.equal(st.status, 'offline'); assert.equal(st.dirty, true);
  a.ONA.account.adapter()._setOffline(false);
  assert.equal((await a.ONA.account.boundary('online')).status, 'synced');
  // reload: same device storage, new page
  const again = boot({ ls: a.ls, search: '?backend=mock' });
  const r = await again.ONA.account.init({ noListeners: true });
  assert.equal(r.user.id, 'mock-google-1'); assert.equal(r.status, 'synced');
  assert.equal(r.publicName, a.ONA.account.state().publicName, 'same public name after reload');
});

test('account: rename / real name / hide; sign out keeps or clears the device; delete removes the account', async () => {
  const shared = new Map();
  const a = await device(shared), A = a.ONA.account;
  play(a.ONA, someIds(a.ONA, 3));
  await A.signIn('google');
  const first = A.state().publicName;
  let k = 0; const names = new Set([first]);
  while (names.size < 3 && k++ < 20) { await A.reroll(); names.add(A.state().publicName); }
  assert.ok(names.size >= 3, 're-roll gives new pseudonyms');
  await A.setProfile({ nameMode: 'real' });
  assert.equal(A.state().publicName, 'Ada Lovelace');
  assert.equal(A.adapter()._db().profiles['mock-google-1'].realName, 'Ada Lovelace');
  await A.setProfile({ nameMode: 'pseudonym' });
  assert.equal(A.adapter()._db().profiles['mock-google-1'].realName, null, 'real name removed when no longer chosen');
  await A.setProfile({ showOnLeaderboard: false });
  assert.ok(!(await A.leaderboard({ force: true })).rows.some((r) => r.me));
  await A.setProfile({ showOnLeaderboard: true });
  assert.ok((await A.leaderboard({ force: true })).rows.some((r) => r.me));
  const xp = a.ONA.store.state.xp;
  await A.signOut();
  assert.equal(A.state().user, null); assert.equal(a.ONA.store.state.xp, xp, 'sign-out keeps the local save');
  await A.signIn('google');
  const data = await A.exportData();
  assert.equal(data.account.save.state.xp, xp); assert.ok(data.thisDevice);
  await A.signOut({ clearDevice: true });
  assert.equal(a.ONA.store.state.xp, 0, 'also clear this device');
  await A.signIn('google');
  assert.equal(a.ONA.store.state.xp, xp, 'the cloud save brings it back');
  await A.deleteAccount();
  assert.equal(A.state().user, null);
  assert.ok(!A.adapter()._db().saves['mock-google-1'] && !A.adapter()._db().profiles['mock-google-1']);
});

test('account: a cloud save from a newer game version is never overwritten', async () => {
  const shared = new Map();
  const a = await device(shared);
  await a.ONA.account.signIn('google');
  const db = a.ONA.account.adapter()._db();
  db.saves['mock-google-1'] = { state: { version: 2, xp: 1 }, rev: 9, schema: 2, updatedAt: 1 };
  a.ls.setItem('bna.v2.mock.db', JSON.stringify(db));
  play(a.ONA, someIds(a.ONA, 1));
  const st = await a.ONA.account.boundary('run-end');
  assert.equal(st.status, 'update');
  assert.equal(a.ONA.account.adapter()._db().saves['mock-google-1'].rev, 9);
});

test('account: leaderboard is cached for 60 s (no polling) and invalidated by a profile change', async () => {
  const shared = new Map();
  const a = await device(shared), A = a.ONA.account;
  let calls = 0; const ad = A.adapter(), L = ad.leaderboard; ad.leaderboard = (...x) => { calls++; return L(...x); };
  await A.leaderboard(); await A.leaderboard();
  assert.equal(calls, 1);
  await A.signIn('github'); await A.leaderboard();
  assert.equal(calls, 2, 'a different viewer refetches');
  await A.setProfile({ showOnLeaderboard: false }); await A.leaderboard();
  assert.equal(calls, 3);
});

// ------------------------------------------------------------------ leaderboard rendering
test('leaderboard html: off / loading / error / guest / signed-in states, escaped names, medals', () => {
  const { ONA } = boot();
  const H = ONA.leaderboard.html;
  assert.match(H({ mode: 'off' }), /Coming soon/);
  assert.ok(!/data-signin/.test(H({ mode: 'off' })), 'no sign-in buttons without a backend');
  assert.match(H({ mode: 'loading' }), /aria-busy="true"/);
  assert.match(H({ mode: 'error' }), /data-lb-retry/);
  assert.match(H({ mode: 'error', authOnly: true, providers: ['google'] }), /Sign in with Google/);
  const data = { rows: [{ rank: 1, name: '<img src=x onerror=alert(1)>', xp: 52400, stars: 18, worlds: 6 }, { rank: 2, name: 'Captain Nova Vega', xp: 3000, stars: 4, worlds: 2, me: true }, { rank: 3, name: 'Pilot Ion-3', xp: 10, stars: 0, worlds: 0 }], me: { rank: 2, xp: 3000, visible: true }, total: 3 };
  const guest = H({ mode: 'ready', data, providers: ['google', 'github'] });
  assert.ok(!guest.includes('<img src=x'), 'names are escaped'); assert.ok(guest.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(guest, /Sign in with Google/); assert.match(guest, /Sign in with GitHub/);
  assert.ok(!/id="lb-show"/.test(guest), 'no toggle for guests');
  assert.equal((guest.match(/class="lb-row/g) || []).length, 3);
  assert.match(guest, /medal-1/); assert.match(guest, /52,400<small> XP/); assert.match(guest, /aria-label="18 stars"/); assert.match(guest, /6<small>\/6/);
  const me = H({ mode: 'ready', data, signedIn: true, showOnBoard: true, publicName: 'Captain Nova Vega' });
  assert.match(me, /#2 of 3/); assert.match(me, /id="lb-show" checked/); assert.match(me, /lb-row me/); assert.match(me, /Show me on the leaderboard/);
  const hidden = H({ mode: 'ready', data: Object.assign({}, data, { me: { rank: 2, xp: 3000, visible: false } }), signedIn: true, showOnBoard: false, publicName: 'X' });
  assert.match(hidden, /Hidden from the board/); assert.ok(!/id="lb-show" checked/.test(hidden));
  assert.match(H({ mode: 'ready', data: { rows: [], me: null, total: 0 } }), /Be the first/);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log('  ok  ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n       ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} account unit tests passed`);
process.exit(failed ? 1 : 0);
