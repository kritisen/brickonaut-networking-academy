# Database: Neon Postgres for v2 accounts

The schema behind sign-in, cloud saves and the leaderboard. The browser talks to Neon directly: Neon Auth for sign-in, the Neon Data API for data. There's no server of our own and no secret in the frontend.

**Security model:**
- **No table access for players.** The Data API roles hold no table privileges at all: only USAGE on schema `app` and EXECUTE on the RPC functions below. `authenticated` can also execute one helper, `app_private.current_user_id()`, which the RLS policies call (see below). Schema `app_private` isn't exposed by the Data API.
- **Own rows only.** Every function is `SECURITY DEFINER` with `search_path` pinned to `app`, and reads or writes only the caller's rows (`user_id = auth.user_id()`).
- **RLS as a second layer.** Row-level security stays enabled with own-row policies, so a table grant added by mistake still can't expose another player's rows (`test_rls.sql` checks this).
- **Guests:** in the database, `anonymous` can execute only `leaderboard()`. The Neon Data API requires a bearer token, though, so today a guest's call gets `401` and the game shows a sign-in prompt; a Neon Auth anonymous token would open the board to guests (follow-up).

| File | What it is |
|---|---|
| `migrations/001_init.sql` | Schema `app`: tables `profiles`, `saves`, `leaderboard_entries`; RLS policies; the RPC functions the game calls; minimal grants. Re-runnable. |
| `test_rls.sql` | Checks:<br>• the derive and clamp functions<br>• that players get no table privileges and guests only the leaderboard<br>• RLS isolation behind a deliberately added grant<br>• the server-derived score and the rate limit<br>• public-fields-only leaderboard<br>• export (sessions without tokens) and delete<br><br>Runs in one transaction and rolls back. |
| `local_shim.sql` | **Local testing only.** Stand-ins for Neon's roles, `auth.user_id()` and `neon_auth` tables. Like Neon, schema `auth` gives the Data API roles no USAGE. Never run it on Neon. |
| `run_local_tests.sh` | On a throwaway local Postgres, with no Neon account or network:<br>• runs the migration twice<br>• checks from the catalog that players hold no table privileges and can execute exactly the listed functions<br>• runs `test_rls.sql` |

## What the game calls

All calls are `POST {dataApiUrl}/rpc/<name>` with the player's JWT and schema `app`.

| Function | Who | Does |
|---|---|---|
| `get_profile()` / `save_profile(pseudonym, name_mode, real_name, show)` | signed in | Reads or writes your public profile. The moderation flag is never returned or writable. The real name is stored only while you choose to show it. |
| `load_game()` / `save_game(state, base_rev, schema)` | signed in | Your cloud save, written with compare-and-swap on `rev`. A stale `base_rev` returns `{conflict, rev, state}`, and the client merges and retries. Saves must be JSON objects under 256 KB. |
| `submit_score()` | signed in | Takes **no arguments.** It refreshes your leaderboard entry from your **stored cloud save** (`derive_score`), so a client can't claim a score. It then applies the sanity clamps and the rate limit (below). |
| `leaderboard(limit)` | signed in (granted to `anonymous` too, but the Data API needs a token: guests get `401` today) | Returns the top N (max 50) plus your rank. It returns public fields only: `rank, public_name, xp, stars, worlds, is_me`. It never returns ids or emails, and shows a real name only if the player chose it. |
| `export_my_data()` | signed in | Returns what this database holds for you:<br>• the Neon Auth user record (without the avatar URL)<br>• linked providers (provider and date)<br>• session metadata (never the token or id)<br>• profile, save and leaderboard entry<br><br>The auth parts appear only if the `neon_auth` layout matches. Data at Google or GitHub, and the restore history, are not included. |
| `delete_my_account()` | signed in | Deletes your profile, which cascades to your save and leaderboard entry. It then deletes the Neon Auth user, which cascades to sessions and accounts. |

**Score derivation, sanity clamps and rate limit.** These are the same rules as `js/backend/backend.js` (`deriveScore`, `clampScore`, `LIMITS`); keep the two in step.
- **Derived values:** the server computes these from the stored save:
  - XP
  - stars: best stars, 0–3, summed over the 6 main worlds `1`–`6`
  - worlds: main worlds with at least one star
  - answers: the sum of every question's `seen`
  - journeys: those finished at least once
- **XP cap:** XP ≤ answers × 600 + journeys × 40. 600 is the most one answer can earn.
- **Star and world caps:** stars ≤ 18 and worlds ≤ 6 (6 worlds today). Update both caps, and the world list in `derive_score`, if worlds are added.
- **Answer growth:** answers can grow by at most 1 per second since the last entry, plus a burst of 500. For the first entry, the clock starts when the account's profile was created; there's no big first-submission allowance. An imported long-time save therefore counts in full after a while, and a forged one can't jump the board.
- **No decreases:** all-time numbers never go down.
- **Rate limit:** one refresh per 30 seconds and 200 per UTC day. Over the limit, the function raises `rate_limited`, and the game retries at the next session boundary.

These are plausibility checks, not anti-cheat. The save itself is written by the client, so a patient player can still build a plausible fake save. If that matters, the owner can set `profiles.hidden = true` (no function can change it), or move score writes behind a server that replays the answers (PLAN.md Option B).

**Scale to zero.** Nothing in the schema keeps the compute awake: no cron, no polling, no triggers on a timer. The game syncs only at session boundaries (world or journey finished, page hidden, reload, sign-in). It fetches the leaderboard only when that screen opens, and caches it for 60 s in the browser.

## Status on the real project

Project `empty-river-00901298`, **US East (`aws-us-east-2`)**, Postgres 18, Neon's free plan. Branches: `main` (default, the live game) and `dev`.

| Step | Status |
|---|---|
| 1. Project + `dev` branch | Done. Region US East, `aws-us-east-2`. |
| 2. Neon Auth | Enabled. **Google uses Neon's shared OAuth app for now.** The owner still has to add their own Google and GitHub OAuth apps, with callbacks `{Auth URL}/callback/google` and `{Auth URL}/callback/github`. Then add `'github'` to `providers` in `js/backend-config.js`. |
| 3. Trusted domain | Done: `https://kritisen.github.io`. |
| 4. Allow localhost | Done: off on main, on on dev. |
| 5. Data API | Enabled: Neon Auth JWTs, schema `app` exposed, CORS `https://kritisen.github.io`. |
| 6. Migration | Applied 2026-12-12 on **dev, then main**: all 37 statements in one transaction. |
| 7. RLS checks | `ALL RLS CHECKS PASSED` on dev and on main. Rolled back each time, no test rows left. On main, the first run stopped once at the first assertion: the helper didn't return the test `sub`, a check of `request.jwt.claims` handling, not a privilege check. It didn't reproduce in a probe or in the identical rerun, which passed. |
| 8. Main | Done (6 and 7 on main). |
| 9. Public URLs | In `js/backend-config.js` (main branch). |
| 10. Usage | Look after a week of play. |

**Where Neon differed from the local shim** (the migration, shim and tests now match the real project):
- **Schema `auth` has no USAGE for `authenticated`.** It belongs to `cloud_admin`, and the project owner has no grant option, so `GRANT USAGE ON SCHEMA auth` is a silent no-op. RLS policies run as the querying role, so a policy that calls `auth.user_id()` directly fails with `permission denied for schema auth`. The policies now call `app_private.current_user_id()`, a `SECURITY DEFINER` wrapper owned by the project owner that returns the same JWT `sub`. Schema `app_private` isn't exposed by the Data API, and only `authenticated` may execute the wrapper. The shim used to grant that USAGE, which hid the problem; it no longer does.
- **Test ids have no Neon Auth user.** Neon's `neon_auth` ids are `uuid`; the functions compare them as text. `test_rls.sql` checks exported session metadata only when the test user has `neon_auth` session rows: locally the shim seeds one, on Neon there are none.
- **Confirmed as assumed:** roles `authenticator`, `anonymous`, `authenticated`, `neondb_owner` (the owner is already a member of both Data API roles, so `SET ROLE` works); `auth.user_id()` comes from `pg_session_jwt` 0.5.0 and honours `request.jwt.claims`; tables `neon_auth."user"`, `"account"` and `"session"` exist with the columns `export_my_data()` reads.

**How it was applied:** the Neon MCP server runs one statement per call, or a list in one transaction. The file was split on `;` outside `$$` bodies, quotes and comments. The rejoined split was first run through `db/run_local_tests.sh`, then sent as one transaction per branch. For `test_rls.sql` the transaction ended with its own `rollback`; a `select 'ALL RLS CHECKS PASSED'` placed just before it is reached only if every assertion passed, because the MCP doesn't return NOTICEs. `local_shim.sql` was never run on Neon.

## Apply it in Neon (owner)

1. **Create the project.** In the Neon console, create the project, choosing the region on purpose (US `aws-us-east-2` or EU `aws-eu-central-1`, and say which in the privacy note). Then create a **`dev` branch** for testing.
2. **Turn on Neon Auth.** On the project, go to **Auth** and enable it. Add the Google and GitHub providers with your own OAuth apps, using callback `{Auth URL}/callback/google` and `/callback/github`.
3. **Add the trusted domain.** Add exactly `https://kritisen.github.io`: no path, and no wildcard.
4. **Set localhost per branch.** Turn **Allow localhost** off on the main branch and on on the dev branch.
5. **Enable the Data API.** On the project, go to **Data API** and enable it. Use Neon Auth as the JWT provider, expose schema **`app`**, and set CORS to `https://kritisen.github.io` (plus `http://localhost:*` on dev only).
6. **Apply the migration.** Open **SQL Editor** on the **dev** branch, paste all of `migrations/001_init.sql`, and run it. It also creates schema `app_private` (the RLS helper). Look out for a `NOTICE: role ... not found`: it means the Data API roles have other names. Rename them in the grants block and run it again.
7. **Run the RLS checks.** In the same SQL editor, paste and run `test_rls.sql`. Expect `ALL RLS CHECKS PASSED`. If `SET ROLE` is refused, run `GRANT authenticated, anonymous TO <your owner role>;` once.
8. **Repeat on main.** Repeat steps 6–7 on the **main** branch.
9. **Hand over the public URLs.** Copy the **Auth URL** and the **Data API URL** of the main branch into `js/backend-config.js`. Both are public, so no keys go there.
10. **Check usage.** Look at the project's usage after a week of play. Free suspends compute at 100 CU-hours or 5 GB egress a month: play continues offline, and sync waits.

## Test locally (no Neon)

```sh
db/run_local_tests.sh      # throwaway Postgres in a temp dir (socket only), deleted afterwards
```

The script uses `initdb`, `pg_ctl` and `psql` from your `PATH`. It falls back to `/opt/homebrew/opt/postgresql@17/bin`, or you can set `PG_BIN=...`. The shim only approximates Neon: `auth.user_id()` reads `request.jwt.claims`. The Phase 0 checklist in the main README lists what to confirm on the real project.
