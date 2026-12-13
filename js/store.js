/* Progress persistence (localStorage), Leitner repair bay, session log, derived stats. */
(function (ONA) {
  'use strict';
  // The game (with accounts, internally "v2") now serves at the URL where earlier releases ("v1") ran, so returning
  // players' browsers hold the v1 save in this same localStorage. v2 keeps its own keys (prefix 'bna.v2.', keep these
  // names: renaming them would orphan saves), and the first time it starts without a save of its own it copies the
  // v1 save ('ona.progress.v1', from the game's original name) once, read-only: v1's keys are never written or
  // deleted. The save format itself is unchanged (`version` 1), so exported files move freely between releases.
  // Imported save files are matched on `version`, not on the game name.
  var KEY = 'bna.v2.progress';
  var V1_KEY = 'ona.progress.v1';
  var IMPORT_MARK = 'bna.v2.importedV1';          // set once the v1 save has been copied (or found unreadable)
  var VERSION = 1;
  // Leitner box review intervals (hours). Box 1 = due immediately. Correct in box 5 = repaired (box 0).
  var BOX_HOURS = [0, 0, 4, 24, 72, 168];
  var MAX_SESSIONS = 200;
  // Audio: `muted` is the master mute-all (M key, mute button). `music` / `sfx` toggle each layer (N key toggles music).
  // Free roam is on by default. `freeRoamSet` records that the player chose a value in Settings (see migrateSettings).
  // `journeySpeed` multiplies the holo-sim journey autoplay pace (1 = the default pace).
  // `analytics` = Settings → Share anonymous usage stats (see js/analytics.js). Saves from before it get the default (on).
  // `analyticsConsent` = the player's explicit answer: 'granted' | 'denied' | null (never answered; the EU/UK prompt
  // asks). The switch and the prompt both write it, and `analytics` always follows a non-null answer.
  var DEFAULT_SETTINGS = { freeRoam: true, freeRoamSet: false, muted: false, music: true, sfx: true, musicVol: 0.5, sfxVol: 0.8, motion: 'auto', journeySpeed: 1, analytics: true, analyticsConsent: null };
  var CONSENTS = ['granted', 'denied'];
  var MOTIONS = ['auto', 'reduce', 'full'];
  var JOURNEY_SPEEDS = [1, 1.5, 2];

  // Settings migration (same save version). Old saves only had { freeRoam, muted, motion }:
  // keep their mute-all choice and switch the new music/SFX layers on at default volume.
  // Every field is type-checked so a hand-edited or corrupt import can't break audio or motion.
  // Free roam: saves from before it defaulted on always stored `freeRoam: false` (the old default was written on
  // first save), so "turned off on purpose" can't be told apart from "never touched". Those saves have no
  // `freeRoamSet` flag, and they move to the new default (on). From now on, changing the switch sets the flag,
  // and a flagged value is always kept, on or off.
  function migrateSettings(st) {
    st = st && typeof st === 'object' && !Array.isArray(st) ? st : {};
    var bool = function (k) { return typeof st[k] === 'boolean' ? st[k] : DEFAULT_SETTINGS[k]; };
    var vol = function (k) { var v = st[k]; return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(1, v)) : DEFAULT_SETTINGS[k]; };
    var chosen = st.freeRoamSet === true && typeof st.freeRoam === 'boolean';
    // Saves from before the consent field: a switch turned off (the default was on) was an explicit "no"; a switch
    // still on was never answered, so EU/UK players get asked once.
    var consent = CONSENTS.indexOf(st.analyticsConsent) >= 0 ? st.analyticsConsent : st.analytics === false ? 'denied' : null;
    return {
      freeRoam: chosen ? st.freeRoam : DEFAULT_SETTINGS.freeRoam, freeRoamSet: chosen,
      muted: bool('muted'), music: bool('music'), sfx: bool('sfx'),
      musicVol: vol('musicVol'), sfxVol: vol('sfxVol'),
      motion: MOTIONS.indexOf(st.motion) >= 0 ? st.motion : DEFAULT_SETTINGS.motion,
      journeySpeed: JOURNEY_SPEEDS.indexOf(st.journeySpeed) >= 0 ? st.journeySpeed : DEFAULT_SETTINGS.journeySpeed,
      analytics: consent ? consent === 'granted' : DEFAULT_SETTINGS.analytics, analyticsConsent: consent
    };
  }

  function fresh() {
    return {
      version: VERSION,
      created: Date.now(),
      settings: migrateSettings({}),
      xp: 0,
      bestStreak: 0,
      shipAt: 1,
      levels: {},
      questions: {},
      journeys: {},
      sessions: [],
      ship: { tier: 0, repairs: 0 }
    };
  }

  // Ship record (same save version). `tier` = the highest cosmetic tier already celebrated; `repairs` = modules
  // fully repaired (a Repair Bay card cleared from bay 5). Old saves have no `ship`: they start at the tier their
  // stars already earn (so no fake "upgrade" fanfare on first load). Corrupt values are coerced the same way.
  function starsOf(s) {
    var n = 0;
    (ONA.LEVELS || []).forEach(function (l) { var r = s.levels && s.levels[l.id]; if (!l.bonus && r && typeof r.bestStars === 'number') n += r.bestStars; });
    return n;
  }
  function migrateShip(ship, s) {
    var earned = ONA.ship ? ONA.ship.tierFor(starsOf(s)).index : 0;
    var max = ONA.ship ? ONA.ship.TIERS.length - 1 : 4;
    ship = ship && typeof ship === 'object' && !Array.isArray(ship) ? ship : {};
    var tier = Number.isInteger(ship.tier) && ship.tier >= 0 && ship.tier <= max ? ship.tier : earned;
    var repairs = Number.isInteger(ship.repairs) && ship.repairs >= 0 ? ship.repairs : 0;
    return { tier: tier, repairs: repairs };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return importV1() || fresh();
      return normalize(JSON.parse(raw));
    } catch (e) {
      console.warn('ONA: progress unreadable, starting fresh', e);
      return fresh();
    }
  }

  // One-time, read-only copy of the v1 save into v2's own key. Runs only while v2 has no save AND the import mark
  // is missing, so clearing v2's progress later never brings the v1 copy back. v1's key is only ever read.
  function importV1() {
    store.importedV1 = false;
    if (localStorage.getItem(IMPORT_MARK)) return null;
    var raw = localStorage.getItem(V1_KEY);
    if (!raw) return null;
    var s = null;
    try { s = normalize(JSON.parse(raw)); } catch (e) { console.warn('ONA: v1 save unreadable, not imported', e); }
    try {
      if (s) localStorage.setItem(KEY, JSON.stringify(s));
      localStorage.setItem(IMPORT_MARK, JSON.stringify({ ts: Date.now(), ok: !!s }));
    } catch (e) { /* storage full or blocked: play on from memory */ }
    store.importedV1 = !!s;
    return s;
  }

  // ------------------------------------------------ merge (cloud save, two devices)
  // Deterministic per-entity merge of two saves (see README → Accounts → Cloud save). Pure: neither input changes.
  //
  // Cumulative counters (xp, every question's seen/correct/wrong/earned/possible/totalMs, level plays, journey
  // done/hints, ship repairs) are ADDED across devices, without double counting, through a per-device ledger kept in
  // the save (`dev`): dev[deviceId] holds only what that device earned. Only that device ever raises its own entry,
  // so merging takes the max per device per counter (idempotent: merging a copy again changes nothing), and the
  // totals the game reads are the sum over devices. The game code never touches the ledger: attribute(s, id)
  // assigns whatever the totals hold beyond the other devices' entries to `id` (that is exactly what this device
  // added since its last merge), and is run on both sides before merging. `device` = the device that wrote the save.
  //   e.g. shared baseline 100 XP (dev {A: 100}); A earns 50 → {A: 150}; B earns 60 → {A: 100, B: 60};
  //        merge → {A: 150, B: 60} = 210 XP on both devices, and merging again stays 210.
  // Best-of fields keep the max: level bestStars / bestScore / bestAccuracy, bestStreak, shipAt, ship.tier.
  // questions: box / due / last from the newer attempt. journeys: firstTs min (non-zero), lastTs max, firstTry OR.
  // sessions: union by (id, ts) (immutable run ids), oldest dropped past MAX_SESSIONS. created: min.
  // settings: the LOCAL copy (`a`): volume, motion, ... stay per device.
  // A save without a ledger (guest, v1-imported, pre-ledger) is never credited to a device: see BASELINE below.
  // merge(a, a) equals a, and merge(a, b) equals merge(b, a) apart from `settings` / `device`.
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
  function maxOf(x, y, k) { return Math.max(num(x && x[k]), num(y && y[k])); }
  var QC = ['seen', 'correct', 'wrong', 'earned', 'possible', 'totalMs'];     // per-question counters (ledger order)
  var UNATTRIBUTED = 'unattributed';
  function r9(x) { return Math.round(num(x) * 1e9) / 1e9; }                   // fractional partial credit, no float drift
  function pos(x) { x = r9(x); return x > 0 ? x : 0; }
  function obj(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; }
  // A clean ledger entry: { xp, repairs, q: { id: [6 counters] }, lv: { id: plays }, j: { id: [done, hints] } }
  function cleanEntry(e) {
    e = obj(e);
    var out = { xp: pos(e.xp), repairs: pos(e.repairs), q: {}, lv: {}, j: {} };
    Object.keys(obj(e.q)).forEach(function (id) { var v = e.q[id]; if (Array.isArray(v)) out.q[id] = QC.map(function (_, i) { return pos(v[i]); }); });
    Object.keys(obj(e.lv)).forEach(function (id) { var p = pos(e.lv[id]); if (p) out.lv[id] = p; });
    Object.keys(obj(e.j)).forEach(function (id) { var v = e.j[id]; if (Array.isArray(v)) out.j[id] = [pos(v[0]), pos(v[1])]; });
    return out;
  }
  function cleanLedger(dev) { var out = {}; Object.keys(obj(dev)).forEach(function (id) { if (id) out[id] = cleanEntry(dev[id]); }); return out; }
  // Sum of the ledger, optionally without one device.
  function ledgerSum(dev, except) {
    var t = { xp: 0, repairs: 0, q: {}, lv: {}, j: {} };
    Object.keys(dev).forEach(function (id) {
      if (id === except) return;
      var e = dev[id];
      t.xp = r9(t.xp + e.xp); t.repairs = r9(t.repairs + e.repairs);
      Object.keys(e.q).forEach(function (q) { var s = t.q[q] || (t.q[q] = [0, 0, 0, 0, 0, 0]); e.q[q].forEach(function (v, i) { s[i] = r9(s[i] + v); }); });
      Object.keys(e.lv).forEach(function (l) { t.lv[l] = r9((t.lv[l] || 0) + e.lv[l]); });
      Object.keys(e.j).forEach(function (j) { var s = t.j[j] || (t.j[j] = [0, 0]); s[0] = r9(s[0] + e.j[j][0]); s[1] = r9(s[1] + e.j[j][1]); });
    });
    return t;
  }
  // Give `id` everything in the totals beyond the other devices' ledger entries (mutates and returns s).
  function attribute(s, id) {
    id = id || s.device || UNATTRIBUTED;
    var dev = s.dev = cleanLedger(s.dev), o = ledgerSum(dev, id), me = { xp: pos(num(s.xp) - o.xp), repairs: pos(num(s.ship && s.ship.repairs) - o.repairs), q: {}, lv: {}, j: {} };
    Object.keys(obj(s.questions)).forEach(function (q) {
      var r = s.questions[q], base = o.q[q] || [0, 0, 0, 0, 0, 0];
      var v = QC.map(function (k, i) { return pos(num(r[k]) - base[i]); });
      if (v.some(function (x) { return x > 0; })) me.q[q] = v;
    });
    Object.keys(obj(s.levels)).forEach(function (l) { var p = pos(num(s.levels[l] && s.levels[l].plays) - (o.lv[l] || 0)); if (p) me.lv[l] = p; });
    Object.keys(obj(s.journeys)).forEach(function (j) {
      var r = s.journeys[j], base = o.j[j] || [0, 0], v = [pos(num(r && r.done) - base[0]), pos(num(r && r.hints) - base[1])];
      if (v[0] || v[1]) me.j[j] = v;
    });
    var empty = !me.xp && !me.repairs && !Object.keys(me.q).length && !Object.keys(me.lv).length && !Object.keys(me.j).length;
    if (!(empty && !dev[id])) dev[id] = me;      // no empty entry for a device that never added anything
    s.device = id;
    return s;
  }
  function mergeLedgers(x, y) {
    var out = {};
    keysOf(x, y).forEach(function (id) {
      var a = x[id], b = y[id];
      if (!a || !b) { out[id] = clone(a || b); return; }
      var e = { xp: Math.max(a.xp, b.xp), repairs: Math.max(a.repairs, b.repairs), q: {}, lv: {}, j: {} };
      keysOf(a.q, b.q).forEach(function (q) { e.q[q] = QC.map(function (_, i) { return Math.max(a.q[q] ? a.q[q][i] : 0, b.q[q] ? b.q[q][i] : 0); }); });
      keysOf(a.lv, b.lv).forEach(function (l) { e.lv[l] = Math.max(a.lv[l] || 0, b.lv[l] || 0); });
      keysOf(a.j, b.j).forEach(function (j) { e.j[j] = [0, 1].map(function (i) { return Math.max(a.j[j] ? a.j[j][i] : 0, b.j[j] ? b.j[j][i] : 0); }); });
      out[id] = e;
    });
    return out;
  }
  // ---- pre-ledger saves (a guest or v1-imported save, or one written before the ledger existed)
  // Their cumulative totals can't be split by device, and two such copies may well hold the SAME progress (a copy of
  // a copy), so they are never added up. Instead they are reconciled ONCE into a single shared `baseline` ledger
  // entry with the old max / union rule, and only changes made after that get attributed to a device.
  var BASELINE = 'baseline';
  function hasLedger(s) { return !!s && !!s.dev && typeof s.dev === 'object' && !Array.isArray(s.dev); }
  function isEmptyEntry(e) { return !e.xp && !e.repairs && !Object.keys(e.q).length && !Object.keys(e.lv).length && !Object.keys(e.j).length; }
  // The save's cumulative totals, shaped like a ledger entry.
  function totalsOf(s) {
    var e = { xp: pos(s.xp), repairs: pos(s.ship && s.ship.repairs), q: {}, lv: {}, j: {} };
    Object.keys(obj(s.questions)).forEach(function (q) { var r = s.questions[q], v = QC.map(function (k) { return pos(r && r[k]); }); if (v.some(function (x) { return x > 0; })) e.q[q] = v; });
    Object.keys(obj(s.levels)).forEach(function (l) { var p = pos(s.levels[l] && s.levels[l].plays); if (p) e.lv[l] = p; });
    Object.keys(obj(s.journeys)).forEach(function (j) { var r = s.journeys[j], v = [pos(r && r.done), pos(r && r.hints)]; if (v[0] || v[1]) e.j[j] = v; });
    return e;
  }
  function combine(x, y, f) {                    // counter-wise f(x, y) over two entries
    var e = { xp: f(x.xp, y.xp), repairs: f(x.repairs, y.repairs), q: {}, lv: {}, j: {} };
    keysOf(x.q, y.q).forEach(function (q) { var v = QC.map(function (_, i) { return f(x.q[q] ? x.q[q][i] : 0, y.q[q] ? y.q[q][i] : 0); }); if (v.some(function (n) { return n > 0; })) e.q[q] = v; });
    keysOf(x.lv, y.lv).forEach(function (l) { var p = f(x.lv[l] || 0, y.lv[l] || 0); if (p > 0) e.lv[l] = p; });
    keysOf(x.j, y.j).forEach(function (j) { var v = [0, 1].map(function (i) { return f(x.j[j] ? x.j[j][i] : 0, y.j[j] ? y.j[j][i] : 0); }); if (v[0] > 0 || v[1] > 0) e.j[j] = v; });
    return e;
  }
  var EMPTY = { xp: 0, repairs: 0, q: {}, lv: {}, j: {} };
  // A ledger that also covers totals `t`: whatever t holds beyond the ledger's sum goes into the baseline entry.
  function withBaseline(dev, t) {
    var d = clone(dev), extra = combine(t, ledgerSum(d, null), function (x, y) { return pos(x - y); });
    if (!isEmptyEntry(extra)) d[BASELINE] = combine(d[BASELINE] || EMPTY, extra, function (x, y) { return r9(x + y); });
    return d;
  }
  // Give a pre-ledger save a ledger: all of its totals become the baseline (no device is credited with them).
  function adoptLedger(s) {
    if (hasLedger(s)) return s;
    var t = totalsOf(s);
    s.dev = {}; if (!isEmptyEntry(t)) s.dev[BASELINE] = t;
    return s;
  }
  function merge(local, remote) {
    var a = normalize(clone(local)), b = normalize(clone(remote));
    var la = hasLedger(a), lb = hasLedger(b);
    if (la) attribute(a);                      // a ledgered save's unexplained totals belong to the device that wrote it
    if (lb) attribute(b);
    if (!la && !lb) {                           // two pre-ledger copies: ONE shared baseline = the old max / union
      var base = combine(totalsOf(a), totalsOf(b), Math.max);
      a.dev = {}; if (!isEmptyEntry(base)) a.dev[BASELINE] = base;
      b.dev = clone(a.dev);
    } else if (!la) a.dev = withBaseline(b.dev, totalsOf(a));
    else if (!lb) b.dev = withBaseline(a.dev, totalsOf(b));
    var out = {};
    // unknown top-level keys (a newer client's additions) survive: remote first, local wins
    Object.keys(b).concat(Object.keys(a)).forEach(function (k) { out[k] = (k in a ? a : b)[k]; });
    out.version = VERSION;
    out.created = Math.min(a.created > 0 ? a.created : Infinity, b.created > 0 ? b.created : Infinity);
    if (!isFinite(out.created)) out.created = Date.now();
    out.settings = a.settings;
    out.device = a.device;
    out.dev = mergeLedgers(a.dev, b.dev);
    var T = ledgerSum(out.dev, null);           // the cumulative totals: sum over devices
    out.xp = T.xp; out.bestStreak = maxOf(a, b, 'bestStreak'); out.shipAt = Math.max(1, maxOf(a, b, 'shipAt'));
    out.levels = {};
    keysOf(a.levels, b.levels).forEach(function (id) {
      var x = a.levels[id], y = b.levels[id];
      out.levels[id] = { bestStars: maxOf(x, y, 'bestStars'), bestScore: maxOf(x, y, 'bestScore'), bestAccuracy: maxOf(x, y, 'bestAccuracy'), plays: T.lv[id] || 0 };
    });
    out.questions = {};
    keysOf(a.questions, b.questions).forEach(function (id) {
      var x = a.questions[id], y = b.questions[id], c = T.q[id] || [0, 0, 0, 0, 0, 0];
      // the newer attempt owns the Leitner position; a tie picks the higher box (then the later due) on both sides
      var newer = !x || !y ? (x || y) : x.last !== y.last ? (x.last > y.last ? x : y) : (x.box !== y.box ? (x.box > y.box ? x : y) : (x.due >= y.due ? x : y));
      var r = {};
      QC.forEach(function (k, i) { r[k] = c[i]; });
      r.last = maxOf(x, y, 'last'); r.box = newer.box; r.due = newer.due;
      out.questions[id] = r;
    });
    out.journeys = {};
    keysOf(a.journeys, b.journeys).forEach(function (id) {
      var x = a.journeys[id] || {}, y = b.journeys[id] || {}, c = T.j[id] || [0, 0];
      var firsts = [x.firstTs, y.firstTs].filter(function (t) { return t > 0; });
      out.journeys[id] = { done: c[0], firstTs: firsts.length ? Math.min.apply(null, firsts) : 0, lastTs: maxOf(x, y, 'lastTs'),
        firstTry: x.firstTry === true || y.firstTry === true, hints: c[1] };
    });
    // the same (id, ts) on both sides is one session; if the copies differ, the larger one (by stable JSON) is kept
    // on both sides, so the result doesn't depend on which device merges
    var seen = {}, sessions = [];
    a.sessions.concat(b.sessions).forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var k = String(s.id) + '|' + String(s.ts);
      if (!seen[k]) { seen[k] = { s: s, j: stable(s) }; sessions.push(k); return; }
      var j = stable(s); if (j > seen[k].j) seen[k] = { s: s, j: j };
    });
    sessions = sessions.map(function (k) { return clone(seen[k].s); });
    sessions.sort(function (p, q) { return num(p.ts) - num(q.ts) || (String(p.id) < String(q.id) ? -1 : String(p.id) > String(q.id) ? 1 : 0); });
    out.sessions = sessions.slice(-MAX_SESSIONS);
    out.ship = { tier: maxOf(a.ship, b.ship, 'tier'), repairs: T.repairs };
    return out;
  }
  function keysOf(x, y) {
    var k = Object.keys(x || {}); Object.keys(y || {}).forEach(function (i) { if (k.indexOf(i) < 0) k.push(i); });
    return k.sort();
  }
  // Stable JSON (sorted keys) for "did anything change?" checks.
  function stable(x) {
    if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']';
    if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(x[k]); }).join(',') + '}';
    return JSON.stringify(x === undefined ? null : x);
  }
  // Same progress, ignoring per-device settings and which device wrote it? (ledgers compared after attribution)
  function sameProgress(a, b) {
    var x = clone(a), y = clone(b);
    if (x.dev || y.dev) { attribute(adoptLedger(x)); attribute(adoptLedger(y)); }
    delete x.settings; delete y.settings; delete x.device; delete y.device;
    return stable(x) === stable(y);
  }
  // Anything worth keeping (answers, stars, journeys, XP)?
  function hasProgress(s) {
    return !!s && (num(s.xp) > 0 || (s.sessions || []).length > 0 || Object.keys(s.questions || {}).length > 0 ||
      Object.keys(s.journeys || {}).some(function (id) { return s.journeys[id] && s.journeys[id].done > 0; }));
  }
  // The public leaderboard numbers of a save: all-time XP, stars, worlds cleared (>= 1 star), plus two plausibility
  // inputs the server clamps against (graded answers, journeys finished). Nothing else leaves the device for it.
  function summary(s) {
    var stars = 0, worlds = 0, answers = 0, journeys = 0;
    (ONA.LEVELS || []).forEach(function (l) {
      var r = s.levels && s.levels[l.id];
      if (l.bonus || !r) return;
      stars += Math.max(0, Math.min(3, num(r.bestStars)));
      if (r.bestStars >= 1) worlds++;
    });
    Object.keys(s.questions || {}).forEach(function (id) { answers += num(s.questions[id] && s.questions[id].seen); });
    Object.keys(s.journeys || {}).forEach(function (id) { if (s.journeys[id] && s.journeys[id].done > 0) journeys++; });
    return { xp: Math.max(0, Math.floor(num(s.xp))), stars: stars, worlds: worlds, answers: answers, journeys: journeys };
  }

  function normalize(s) {
    if (!s || typeof s !== 'object' || s.version !== VERSION) throw new Error('Not a Brickonaut Networking Academy v1 save');
    var f = fresh(), rawShip = s.ship;          // read before defaults fill it in (see migrateShip)
    Object.keys(f).forEach(function (k) { if (s[k] === undefined) s[k] = f[k]; });
    s.settings = migrateSettings(s.settings);
    if (!Array.isArray(s.sessions)) s.sessions = [];
    migrate(s);
    s.ship = migrateShip(rawShip, s);
    return s;
  }

  // Additive migration (same save version): older saves stored only whole correct/wrong counts.
  // `earned` = sum of fractional scores (multipart partial credit); `possible` = graded attempts.
  function migrate(s) {
    Object.keys(s.questions || {}).forEach(function (id) {
      var r = s.questions[id];
      if (!r || typeof r !== 'object') { delete s.questions[id]; return; }
      ['seen', 'correct', 'wrong', 'totalMs', 'last', 'box', 'due'].forEach(function (k) { if (typeof r[k] !== 'number' || !isFinite(r[k])) r[k] = 0; });
      if (typeof r.earned !== 'number' || !isFinite(r.earned)) r.earned = r.correct;
      if (typeof r.possible !== 'number' || !isFinite(r.possible)) r.possible = r.seen;
    });
    migrateJourneys(s);
    return s;
  }

  // Holo-sim journeys (additive, same save version): { id: { done, firstTs, lastTs, firstTry, hints } }.
  // Saves from before journeys get an empty map; corrupt entries are dropped or coerced.
  var JOURNEY_XP = 40;
  function migrateJourneys(s) {
    var j = s.journeys;
    if (!j || typeof j !== 'object' || Array.isArray(j)) j = s.journeys = {};
    Object.keys(j).forEach(function (id) {
      var r = j[id];
      if (!r || typeof r !== 'object' || Array.isArray(r)) { delete j[id]; return; }
      ['done', 'firstTs', 'lastTs', 'hints'].forEach(function (k) { r[k] = typeof r[k] === 'number' && isFinite(r[k]) && r[k] >= 0 ? Math.floor(r[k]) : 0; });
      r.firstTry = r.firstTry === true;
    });
    return s;
  }

  var store = (ONA.store = { state: null, BOX_HOURS: BOX_HOURS, DEFAULT_SETTINGS: DEFAULT_SETTINGS, JOURNEY_XP: JOURNEY_XP, JOURNEY_SPEEDS: JOURNEY_SPEEDS, _migrate: migrate, _migrateSettings: migrateSettings, _migrateShip: migrateShip, _fresh: fresh,
    KEY: KEY, V1_KEY: V1_KEY, IMPORT_MARK: IMPORT_MARK, VERSION: VERSION, MAX_SESSIONS: MAX_SESSIONS, importedV1: false,
    merge: merge, sameProgress: sameProgress, attribute: function (s, id) { return attribute(s, id); }, hasLedger: hasLedger, adoptLedger: adoptLedger, BASELINE: BASELINE,
    // the safe way for a device to take credit: a pre-ledger save first becomes the shared baseline, then only
    // changes beyond it are attributed to `id`
    claim: function (s, id) { return attribute(adoptLedger(s), id); }, ledgerSum: function (s) { return ledgerSum(cleanLedger(s && s.dev), null); }, hasProgress: hasProgress, summary: summary, normalize: function (s) { return normalize(clone(s)); },
    onSave: null });
  store.now = function () { return Date.now(); };   // overridable in tests

  store.init = function () { store.state = load(); };
  // kind: 'settings' for a settings-only write (per device, never synced); anything else is progress.
  // onSave (js/account.js) only marks the cloud copy as stale; syncing waits for a session boundary.
  store.save = function (kind) {
    try { localStorage.setItem(KEY, JSON.stringify(store.state)); }
    catch (e) { console.warn('ONA: could not save progress', e); }
    if (store.onSave) { try { store.onSave(kind || 'progress'); } catch (e) { /* the save itself already happened */ } }
  };
  // Adopt a whole save (a cloud merge result): normalized, saved, reported as kind 'sync' (not a local edit).
  store.replace = function (s) { var keep = store.state && store.state.settings; store.state = normalize(clone(s)); if (keep) store.state.settings = keep; store.save('sync'); return store.state; };
  // "Also clear this device": drop v2's progress (settings stay). The v1 save and the import mark are left alone,
  // so the v1 copy is not imported again.
  store.clearDevice = function () { var keep = store.state.settings; store.state = fresh(); store.state.settings = keep; store.save('clear'); };

  // Read or write one setting. Writes go through migrateSettings, so bad values are coerced
  // (volumes clamped to 0..1, unknown motion → 'auto') before they're saved.
  store.setting = function (k, v, opts) {
    if (v === undefined) return store.state.settings[k];
    var next = {}; Object.keys(store.state.settings).forEach(function (x) { next[x] = store.state.settings[x]; });
    next[k] = v;
    if (k === 'freeRoam') next.freeRoamSet = true;     // an explicit choice, kept from now on
    // the usage-stats switch is an explicit answer too (non-booleans are ignored and coerced away below)
    if (k === 'analytics' && typeof v === 'boolean') next.analyticsConsent = v ? 'granted' : 'denied';
    if (k === 'analyticsConsent' && v === null) next.analytics = DEFAULT_SETTINGS.analytics;   // back to "not answered"
    store.state.settings = migrateSettings(next);
    if (!(opts && opts.noSave)) store.save('settings');
    return store.state.settings[k];
  };

  store.levelRec = function (id) {
    var l = store.state.levels[id];
    if (!l) l = store.state.levels[id] = { bestStars: 0, bestScore: 0, bestAccuracy: 0, plays: 0 };
    return l;
  };

  store.qRec = function (id) {
    var q = store.state.questions[id];
    if (!q) q = store.state.questions[id] = { seen: 0, correct: 0, wrong: 0, earned: 0, possible: 0, totalMs: 0, last: 0, box: 0, due: 0 };
    return q;
  };

  // Record one graded attempt. score in [0,1] (multipart partial credit), correct = score === 1.
  // Leitner: a miss always (re)enters box 1, due now. A hit promotes a card already in the bay
  // ONLY when it is due, so off-schedule practice ("Drill all damaged", missions, drills) never skips boxes.
  store.recordAnswer = function (q, score, ms) {
    var r = store.qRec(q.id), now = store.now(), wasBox = r.box;
    score = Math.max(0, Math.min(1, +score || 0));
    r.seen++;
    r.possible++;
    r.earned += score;
    r.totalMs += ms || 0;
    r.last = now;
    var correct = score >= 1;
    if (correct) r.correct++; else r.wrong++;
    if (!correct) { r.box = 1; r.due = now; }
    else if (r.box > 0 && r.due <= now) {
      r.box = r.box >= 5 ? 0 : r.box + 1;
      r.due = r.box ? now + BOX_HOURS[r.box] * 3600e3 : 0;
    }
    if (wasBox > 0 && r.box === 0) store.state.ship.repairs++;      // module part fully repaired
    return r;
  };

  // ------------------------------------------------ ship progression
  store.shipTier = function () { return ONA.ship.tierFor(store.totals().stars); };
  // If stars have earned a higher tier than the one already celebrated, record it and return { from, to }.
  store.claimShipUpgrade = function () {
    var now = store.shipTier().index, had = store.state.ship.tier;
    if (now <= had) return null;
    store.state.ship.tier = now; store.save();
    return { from: had, to: now };
  };
  // Accuracy helpers used everywhere (Captain's Log KPIs, topics, sectors, weakest list).
  store.acc = function (earned, possible) { return possible ? earned / possible : null; };

  store.unlocked = function (level) {
    if (level.bonus) return true;
    if (level.id === 1 || store.state.settings.freeRoam) return true;
    var prev = ONA.LEVELS.filter(function (l) { return !l.bonus && l.id < level.id; }).sort(function (a, b) { return b.id - a.id; })[0];
    return !prev || store.levelRec(prev.id).bestStars >= 2;
  };

  store.addSession = function (s) {
    store.state.sessions.push(s);
    if (store.state.sessions.length > MAX_SESSIONS) store.state.sessions.splice(0, store.state.sessions.length - MAX_SESSIONS);
    store.save();
  };

  // ------------------------------------------------ repair bay
  store.bay = function () {
    var now = store.now(), boxes = [0, 0, 0, 0, 0, 0], due = [];
    Object.keys(store.state.questions).forEach(function (id) {
      var r = store.state.questions[id];
      if (!r.box || !ONA.util.qById(id)) return;
      boxes[r.box]++;
      if (r.due <= now) due.push(id);
    });
    var total = boxes.reduce(function (a, b) { return a + b; }, 0);
    return { boxes: boxes, due: due, total: total };
  };
  store.bayAll = function () {
    return Object.keys(store.state.questions).filter(function (id) { return store.state.questions[id].box > 0 && ONA.util.qById(id); });
  };

  // ------------------------------------------------ derived stats
  store.topicStats = function () {
    var t = {};
    Object.keys(ONA.TOPICS).forEach(function (k) { t[k] = { topic: k, correct: 0, earned: 0, possible: 0, seen: 0, ms: 0 }; });
    Object.keys(store.state.questions).forEach(function (id) {
      var q = ONA.util.qById(id); if (!q || !t[q.topic]) return;
      var r = store.state.questions[id], s = t[q.topic];
      s.correct += r.correct; s.earned += r.earned; s.possible += r.possible; s.seen += r.seen; s.ms += r.totalMs;
    });
    return Object.keys(t).map(function (k) { var s = t[k]; s.acc = store.acc(s.earned, s.possible); return s; });
  };

  // Per-level ("sector") accuracy for the radar.
  store.levelStats = function () {
    var out = {};
    Object.keys(store.state.questions).forEach(function (id) {
      var q = ONA.util.qById(id); if (!q) return;
      var r = store.state.questions[id], s = out[q.level] = out[q.level] || { earned: 0, possible: 0 };
      s.earned += r.earned; s.possible += r.possible;
    });
    Object.keys(out).forEach(function (k) { out[k].acc = store.acc(out[k].earned, out[k].possible); });
    return out;
  };

  store.typeStats = function () {
    var t = {};
    Object.keys(store.state.questions).forEach(function (id) {
      var q = ONA.util.qById(id); if (!q) return;
      var r = store.state.questions[id];
      var s = t[q.type] = t[q.type] || { type: q.type, seen: 0, ms: 0, correct: 0, earned: 0, possible: 0 };
      s.seen += r.seen; s.ms += r.totalMs; s.correct += r.correct; s.earned += r.earned; s.possible += r.possible;
    });
    return t;
  };

  store.totals = function () {
    var seen = 0, correct = 0, earned = 0, possible = 0, ms = 0;
    Object.keys(store.state.questions).forEach(function (id) {
      var r = store.state.questions[id]; seen += r.seen; correct += r.correct; earned += r.earned; possible += r.possible; ms += r.totalMs;
    });
    var stars = 0;
    ONA.LEVELS.forEach(function (l) { if (!l.bonus) stars += store.levelRec(l.id).bestStars; });
    return { seen: seen, correct: correct, earned: earned, possible: possible, acc: store.acc(earned, possible), ms: ms, stars: stars, xp: store.state.xp, bestStreak: store.state.bestStreak, sessions: store.state.sessions.length };
  };

  // Rank ladder for the HUD.
  var RANKS = [[0, 'Cadet'], [1500, 'Ensign'], [4000, 'Lieutenant'], [8000, 'Lt. Commander'], [14000, 'Commander'], [22000, 'Captain'], [32000, 'Fleet Admiral']];
  store.rank = function (xp) {
    var i = 0; while (i + 1 < RANKS.length && xp >= RANKS[i + 1][0]) i++;
    var lo = RANKS[i][0], hi = RANKS[i + 1] ? RANKS[i + 1][0] : lo;
    return { name: RANKS[i][1], index: i, progress: hi > lo ? (xp - lo) / (hi - lo) : 1, next: RANKS[i + 1] ? RANKS[i + 1][1] : null, toNext: hi - xp };
  };

  // ------------------------------------------------ holo-sim journeys
  store.journeyRec = function (id) {
    var j = store.state.journeys || (store.state.journeys = {});
    return j[id] || (j[id] = { done: 0, firstTs: 0, lastTs: 0, firstTry: false, hints: 0 });
  };
  // Finishing = answering the end-of-journey check correctly. XP badge only on the first completion.
  store.completeJourney = function (id, firstTry) {
    var r = store.journeyRec(id), now = store.now(), first = r.done === 0;
    r.done++; r.lastTs = now;
    if (first) r.firstTs = now;
    // "First try" means the first-ever completion was clean; a clean replay after a failed first run doesn't count.
    if (first && firstTry) r.firstTry = true;
    var xp = first ? JOURNEY_XP : 0;
    store.state.xp += xp;
    store.save();
    return { first: first, xp: xp, rec: r };
  };
  // Watched a journey from a question before answering it (counted as a hint; the game has no hint penalty).
  store.journeyHint = function (id) { store.journeyRec(id).hints++; store.save(); };
  store.journeyTotals = function () {
    var j = store.state.journeys || {}, ids = Object.keys(j).filter(function (id) { return j[id].done > 0; });
    return { completed: ids.length, runs: ids.reduce(function (a, id) { return a + j[id].done; }, 0) };
  };

  // ------------------------------------------------ export / import / reset
  store.exportJSON = function () { return JSON.stringify(store.state, null, 2); };
  store.importJSON = function (text) {
    var s = normalize(JSON.parse(text));
    store.state = s; store.save(); return s;
  };
  store.reset = function () {
    var keep = store.state.settings;
    store.state = fresh(); store.state.settings = keep; store.save();
  };
})(window.ONA);
