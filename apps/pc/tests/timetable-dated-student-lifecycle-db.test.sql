-- Synthetic, isolated PostgreSQL regression. No production rows or credentials.
\set ON_ERROR_STOP on
begin;
create schema private;
create table public.students(id uuid primary key,academy_id uuid,name text,division text,status text,is_deleted boolean default false,is_stat_only boolean default false,paused_at timestamptz);
create table public.academies(id uuid primary key,status text,access_status text,deleted_at timestamptz);
create table public.academy_members(academy_id uuid,account_id uuid,status text,role text);
create table public.olli_schedule_enrollments(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,weekday smallint,time_slot smallint,effective_from date,effective_to date,status text default 'active',source text default 'manual',created_at timestamptz default now(),updated_at timestamptz default now(),class_group text,session_order smallint);
create table public.olli_schedule_one_time_sessions(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,session_date date,time_slot smallint,session_type text default 'makeup',status text default 'scheduled',note text,created_at timestamptz default now(),updated_at timestamptz default now(),class_group text,guest_name text,guest_division text);
create table public.olli_schedule_changes(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,change_type text,source_enrollment_id uuid,target_enrollment_id uuid,effective_date date,status text,waitlist_id uuid,created_at timestamptz default now(),updated_at timestamptz default now(),cancelled_at timestamptz,target_class_group text);
create table public.olli_schedule_waitlist(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,target_weekday smallint,target_time_slot smallint,request_type text,source_enrollment_id uuid,desired_effective_date date,status text default 'waiting',requested_at timestamptz default now(),resolved_at timestamptz,updated_at timestamptz,target_class_group text,guest_name text,guest_division text,target_division text);
create table public.olli_schedule_attendance(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,session_date date,time_slot smallint,class_group text,session_kind text,marked_at timestamptz);
create table private.olli_schedule_attendance_session_overrides(id uuid default gen_random_uuid(),academy_id uuid,student_id uuid,session_date date,time_slot smallint,class_group text,session_kind text,status text,updated_by_account_id uuid,created_at timestamptz default now(),updated_at timestamptz default now(),primary key(academy_id,student_id,session_date,time_slot,class_group,session_kind));
create table public.olli_schedule_attendance_register_overrides(id uuid default gen_random_uuid(),academy_id uuid,student_id uuid,session_date date,status text,updated_by_account_id uuid,created_at timestamptz,updated_at timestamptz,session_kind text);
create table public.olli_schedule_pickups(id uuid,academy_id uuid,student_id uuid,weekday smallint,class_time smallint,pickup_label text,pickup_time time,effective_from date,effective_to date,status text);
create table public.olli_schedule_class_teachers(academy_id uuid,division text,weekday smallint,time_slot smallint,class_group text,teacher_member_id uuid,teacher_name text);
create table public.olli_schedule_class_splits(academy_id uuid,weekday smallint,time_slot smallint,effective_from date,effective_to date);
create table public.olli_schedule_kinder_class_merges(academy_id uuid,weekday smallint,time_slot smallint);
create table public.olli_schedule_cell_memos(id uuid,academy_id uuid,division text,session_date date,time_slot smallint,note text,updated_at timestamptz);
create table public.olli_schedule_settings(academy_id uuid,elementary_capacity smallint,waitlist_capacity smallint);
create table public.olli_makeup_parent_sessions(token_hash text,academy_id uuid,student_id uuid,expires_at timestamptz);
create table public.olli_makeup_requests(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,request_key uuid,requested_absences jsonb,requested_makeups jsonb);
create table public.olli_makeup_request_items(id bigint generated always as identity,request_id uuid,kind text,session_date date,time_slot integer,class_group text,one_time_session_id uuid);
create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$ select $1='fixture-session' and $2='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid $$;
create function private.olli_schedule_capacity(uuid,text) returns integer language sql as $$ select 5 $$;
create function private.olli_schedule_timetable_mode(uuid) returns text language sql as $$ select 'ab'::text $$;
create function private.olli_schedule_group_is_enabled(uuid,text,integer,integer,date) returns boolean language sql as $$ select true $$;
create function private.olli_schedule_slot_is_valid(uuid,text,integer,integer) returns boolean language sql as $$ select $3 between 1 and 6 and $4 between 1 and 12 $$;
create function private.olli_schedule_is_closed_day(uuid,date) returns boolean language sql as $$ select false $$;
create function private.olli_makeup_slot_label(uuid,text,date,integer) returns text language sql as $$ select $4::text $$;
create function private.olli_schedule_first_occurrence_on_or_after(date,integer) returns date language sql as $$ select $1+((($2-extract(isodow from $1)::integer+7)%7)) $$;
create function public.olli_account_id_from_session(text) returns uuid language sql as $$ select case when $1='fixture-session' then 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid else null end $$;
create function private.olli_schedule_has_temporary_move(uuid,uuid,uuid,date) returns boolean language sql as $$ select exists(select 1 from public.olli_schedule_one_time_sessions o where o.academy_id=$1 and o.student_id=$2 and o.session_type='makeup' and o.status<>'cancelled' and o.note='fixture move') $$;
create function private.olli_schedule_sync_student(uuid,date) returns void language sql as $$ select $$;
alter table public.students add column enrolled_at date, add column withdrawn_at timestamptz, add column status_changed_at timestamptz, add column updated_at timestamptz;
create role anon;
create role authenticated;
create role service_role;
create function private.olli_schedule_bump_sync_revision() returns trigger language plpgsql as $$ begin return new; end $$;
\ir ../../../supabase/migrations/20261204073246_dated_student_lifecycle.sql
\ir ../../../supabase/migrations/20261221093500_historical_withdrawal_attendance_cutover.sql
do $$
declare
  a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; s uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); e2 uuid:=gen_random_uuid();
  d date:=(now() at time zone 'Asia/Seoul')::date; m date; r jsonb; p uuid; v timestamptz;
begin
  m:=d-extract(isodow from d)::int+1;
  insert into public.students(id,academy_id,name,division,status,enrolled_at) values(s,a,'fixture','kinder','active',d-60),(s2,a,'fixture2','kinder','active',d-60);
  insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,effective_from,class_group) values(e,a,s,1,4,d-60,'A'),(e2,a,s2,1,4,d-60,'A');
  r:=public.olli_student_lifecycle_submit('invalid',a,s,'paused',d,false,'active',null);
  if r->>'ok' <> 'false' then raise exception 'unauthorized accepted';end if;
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d+7,false,'active',null);
  if r->>'state' is distinct from 'pending' then raise exception 'reservation failed: %',r;end if;
  p:=(r->>'id')::uuid;
  if (select status from public.students where id=s)<>'active' then raise exception 'early status change';end if;
  if (select effective_to from public.olli_schedule_enrollments where id=e) is not null then raise exception 'early release';end if;
  r:=public.olli_schedule_week_legacy_v1('fixture-session',a,m+14);
  if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text and x->>'lifecycle_pending_status'='paused') then raise exception 'pending badge missing';end if;
  r:=public.olli_student_lifecycle_cancel('fixture-session',a,s,p);
  if r->>'state' is distinct from 'cancelled' then raise exception 'cancel failed';end if;
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d-7,false,'active',null);
  if r->>'state' is distinct from 'applied' then raise exception 'pause keep failed %',r;end if;
  select status_changed_at into v from public.students where id=s;
  if (select status from public.students where id=s)<>'paused' or (select effective_to from public.olli_schedule_enrollments where id=e) is not null then raise exception 'retained seat lost';end if;
  r:=public.olli_schedule_week_legacy_v1('fixture-session',a,m-21);
  if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text and x->>'student_status'='active') then raise exception 'historical status lost';end if;
  r:=public.olli_schedule_week_legacy_v1('fixture-session',a,m+7);
  if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text and x->>'student_status'='paused') then raise exception 'pause projection missing';end if;
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'active',d,false,'paused',v);
  if r->>'state' is distinct from 'applied' then raise exception 'reactivation failed %',r;end if;
  if not exists(select 1 from public.olli_schedule_enrollments where id=e and status='active' and effective_to is null) then raise exception 'retained enrollment changed';end if;
  select status_changed_at into v from public.students where id=s;
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'withdrawn',d,true,'active',v);
  if r->>'state' is distinct from 'applied' then raise exception 'withdraw failed %',r;end if;
  if (select effective_to from public.olli_schedule_enrollments where id=e) is distinct from d-1 then raise exception 'wrong release day';end if;
  r:=public.olli_schedule_week_legacy_v1('fixture-session',a,m-21);
  if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text and x->>'student_status'='active') then raise exception 'withdraw erased past';end if;
  select status_changed_at into v from public.students where id=s;
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'active',d,false,'withdrawn',v);
  if r->>'state' is distinct from 'applied' or (select effective_to from public.olli_schedule_enrollments where id=e) is distinct from d-1 then raise exception 'released seat revived %',r;end if;
  insert into public.olli_schedule_attendance(academy_id,student_id,session_date,time_slot,class_group,session_kind) values(a,s2,d,4,'A','regular');
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s2,'paused',d,true,'active',null);
  if r->>'state' is distinct from 'blocked' or (select status from public.students where id=s2)<>'active' or (select effective_to from public.olli_schedule_enrollments where id=e2) is not null then raise exception 'attendance conflict not atomic %',r;end if;
  if not exists(select 1 from public.olli_schedule_attendance where student_id=s2) then raise exception 'attendance deleted';end if;
  perform public.olli_student_lifecycle_cancel('fixture-session',a,s2,(r->>'id')::uuid);
  r:=public.olli_student_lifecycle_submit('fixture-session',a,s2,'paused',d+7,true,'active',null);
  if r->>'state' is distinct from 'pending' then raise exception 'future remove not pending';end if;
  update private.olli_student_lifecycle_requests set effective_date=d+1 where id=(r->>'id')::uuid;
  if private.olli_student_lifecycle_apply_due()<>0 then raise exception 'premature scheduled apply';end if;
  -- isolated fixture: simulate elapsed date without changing production time or data
  update private.olli_student_lifecycle_requests set effective_date=d where id=(r->>'id')::uuid;
  if private.olli_student_lifecycle_apply_due()<>1 then raise exception 'due request missed';end if;
  if (select state from private.olli_student_lifecycle_requests where id=(r->>'id')::uuid)<>'blocked' then raise exception 'due conflict not blocked';end if;
end $$;
\ir timetable-session-order-week-db.test.sql
\ir ../../../supabase/migrations/20261221093702_historical_withdrawal_makeup_cards.sql

do $test$
declare
  a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  s uuid:=gen_random_uuid(); active_student uuid:=gen_random_uuid();
  e uuid:=gen_random_uuid(); cancelled_e uuid:=gen_random_uuid();
  r jsonb; prior_count integer;
begin
  -- Legacy/direct withdrawal: no lifecycle request, open-ended enrollment.
  insert into public.students(id,academy_id,name,division,status,withdrawn_at,status_changed_at)
  values(s,a,'legacy withdrawn','elementary','withdrawn','2026-12-10 00:00:00+09','2026-12-10 00:00:00+09'),
        (active_student,a,'cutover fixture','elementary','active',null,null);
  insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,class_group,effective_from,status)
  values(e,a,s,1,4,'A','2026-09-01','active'),
        (cancelled_e,a,s,1,5,'A','2026-09-01','cancelled'),
        (gen_random_uuid(),a,active_student,1,4,'A','2026-08-31','active');
  insert into public.olli_schedule_one_time_sessions(academy_id,student_id,session_date,time_slot,class_group,session_type,status)
  values(a,s,'2026-12-08',5,'A','makeup','scheduled'),(a,s,'2026-12-09',5,'A','makeup','cancelled'),(a,s,'2026-12-10',5,'A','makeup','scheduled'),(a,s,'2026-12-15',5,'A','makeup','scheduled');
  r:=public.olli_schedule_week('fixture-session',a,'2026-12-07');
  if not exists(select 1 from jsonb_array_elements(r->'one_time_sessions') x where x->>'student_id'=s::text and x->>'session_date'='2026-12-08') then raise exception 'historical makeup lost';end if;
  if exists(select 1 from jsonb_array_elements(r->'one_time_sessions') x where x->>'student_id'=s::text and x->>'session_date' in ('2026-12-09','2026-12-10')) then raise exception 'cancelled or withdrawal day makeup leaked';end if;
  if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'id'=e::text and x->>'student_status'='active') then raise exception 'legacy withdrawal erased past %',r; end if;
  if exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'id'=cancelled_e::text) then raise exception 'cancelled enrollment resurrected';end if;
  r:=public.olli_schedule_week('fixture-session',a,'2026-12-14');
  if exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'student_id'=s::text) then raise exception 'withdrawn enrollment leaked into future week';end if;
  if exists(select 1 from jsonb_array_elements(r->'one_time_sessions') x where x->>'student_id'=s::text) then raise exception 'withdrawn makeup leaked into future week';end if;
  if private.olli_student_lifecycle_at_date(a,s,'2026-12-10','withdrawn','2026-12-09 00:00:00+09','2026-12-10 00:00:00+09','2026-12-10 00:00:00+09')->>'status' <> 'withdrawn' then raise exception 'withdrawal day active';end if;
  insert into public.olli_schedule_attendance(academy_id,student_id,session_date,time_slot,class_group,session_kind)
  values(a,active_student,'2026-08-31',4,'A','regular'),(a,active_student,'2026-09-07',4,'A','regular');
  select count(*) into prior_count from public.olli_schedule_attendance;
  r:=public.olli_schedule_attendance_month('fixture-session',a,'2026-08-01');
  if r->'attendance' is distinct from '[]'::jsonb or r->>'month_start' is distinct from '2026-08-01' then raise exception 'pre-cutover attendance leaked';end if;
  r:=public.olli_schedule_attendance_month('fixture-session',a,'2026-09-01');
  if not exists(select 1 from jsonb_array_elements(r->'attendance') x where x->>'student_id'=active_student::text and x->>'session_date'='2026-09-07' and x->>'session_kind'='regular') then raise exception 'September attendance lost';end if;
  if not exists(select 1 from jsonb_array_elements(r->'attendance') x where x->>'student_id'=active_student::text and x->>'session_date'='2026-09-14' and x->>'session_kind'='regular_expected') then raise exception 'September expected session lost';end if;
  if (select count(*) from public.olli_schedule_attendance)<>prior_count then raise exception 'attendance data changed';end if;
  if public.olli_schedule_attendance_month('invalid',a,'2026-08-01')->>'ok' is distinct from 'false' then raise exception 'unauthorized month accepted';end if;
end;
$test$;
rollback;
