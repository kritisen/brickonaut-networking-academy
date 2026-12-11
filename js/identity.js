/* Player identity: space-themed pseudonyms and the public name rules. Pure (no DOM, no network).
 *
 *   ONA.identity.pseudonym(rng?)        a fresh random pseudonym, e.g. 'Captain Nova Vega' or 'Lieutenant Quasar-7'
 *   ONA.identity.publicName(profile, realName)   the one name other players may see
 *   ONA.identity.cleanName(text)        trim / strip control characters / cap at MAX_LEN (provider names)
 *   ONA.identity.safe(text)             false if the text contains a blocked word (checked with spaces removed too)
 *
 * Pseudonyms are random (not derived from the account id or email), can be re-rolled any time, and come only from
 * the curated word lists below, so every combination is checked by tests/unit_account.mjs (length and word filter).
 * The email address is never used here and is never part of a public name.
 */
(function (root) {
  'use strict';
  var ONA = (root.ONA = root.ONA || {});
  var MAX_LEN = 32;
  var RANKS = ['Cadet', 'Ensign', 'Lieutenant', 'Commander', 'Captain', 'Navigator', 'Pilot', 'Admiral', 'Major', 'Specialist'];
  var FIRST = ['Nova', 'Orion', 'Lyra', 'Atlas', 'Vega', 'Astra', 'Sol', 'Juno', 'Rigel', 'Halley', 'Kepler', 'Luna', 'Cosmo', 'Altair',
    'Sirius', 'Elara', 'Callisto', 'Io', 'Titan', 'Draco', 'Phoebe', 'Ceres', 'Mira', 'Deneb', 'Polaris', 'Zara', 'Rhea', 'Ariel', 'Leo', 'Tycho'];
  var LAST = ['Vega', 'Quasar', 'Nebula', 'Pulsar', 'Comet', 'Meteor', 'Zenith', 'Photon', 'Ion', 'Stardust', 'Eclipse', 'Aurora', 'Orbit',
    'Corona', 'Horizon', 'Parsec', 'Meridian', 'Solstice', 'Vector', 'Starling', 'Lightyear', 'Galaxy', 'Nadir', 'Apogee', 'Equinox',
    'Cosmos', 'Satellite', 'Supernova', 'Redshift', 'Moonbeam'];
  // Safety net on top of the curated lists (they are reviewed by hand). Matched as substrings, case-insensitive,
  // with and without spaces/hyphens/digits, so a combination can't spell something across word boundaries.
  var BLOCK = ['fuck', 'shit', 'cunt', 'dick', 'cock', 'puss', 'slut', 'whore', 'bitch', 'nazi', 'rape', 'fag', 'nigg', 'kill', 'porn',
    'sex', 'anal', 'anus', 'tit', 'cum', 'jizz', 'twat', 'wank', 'piss', 'bastard', 'hitler', 'retard', 'kkk', 'nonce'];
  // Whole words only for short ones that occur inside harmless words (e.g. 'Titan', 'Phoebe' contain none of these).
  function safe(text) {
    var t = String(text || '').toLowerCase(), squeezed = t.replace(/[^a-z]/g, '');
    return !BLOCK.some(function (w) {
      if (w === 'tit') return /(^|[^a-z])tits?([^a-z]|$)/.test(t);          // 'Titan' is fine, 'tit' alone is not
      return t.indexOf(w) >= 0 || squeezed.indexOf(w) >= 0;
    });
  }

  function defaultRng() {
    var c = root.crypto;
    if (c && c.getRandomValues) { var a = new Uint32Array(1); c.getRandomValues(a); return a[0] / 4294967296; }
    return Math.random();
  }
  function pick(list, rng) { return list[Math.floor(rng() * list.length) % list.length]; }

  // Two shapes: 'Rank First Last' (when it fits), or 'Rank Last-N' with N in 1..99.
  function pseudonym(rng) {
    rng = typeof rng === 'function' ? rng : defaultRng;
    for (var tries = 0; tries < 20; tries++) {
      var rank = pick(RANKS, rng), name;
      if (rng() < 0.6) {
        var first = pick(FIRST, rng), last = pick(LAST, rng);
        if (first === last) continue;
        name = rank + ' ' + first + ' ' + last;
      } else {
        name = rank + ' ' + pick(LAST, rng) + '-' + (1 + Math.floor(rng() * 99));
      }
      if (name.length <= MAX_LEN && safe(name)) return name;
    }
    return 'Cadet Nova-1';
  }

  // Control characters, zero-width and bidi-override characters (they could disguise or reorder a name).
  // Built from code points so the source stays plain ASCII.
  var HIDDEN = new RegExp('[' + [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]].map(function (r) {
    return String.fromCharCode(r[0]) + '-' + String.fromCharCode(r[1]);
  }).join('') + ']', 'g');
  function cleanName(text) {
    var s = String(text == null ? '' : text).replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
    if (s.indexOf('@') >= 0) s = '';                    // looks like an email address: never show it
    return Array.from(s).slice(0, MAX_LEN).join('').trim();
  }

  // profile: { pseudonym, nameMode: 'pseudonym' | 'real', realName } — the real name is used only when the player
  // chose it AND the provider gave one; otherwise the pseudonym (the default everywhere).
  function publicName(profile, realName) {
    profile = profile || {};
    var real = cleanName(realName != null ? realName : profile.realName);
    if (profile.nameMode === 'real' && real) return real;
    return cleanName(profile.pseudonym) || 'Cadet Nova-1';
  }

  ONA.identity = { pseudonym: pseudonym, publicName: publicName, cleanName: cleanName, safe: safe, MAX_LEN: MAX_LEN,
    RANKS: RANKS, FIRST: FIRST, LAST: LAST };
})(typeof window !== 'undefined' ? window : this);
