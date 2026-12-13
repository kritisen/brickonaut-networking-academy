-- Brickonaut Networking Academy v2: accounts, cloud saves, leaderboard (Neon Postgres + Neon Auth + Data API).
-- Apply once in the Neon SQL editor on the project's main branch (see db/README.md). Safe to re-run: every object
-- is created with IF NOT EXISTS / OR REPLACE, and old function signatures are dropped first.
--
-- Security model: the browser calls the Data API with the player's Neon Auth JWT. The Data API maps it to the role
-- `authenticated` (no JWT: `anonymous`), and auth.user_id() returns the JWT `sub`.
--   * Players get NO table privileges at all: only EXECUTE on the RPC functions below. Each function is SECURITY
--     DEFINER, pinned to search_path app, and reads or writes only the caller's own rows (user_id = auth.user_id()).
--   * Row-level security is still enabled on every table with own-row policies, as defence in depth: if a table
--     privilege is ever granted by mistake, a player still sees only their own rows (db/test_rls.sql checks both).
--   * The only cross-player read is app.leaderboard(): public fields only (public name, XP, stars, worlds), never an
--     id, an email, or a real name the player did not choose to show.
--   * Leaderboard numbers are never taken from the client: app.submit_score() derives them from the caller's STORED
--     cloud save (app.derive_score), clamps them (app.clamp_score) and rate-limits the refresh.
--
-- Scale to zero: no cron, no polling, no LISTEN/NOTIFY, no background workers. The compute only wakes when a
-- player syncs (session boundaries) or opens the leaderboard (cached 60 s in the browser).
--
-- VERIFY (Phase 0) against the real project, before filling in js/backend-config.js:
--   * the Data API roles are named `authenticated` and `anonymous` (the grants below skip a missing role with a
--     NOTICE instead of failing);
--   * auth.user_id() exists (Neon's pg_session_jwt) and returns the Neon Auth user id as text (verified 2026-12-12:
--     pg_session_jwt 0.5.0; it also honours request.jwt.claims, which db/test_rls.sql relies on);
--   * the Neon Auth tables are neon_auth."user" / "account" / "session" (ON DELETE CASCADE from "user"), used by
--     export_my_data() / delete_my_account() through to_regclass() checks, so a different layout degrades to
--     "app data only" rather than failing (verified 2026-12-12: ids are uuid, compared as text here).

create schema if not exists app;

-- --------------------------------------------------------------------------- tables
create table if not exists app.profiles (
  user_id             text primary key,                                  -- = Neon Auth user id (JWT sub)
  pseudonym           text not null check (char_length(pseudonym) between 1 and 32),
  name_mode           text not null default 'pseudonym' check (name_mode in ('pseudonym', 'real')),
  real_name           text check (real_name is null or char_length(real_name) between 1 and 32),  -- only while chosen
  show_on_leaderboard boolean not null default true,                     -- default ON, under the pseudonym
  hidden              boolean not null default false,                    -- moderation (owner only; no function sets it)
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (name_mode = 'pseudonym' or real_name is not null),
  -- public names: no control / zero-width / bidi characters (U+200B-200F, 2028-202E, 2066-2069, FEFF), nothing that
  -- looks like an email address
  check (pseudonym !~ '[[:cntrl:]@]' and pseudonym !~ ('[' || chr(8203) || '-' || chr(8207) || chr(8232) || '-' || chr(8238) || chr(8294) || '-' || chr(8297) || chr(65279) || ']')),
  check (real_name is null or (real_name !~ '[[:cntrl:]@]' and real_name !~ ('[' || chr(8203) || '-' || chr(8207) || chr(8232) || '-' || chr(8238) || chr(8294) || '-' || chr(8297) || chr(65279) || ']')))
);

create table if not exists app.saves (
  user_id        text primary key references app.profiles (user_id) on delete cascade,
  state          jsonb not null check (jsonb_typeof(state) = 'object' and pg_column_size(state) < 262144),  -- 256 KB cap
  schema_version int not null check (schema_version between 1 and 1000),    -- = the save's `version` (1 today)
  rev            bigint not null default 1 check (rev >= 1),                -- compare-and-swap counter, +1 per write
  updated_at     timestamptz not null default now()
);

create table if not exists app.leaderboard_entries (
  user_id           text primary key references app.profiles (user_id) on delete cascade,
  xp                bigint not null default 0 check (xp between 0 and 10000000),
  stars             int not null default 0 check (stars between 0 and 18),
  worlds            int not null default 0 check (worlds between 0 and 6),
  answers           bigint not null default 0 check (answers >= 0),
  journeys          int not null default 0 check (journeys between 0 and 100),
  updated_at        timestamptz not null default now(),
  day               date not null default current_date,
  submissions_today int not null default 0 check (submissions_today >= 0)
);
create index if not exists leaderboard_entries_rank_idx on app.leaderboard_entries (xp desc, stars desc, updated_at);

-- --------------------------------------------------------------------------- caller id for the RLS policies
-- Policies are evaluated as the querying role, so they can't call auth.user_id() directly on Neon: schema auth
-- (pg_session_jwt) is owned by cloud_admin with no USAGE for `authenticated`, and the project owner can't grant it
-- (no grant option: GRANT is a silent no-op). This SECURITY DEFINER wrapper runs as the owner, who has USAGE, and
-- returns the same JWT `sub` (the JWT/claims are session state, not role state). It lives in app_private, which the
-- Data API does not expose, so it is not an RPC endpoint; only `authenticated` may execute it (granted below).
create schema if not exists app_private;
create or replace function app_private.current_user_id()
returns text language sql stable security definer set search_path = pg_catalog, pg_temp as $$ select auth.user_id() $$;

-- --------------------------------------------------------------------------- row-level security (defence in depth)
-- ENABLE (not FORCE): the functions run as the owner and filter by auth.user_id() themselves; the policies bind any
-- Data API role that might ever be granted a table privilege.
alter table app.profiles            enable row level security;
alter table app.saves               enable row level security;
alter table app.leaderboard_entries enable row level security;

drop policy if exists own_profile on app.profiles;
create policy own_profile on app.profiles for all to authenticated
  using (user_id = (select app_private.current_user_id())) with check (user_id = (select app_private.current_user_id()));
drop policy if exists own_save on app.saves;
create policy own_save on app.saves for all to authenticated
  using (user_id = (select app_private.current_user_id())) with check (user_id = (select app_private.current_user_id()));
drop policy if exists own_entry on app.leaderboard_entries;
create policy own_entry on app.leaderboard_entries for select to authenticated
  using (user_id = (select app_private.current_user_id()));

-- --------------------------------------------------------------------------- old signatures (re-runs)
drop function if exists app.submit_score(bigint, int, int, bigint, int);
drop function if exists app.clamp_score(bigint, int, int, bigint, int, bigint, int, int, bigint, int, double precision);

-- --------------------------------------------------------------------------- score (keep in step with js/backend/backend.js)
-- The leaderboard numbers of a stored save: xp; stars = bestStars (0..3) summed over the 6 main worlds; worlds = main
-- worlds with >= 1 star; answers = sum of every question's `seen`; journeys = journeys finished at least once.
create or replace function app.derive_score(p_state jsonb)
returns jsonb language sql immutable set search_path = app, pg_temp as $$
  with s as (select case when jsonb_typeof(p_state) = 'object' then p_state else '{}'::jsonb end as st),
  num as (select (select case when jsonb_typeof(st->'xp') = 'number' then greatest(floor((st->>'xp')::numeric), 0) else 0 end from s) as xp),
  lv as (
    select least(greatest(coalesce(case when jsonb_typeof(st->'levels'->w->'bestStars') = 'number' then floor((st->'levels'->w->>'bestStars')::numeric) end, 0), 0), 3) as b
    from s, unnest(array['1', '2', '3', '4', '5', '6']) as w
  ),
  q as (
    select coalesce(sum(case when jsonb_typeof(v->'seen') = 'number' then greatest(floor((v->>'seen')::numeric), 0) else 0 end), 0) as answers
    from s, jsonb_each(case when jsonb_typeof(st->'questions') = 'object' then st->'questions' else '{}'::jsonb end) as e(k, v)
  ),
  j as (
    select count(*) filter (where jsonb_typeof(v->'done') = 'number' and (v->>'done')::numeric > 0) as journeys
    from s, jsonb_each(case when jsonb_typeof(st->'journeys') = 'object' then st->'journeys' else '{}'::jsonb end) as e(k, v)
  )
  select jsonb_build_object('xp', least((select xp from num), 1e12)::bigint, 'stars', (select coalesce(sum(b), 0) from lv)::int,
    'worlds', (select count(*) from lv where b >= 1)::int, 'answers', least((select answers from q), 1e12)::bigint, 'journeys', (select journeys from j)::int)
$$;

-- Sanity clamps. Max XP for one graded answer: (40 + 30 x 3) x streak 3 x overdrive 1.5 + 15 speed bonus = 600;
-- journey: 40 XP. Answers can grow by at most 1 per second plus a burst of 500 since the last entry, or since the
-- account was created for the first one (no allowance for a big first claim: an imported long-time save counts in
-- full after a while). All-time numbers never go down.
create or replace function app.clamp_score(
  p_xp bigint, p_stars int, p_worlds int, p_answers bigint, p_journeys int,
  prev_xp bigint, prev_stars int, prev_worlds int, prev_answers bigint, prev_journeys int, elapsed_seconds double precision)
returns jsonb language sql immutable as $$
  with v as (
    select
      least(greatest(coalesce(p_answers, 0), 0),
            coalesce(prev_answers, 0) + floor(greatest(coalesce(elapsed_seconds, 0), 0))::bigint + 500) as answers,
      least(greatest(coalesce(p_journeys, 0), 0), 100) as journeys,
      least(greatest(coalesce(p_stars, 0), 0), 18) as stars
  ), c as (
    select answers, journeys, stars,
      least(least(greatest(coalesce(p_worlds, 0), 0), 6), stars) as worlds,
      least(least(greatest(coalesce(p_xp, 0), 0), 10000000), answers * 600 + journeys * 40) as xp
    from v
  ), m as (
    select greatest(xp, coalesce(prev_xp, 0)) as xp, greatest(stars, coalesce(prev_stars, 0)) as stars,
      greatest(worlds, coalesce(prev_worlds, 0)) as worlds, greatest(answers, coalesce(prev_answers, 0)) as answers,
      greatest(journeys, coalesce(prev_journeys, 0)) as journeys, c.xp as cx, c.answers as ca, c.stars as cs, c.worlds as cw, c.journeys as cj
    from c
  )
  select jsonb_build_object('xp', xp, 'stars', stars, 'worlds', worlds, 'answers', answers, 'journeys', journeys,
    'clamped', cx < coalesce(p_xp, 0) or ca < coalesce(p_answers, 0) or cs < coalesce(p_stars, 0) or cw < coalesce(p_worlds, 0) or cj < coalesce(p_journeys, 0))
  from m
$$;

-- --------------------------------------------------------------------------- profile
-- Returns the caller's profile without the moderation flag.
create or replace function app.get_profile()
returns table (pseudonym text, name_mode text, real_name text, show_on_leaderboard boolean, created_at timestamptz)
language sql stable security definer set search_path = app, pg_temp as $$
  select p.pseudonym, p.name_mode, p.real_name, p.show_on_leaderboard, p.created_at from app.profiles p where p.user_id = auth.user_id()
$$;

create or replace function app.save_profile(p_pseudonym text, p_name_mode text default 'pseudonym', p_real_name text default null, p_show boolean default true)
returns table (pseudonym text, name_mode text, real_name text, show_on_leaderboard boolean, created_at timestamptz)
language plpgsql security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); mode text := case when p_name_mode = 'real' and nullif(btrim(p_real_name), '') is not null then 'real' else 'pseudonym' end;
begin
  if uid is null then raise exception 'auth'; end if;
  return query
  with up as (
    insert into app.profiles as p (user_id, pseudonym, name_mode, real_name, show_on_leaderboard)
    values (uid, btrim(p_pseudonym), mode, case when mode = 'real' then btrim(p_real_name) end, coalesce(p_show, true))
    on conflict (user_id) do update set pseudonym = excluded.pseudonym, name_mode = excluded.name_mode,
      real_name = excluded.real_name, show_on_leaderboard = excluded.show_on_leaderboard, updated_at = now()
    returning p.pseudonym, p.name_mode, p.real_name, p.show_on_leaderboard, p.created_at)
  select * from up;
end $$;

-- --------------------------------------------------------------------------- cloud save (compare-and-swap on rev)
create or replace function app.load_game()
returns table (state jsonb, rev bigint, schema_version int, updated_at timestamptz)
language sql stable security definer set search_path = app, pg_temp as $$
  select s.state, s.rev, s.schema_version, s.updated_at from app.saves s where s.user_id = auth.user_id()
$$;

-- p_base_rev = the rev this device last saw (0 = no cloud save yet). Returns {ok, rev} or {conflict, rev, state, schema_version}.
create or replace function app.save_game(p_state jsonb, p_base_rev bigint, p_schema int)
returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); new_rev bigint; cur app.saves;
begin
  if uid is null then raise exception 'auth'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' then raise exception 'invalid'; end if;
  if pg_column_size(p_state) >= 262144 then raise exception 'too_large'; end if;
  if p_schema is null or p_schema < 1 or p_schema > 1000 or (p_state ->> 'version') is distinct from p_schema::text then raise exception 'invalid'; end if;
  if not exists (select 1 from app.profiles where user_id = uid) then raise exception 'no_profile'; end if;
  if coalesce(p_base_rev, 0) = 0 then
    insert into app.saves (user_id, state, schema_version, rev) values (uid, p_state, p_schema, 1)
    on conflict (user_id) do nothing returning rev into new_rev;
  else
    update app.saves set state = p_state, schema_version = p_schema, rev = rev + 1, updated_at = now()
    where user_id = uid and rev = p_base_rev returning rev into new_rev;
  end if;
  if new_rev is not null then return jsonb_build_object('ok', true, 'rev', new_rev); end if;
  select * into cur from app.saves where user_id = uid;
  return jsonb_build_object('conflict', true, 'rev', cur.rev, 'state', cur.state, 'schema_version', cur.schema_version);
end $$;

-- --------------------------------------------------------------------------- leaderboard
-- Write path: no arguments. Refreshes the caller's entry from their stored cloud save (derived, clamped), at most
-- once per 30 s and 200 times per UTC day (raises 'rate_limited'; the game retries at the next boundary).
create or replace function app.submit_score()
returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); prev app.leaderboard_entries; prof app.profiles; st jsonb; d jsonb; c jsonb;
  today date := (now() at time zone 'utc')::date; since timestamptz;
begin
  if uid is null then raise exception 'auth'; end if;
  select * into prof from app.profiles where user_id = uid;
  if not found then raise exception 'no_profile'; end if;
  select s.state into st from app.saves s where s.user_id = uid;
  if st is null then raise exception 'no_save'; end if;
  select * into prev from app.leaderboard_entries where user_id = uid for update;
  if found then
    if now() - prev.updated_at < interval '30 seconds' then raise exception 'rate_limited'; end if;
    if prev.day = today and prev.submissions_today >= 200 then raise exception 'rate_limited'; end if;
  end if;
  since := coalesce(prev.updated_at, prof.created_at);
  d := app.derive_score(st);
  c := app.clamp_score((d->>'xp')::bigint, (d->>'stars')::int, (d->>'worlds')::int, (d->>'answers')::bigint, (d->>'journeys')::int,
         prev.xp, prev.stars, prev.worlds, prev.answers, prev.journeys, extract(epoch from now() - since));
  insert into app.leaderboard_entries as e (user_id, xp, stars, worlds, answers, journeys, updated_at, day, submissions_today)
  values (uid, (c->>'xp')::bigint, (c->>'stars')::int, (c->>'worlds')::int, (c->>'answers')::bigint, (c->>'journeys')::int, now(), today, 1)
  on conflict (user_id) do update set xp = excluded.xp, stars = excluded.stars, worlds = excluded.worlds, answers = excluded.answers,
    journeys = excluded.journeys, updated_at = now(), day = today,
    submissions_today = case when e.day = today then e.submissions_today + 1 else 1 end;
  return jsonb_build_object('xp', c->'xp', 'stars', c->'stars', 'worlds', c->'worlds', 'clamped', c->'clamped');
end $$;

-- Read path (guests too): top N (max 50) by XP, then stars, then who got there first; plus the caller's own rank.
-- Returns public fields only. A pilot who turned "Show me on the leaderboard" off (or was hidden by moderation) is
-- not listed and not counted; they still see their own would-be rank with visible = false.
create or replace function app.leaderboard(p_limit int default 50)
returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  with me as (select auth.user_id() as uid),
  board as (
    select e.user_id, e.xp, e.stars, e.worlds, e.updated_at,
      case when p.name_mode = 'real' and p.real_name is not null then p.real_name else p.pseudonym end as public_name,
      (p.show_on_leaderboard and not p.hidden) as visible
    from app.leaderboard_entries e join app.profiles p using (user_id)
  ),
  ranked as (
    select b.*, rank() over (order by xp desc, stars desc) as rnk, row_number() over (order by xp desc, stars desc, updated_at, user_id) as rn
    from board b where visible
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', r.rnk, 'public_name', r.public_name, 'xp', r.xp, 'stars', r.stars,
                        'worlds', r.worlds, 'is_me', r.user_id = (select uid from me)) order by r.rn)
                      from ranked r where r.rn <= least(greatest(coalesce(p_limit, 50), 1), 50)), '[]'::jsonb),
    'total', (select count(*) from ranked),
    'me', (select jsonb_build_object('rank', 1 + (select count(*) from ranked o where o.user_id <> b.user_id and (o.xp > b.xp or (o.xp = b.xp and o.stars > b.stars))),
                 'public_name', b.public_name, 'xp', b.xp, 'stars', b.stars, 'worlds', b.worlds, 'visible', b.visible)
           from board b where b.user_id = (select uid from me)))
$$;

-- --------------------------------------------------------------------------- your data
-- What this database holds for the caller: the Neon Auth user record (without the avatar URL), linked provider
-- accounts (provider + date, no OAuth tokens), sessions (metadata only: never the session token), and the game rows
-- (profile, cloud save, leaderboard entry). Not included: provider-side data at Google / GitHub, and Neon's
-- point-in-time-restore history.
create or replace function app.export_my_data()
returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); auth_user jsonb := null; auth_accounts jsonb := null; auth_sessions jsonb := null;
begin
  if uid is null then raise exception 'auth'; end if;
  if to_regclass('neon_auth."user"') is not null then
    execute 'select to_jsonb(u) - ''image'' from neon_auth."user" u where u.id::text = $1' into auth_user using uid;
  end if;
  if to_regclass('neon_auth."account"') is not null then
    execute 'select jsonb_agg(jsonb_build_object(''provider'', a."providerId", ''created_at'', a."createdAt")) from neon_auth."account" a where a."userId"::text = $1' into auth_accounts using uid;
  end if;
  if to_regclass('neon_auth."session"') is not null then
    execute 'select jsonb_agg(to_jsonb(s) - ''token'' - ''id'') from neon_auth."session" s where s."userId"::text = $1' into auth_sessions using uid;
  end if;
  return jsonb_build_object(
    'user_id', uid, 'auth_user', auth_user, 'auth_accounts', auth_accounts, 'auth_sessions', auth_sessions,
    'profile', (select to_jsonb(p) from app.profiles p where p.user_id = uid),
    'save', (select to_jsonb(s) from app.saves s where s.user_id = uid),
    'leaderboard', (select to_jsonb(e) from app.leaderboard_entries e where e.user_id = uid));
end $$;

-- Deletes the caller's profile (cascades to the save and the leaderboard entry), then the Neon Auth user
-- (Better Auth's session / account rows cascade from it). Point-in-time-restore history keeps deleted data for the
-- project's restore window (state it in the privacy note).
create or replace function app.delete_my_account()
returns jsonb language plpgsql volatile security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); n int := 0;
begin
  if uid is null then raise exception 'auth'; end if;
  delete from app.profiles where user_id = uid;
  get diagnostics n = row_count;
  if to_regclass('neon_auth."user"') is not null then
    execute 'delete from neon_auth."user" where id::text = $1' using uid;
  end if;
  return jsonb_build_object('deleted', true, 'profiles', n);
end $$;

-- --------------------------------------------------------------------------- grants (minimal)
-- Players: USAGE on the schema and EXECUTE on the functions they call. No table privileges (a re-run also revokes
-- any that an older version of this file granted).
revoke all on schema app from public;
revoke all on all tables in schema app from public;
revoke all on all functions in schema app from public;
do $$
declare r text;
begin
  foreach r in array array['authenticated', 'anonymous'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      raise notice 'role % not found: skipped its grants (VERIFY the Data API role names)', r; continue;
    end if;
    execute format('grant usage on schema app to %I', r);
    execute format('revoke all on all tables in schema app from %I', r);
    execute format('revoke all on all sequences in schema app from %I', r);
    execute format('revoke all on all functions in schema app from %I', r);
    execute format('grant execute on function app.leaderboard(int) to %I', r);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function app.get_profile(), app.save_profile(text, text, text, boolean), app.load_game(),
      app.save_game(jsonb, bigint, int), app.submit_score(), app.export_my_data(), app.delete_my_account() to authenticated;
  end if;
end $$;
-- app_private: only the RLS helper, executable by `authenticated` only (guests have no policies to evaluate).
revoke all on schema app_private from public;
revoke all on all functions in schema app_private from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anonymous') then
    revoke all on schema app_private from anonymous;
    revoke all on all functions in schema app_private from anonymous;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant usage on schema app_private to authenticated;
    grant execute on function app_private.current_user_id() to authenticated;
  end if;
end $$;
alter default privileges in schema app_private revoke execute on functions from public;
-- new functions in schema app are not executable by default
alter default privileges in schema app revoke execute on functions from public;
