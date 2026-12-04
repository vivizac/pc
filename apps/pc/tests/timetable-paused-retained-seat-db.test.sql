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
-- Compile all changed production definitions with synthetic relations and dependency stubs.
\ir ../../../supabase/migrations/20261204060801_paused_retained_timetable_seats.sql
do $test$
declare
 a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 other_academy uuid:=gen_random_uuid();
 parent_id uuid:=gen_random_uuid();
 paused_id uuid:=gen_random_uuid();
 removed_id uuid:=gen_random_uuid();
 withdrawn_id uuid:=gen_random_uuid();
 deleted_id uuid:=gen_random_uuid();
 foreign_id uuid:=gen_random_uuid();
 active_id uuid;
 active_absent uuid;
 retained_id uuid:=gen_random_uuid();
 wait_id uuid:=gen_random_uuid();
 trial_id uuid:=gen_random_uuid();
 makeup_id uuid:=gen_random_uuid();
 monday date:=date_trunc('week',current_date)::date+7;
 d date:=monday+2;
 r jsonb;
 slot jsonb;
begin
 insert into public.academies values(a,'active','active',null);
 insert into public.academy_members values(a,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','active','owner');
 insert into public.students(id,academy_id,name,division,status,is_deleted,paused_at) values
 (parent_id,a,'parent','kinder','active',false,null),
 (paused_id,a,'retained','kinder','paused',false,now()),
 (removed_id,a,'released','kinder','paused',false,now()),
 (withdrawn_id,a,'withdrawn','kinder','withdrawn',false,null),
 (deleted_id,a,'deleted','kinder','paused',true,now()),
 (foreign_id,other_academy,'other academy','kinder','paused',false,now());
 insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,class_group,effective_from,effective_to,status)
 values(retained_id,a,paused_id,3,4,'A',monday-14,null,'active'),
 (gen_random_uuid(),a,removed_id,3,4,'A',monday-14,monday-1,'active'),
 (gen_random_uuid(),a,removed_id,3,4,'A',monday-14,null,'cancelled'),
 (gen_random_uuid(),a,withdrawn_id,3,4,'A',monday-14,null,'active'),
 (gen_random_uuid(),a,deleted_id,3,4,'A',monday-14,null,'active'),
 (gen_random_uuid(),other_academy,foreign_id,3,4,'A',monday-14,null,'active');
 for i in 1..4 loop
   active_id:=gen_random_uuid();
   insert into public.students(id,academy_id,name,division,status) values(active_id,a,'active-'||i,'kinder','active');
   insert into public.olli_schedule_enrollments(academy_id,student_id,weekday,time_slot,class_group,effective_from)
   values(a,active_id,3,4,'A',monday-14);
   active_absent:=active_id;
 end loop;
 -- Even an old absence or temporary-move marker must not release a retained pause.
 insert into private.olli_schedule_attendance_session_overrides(academy_id,student_id,session_date,time_slot,class_group,session_kind,status)
 values(a,paused_id,d,4,'A','regular','absent'),(a,parent_id,d-1,5,'A','regular','absent');
 insert into public.olli_schedule_one_time_sessions(academy_id,student_id,session_date,time_slot,class_group,session_type,note)
 values(a,paused_id,d,5,'A','makeup','fixture move');
 insert into public.olli_makeup_parent_sessions values('parent-fixture',a,parent_id,now()+interval '1 day'),('paused-fixture',a,paused_id,now()+interval '1 day');
 r:=public.olli_schedule_week_legacy_v1('fixture-session',a,monday);
 if jsonb_array_length(r->'enrollments')<>5 then raise exception 'week wrong count: %',r;end if;
 if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'id'=retained_id::text and x->>'student_status'='paused') then raise exception 'retained card missing';end if;
 if jsonb_array_length(r->'one_time_sessions')<>0 then raise exception 'paused makeup shown';end if;
 r:=public.olli_schedule_week_legacy_v1('bad',a,monday);
 if r->>'ok'<>'false' then raise exception 'unauthorized week';end if;
 r:=public.olli_schedule_availability_horizon_legacy_v1('fixture-session',a,monday,monday+28);
 if jsonb_array_length(r->'enrollments')<>5 then raise exception 'horizon wrong count: %',r;end if;
 r:=public.olli_schedule_availability_slots('fixture-session',a,d,d,'kinder','makeup');
 select x into slot from jsonb_array_elements(r->'slots') x where x->>'time_slot'='4' and x->>'class_group'='A';
 if slot is null or slot->>'remaining'<>'0' or slot->>'absent_count'<>'0' or slot->>'regular_count'<>'5' then raise exception 'reserved seat became vacancy: %',slot;end if;
 r:=public.olli_schedule_add_one_time('fixture-session',a,parent_id,d,4,'','A');
 if r->>'full' is distinct from 'true' then raise exception 'staff makeup accepted reserved seat: %',r;end if;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'trial','kinder','trial',d,4,'A');
 if r->>'full' is distinct from 'true' then raise exception 'trial accepted reserved seat: %',r;end if;
 r:=public.olli_schedule_change('fixture-session',a,parent_id,null,3,4,monday,'add',false,'A');
 if r->>'ok' is distinct from 'false' then raise exception 'regular registration accepted reserved seat: %',r;end if;
 insert into public.olli_schedule_waitlist(id,academy_id,student_id,target_weekday,target_time_slot,target_class_group,request_type,desired_effective_date)
 values(wait_id,a,parent_id,3,4,'A','add',monday);
 r:=public.olli_schedule_resolve_waitlist_legacy_ab_v2('fixture-session',a,wait_id,'accept',monday);
 if r->>'full' is distinct from 'true' then raise exception 'waitlist accepted reserved seat: %',r;end if;
 r:=public.olli_makeup_parent_week('parent-fixture',monday);
 select x into slot from jsonb_array_elements(r->'slots') x where x->>'date'=d::text and x->>'time_slot'='4' and x->>'group'='A';
 if slot is null or slot->>'status'<>'unavailable' then raise exception 'parent week offered reserved seat: %',slot;end if;
 r:=public.olli_makeup_parent_slots('parent-fixture',d);
 if exists(select 1 from jsonb_array_elements(r->'slots') x where x->>'time_slot'='4' and x->>'group'='A') then raise exception 'parent slots offered reserved seat';end if;
 begin
  perform public.olli_makeup_parent_submit('parent-fixture',gen_random_uuid(),'[]'::jsonb,jsonb_build_array(jsonb_build_object('date',d,'time_slot',4,'group','A')));
  raise exception 'parent submit accepted reserved seat';
 exception when raise_exception then
  if sqlerrm<>'SLOT_UNAVAILABLE' then raise;end if;
 end;
 if exists(select 1 from public.olli_makeup_requests) then raise exception 'failed parent submission left request';end if;
 insert into public.olli_schedule_one_time_sessions(id,academy_id,session_date,time_slot,class_group,session_type,guest_name,guest_division)
 values(trial_id,a,d-1,4,'A','trial','fixture trial','kinder');
 insert into public.olli_schedule_one_time_sessions(id,academy_id,student_id,session_date,time_slot,class_group,session_type)
 values(makeup_id,a,parent_id,d-1,4,'A','makeup');
 r:=public.olli_schedule_update_one_time_session('fixture-session',a,trial_id,d,4,'A');
 if r->>'full' is distinct from 'true' then raise exception 'trial change accepted reserved seat: %',r;end if;
 r:=public.olli_schedule_update_one_time_date_legacy_ab_v2('fixture-session',a,makeup_id,d);
 if r->>'full' is distinct from 'true' then raise exception 'makeup date accepted reserved seat: %',r;end if;
 -- Real active-student absences still free a makeup seat; other A/B group remains independent.
 insert into private.olli_schedule_attendance_session_overrides(academy_id,student_id,session_date,time_slot,class_group,session_kind,status)
 values(a,active_absent,d,4,'A','regular','absent');
 r:=public.olli_schedule_availability_slots('fixture-session',a,d,d,'kinder','makeup');
 select x into slot from jsonb_array_elements(r->'slots') x where x->>'time_slot'='4' and x->>'class_group'='A';
 if slot is null or slot->>'remaining'<>'1' or slot->>'absent_count'<>'1' then raise exception 'ordinary absence regression: %',slot;end if;
 r:=public.olli_schedule_add_one_time('fixture-session',a,parent_id,d,4,'','A');
 if r->>'ok' is distinct from 'true' then raise exception 'valid makeup rejected: %',r;end if;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'other class','kinder','trial',d,4,'B');
 if r->>'ok' is distinct from 'true' then raise exception 'B group affected: %',r;end if;
 -- Returning to active uses the same existing row; explicitly removing it releases the seat.
 update public.students set status='active',paused_at=null where id=paused_id;
 r:=public.olli_schedule_week_legacy_v1('fixture-session',a,monday);
 if not exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'id'=retained_id::text and x->>'student_status'='active') then raise exception 'resume lost original enrollment';end if;
 update public.students set status='paused',paused_at=now() where id=paused_id;
 update public.olli_schedule_enrollments set effective_to=monday-1 where id=retained_id;
 r:=public.olli_schedule_week_legacy_v1('fixture-session',a,monday);
 if exists(select 1 from jsonb_array_elements(r->'enrollments') x where x->>'id'=retained_id::text) then raise exception 'released pause reappeared';end if;
end;
$test$;
rollback;
