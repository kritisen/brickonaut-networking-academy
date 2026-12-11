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
import assert from 'node:assert/strict';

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
    location: { protocol: 'https:', host: 'kritisen.github.io', origin: 'https://kritisen.github.io', pathname: '/brickonaut-networking-academy-v2/', search, hash: '', assign() {} },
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
function saveWith(ONA, fn) { const s = ONA.store._fresh(); s.created = 1000; fn(s); return s; }
test('merge: idempotent, commutative (settings aside), never lowers a monotone value', () => {
  const { ONA } = boot();
  const S = ONA.store;
  const a = saveWith(ONA, (s) => {
    s.xp = 500; s.bestStreak = 4; s.created = 2000; s.settings.musicVol = 0.1;
    s.levels[1] = { bestStars: 3, bestScore: 900, bestAccuracy: 0.9, plays: 2 }; s.levels[2] = { bestStars: 1, bestScore: 100, bestAccuracy: 0.5, plays: 1 };
    s.questions.q1 = { seen: 3, correct: 2, wrong: 1, earned: 2, possible: 3, totalMs: 9000, last: 50, box: 2, due: 70 };
    s.journeys.dns = { done: 1, firstTs: 40, lastTs: 40, firstTry: false, hints: 0 };
    s.sessions = [{ id: 'a1', ts: 10, xp: 100 }, { id: 'a2', ts: 30, xp: 400 }]; s.ship = { tier: 1, repairs: 2 };
  });
  const b = saveWith(ONA, (s) => {
    s.xp = 300; s.bestStreak = 9; s.created = 1500; s.settings.musicVol = 0.9;
    s.levels[1] = { bestStars: 2, bestScore: 1200, bestAccuracy: 0.95, plays: 5 }; s.levels[3] = { bestStars: 2, bestScore: 300, bestAccuracy: 0.8, plays: 1 };
    s.questions.q1 = { seen: 5, correct: 1, wrong: 4, earned: 1, possible: 5, totalMs: 4000, last: 80, box: 1, due: 80 };
    s.questions.q2 = { seen: 1, correct: 1, wrong: 0, earned: 1, possible: 1, totalMs: 1000, last: 20, box: 0, due: 0 };
    s.journeys.dns = { done: 2, firstTs: 60, lastTs: 90, firstTry: true, hints: 3 };
    s.sessions = [{ id: 'a1', ts: 10, xp: 100 }, { id: 'b1', ts: 20, xp: 50 }]; s.ship = { tier: 2, repairs: 1 };
  });
  const ab = S.merge(a, b), ba = S.merge(b, a);
  assert.ok(S.sameProgress(ab, ba), 'commutative apart from settings');
  assert.equal(ab.settings.musicVol, 0.1, 'local settings win'); assert.equal(ba.settings.musicVol, 0.9);
  assert.ok(S.sameProgress(S.merge(ab, ab), ab), 'idempotent');
  assert.ok(S.sameProgress(S.merge(a, a), S.normalize(a)), 'merge(a, a) = a');
  assert.deepEqual([ab.xp, ab.bestStreak, ab.created], [500, 9, 1500]);
  assert.deepEqual(plain(ab.levels[1]), { bestStars: 3, bestScore: 1200, bestAccuracy: 0.95, plays: 5 });
  assert.ok(ab.levels[2] && ab.levels[3], 'levels from both sides');
  assert.deepEqual(plain(ab.questions.q1), { seen: 5, correct: 2, wrong: 4, earned: 2, possible: 5, totalMs: 9000, last: 80, box: 1, due: 80 }, 'counters max, Leitner from the newer attempt');
  assert.ok(ab.questions.q2);
  assert.deepEqual(plain(ab.journeys.dns), { done: 2, firstTs: 40, lastTs: 90, firstTry: true, hints: 3 });
  assert.deepEqual(plain(ab.sessions.map((s) => s.id)), ['a1', 'b1', 'a2'], 'sessions: union by (id, ts), in time order');
  assert.deepEqual(plain(ab.ship), { tier: 2, repairs: 2 });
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
  const rand = () => saveWith(ONA, (s) => {
    s.xp = r(5000); s.bestStreak = r(30); s.created = 1 + r(100);
    ids.forEach((id) => { if (r(2)) s.questions[id] = { seen: r(9), correct: r(5), wrong: r(5), earned: r(5), possible: r(9), totalMs: r(9e4), last: r(1000), box: r(6), due: r(1000) }; });
    [1, 2, 3, 4, 5, 6].forEach((l) => { if (r(2)) s.levels[l] = { bestStars: r(4), bestScore: r(3000), bestAccuracy: r(100) / 100, plays: r(9) }; });
    s.sessions = Array.from({ length: r(150) }, (_, i) => ({ id: 's' + r(400), ts: i * 10 + r(5), xp: r(500) }));
  });
  for (let i = 0; i < 200; i++) {
    const a = rand(), b = rand(), m = S.merge(a, b);
    assert.ok(S.sameProgress(m, S.merge(b, a)));
    assert.ok(S.sameProgress(S.merge(m, a), m), 'absorbs its own inputs');
    assert.ok(m.sessions.length <= S.MAX_SESSIONS);
    assert.ok(m.xp >= a.xp && m.xp >= b.xp);
  }
});

test('merge: an old (pre-journeys, pre-ship) save merges cleanly; a newer client\'s unknown keys survive', () => {
  const { ONA } = boot();
  const old = { version: 1, created: 5, xp: 40, levels: {}, questions: { q: { seen: 1, correct: 1, wrong: 0, totalMs: 100, last: 3, box: 0, due: 0 } }, sessions: [] };
  const mine = saveWith(ONA, (s) => { s.xp = 10; s.futureThing = { a: 1 }; });
  const m = ONA.store.merge(mine, old);
  assert.equal(m.xp, 40); assert.equal(m.questions.q.earned, 1); assert.deepEqual(plain(m.futureThing), { a: 1 });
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
  await A.signIn('github');
  await assert.rejects(A.submitScore({ xp: 1 }), (e) => e.code === 'no_profile');
  await A.saveProfile({ pseudonym: 'Pilot Ion-3' });
  const r1 = await A.submitScore({ xp: 1e9, stars: 99, worlds: 99, answers: 10, journeys: 1 });
  assert.equal(r1.clamped, true);
  assert.deepEqual(plain(r1.score), { xp: 10 * 600 + 40, stars: 18, worlds: 6 }, 'xp <= answers x 600 + journeys x 40, stars <= 18, worlds <= 6');
  assert.equal((await A.submitScore({ xp: 1, answers: 1 })).code, 'rate_limited', 'second submit inside 30 s');
  now += 31e3;
  const r2 = await A.submitScore({ xp: 100, stars: 1, worlds: 1, answers: 5, journeys: 0 });
  assert.equal(r2.score.xp, 6040, 'all-time numbers never go down');
  now += 60e3;
  const r3 = await A.submitScore({ xp: 1e7, stars: 18, worlds: 6, answers: 1e6, journeys: 1 });
  assert.ok(r3.score.xp <= (10 + 91 + 500) * 600 + 40, 'answers grow at most 1/s + burst: ' + r3.score.xp);
  for (let i = 0; i < 300; i++) { now += 31e3; await A.submitScore({ xp: 1, answers: 1 }); }
  const db = A._db(); assert.ok(db.scores['mock-github-1'].count <= 200, 'daily cap');
});

test('mock adapter: leaderboard shows public fields only, ranks, hidden pilots, guests', async () => {
  const ls = storage(), t = boot({ ls });
  const A = t.ONA.mockBackend.create({}, { storage: ls });
  const guest = await A.leaderboard(50);
  assert.equal(guest.me, null); assert.ok(guest.rows.length >= 8);
  await A.signIn('google');
  await A.saveProfile({ pseudonym: 'Captain Nova Vega' });
  await A.submitScore({ xp: 20000, stars: 14, worlds: 5, answers: 200, journeys: 2 });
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
  const all = await A.exportData(); assert.equal(all.account.id, 'mock-google-1'); assert.ok(all.save === null && all.profile);
  await A.deleteAccount();
  assert.equal(A.session(), null);
  const after = A._db(); assert.ok(!after.users['mock-google-1'] && !after.profiles['mock-google-1'] && !after.scores['mock-google-1']);
  A._setOffline(true); await assert.rejects(A.leaderboard(), (e) => e.code === 'network');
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
  assert.equal((await A.submitScore({ xp: 1 })).code, 'rate_limited');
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
  // nothing on the device (outside the fake server's own table) holds the email
  for (const [k, v] of a.ls.mem) assert.ok(!/example\.com/.test(v), 'email stored on the device in ' + k);
  assert.ok(!JSON.stringify(st).includes('example.com'));
});

test('account: second device merges per entity, so neither device loses progress', async () => {
  const shared = new Map();
  const a = await device(shared);
  play(a.ONA, someIds(a.ONA, 4, 0)); a.ONA.store.levelRec(1).bestStars = 3; a.ONA.store.save();
  await a.ONA.account.signIn('google');
  const b = await device(shared);
  play(b.ONA, someIds(b.ONA, 4, 20)); b.ONA.store.levelRec(2).bestStars = 2; b.ONA.store.state.xp = 50; b.ONA.store.save();
  await b.ONA.account.signIn('google');
  const qb = Object.keys(b.ONA.store.state.questions).sort();
  assert.deepEqual(plain(qb), plain([...someIds(a.ONA, 4, 0), ...someIds(a.ONA, 4, 20)].sort()), 'device B now has both devices\' questions');
  assert.deepEqual([b.ONA.store.levelRec(1).bestStars, b.ONA.store.levelRec(2).bestStars], [3, 2]);
  assert.equal(b.ONA.store.state.xp, 400, 'xp = max, never added twice');
  assert.ok(b.ls.mem.has('bna.v2.progress.backup'), 'the pre-merge local copy is backed up');
  // A plays on; at its next boundary it picks up B's progress too
  play(a.ONA, someIds(a.ONA, 1, 40));
  await a.ONA.account.boundary('run-end');
  assert.equal(a.ONA.store.levelRec(2).bestStars, 2);
  assert.equal(Object.keys(a.ONA.store.state.questions).length, 9);
  assert.equal(a.ONA.account.adapter()._db().saves['mock-google-1'].rev, 3);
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
