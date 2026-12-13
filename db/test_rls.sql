-- Security checks for db/migrations/001_init.sql. Run as the project owner (Neon SQL editor, a DEV branch is best).
-- Everything runs inside one transaction that is ROLLED BACK at the end: no test data or grant is left behind.
-- Result: a list of "ok ..." notices ending with "ALL RLS CHECKS PASSED". The first failing check raises an error
-- (the rest of the script then reports "current transaction is aborted"; fix the first error first).
--
-- How players are simulated: SET LOCAL ROLE authenticated / anonymous (the Data API roles) plus the JWT claims in
-- request.jwt.claims, which auth.user_id() reads.
--   VERIFY (Phase 0): that Neon's auth.user_id() (pg_session_jwt) honours request.jwt.claims when no JWT was
--   presented. If it doesn't, these role checks can't impersonate a user from SQL; run them through the Data API
--   with two real test accounts instead (README → Accounts → Phase 0 checklist).
--   If SET ROLE fails with "permission denied to set role", run once: GRANT authenticated, anonymous TO <owner role>;
-- Locally (no Neon): db/run_local_tests.sh runs this file with db/local_shim.sql's stand-ins.

begin;

-- ------------------------------------------------------------------ pure functions: derive + clamp
do $$
declare c jsonb; d jsonb;
begin
  d := app.derive_score('{"version":1,"xp":12345,"levels":{"1":{"bestStars":3},"2":{"bestStars":9},"7":{"bestStars":3},"4":{"bestStars":0}},
    "questions":{"a":{"seen":4},"b":{"seen":"x"},"c":{"seen":2.9}},"journeys":{"dns":{"done":2},"tcp":{"done":0}}}'::jsonb);
  assert d = '{"xp":12345,"stars":6,"worlds":2,"answers":6,"journeys":1}'::jsonb, 'derive_score: main worlds only, stars <= 3, junk ignored: ' || d;
  assert app.derive_score('[1]'::jsonb) = '{"xp":0,"stars":0,"worlds":0,"answers":0,"journeys":0}'::jsonb, 'derive_score of a non-object';
  c := app.clamp_score(1000000000, 99, 99, 10, 1, null, null, null, null, null, 0);
  assert (c->>'xp')::bigint = 10 * 600 + 40, 'xp clamped to answers x 600 + journeys x 40: ' || c;
  assert (c->>'stars')::int = 18 and (c->>'worlds')::int = 6 and (c->>'clamped')::boolean, 'stars/worlds capped: ' || c;
  c := app.clamp_score(10000000, 18, 6, 100000, 1, null, null, null, null, null, 0);
  assert (c->>'answers')::bigint = 500, 'no big first-submission allowance: a brand-new account counts at most 500 answers: ' || c;
  c := app.clamp_score(10000000, 18, 6, 100000, 1, null, null, null, null, null, 3600);
  assert (c->>'answers')::bigint = 3600 + 500, 'first entry: 1 answer per second since the account was created: ' || c;
  c := app.clamp_score(100, 1, 1, 5, 0, 6040, 18, 6, 10, 1, 31);
  assert (c->>'xp')::bigint = 6040 and (c->>'stars')::int = 18, 'all-time numbers never go down: ' || c;
  c := app.clamp_score(10000000, 18, 6, 1000000, 1, 0, 0, 0, 10, 0, 60);
  assert (c->>'answers')::bigint = 10 + 60 + 500, 'answers grow at most 1/s + 500: ' || c;
  c := app.clamp_score(500, 3, 1, 10, 0, null, null, null, null, null, 0);
  assert not (c->>'clamped')::boolean and (c->>'xp')::bigint = 500, 'honest scores pass unchanged: ' || c;
  raise notice 'ok derive_score + clamp_score';
end $$;

-- ------------------------------------------------------------------ user 1: profile, save (CAS), server-derived score
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u1","role":"authenticated"}', true);
do $$
declare r jsonb; p record;
begin
  assert app_private.current_user_id() = 'rls-test-u1', 'the RLS helper (auth.user_id() as the owner) reads the claims';
  begin perform app.save_game('{"version":1}'::jsonb, 0, 1); assert false, 'save without a profile must fail';
  exception when raise_exception then assert sqlerrm = 'no_profile', sqlerrm; end;
  select * into p from app.save_profile('Captain Test One', 'pseudonym', 'Ada Real', true);
  assert p.pseudonym = 'Captain Test One' and p.real_name is null, 'real name not stored unless chosen';
  begin perform app.submit_score(); assert false, 'score without a cloud save must fail';
  exception when raise_exception then assert sqlerrm = 'no_save', sqlerrm; end;
  r := app.save_game('{"version":1,"xp":5}'::jsonb, 0, 1);
  assert (r->>'ok')::boolean and (r->>'rev')::int = 1, 'first save creates rev 1: ' || r;
  r := app.save_game('{"version":1,"xp":6}'::jsonb, 0, 1);
  assert (r->>'conflict')::boolean and (r->>'rev')::int = 1 and (r->'state'->>'xp')::int = 5, 'stale base rev → conflict + server copy: ' || r;
  -- a forged save: huge XP and stars, 10 answers, 1 journey
  r := app.save_game('{"version":1,"xp":999999999,"levels":{"1":{"bestStars":3},"2":{"bestStars":3}},"questions":{"q":{"seen":10}},"journeys":{"dns":{"done":1}}}'::jsonb, 1, 1);
  assert (r->>'rev')::int = 2, 'CAS write bumps rev: ' || r;
  begin perform app.save_game('[1,2]'::jsonb, 2, 1); assert false, 'array save accepted';
  exception when raise_exception then assert sqlerrm = 'invalid', sqlerrm; end;
  begin perform app.save_game(jsonb_build_object('version', 1, 'blob', repeat('x', 300000)), 2, 1); assert false, 'oversize save accepted';
  exception when raise_exception then assert sqlerrm = 'too_large', sqlerrm; end;
  begin perform app.save_game('{"version":2}'::jsonb, 2, 1); assert false, 'version/schema mismatch accepted';
  exception when raise_exception then assert sqlerrm = 'invalid', sqlerrm; end;
  r := app.submit_score();
  assert (r->>'xp')::bigint = 6040 and (r->>'stars')::int = 6 and (r->>'worlds')::int = 2 and (r->>'clamped')::boolean,
    'submit_score derives from the stored save and clamps it: ' || r;
  begin perform app.submit_score(); assert false, 'second refresh inside 30 s accepted';
  exception when raise_exception then assert sqlerrm = 'rate_limited', sqlerrm; end;
  raise notice 'ok user 1: profile, CAS save, validation, server-derived clamped score, rate limit';
end $$;
reset role;

-- ------------------------------------------------------------------ no table privileges for players at all
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u2","role":"authenticated"}', true);
do $$
declare denied int := 0; stmt text;
begin
  perform app.save_profile('Ensign Test Two', 'real', 'Grace Real', false);
  foreach stmt in array array[
    'select count(*) from app.profiles', 'select count(*) from app.saves', 'select count(*) from app.leaderboard_entries',
    'insert into app.saves (user_id, state, schema_version) values (''rls-test-u2'', ''{"version":1}'', 1)',
    'update app.saves set rev = rev', 'delete from app.saves', 'update app.profiles set hidden = false', 'delete from app.profiles',
    'insert into app.leaderboard_entries (user_id, xp) values (''rls-test-u2'', 9999999)'] loop
    begin execute stmt; exception when insufficient_privilege then denied := denied + 1; end;
  end loop;
  assert denied = 9, 'every direct table statement must be denied, got ' || denied || ' of 9';
  assert not exists (select 1 from app.load_game()), 'load_game returns nothing for u2';
  assert (select count(*) from app.get_profile()) = 1 and (select pseudonym from app.get_profile()) = 'Ensign Test Two', 'get_profile: own row only';
  raise notice 'ok players have no table privileges; functions return only their own rows';
end $$;
reset role;

-- ------------------------------------------------------------------ defence in depth: RLS if a grant ever slips in
grant select, insert, update, delete on app.profiles, app.saves to authenticated;
grant select on app.leaderboard_entries to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u2","role":"authenticated"}', true);
do $$
declare n int; denied boolean;
begin
  assert (select count(*) from app.profiles) = 1, 'RLS: u2 sees only its own profile';
  assert (select count(*) from app.saves) = 0, 'RLS: u2 sees no save of u1';
  assert (select count(*) from app.leaderboard_entries) = 0, 'RLS: u2 sees no leaderboard row of u1';
  update app.saves set state = '{"version":1,"hacked":true}' where user_id = 'rls-test-u1';
  get diagnostics n = row_count; assert n = 0, 'RLS: u2 updated u1''s save';
  delete from app.profiles where user_id = 'rls-test-u1';
  get diagnostics n = row_count; assert n = 0, 'RLS: u2 deleted u1''s profile';
  denied := false;
  begin insert into app.saves (user_id, state, schema_version) values ('rls-test-u1', '{"version":1}', 1);
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'RLS: u2 inserted a save row for u1';
  raise notice 'ok RLS still isolates players if a table grant slips in';
end $$;
reset role;
revoke all on app.profiles, app.saves, app.leaderboard_entries from authenticated;

-- ------------------------------------------------------------------ guests (anonymous): leaderboard only, public fields only
set local role anonymous;
select set_config('request.jwt.claims', '', true);
do $$
declare lb jsonb; denied int := 0; k text; stmt text;
begin
  lb := app.leaderboard(50);
  assert lb->'me' = 'null'::jsonb or lb->'me' is null, 'no "me" for guests';
  assert (lb->>'total')::int >= 1, 'u1 listed: ' || lb;
  for k in select jsonb_object_keys(e) from jsonb_array_elements(lb->'rows') e loop
    assert k in ('rank', 'public_name', 'xp', 'stars', 'worlds', 'is_me'), 'non-public field in leaderboard: ' || k;
  end loop;
  assert lb::text not like '%rls-test-u%', 'user ids leaked: ' || lb;
  assert lb::text not like '%Ada Real%', 'unchosen real name leaked';
  assert lb::text not like '%Grace Real%', 'hidden player listed (u2 turned the board off)';
  foreach stmt in array array['select count(*) from app.saves', 'select app.save_game(''{"version":1}''::jsonb, 0, 1)',
    'select app.submit_score()', 'select * from app.get_profile()', 'select app.export_my_data()'] loop
    begin execute stmt; exception when insufficient_privilege then denied := denied + 1; end;
  end loop;
  assert denied = 5, 'guests may only call leaderboard(), got ' || denied || ' of 5 denied';
  raise notice 'ok guests: leaderboard with public fields only; nothing else';
end $$;
reset role;

-- ------------------------------------------------------------------ real name only when chosen; hidden players; my rank
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u2","role":"authenticated"}', true);
do $$
declare lb jsonb;
begin
  perform app.save_profile('Ensign Test Two', 'real', 'Grace Real', true);
  perform app.save_game('{"version":1,"xp":100,"levels":{"1":{"bestStars":1}},"questions":{"q":{"seen":50}}}'::jsonb, 0, 1);
  perform app.submit_score();
  lb := app.leaderboard(50);
  assert lb::text like '%Grace Real%', 'chosen real name is the public name';
  assert (lb->'me'->>'visible')::boolean and (lb->'me'->>'rank')::int >= 1 and (lb->'me'->>'xp')::int = 100, 'my rank: ' || (lb->'me');
  perform app.save_profile('Ensign Test Two', 'pseudonym', 'Grace Real', true);
  assert (select real_name from app.get_profile()) is null, 'real name dropped when the pseudonym is chosen again';
  perform app.save_profile('Ensign Test Two', 'pseudonym', null, false);
  lb := app.leaderboard(50);
  assert lb::text not like '%Ensign Test Two%' or (lb->'me'->>'visible')::boolean = false, 'hidden from the rows';
  assert (lb->'me'->>'visible')::boolean = false, 'a hidden player still sees their would-be rank, visible = false';
  raise notice 'ok public name rules and the leaderboard toggle';
end $$;
reset role;

-- ------------------------------------------------------------------ export + delete
-- (whether u1 has neon_auth session rows is decided here, as the owner: players can't see that schema). Locally the
-- shim seeds one; on Neon the test ids have no Neon Auth user, so the session-metadata check is skipped there.
select set_config('bna_test.has_sessions', (to_regclass('neon_auth."session"') is not null
  and exists (select 1 from neon_auth."session" where "userId"::text = 'rls-test-u1'))::text, true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u1","role":"authenticated"}', true);
do $$
declare d jsonb;
begin
  d := app.export_my_data();
  assert d->>'user_id' = 'rls-test-u1' and d->'profile'->>'pseudonym' = 'Captain Test One' and (d->'save'->>'rev')::int = 2, 'export has my rows: ' || d;
  if current_setting('bna_test.has_sessions', true) = 'true' then
    assert jsonb_array_length(d->'auth_sessions') >= 1, 'export includes my session metadata: ' || d;
    assert d::text not like '%secret-session-token%', 'session tokens must never be exported';
  end if;
  assert d::text not like '%rls-test-u2%', 'export contains another player';
  perform app.delete_my_account();
  assert not exists (select 1 from app.get_profile()) and not exists (select 1 from app.load_game()), 'all my rows gone';
  raise notice 'ok export_my_data (sessions without tokens) + delete_my_account';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from app.profiles where user_id = 'rls-test-u2'), 'deleting u1 must not touch u2';
  assert not exists (select 1 from app.profiles where user_id = 'rls-test-u1'), 'u1 deleted';
  assert not exists (select 1 from app.leaderboard_entries where user_id = 'rls-test-u1'), 'u1 leaderboard row deleted';
  raise notice 'ALL RLS CHECKS PASSED';
end $$;

rollback;
