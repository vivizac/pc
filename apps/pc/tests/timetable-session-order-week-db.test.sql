-- Included by the isolated timetable fixture, inside its rollback transaction.
create table public.olli_accounts(id uuid primary key);
alter table public.students add column feedback_teacher text;
alter table public.olli_schedule_pickups
  add column is_dropoff boolean, add column dropoff_label text,
  add column dropoff_time time, add column pickup_scope text,
  add column created_at timestamptz;
\ir ../../../supabase/migrations/20260903021908_olli_schedule_history.sql
\ir ../../../supabase/migrations/20261120062532_pc_timetable_move_week_projection.sql

insert into public.academies(id) values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
insert into public.olli_accounts values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into public.academy_members values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','active','owner');

-- An audit record made before the new column exists must still be restorable.
insert into public.students(id,academy_id,name,division,status)
values('00000000-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','legacy','kinder','active');
insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,class_group,effective_from)
values('00000000-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','00000000-0000-0000-0000-000000000001',3,4,'A','2026-12-01');
update public.olli_schedule_audit_log set transaction_id=-101
where row_id='00000000-0000-0000-0000-000000000002';

\ir ../../../supabase/migrations/20261210073000_week_effective_session_order.sql

do $test$
declare
  a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  token text := 'fixture-session';
  s uuid := gen_random_uuid();
  wed uuid := gen_random_uuid();
  fri uuid := gen_random_uuid();
  thu uuid := gen_random_uuid();
  reservation uuid := gen_random_uuid();
  current_monday date := date_trunc('week', now() at time zone 'Asia/Seoul')::date;
  future_monday date := current_monday + 28;
  audit_id bigint;
  r jsonb;
  ranks jsonb;
begin
  r := public.olli_schedule_restore_history(token,a,-101);
  if r->>'ok' is distinct from 'true' then raise exception 'legacy restore failed %',r; end if;
  -- Subsequent simulated requests share one test transaction.
  perform set_config('olli.restore_of_transaction_id', '', true);
  perform set_config('olli.schedule_action', '', true);

  insert into public.students(id,academy_id,name,division,status,feedback_teacher)
  values(s,a,'fixture order','elementary','active','Wednesday');
  insert into public.olli_schedule_class_teachers(academy_id,division,weekday,time_slot,class_group,teacher_name)
  values(a,'elementary',3,5,'A','Wednesday'),(a,'elementary',5,4,'A','Friday');
  insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,class_group,session_order,effective_from)
  values(wed,a,s,3,5,'A',1,current_monday-28),(fri,a,s,5,4,'A',2,current_monday-28);
  insert into public.olli_schedule_attendance(academy_id,student_id,session_date,time_slot,class_group,session_kind)
  values(a,s,current_monday-5,5,'A','regular');

  r := public.olli_schedule_set_session_order('bad',a,s,wed,2,future_monday+2);
  if r->>'ok' is distinct from 'false' then raise exception 'unauthorized order edit %',r; end if;

  r := public.olli_schedule_set_session_order(token,a,s,wed,2,future_monday+2);
  if r->>'effective_date' is distinct from future_monday::text then raise exception 'wrong start week %',r; end if;
  if (select feedback_teacher from public.students where id=s) is distinct from 'Wednesday' then
    raise exception 'future order changed the current feedback teacher';
  end if;
  if (select session_order from public.olli_schedule_enrollments where id=wed) is distinct from 1 then
    raise exception 'legacy rank was overwritten';
  end if;
  if (select count(*) from public.olli_schedule_attendance where academy_id=a and student_id=s) <> 1 then
    raise exception 'attendance was modified';
  end if;

  r := public.olli_schedule_week(token,a,future_monday-7);
  select jsonb_object_agg(x->>'id',x->'session_order') into ranks
    from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text;
  if ranks is distinct from jsonb_build_object(wed::text,1,fri::text,2) then
    raise exception 'previous week was overwritten %',ranks;
  end if;

  r := public.olli_schedule_week(token,a,future_monday);
  select jsonb_object_agg(x->>'id',x->'session_order') into ranks
    from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text;
  if ranks is distinct from jsonb_build_object(wed::text,2,fri::text,1) then
    raise exception 'selected week did not show both changes %',ranks;
  end if;

  r := public.olli_schedule_student_enrollments(token,a,s,future_monday+21);
  if r->'enrollments'->0->>'id' is distinct from fri::text then
    raise exception 'later student context has the wrong first lesson %',r;
  end if;

  -- A reserved permanent move uses a new enrollment ID. Keep its lesson order.
  update public.olli_schedule_enrollments set effective_to=future_monday+6 where id=wed;
  insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,class_group,session_order,effective_from)
  values(thu,a,s,4,5,'A',1,future_monday+10);
  insert into public.olli_schedule_changes(id,academy_id,student_id,change_type,source_enrollment_id,target_enrollment_id,effective_date,status)
  values(reservation,a,s,'move',wed,thu,future_monday+10,'scheduled');
  r := public.olli_schedule_week(token,a,future_monday+7);
  select x->>'session_order' into ranks from jsonb_array_elements(r->'enrollments') x where x->>'id'=thu::text;
  if ranks is distinct from '2'::jsonb then raise exception 'order did not follow the scheduled move %',r; end if;

  select max(id) into audit_id from public.olli_schedule_audit_log;
  r := public.olli_schedule_set_session_order(token,a,s,thu,1,future_monday+7);
  if r->>'ok' is distinct from 'true' then raise exception 'midweek move destination cannot be ordered %',r; end if;
  update public.olli_schedule_audit_log set transaction_id=-102 where id>audit_id and student_id=s;
  r := public.olli_schedule_student_enrollments(token,a,s,future_monday+14);
  if r->'enrollments'->0->>'id' is distinct from thu::text then
    raise exception 'successive order change missing %',r;
  end if;
  r := public.olli_schedule_student_enrollments(token,a,s,future_monday+5);
  if r->'enrollments'->0->>'id' is distinct from fri::text then
    raise exception 'successive change rewrote its preceding week %',r;
  end if;
  r := public.olli_schedule_restore_history(token,a,-102);
  if r->>'ok' is distinct from 'true' then raise exception 'order restore failed %',r; end if;
  r := public.olli_schedule_student_enrollments(token,a,s,future_monday+14);
  if r->'enrollments'->0->>'id' is distinct from fri::text then
    raise exception 'restore did not reinstate the prior rank %',r;
  end if;

  r := public.olli_schedule_set_session_order(token,a,s,thu,1,future_monday+9);
  if r->>'ok' is distinct from 'true' then raise exception 'second order edit failed %',r; end if;
  update public.olli_schedule_changes set status='cancelled' where id=reservation;
  update public.olli_schedule_enrollments set status='cancelled' where id=thu;
  update public.olli_schedule_enrollments set effective_to=null where id=wed;
  r := public.olli_schedule_student_enrollments(token,a,s,future_monday+14);
  if r->'enrollments'->0->>'id' is distinct from wed::text then
    raise exception 'cancelled move did not return the order to the original lesson %',r;
  end if;

  r := public.olli_schedule_set_session_order(token,a,s,wed,2,current_monday+2);
  if r->>'ok' is distinct from 'true' or
     (select feedback_teacher from public.students where id=s) is distinct from 'Friday' then
    raise exception 'current week did not sync the feedback teacher %',r;
  end if;
  update public.students set feedback_teacher='Wednesday' where id=s;
  perform private.olli_schedule_sync_due_session_order_teachers();
  if (select feedback_teacher from public.students where id=s) is distinct from 'Friday' then
    raise exception 'due weekly order did not sync the feedback teacher';
  end if;
end;
$test$;
