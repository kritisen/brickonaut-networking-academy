-- LOCAL TESTING ONLY (plain Postgres, no Neon): stand-ins for what Neon provides, so db/migrations/001_init.sql and
-- db/test_rls.sql can run on a throwaway local database. Never run this on the Neon project.
--   * the Data API roles `authenticated` and `anonymous`
--   * auth.user_id(): the JWT `sub`, read here from request.jwt.claims (Neon: pg_session_jwt)
--   * a minimal neon_auth schema shaped like Better Auth's tables (user / account / session)
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anonymous') then create role anonymous nologin; end if;
end $$;
create schema if not exists auth;
create or replace function auth.user_id() returns text language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')
$$;
-- Like Neon: schema auth grants no USAGE to the Data API roles, and nobody grants it (on Neon the owner can't). The RLS
-- policies reach auth.user_id() through the migration's SECURITY DEFINER app_private.current_user_id() instead; the
-- function itself is executable by PUBLIC.
revoke all on schema auth from public;
grant execute on function auth.user_id() to public;

create schema if not exists neon_auth;
create table if not exists neon_auth."user" (id text primary key, name text, email text, image text, "createdAt" timestamptz not null default now());
create table if not exists neon_auth."account" (id text primary key, "userId" text not null references neon_auth."user" (id) on delete cascade, "providerId" text not null, "createdAt" timestamptz not null default now());
create table if not exists neon_auth."session" (id text primary key, "userId" text not null references neon_auth."user" (id) on delete cascade, token text, "expiresAt" timestamptz);
insert into neon_auth."user" (id, name, email) values ('rls-test-u1', 'Ada Real', 'ada@example.com'), ('rls-test-u2', 'Grace Real', 'grace@example.com') on conflict do nothing;
insert into neon_auth."account" (id, "userId", "providerId") values ('a1', 'rls-test-u1', 'google'), ('a2', 'rls-test-u2', 'github') on conflict do nothing;
insert into neon_auth."session" (id, "userId", token, "expiresAt") values ('s1', 'rls-test-u1', 'secret-session-token', now() + interval '7 days') on conflict do nothing;
