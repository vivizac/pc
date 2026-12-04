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
\ir ../../../supabase/migrations/20261204092613_student_pause_undo.sql
do $$
declare
 a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 s uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); released uuid:=gen_random_uuid();
 e uuid:=gen_random_uuid(); le uuid:=gen_random_uuid(); re uuid:=gen_random_uuid();
 d date:=(now() at time zone 'Asia/Seoul')::date;
 r jsonb; p uuid; pause_id uuid; stamp timestamptz; old_stamp timestamptz;
begin
 insert into public.students(id,academy_id,name,division,status,enrolled_at)
 values(s,a,'fixture','kinder','active',d-60),(legacy,a,'legacy','kinder','paused',d-60),(released,a,'released','kinder','active',d-60);
 update public.students set paused_at=d::timestamp at time zone 'Asia/Seoul',status_changed_at=clock_timestamp() where id=legacy;
 insert into public.olli_schedule_enrollments(id,academy_id,student_id,weekday,time_slot,effective_from,class_group)
 values(e,a,s,1,4,d-60,'A'),(le,a,legacy,2,4,d-60,'A'),(re,a,released,3,4,d-60,'A');
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d-5,false,'active',null);
 if r->>'state' is distinct from 'applied' then raise exception 'pause failed %',r;end if;
 pause_id:=(r->>'id')::uuid;
 select status_changed_at into stamp from public.students where id=s;
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'active',d+4,false,'paused',stamp);
 if r->>'state' is distinct from 'pending' then raise exception 'future reenroll failed %',r;end if;
 p:=(r->>'id')::uuid;
 r:=public.olli_student_lifecycle_undo_pause('invalid',a,s,stamp);
 if r->>'ok' is distinct from 'false' then raise exception 'unauthorized undo';end if;
 r:=public.olli_student_lifecycle_undo_pause('fixture-session',a,s,null);
 if r->>'ok' is distinct from 'false' then raise exception 'stale undo';end if;
 r:=public.olli_student_lifecycle_undo_pause('fixture-session',a,s,stamp);
 if r->>'state' is distinct from 'undone' or r->>'cancelled_reenrollment' is distinct from 'true' then raise exception 'undo failed %',r;end if;
 if (select status from public.students where id=s)<>'active' or (select paused_at from public.students where id=s) is not null then raise exception 'student not restored';end if;
 if (select state from private.olli_student_lifecycle_requests where id=p)<>'cancelled' or (select state from private.olli_student_lifecycle_requests where id=pause_id)<>'cancelled' then raise exception 'pause/reenroll not cancelled';end if;
 if exists(select 1 from private.olli_student_lifecycle_requests where student_id=s and state='applied') then raise exception 'false lifecycle history';end if;
 if not exists(select 1 from public.olli_schedule_enrollments where id=e and status='active' and effective_to is null) then raise exception 'retained seat changed';end if;
 select status_changed_at into stamp from public.students where id=s;
 -- A real earlier pause/return must survive undo of a later erroneous pause.
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d-8,false,'active',stamp);
 if r->>'state' is distinct from 'applied' then raise exception 'actual pause failed %',r;end if;
 select status_changed_at into stamp from public.students where id=s;
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'active',d-2,false,'paused',stamp);
 if r->>'state' is distinct from 'applied' then raise exception 'dated reenroll failed %',r;end if;
 select status_changed_at into old_stamp from public.students where id=s;
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d,false,'active',old_stamp);
 select status_changed_at into stamp from public.students where id=s;
 r:=public.olli_student_lifecycle_undo_pause('fixture-session',a,s,stamp);
 if r->>'state' is distinct from 'undone' then raise exception 'second undo failed %',r;end if;
 select status_changed_at into stamp from public.students where id=s;
 if stamp is not distinct from old_stamp then raise exception 'old conflict token reused';end if;
 r:=private.olli_student_lifecycle_at_date(a,s,d-5,'active',null,null,stamp);
 if r->>'status' is distinct from 'paused' then raise exception 'earlier real pause lost %',r;end if;
 r:=private.olli_student_lifecycle_at_date(a,s,d,'active',null,null,stamp);
 if r->>'status' is distinct from 'active' then raise exception 'wrong current status %',r;end if;
 -- Today's real re-registration must apply immediately; future stays pending.
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'paused',d,false,'active',stamp);
 select status_changed_at into stamp from public.students where id=s;
 r:=public.olli_student_lifecycle_submit('fixture-session',a,s,'active',d,false,'paused',stamp);
 if r->>'state' is distinct from 'applied' then raise exception 'today reenroll was not immediate %',r;end if;
 -- Existing legacy pause with retained seats, including wrong future reservation.
 select status_changed_at into stamp from public.students where id=legacy;
 r:=public.olli_student_lifecycle_submit('fixture-session',a,legacy,'active',d+4,false,'paused',stamp);
 p:=(r->>'id')::uuid;
 r:=public.olli_student_lifecycle_undo_pause('fixture-session',a,legacy,stamp);
 if r->>'state' is distinct from 'undone' or (select state from private.olli_student_lifecycle_requests where id=p)<>'cancelled' then raise exception 'legacy undo failed %',r;end if;
 if not exists(select 1 from public.olli_schedule_enrollments where id=le and effective_to is null and status='active') then raise exception 'legacy seat lost';end if;
 -- Released seats must not be restored or changed without reliable capacity/history.
 r:=public.olli_student_lifecycle_submit('fixture-session',a,released,'paused',d,true,'active',null);
 if r->>'state' is distinct from 'applied' then raise exception 'release fixture failed %',r;end if;
 select status_changed_at into stamp from public.students where id=released;
 r:=public.olli_student_lifecycle_undo_pause('fixture-session',a,released,stamp);
 if r->>'ok' is distinct from 'false' or (select status from public.students where id=released)<>'paused' or (select effective_to from public.olli_schedule_enrollments where id=re) is distinct from d-1 then raise exception 'unsafe released seat restored %',r;end if;
end $$;
rollback;
