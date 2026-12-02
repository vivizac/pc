-- Isolated PostgreSQL contract test. These are synthetic fixtures, never live data.
\set ON_ERROR_STOP on
begin;
create schema if not exists private;
create role anon;
create role authenticated;
create role service_role;
create table public.students (id uuid primary key, academy_id uuid not null, division text, status text, is_deleted boolean);
create table public.olli_schedule_enrollments (
  id uuid primary key, academy_id uuid, student_id uuid, weekday integer, time_slot integer,
  class_group text, status text, effective_from date, effective_to date
);
create table public.olli_schedule_attendance (
  academy_id uuid, student_id uuid, session_date date, time_slot integer, class_group text, session_kind text
);
create table private.olli_schedule_attendance_session_overrides (
  academy_id uuid, student_id uuid, session_date date, time_slot integer, class_group text, session_kind text, status text, created_at timestamptz default now(), updated_at timestamptz default now(),
  primary key(academy_id,student_id,session_date,time_slot,class_group,session_kind)
);
create table public.olli_schedule_one_time_sessions (
  id uuid primary key default gen_random_uuid(), academy_id uuid, student_id uuid, session_date date,
  time_slot integer, class_group text, session_type text default 'makeup', status text default 'scheduled', note text, created_at timestamptz default now()
);
create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$
 select $1='fixture-session' and $2='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid
$$;
create function private.olli_schedule_is_closed_day(uuid,date) returns boolean language sql as $$ select false $$;
create function private.olli_schedule_slot_is_valid(uuid,text,integer,integer) returns boolean language sql as $$ select $3 between 1 and 6 and $4 between 1 and 12 $$;
create function private.olli_schedule_group_is_enabled(uuid,text,integer,integer,date) returns boolean language sql as $$ select true $$;
-- These stubs model the existing RPC contracts, including the exact failure modes.
create function public.olli_schedule_set_attendance_session_status_v2(text,uuid,uuid,date,text,integer,text,text)
returns jsonb language plpgsql as $$
begin
  if $6=9 then return jsonb_build_object('ok',false,'message','fixture absence failed'); end if;
  if $8='blank' and current_setting('fixture.fail_blank',true)='1' then return jsonb_build_object('ok',false,'message','fixture restore failed'); end if;
  insert into private.olli_schedule_attendance_session_overrides(academy_id,student_id,session_date,time_slot,class_group,session_kind,status) values($2,$3,$4,$6,$7,$5,$8)
  on conflict (academy_id,student_id,session_date,time_slot,class_group,session_kind)
  do update set status=excluded.status,updated_at=now();
  return jsonb_build_object('ok',true);
end $$;
create function public.olli_schedule_execute(text,uuid,text,jsonb) returns jsonb language plpgsql as $$
declare v_id uuid;
begin
  if $3='cancel_one_time' then
    update public.olli_schedule_one_time_sessions set status='cancelled'
      where id=($4->>'one_time_session_id')::uuid and academy_id=$2 and status='scheduled';
    return jsonb_build_object('ok',found);
  end if;
  if $3<>'add_one_time' then raise exception 'unexpected action'; end if;
  if ($4->>'time_slot')::integer=6 then
    return jsonb_build_object('ok',false,'message','fixture capacity full');
  end if;
  select id into v_id from public.olli_schedule_one_time_sessions
    where academy_id=$2 and student_id=($4->>'student_id')::uuid
      and session_date=($4->>'session_date')::date and time_slot=($4->>'time_slot')::integer and status<>'cancelled';
  if found then return jsonb_build_object('ok',true,'unchanged',true,'one_time_session_id',v_id); end if;
  insert into public.olli_schedule_one_time_sessions(academy_id,student_id,session_date,time_slot,class_group,note)
    values($2,($4->>'student_id')::uuid,($4->>'session_date')::date,($4->>'time_slot')::integer,$4->>'class_group',$4->>'note')
    returning id into v_id;
  return jsonb_build_object('ok',true,'result','scheduled','unchanged',false,'one_time_session_id',v_id);
end $$;

alter table public.olli_schedule_one_time_sessions add column guest_name text, add column guest_division text, add column updated_at timestamptz default now();
create table public.academy_members (academy_id uuid, account_id uuid, status text, role text);
create table public.olli_schedule_waitlist (
 id uuid primary key default gen_random_uuid(), academy_id uuid, student_id uuid, guest_name text, guest_division text,
 target_division text, target_weekday integer, target_time_slot integer, target_class_group text,
 request_type text, source_enrollment_id uuid, desired_effective_date date, status text default 'waiting'
);
create function private.olli_schedule_capacity(uuid,text) returns integer language sql as $$ select 5 $$;
create function public.olli_account_id_from_session(text) returns uuid language sql as $$
 select case when $1='fixture-session' then 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid else null end
$$;
\ir ../../../supabase/migrations/pc_temporary_move_return.sql
\ir ../../../supabase/migrations/pc_temporary_move_vacancy.sql
do $test$
declare
 a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 s uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 e uuid := 'cccccccc-cccc-cccc-cccc-cccccccccccc';
 monday date := date_trunc('week',current_date)::date+7;
 original date := monday+2;
 r jsonb;
 v_id uuid;
 trial_id uuid;
 other_student uuid;
begin
 insert into public.academy_members values(a,s,'active','owner');
 insert into public.students values(s,a,'kinder','active',false);
 insert into public.olli_schedule_enrollments values(e,a,s,3,5,'B','active',monday,null);
 for i in 1..4 loop
   other_student:=gen_random_uuid();
   insert into public.students values(other_student,a,'kinder','active',false);
   insert into public.olli_schedule_enrollments values(gen_random_uuid(),a,other_student,3,5,'B','active',monday,null);
 end loop;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'first','kinder','trial',original,5,'B');
 if r->>'full'<>'true' then raise exception 'full class accepted trial: %',r; end if;
 -- Ordinary absence alone does not change existing trial policy.
 insert into private.olli_schedule_attendance_session_overrides(academy_id,student_id,session_date,time_slot,class_group,session_kind,status)
 values(a,s,original,5,'B','regular','absent');
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'first','kinder','trial',original,5,'B');
 if r->>'full'<>'true' then raise exception 'ordinary absence freed trial seat: %',r; end if;
 delete from private.olli_schedule_attendance_session_overrides;
 r:=public.olli_schedule_temporary_move_v1('fixture-session',a,s,e,original,5,'B',original,5,'A');
 if r->>'ok'<>'true' then raise exception 'temporary move failed: %',r; end if;
 v_id:=(r->>'one_time_session_id')::uuid;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'first','kinder','trial',original,5,'B');
 if r->>'ok'<>'true' then raise exception 'temporary vacancy rejected: %',r; end if;
 trial_id:=(r->>'one_time_session_id')::uuid;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'second','kinder','trial',original,5,'B');
 if r->>'full'<>'true' then raise exception 'more than one freed seat accepted: %',r; end if;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'nextweek','kinder','trial',original+7,5,'B');
 if r->>'full'<>'true' then raise exception 'future regular seat incorrectly freed: %',r; end if;
 r:=public.olli_schedule_cancel_temporary_move_v1('fixture-session',a,v_id,original,5,'B');
 if r->>'full'<>'true' then raise exception 'return to filled slot was accepted: %',r; end if;
 if not exists(select 1 from public.olli_schedule_one_time_sessions where id=v_id and status='scheduled') then raise exception 'failed return changed temporary session'; end if;
 -- Moving the trial away and back uses the same dated vacancy.
 r:=public.olli_schedule_update_one_time_session('fixture-session',a,trial_id,original,4,'A');
 if r->>'ok'<>'true' then raise exception 'trial move away failed: %',r; end if;
 r:=public.olli_schedule_update_one_time_session('fixture-session',a,trial_id,original,5,'B');
 if r->>'ok'<>'true' then raise exception 'trial move to vacancy failed: %',r; end if;
 update public.olli_schedule_one_time_sessions set status='cancelled' where id=trial_id;
 r:=public.olli_schedule_cancel_temporary_move_v1('fixture-session',a,v_id,original,5,'B');
 if r->>'ok'<>'true' then raise exception 'free slot return failed: %',r; end if;
 r:=public.olli_schedule_add_guest_entry('fixture-session',a,'restored','kinder','trial',original,5,'B');
 if r->>'full'<>'true' then raise exception 'restored seat still counted as vacancy: %',r; end if;
end;
$test$;
rollback;
