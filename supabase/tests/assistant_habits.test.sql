-- =============================================================
-- Checks for 20261208000000_assistant_habits.sql: the assistant can check
-- a habit off for a day, take it back, rename it and remove it, and Undo
-- restores each exactly. Another user's habits are out of reach.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/assistant_habits.test.sql
-- One transaction, rolled back.
-- =============================================================

begin;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b1');

create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;

create function pg_temp.expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok: % (%)', label, sqlerrm;
    return;
  end;
  raise exception 'FAILED: % should have been rejected', label;
end;
$$;

create function pg_temp.expect(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then
    raise exception 'FAILED: %', label;
  end if;
  raise notice 'ok: %', label;
end;
$$;

grant execute on function pg_temp.expect(boolean, text) to authenticated;
grant execute on function pg_temp.expect_error(text, text) to authenticated;

-- Someone else's habit.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
insert into public.habits (id, title, area, cadence) values ('00000000-0000-0000-0000-0000000000f2', 'Not yours', 'personal', 'daily');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.habits (id, title, area, cadence) values ('00000000-0000-0000-0000-0000000000f1', 'Morning run', 'athletics', 'daily');
insert into public.habit_logs (habit_id, logged_on) values ('00000000-0000-0000-0000-0000000000f1', '2026-12-01');

insert into public.plan_proposals (id, kind) values ('a0000000-0000-0000-0000-0000000000f1', 'actions');
insert into public.plan_items (id, proposal_id, position, action, title) values
  ('a1000000-0000-0000-0000-0000000000f1', 'a0000000-0000-0000-0000-0000000000f1', 0, 'log_habit', 'Morning run'),
  ('a1000000-0000-0000-0000-0000000000f2', 'a0000000-0000-0000-0000-0000000000f1', 1, 'log_habit', 'Morning run'),
  ('a1000000-0000-0000-0000-0000000000f3', 'a0000000-0000-0000-0000-0000000000f1', 2, 'update_habit', 'Morning run'),
  ('a1000000-0000-0000-0000-0000000000f4', 'a0000000-0000-0000-0000-0000000000f1', 3, 'remove_habit', 'Morning run'),
  ('a1000000-0000-0000-0000-0000000000f5', 'a0000000-0000-0000-0000-0000000000f1', 4, 'log_habit', 'Not yours'),
  ('a1000000-0000-0000-0000-0000000000f6', 'a0000000-0000-0000-0000-0000000000f1', 5, 'log_habit', 'Morning run');

create function pg_temp.apply1(item text, req text, op jsonb) returns text language sql as $$
  select r ->> 'outcome' from jsonb_array_elements(public.apply_plan_items(
    'a0000000-0000-0000-0000-0000000000f1', req::uuid, jsonb_build_array(op || jsonb_build_object('item_id', item)))) r
$$;
grant execute on function pg_temp.apply1(text, text, jsonb) to authenticated;
create function pg_temp.logged(d date) returns boolean language sql as $$
  select exists (select 1 from public.habit_logs where habit_id = '00000000-0000-0000-0000-0000000000f1' and logged_on = d)
$$;
grant execute on function pg_temp.logged(date) to authenticated;

-- Check today off, then undo.
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f1', 'f0000000-0000-0000-0000-0000000000f1',
  '{"op":"log_habit","id":"00000000-0000-0000-0000-0000000000f1","date":"2026-12-03","done":true}') = 'applied', 'check-off applies');
select pg_temp.expect(pg_temp.logged('2026-12-03'), 'the day is checked off');
select public.undo_plan_item('a1000000-0000-0000-0000-0000000000f1');
select pg_temp.expect(not pg_temp.logged('2026-12-03'), 'undo takes the check-off back');

-- Take an existing check-off back, then undo restores it.
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f2', 'f0000000-0000-0000-0000-0000000000f2',
  '{"op":"log_habit","id":"00000000-0000-0000-0000-0000000000f1","date":"2026-12-01","done":false}') = 'applied', 'uncheck applies');
select pg_temp.expect(not pg_temp.logged('2026-12-01'), 'the day is unchecked');
select public.undo_plan_item('a1000000-0000-0000-0000-0000000000f2');
select pg_temp.expect(pg_temp.logged('2026-12-01'), 'undo puts the check-off back');

-- Rename only, then undo.
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f3', 'f0000000-0000-0000-0000-0000000000f3',
  '{"op":"update_habit","id":"00000000-0000-0000-0000-0000000000f1","patch":{"title":"Evening run"}}') = 'applied', 'rename applies');
select pg_temp.expect((select title = 'Evening run' and cadence = 'daily' from public.habits where id = '00000000-0000-0000-0000-0000000000f1'), 'renamed, cadence unchanged');
select public.undo_plan_item('a1000000-0000-0000-0000-0000000000f3');
select pg_temp.expect((select title from public.habits where id = '00000000-0000-0000-0000-0000000000f1') = 'Morning run', 'undo restores the name');

-- Remove (archive), history stays, undo brings it back.
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f4', 'f0000000-0000-0000-0000-0000000000f4',
  '{"op":"archive_habit","id":"00000000-0000-0000-0000-0000000000f1"}') = 'applied', 'remove applies');
select pg_temp.expect((select archived_at is not null from public.habits where id = '00000000-0000-0000-0000-0000000000f1'), 'habit is archived');
select pg_temp.expect(pg_temp.logged('2026-12-01'), 'its history stays');
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f6', 'f0000000-0000-0000-0000-0000000000f6',
  '{"op":"log_habit","id":"00000000-0000-0000-0000-0000000000f1","date":"2026-12-02","done":true}') = 'failed', 'a removed habit cannot be checked off');
select public.undo_plan_item('a1000000-0000-0000-0000-0000000000f4');
select pg_temp.expect((select archived_at is null from public.habits where id = '00000000-0000-0000-0000-0000000000f1'), 'undo brings it back');

-- Another user's habit is out of reach.
select pg_temp.expect(pg_temp.apply1('a1000000-0000-0000-0000-0000000000f5', 'f0000000-0000-0000-0000-0000000000f5',
  '{"op":"log_habit","id":"00000000-0000-0000-0000-0000000000f2","date":"2026-12-03","done":true}') = 'failed', 'another user''s habit fails');

rollback;
