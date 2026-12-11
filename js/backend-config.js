/* Accounts backend (sign-in, cloud save, leaderboard). See README → Accounts and db/README.md.
 *
 * Only PUBLIC values go here: the Neon Auth URL and the Neon Data API URL of the project. Never a connection
 * string, API key, OAuth client secret or password (none is needed: the browser signs in with Neon Auth and the
 * Data API checks the player's JWT and Postgres row-level security).
 *
 * Blank ('') = the whole account feature is hidden: no Sign in button, no network calls, and the game plays exactly
 * like a guest-only build. The Leaderboard screen then shows a "coming soon" card.
 * Dev / tests: add ?backend=mock to the page URL for a local fake backend (localStorage only, no network).
 *
 *   neonAuthUrl  Neon console → Auth → "Auth URL", e.g. https://ep-xxxx.neonauth.<region>.aws.neon.tech/neondb/auth
 *   dataApiUrl   Neon console → Data API → "API URL", e.g. https://ep-xxxx.apirest.<region>.aws.neon.tech/neondb/rest/v1
 *   providers    sign-in buttons to show, in order ('google', 'github')
 */
var BACKEND_CONFIG = {
  neonAuthUrl: '',
  dataApiUrl: '',
  providers: ['google', 'github']
};
