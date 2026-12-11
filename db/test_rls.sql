-- RLS / function checks for db/migrations/001_init.sql. Run as the project owner (Neon SQL editor, a DEV branch
-- is best). Everything runs inside one transaction that is ROLLED BACK at the end: no test data is left behind.
-- Result: a list of "ok ..." notices ending with "ALL RLS CHECKS PASSED". The first failing check raises an error
-- (and the rest of the script then reports "current transaction is aborted"; fix the first error first).
--
-- How players are simulated: SET LOCAL ROLE authenticated / anonymous (the Data API roles) plus the JWT claims in
-- request.jwt.claims, which auth.user_id() reads.
--   VERIFY (Phase 0): that Neon's auth.user_id() (pg_session_jwt) honours request.jwt.claims when no JWT was
--   presented. If it doesn't, these role checks can't impersonate a user from SQL; run them through the Data API
--   with two real test accounts instead (README → Accounts → Phase 0 checklist).
--   If SET ROLE fails with "permission denied to set role", run once: GRANT authenticated, anonymous TO <owner role>;
-- Locally (no Neon): db/local_shim.sql provides stand-ins; see db/README.md "Test locally".

begin;

-- ------------------------------------------------------------------ pure clamp function
do $$
declare c jsonb;
begin
  c := app.clamp_score(1000000000, 99, 99, 10, 1, null, null, null, null, null, null);
  assert (c->>'xp')::bigint = 10 * 600 + 40, 'xp clamped to answers x 600 + journeys x 40: ' || c;
  assert (c->>'stars')::int = 18 and (c->>'worlds')::int = 6 and (c->>'clamped')::boolean, 'stars/worlds capped: ' || c;
  c := app.clamp_score(100, 1, 1, 5, 0, 6040, 18, 6, 10, 1, 31);
  assert (c->>'xp')::bigint = 6040 and (c->>'stars')::int = 18, 'all-time numbers never go down: ' || c;
  c := app.clamp_score(10000000, 18, 6, 1000000, 1, 0, 0, 0, 10, 0, 60);
  assert (c->>'answers')::bigint = 10 + 60 + 500, 'answers grow at most 1/s + 500: ' || c;
  c := app.clamp_score(500, 3, 1, 10, 0, null, null, null, null, null, null);
  assert not (c->>'clamped')::boolean and (c->>'xp')::bigint = 500, 'honest scores pass unchanged: ' || c;
  raise notice 'ok clamp_score';
end $$;

-- ------------------------------------------------------------------ user 1: profile, save (CAS), score
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u1","role":"authenticated"}', true);
do $$
declare r jsonb; p app.profiles;
begin
  assert auth.user_id() = 'rls-test-u1', 'auth.user_id() reads the claims';
  begin perform app.save_game('{"version":1}'::jsonb, 0, 1); assert false, 'save without a profile must fail';
  exception when raise_exception then assert sqlerrm = 'no_profile', sqlerrm; end;
  select * into p from app.save_profile('Captain Test One', 'pseudonym', 'Ada Real', true);
  assert p.user_id = 'rls-test-u1' and p.real_name is null, 'real name not stored unless chosen';
  r := app.save_game('{"version":1,"xp":5}'::jsonb, 0, 1);
  assert (r->>'ok')::boolean and (r->>'rev')::int = 1, 'first save creates rev 1: ' || r;
  r := app.save_game('{"version":1,"xp":6}'::jsonb, 0, 1);
  assert (r->>'conflict')::boolean and (r->>'rev')::int = 1 and (r->'state'->>'xp')::int = 5, 'stale base rev → conflict + server copy: ' || r;
  r := app.save_game('{"version":1,"xp":6}'::jsonb, 1, 1);
  assert (r->>'rev')::int = 2, 'CAS write bumps rev: ' || r;
  begin perform app.save_game('[1,2]'::jsonb, 2, 1); assert false, 'array save accepted';
  exception when raise_exception then assert sqlerrm = 'invalid', sqlerrm; end;
  begin perform app.save_game(jsonb_build_object('version', 1, 'blob', repeat('x', 300000)), 2, 1); assert false, 'oversize save accepted';
  exception when raise_exception then assert sqlerrm = 'too_large', sqlerrm; end;
  begin perform app.save_game('{"version":2}'::jsonb, 2, 1); assert false, 'version/schema mismatch accepted';
  exception when raise_exception then assert sqlerrm = 'invalid', sqlerrm; end;
  r := app.submit_score(999999999, 99, 99, 10, 1);
  assert (r->>'xp')::bigint = 6040 and (r->>'clamped')::boolean, 'submit_score clamps: ' || r;
  begin perform app.submit_score(1, 1, 1, 1, 0); assert false, 'second submit inside 30 s accepted';
  exception when raise_exception then assert sqlerrm = 'rate_limited', sqlerrm; end;
  raise notice 'ok user 1: profile, CAS save, validation, clamps, rate limit';
end $$;
reset role;

-- ------------------------------------------------------------------ user 2: isolation
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u2","role":"authenticated"}', true);
do $$
declare n int; denied boolean;
begin
  perform app.save_profile('Ensign Test Two', 'real', 'Grace Real', false);
  assert (select count(*) from app.profiles) = 1, 'u2 sees only its own profile';
  assert (select count(*) from app.saves) = 0, 'u2 sees no save of u1';
  assert (select count(*) from app.leaderboard_entries) = 0, 'u2 sees no leaderboard row of u1';
  assert not exists (select 1 from app.load_game()), 'load_game returns nothing for u2';
  update app.saves set state = '{"version":1,"hacked":true}' where user_id = 'rls-test-u1';
  get diagnostics n = row_count; assert n = 0, 'u2 updated u1''s save';
  delete from app.profiles where user_id = 'rls-test-u1';
  get diagnostics n = row_count; assert n = 0, 'u2 deleted u1''s profile';
  denied := false;
  begin insert into app.saves (user_id, state, schema_version) values ('rls-test-u1', '{"version":1}', 1);
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'u2 inserted a save row for u1';
  denied := false;
  begin insert into app.leaderboard_entries (user_id, xp) values ('rls-test-u2', 9999999);
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'players must not write leaderboard rows directly';
  denied := false;
  begin update app.profiles set hidden = false where user_id = 'rls-test-u2';
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'players must not change the moderation flag';
  raise notice 'ok user 2: cannot read, change or create another player''s rows';
end $$;
reset role;

-- ------------------------------------------------------------------ guests (anonymous): leaderboard only, public fields only
set local role anonymous;
select set_config('request.jwt.claims', '', true);
do $$
declare lb jsonb; denied boolean; k text;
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
  denied := false;
  begin perform count(*) from app.saves; exception when insufficient_privilege then denied := true; end;
  assert denied, 'guests must not read saves';
  denied := false;
  begin perform app.save_game('{"version":1}'::jsonb, 0, 1); exception when insufficient_privilege then denied := true; end;
  assert denied, 'guests must not call save_game';
  raise notice 'ok guests: leaderboard with public fields only; no saves, no writes';
end $$;
reset role;

-- ------------------------------------------------------------------ real name only when chosen; hidden players; my rank
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u2","role":"authenticated"}', true);
do $$
declare lb jsonb;
begin
  perform app.save_profile('Ensign Test Two', 'real', 'Grace Real', true);
  perform app.submit_score(100, 1, 1, 50, 0);
  lb := app.leaderboard(50);
  assert lb::text like '%Grace Real%', 'chosen real name is the public name';
  assert (lb->'me'->>'visible')::boolean and (lb->'me'->>'rank')::int >= 1, 'my rank: ' || (lb->'me');
  perform app.save_profile('Ensign Test Two', 'pseudonym', 'Grace Real', true);
  assert (select real_name from app.profiles) is null, 'real name dropped when the pseudonym is chosen again';
  perform app.save_profile('Ensign Test Two', 'pseudonym', null, false);
  lb := app.leaderboard(50);
  assert lb::text not like '%Ensign Test Two%' or (lb->'me'->>'visible')::boolean = false, 'hidden from the rows';
  assert (lb->'me'->>'visible')::boolean = false, 'a hidden player still sees their would-be rank, visible = false';
  raise notice 'ok public name rules and the leaderboard toggle';
end $$;
reset role;

-- ------------------------------------------------------------------ export + delete
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"rls-test-u1","role":"authenticated"}', true);
do $$
declare d jsonb;
begin
  d := app.export_my_data();
  assert d->>'user_id' = 'rls-test-u1' and d->'profile'->>'pseudonym' = 'Captain Test One' and (d->'save'->>'rev')::int = 2, 'export has my rows: ' || d;
  assert d::text not like '%rls-test-u2%', 'export contains another player';
  perform app.delete_my_account();
  assert not exists (select 1 from app.profiles) and not exists (select 1 from app.saves) and not exists (select 1 from app.leaderboard_entries), 'all my rows gone';
  raise notice 'ok export_my_data + delete_my_account';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from app.profiles where user_id = 'rls-test-u2'), 'deleting u1 must not touch u2';
  assert not exists (select 1 from app.profiles where user_id = 'rls-test-u1'), 'u1 deleted';
  raise notice 'ALL RLS CHECKS PASSED';
end $$;

rollback;
