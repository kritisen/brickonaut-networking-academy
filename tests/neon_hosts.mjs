// Classifies request URLs as Neon (Auth, Data API, console, any *.neon.tech / *.neon.com host) by parsed hostname,
// subdomains included. Used by tests/smoke_browser.mjs (the zero-Neon-requests gate: js/backend-config.js now holds
// the live project's URLs, and tests must never reach it) and tested in tests/unit_account.mjs.
export const NEON_DOMAINS = ['neon.tech', 'neon.com', 'neon.build'];

export function neonHost(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return null; }
  if (!h) return null;
  return NEON_DOMAINS.some((d) => h === d || h.endsWith('.' + d)) ? h : null;
}
export const isNeonUrl = (url) => neonHost(url) !== null;

// CDP Network.setBlockedURLs patterns ('*' wildcards): a backstop so a regression can't actually reach Neon.
export const NEON_BLOCK_PATTERNS = NEON_DOMAINS.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]);

// Injected with Page.addScriptToEvaluateOnNewDocument before any page script: whatever js/backend-config.js assigns,
// BACKEND_CONFIG stays blank (accounts hidden, no network). The shipped value is kept in __shippedBackendConfig so the
// test can prove the real config was loaded and overridden. ?backend=mock still picks the local fake.
export const FORCE_BLANK_BACKEND = `(() => {
  const blank = Object.freeze({ neonAuthUrl: '', dataApiUrl: '', providers: Object.freeze(['google', 'github']) });
  Object.defineProperty(window, 'BACKEND_CONFIG', { configurable: false, enumerable: true,
    get: () => blank, set: (v) => { window.__shippedBackendConfig = v; } });
})()`;
