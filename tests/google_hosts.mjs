// Classifies request URLs as Google (analytics, tag, ads or static hosts) by parsed hostname, subdomains included.
// Used by tests/smoke_browser.mjs (the zero-Google-requests gate) and tested in tests/unit_analytics.mjs.

// Registrable domains: the domain itself and every subdomain match (e.g. region1.google-analytics.com).
export const GOOGLE_DOMAINS = [
  'google.com', 'googletagmanager.com', 'google-analytics.com', 'analytics.google.com',
  'doubleclick.net', 'googleadservices.com', 'googlesyndication.com', 'googletagservices.com',
  'gstatic.com', 'googleapis.com', 'app-measurement.com', 'googleusercontent.com'
];
// Country Google domains: google.co.uk, google.de, www.google.com.au, ...
const COUNTRY_GOOGLE = /(^|\.)google\.(com?\.)?[a-z]{2,3}$/;

export function googleHost(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return null; }
  if (!h) return null;
  return GOOGLE_DOMAINS.some((d) => h === d || h.endsWith('.' + d)) || COUNTRY_GOOGLE.test(h) ? h : null;
}
export const isGoogleUrl = (url) => googleHost(url) !== null;

// CDP Network.setBlockedURLs patterns ('*' wildcards): a backstop so a regression can't actually reach Google.
export const GOOGLE_BLOCK_PATTERNS = GOOGLE_DOMAINS.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`])
  .concat(['*://google.*/*', '*://*.google.*/*']);   // country domains (google.co.uk, www.google.de, ...)
