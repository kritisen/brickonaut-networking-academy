-- Brickonaut Networking Academy v2: accounts, cloud saves, leaderboard (Neon Postgres + Neon Auth + Data API).
-- Apply once in the Neon SQL editor on the project's main branch (see db/README.md). Safe to re-run: every object
-- is created with IF NOT EXISTS / OR REPLACE.
--
-- Security model: the browser calls the Data API with the player's Neon Auth JWT. The Data API maps it to the role
-- `authenticated` (no JWT: `anonymous`), and auth.user_id() returns the JWT `sub`. Every table has row-level
-- security, so a player can only ever read or write their own rows. The only cross-player read is
-- app.leaderboard(), a SECURITY DEFINER function that returns public fields only (public name, XP, stars, worlds):
-- never an id, an email, or a real name the player did not choose to show.
-- Leaderboard numbers can only be written through app.submit_score() (SECURITY DEFINER), which applies the sanity
-- clamps and the rate limit; the table itself is read-only for players.
--
-- Scale to zero: no cron, no polling, no LISTEN/NOTIFY, no background workers. The compute only wakes when a
-- player syncs (session boundaries) or opens the leaderboard (cached 60 s in the browser).
--
-- VERIFY (Phase 0) against the real project, before filling in js/backend-config.js:
--   * the Data API roles are named `authenticated` and `anonymous` (the grants below skip a missing role with a
--     NOTICE instead of failing);
--   * auth.user_id() exists (Neon's pg_session_jwt) and returns the Neon Auth user id as text;
--   * the Neon Auth tables are neon_auth."user" (+ "account" / "session" with ON DELETE CASCADE), used by
--     export_my_data() / delete_my_account() through to_regclass() checks, so a different layout degrades to
--     "app data only" rather than failing.

create schema if not exists app;

-- --------------------------------------------------------------------------- tables
create table if not exists app.profiles (
  user_id             text primary key,                                  -- = Neon Auth user id (JWT sub)
  pseudonym           text not null check (char_length(pseudonym) between 1 and 32),
  name_mode           text not null default 'pseudonym' check (name_mode in ('pseudonym', 'real')),
  real_name           text check (real_name is null or char_length(real_name) between 1 and 32),  -- only while chosen
  show_on_leaderboard boolean not null default true,                     -- default ON, under the pseudonym
  hidden              boolean not null default false,                    -- moderation (owner only; players can't set it)
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (name_mode = 'pseudonym' or real_name is not null),
  -- public names: no control / zero-width / bidi characters, nothing that looks like an email address
  check (pseudonym !~ '[[:cntrl:]@]' and pseudonym !~ '[\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]'),
  check (real_name is null or (real_name !~ '[[:cntrl:]@]' and real_name !~ '[\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]'))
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

-- --------------------------------------------------------------------------- row-level security
-- ENABLE (not FORCE): the Data API roles are always subject to RLS; the SECURITY DEFINER functions below run as the
-- owner and filter by auth.user_id() explicitly (and return public fields only).
alter table app.profiles            enable row level security;
alter table app.saves               enable row level security;
alter table app.leaderboard_entries enable row level security;

drop policy if exists own_profile on app.profiles;
create policy own_profile on app.profiles for all to authenticated
  using (user_id = auth.user_id()) with check (user_id = auth.user_id());
drop policy if exists own_save on app.saves;
create policy own_save on app.saves for all to authenticated
  using (user_id = auth.user_id()) with check (user_id = auth.user_id());
drop policy if exists own_entry on app.leaderboard_entries;
create policy own_entry on app.leaderboard_entries for select to authenticated
  using (user_id = auth.user_id());

-- --------------------------------------------------------------------------- limits (keep in step with js/backend/backend.js LIMITS)
-- Max XP for one graded answer: (40 + 30 x 3) x streak 3 x overdrive 1.5 + 15 speed bonus = 600. Journey: 40 XP.
-- Answers can grow by at most 1 per second since the last submission, plus a burst of 500; an account's first
-- submission may carry up to 100,000 (an imported long-time save). All-time numbers never go down.
create or replace function app.clamp_score(
  p_xp bigint, p_stars int, p_worlds int, p_answers bigint, p_journeys int,
  prev_xp bigint, prev_stars int, prev_worlds int, prev_answers bigint, prev_journeys int, elapsed_seconds double precision)
returns jsonb language sql immutable as $$
  with v as (
    select
      least(greatest(coalesce(p_answers, 0), 0),
            case when prev_answers is null then 100000
                 else prev_answers + floor(greatest(coalesce(elapsed_seconds, 0), 0))::bigint + 500 end) as answers,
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
create or replace function app.get_profile()
returns setof app.profiles language sql stable security invoker as $$
  select * from app.profiles where user_id = auth.user_id()
$$;

create or replace function app.save_profile(p_pseudonym text, p_name_mode text default 'pseudonym', p_real_name text default null, p_show boolean default true)
returns setof app.profiles language plpgsql security invoker as $$
declare uid text := auth.user_id(); mode text := case when p_name_mode = 'real' and nullif(btrim(p_real_name), '') is not null then 'real' else 'pseudonym' end;
begin
  if uid is null then raise exception 'auth'; end if;
  return query
  with up as (
    insert into app.profiles as p (user_id, pseudonym, name_mode, real_name, show_on_leaderboard)
    values (uid, btrim(p_pseudonym), mode, case when mode = 'real' then btrim(p_real_name) end, coalesce(p_show, true))
    on conflict (user_id) do update set pseudonym = excluded.pseudonym, name_mode = excluded.name_mode,
      real_name = excluded.real_name, show_on_leaderboard = excluded.show_on_leaderboard, updated_at = now()
    returning p.*)
  select * from up;
end $$;

-- --------------------------------------------------------------------------- cloud save (compare-and-swap on rev)
create or replace function app.load_game()
returns table (state jsonb, rev bigint, schema_version int, updated_at timestamptz) language sql stable security invoker as $$
  select s.state, s.rev, s.schema_version, s.updated_at from app.saves s where s.user_id = auth.user_id()
$$;

-- p_base_rev = the rev this device last saw (0 = no cloud save yet). Returns {ok, rev} or {conflict, rev, state, schema_version}.
create or replace function app.save_game(p_state jsonb, p_base_rev bigint, p_schema int)
returns jsonb language plpgsql security invoker as $$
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
-- Write path: clamps + rate limit (one submission per 30 s, 200 per UTC day). Raises 'rate_limited'.
create or replace function app.submit_score(p_xp bigint, p_stars int, p_worlds int, p_answers bigint, p_journeys int)
returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); prev app.leaderboard_entries; c jsonb; today date := (now() at time zone 'utc')::date;
begin
  if uid is null then raise exception 'auth'; end if;
  if not exists (select 1 from app.profiles where user_id = uid) then raise exception 'no_profile'; end if;
  select * into prev from app.leaderboard_entries where user_id = uid for update;
  if found then
    if now() - prev.updated_at < interval '30 seconds' then raise exception 'rate_limited'; end if;
    if prev.day = today and prev.submissions_today >= 200 then raise exception 'rate_limited'; end if;
  end if;
  c := app.clamp_score(p_xp, p_stars, p_worlds, p_answers, p_journeys,
         prev.xp, prev.stars, prev.worlds, prev.answers, prev.journeys,
         case when prev.user_id is null then null else extract(epoch from now() - prev.updated_at) end);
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
-- Everything stored for the caller: auth identity (if the neon_auth layout matches), profile, save, leaderboard entry.
create or replace function app.export_my_data()
returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
declare uid text := auth.user_id(); auth_user jsonb := null; auth_accounts jsonb := null;
begin
  if uid is null then raise exception 'auth'; end if;
  if to_regclass('neon_auth."user"') is not null then
    execute 'select to_jsonb(u) - ''image'' from neon_auth."user" u where u.id::text = $1' into auth_user using uid;
  end if;
  if to_regclass('neon_auth."account"') is not null then
    execute 'select jsonb_agg(jsonb_build_object(''provider'', a."providerId", ''created_at'', a."createdAt")) from neon_auth."account" a where a."userId"::text = $1' into auth_accounts using uid;
  end if;
  return jsonb_build_object(
    'user_id', uid, 'auth_user', auth_user, 'auth_accounts', auth_accounts,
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

-- --------------------------------------------------------------------------- grants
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
    execute format('revoke all on all functions in schema app from %I', r);
    execute format('grant execute on function app.leaderboard(int) to %I', r);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    -- profiles: players may write the public-profile columns only (never `hidden`)
    grant select, delete on app.profiles to authenticated;
    grant insert (user_id, pseudonym, name_mode, real_name, show_on_leaderboard) on app.profiles to authenticated;
    grant update (pseudonym, name_mode, real_name, show_on_leaderboard, updated_at) on app.profiles to authenticated;
    grant select, insert, update, delete on app.saves to authenticated;
    grant select on app.leaderboard_entries to authenticated;               -- own row only (RLS); writes via submit_score
    grant execute on function app.get_profile(), app.save_profile(text, text, text, boolean), app.load_game(),
      app.save_game(jsonb, bigint, int), app.submit_score(bigint, int, int, bigint, int), app.export_my_data(),
      app.delete_my_account() to authenticated;
  end if;
end $$;
