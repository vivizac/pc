-- Requires the deployed Olli schedule schema; run in a transaction only.
begin;

do $test$
declare a uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); manager_id uuid:=gen_random_uuid(); teacher_id uuid:=gen_random_uuid();
 owner_token text:=gen_random_uuid()::text; manager_token text:=gen_random_uuid()::text; teacher_token text:=gen_random_uuid()::text;
 reg uuid:=gen_random_uuid(); makeup uuid:=gen_random_uuid(); spare uuid:=gen_random_uuid(); d date:=date_trunc('week',current_date)::date+21;
 r jsonb; p jsonb; i integer;
begin
 insert into public.academies(id,academy_name) values(a,'rollback capacity exception fixture');
 insert into public.olli_accounts(id,display_name) values(owner_id,'fixture owner'),(manager_id,'fixture manager'),(teacher_id,'fixture teacher');
 insert into public.academy_members(academy_id,account_id,display_name,role) values(a,owner_id,'owner','owner'),(a,manager_id,'manager','manager'),(a,teacher_id,'teacher','teacher');
 insert into public.olli_account_sessions(account_id,device_id,token_hash) values
 (owner_id,'fixture-owner',encode(extensions.digest(owner_token,'sha256'),'hex')),
 (manager_id,'fixture-manager',encode(extensions.digest(manager_token,'sha256'),'hex')),
 (teacher_id,'fixture-teacher',encode(extensions.digest(teacher_token,'sha256'),'hex'));
 insert into public.olli_schedule_settings(academy_id,elementary_capacity) values(a,5) on conflict(academy_id) do update set elementary_capacity=5;
 insert into public.students(id,academy_id,name,division) values(reg,a,'fixture regular','elementary'),(makeup,a,'fixture makeup','elementary'),(spare,a,'fixture spare','elementary');
 for i in 1..5 loop
  with new_student as (insert into public.students(academy_id,name,division) values(a,'fixture seat '||i,'elementary') returning id)
  insert into public.olli_schedule_enrollments(academy_id,student_id,weekday,time_slot,class_group,effective_from) select a,id,1,5,'A',d from new_student;
 end loop;
 p:=jsonb_build_object('student_id',reg,'effective_date',d,'target_weekday',1,'target_time_slot',5,'target_class_group','A','change_type','add','allow_wait',false);
 r:=public.olli_schedule_execute(owner_token,a,'change',p);
 if r->>'full' is distinct from 'true' or r->>'can_override' is distinct from 'true' or r->>'occupied' is distinct from '5' then raise exception 'normal regular full %',r;end if;
 r:=public.olli_schedule_execute(teacher_token,a,'change',p);
 if r->>'full' is distinct from 'true' or r->>'can_override' is distinct from 'false' then raise exception 'teacher full %',r;end if;
 r:=public.olli_schedule_register_over_capacity(teacher_token,a,'change',p,5,5);
 if r->>'ok' is distinct from 'false' then raise exception 'teacher bypass %',r;end if;
 r:=public.olli_schedule_register_over_capacity(owner_token,a,'change',p,5,5);
 if r->>'ok' is distinct from 'true' then raise exception 'owner regular %',r;end if;
 if (select count(*) from public.olli_schedule_enrollments where academy_id=a and status='active' and weekday=1 and time_slot=5)<>6 then raise exception 'regular count';end if;
 r:=public.olli_schedule_register_over_capacity(owner_token,a,'change',p||jsonb_build_object('student_id',spare),5,5);
 if r->>'full' is distinct from 'true' or r->>'occupied' is distinct from '6' then raise exception 'stale confirmation %',r;end if;
 r:=public.olli_schedule_register_over_capacity(owner_token,a,'change',p,5,6);
 if r->>'ok' is distinct from 'false' then raise exception 'duplicate regular %',r;end if;
 p:=jsonb_build_object('student_id',makeup,'session_date',d,'time_slot',5,'class_group','A','note','');
 r:=public.olli_schedule_execute(manager_token,a,'add_one_time',p);
 if r->>'full' is distinct from 'true' or r->>'occupied' is distinct from '6' then raise exception 'normal makeup %',r;end if;
 r:=public.olli_schedule_register_over_capacity(manager_token,a,'add_one_time',p,5,6);
 if r->>'ok' is distinct from 'true' then raise exception 'manager makeup %',r;end if;
 r:=public.olli_schedule_add_guest_entry(owner_token,a,'fixture visitor','elementary','trial',d,5,'A');
 if r->>'full' is distinct from 'true' or r->>'occupied' is distinct from '7' then raise exception 'normal trial %',r;end if;
 p:=jsonb_build_object('guest_name','fixture visitor','division','elementary','session_date',d,'time_slot',5,'class_group','A');
 r:=public.olli_schedule_register_over_capacity(owner_token,a,'guest_trial',p,5,7);
 if r->>'ok' is distinct from 'true' then raise exception 'owner trial %',r;end if;
 if (select count(*) from public.olli_schedule_one_time_sessions where academy_id=a and session_date=d and status<>'cancelled')<>2 then raise exception 'one-time count';end if;
 r:=public.olli_schedule_add_guest_entry(owner_token,a,'fixture second visitor','elementary','trial',d,5,'A');
 if r->>'full' is distinct from 'true' or r->>'occupied' is distinct from '8' then raise exception 'normal still full %',r;end if;
 r:=public.olli_schedule_register_over_capacity(owner_token,a,'resolve_waitlist','{}',5,8);
 if r->>'ok' is distinct from 'false' then raise exception 'unsupported override';end if;
 if (select count(distinct action_name) from public.olli_schedule_audit_log where academy_id=a and action_name in ('capacity_override_regular','capacity_override_makeup','capacity_override_trial'))<>3 then raise exception 'audit actions missing';end if;
end;$test$;
select 'regular, makeup, trial, teacher denial, stale, duplicate, normal full and audit passed' as result;

rollback;
