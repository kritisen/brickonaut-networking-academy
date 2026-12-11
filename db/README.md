# Database: Neon Postgres for v2 accounts

The schema behind sign-in, cloud saves and the leaderboard. The browser talks to Neon directly: Neon Auth for sign-in, the Neon Data API for data. There's no server of our own and no secret in the frontend.

**Security model:**
- **No table access for players.** The Data API roles hold no table privileges at all: only USAGE on schema `app` and EXECUTE on the RPC functions below.
- **Own rows only.** Every function is `SECURITY DEFINER` with `search_path` pinned to `app`, and reads or writes only the caller's rows (`user_id = auth.user_id()`).
- **RLS as a second layer.** Row-level security stays enabled with own-row policies, so a table grant added by mistake still can't expose another player's rows (`test_rls.sql` checks this).
- **Guests:** they can call only `leaderboard()`.

| File | What it is |
|---|---|
| `migrations/001_init.sql` | Schema `app`: tables `profiles`, `saves`, `leaderboard_entries`; RLS policies; the RPC functions the game calls; minimal grants. Re-runnable. |
| `test_rls.sql` | Checks:<br>• the derive and clamp functions<br>• that players get no table privileges and guests only the leaderboard<br>• RLS isolation behind a deliberately added grant<br>• the server-derived score and the rate limit<br>• public-fields-only leaderboard<br>• export (sessions without tokens) and delete<br><br>Runs in one transaction and rolls back. |
| `local_shim.sql` | **Local testing only.** Stand-ins for Neon's roles, `auth.user_id()` and `neon_auth` tables. Never run it on Neon. |
| `run_local_tests.sh` | On a throwaway local Postgres, with no Neon account or network:<br>• runs the migration twice<br>• checks from the catalog that players hold no table privileges and can execute exactly the listed functions<br>• runs `test_rls.sql` |

## What the game calls

All calls are `POST {dataApiUrl}/rpc/<name>` with the player's JWT and schema `app`.

| Function | Who | Does |
|---|---|---|
| `get_profile()` / `save_profile(pseudonym, name_mode, real_name, show)` | signed in | Reads or writes your public profile. The moderation flag is never returned or writable. The real name is stored only while you choose to show it. |
| `load_game()` / `save_game(state, base_rev, schema)` | signed in | Your cloud save, written with compare-and-swap on `rev`. A stale `base_rev` returns `{conflict, rev, state}`, and the client merges and retries. Saves must be JSON objects under 256 KB. |
| `submit_score()` | signed in | Takes **no arguments.** It refreshes your leaderboard entry from your **stored cloud save** (`derive_score`), so a client can't claim a score. It then applies the sanity clamps and the rate limit (below). |
| `leaderboard(limit)` | guests too | Returns the top N (max 50) plus your rank. It returns public fields only: `rank, public_name, xp, stars, worlds, is_me`. It never returns ids or emails, and shows a real name only if the player chose it. |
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

## Apply it in Neon (owner)

1. **Create the project.** In the Neon console, create the project, choosing the region on purpose (US `aws-us-east-2` or EU `aws-eu-central-1`, and say which in the privacy note). Then create a **`dev` branch** for testing.
2. **Turn on Neon Auth.** On the project, go to **Auth** and enable it. Add the Google and GitHub providers with your own OAuth apps, using callback `{Auth URL}/callback/google` and `/callback/github`.
3. **Add the trusted domain.** Add exactly `https://kritisen.github.io`: no path, and no wildcard.
4. **Set localhost per branch.** Turn **Allow localhost** off on the main branch and on on the dev branch.
5. **Enable the Data API.** On the project, go to **Data API** and enable it. Use Neon Auth as the JWT provider, expose schema **`app`**, and set CORS to `https://kritisen.github.io` (plus `http://localhost:*` on dev only).
6. **Apply the migration.** Open **SQL Editor** on the **dev** branch, paste all of `migrations/001_init.sql`, and run it. Look out for a `NOTICE: role ... not found`: it means the Data API roles have other names. Rename them in the grants block and run it again.
7. **Run the RLS checks.** In the same SQL editor, paste and run `test_rls.sql`. Expect `ALL RLS CHECKS PASSED`. If `SET ROLE` is refused, run `GRANT authenticated, anonymous TO <your owner role>;` once.
8. **Repeat on main.** Repeat steps 6–7 on the **main** branch.
9. **Hand over the public URLs.** Copy the **Auth URL** and the **Data API URL** of the main branch into `js/backend-config.js`. Both are public, so no keys go there.
10. **Check usage.** Look at the project's usage after a week of play. Free suspends compute at 100 CU-hours or 5 GB egress a month: play continues offline, and sync waits.

## Test locally (no Neon)

```sh
db/run_local_tests.sh      # throwaway Postgres in a temp dir (socket only), deleted afterwards
```

The script uses `initdb`, `pg_ctl` and `psql` from your `PATH`. It falls back to `/opt/homebrew/opt/postgresql@17/bin`, or you can set `PG_BIN=...`. The shim only approximates Neon: `auth.user_id()` reads `request.jwt.claims`. The Phase 0 checklist in the main README lists what to confirm on the real project.
