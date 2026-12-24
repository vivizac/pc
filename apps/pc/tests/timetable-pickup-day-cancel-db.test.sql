\set ON_ERROR_STOP on
begin;
create schema private;
create role anon;
create role authenticated;
create role service_role;
create table public.academies(id uuid primary key);
create table public.olli_schedule_pickups(id uuid primary key,academy_id uuid,student_id uuid,weekday smallint,class_time smallint,pickup_scope text,effective_from date,effective_to date,status text);
create table public.revision_fixture(academy_id uuid primary key,version int default 1);
create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$ select $1='fixture' and $2='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid $$;
create function public.olli_account_id_from_session(text) returns uuid language sql as $$ select 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid where $1='fixture' $$;
create function private.olli_schedule_bump_sync_revision() returns trigger language plpgsql as $$
begin
 insert into public.revision_fixture values(coalesce(new.academy_id,old.academy_id),1) on conflict(academy_id) do update set version=revision_fixture.version+1;
 return null;
end; $$;
\ir ../../../supabase/migrations/20261224062112_pc_pickup_day_cancellations.sql
do $$
declare
 a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 b uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 s uuid:='cccccccc-cccc-cccc-cccc-cccccccccccc';
 p uuid:='dddddddd-dddd-dddd-dddd-dddddddddddd';
 d date:=(now() at time zone 'Asia/Seoul')::date;
 r jsonb;
 before_row jsonb;
begin
 insert into public.academies values(a),(b);
 insert into public.olli_schedule_pickups values(p,a,s,extract(isodow from d)::smallint,4,'weekly',d-14,null,'active');
 select to_jsonb(x) into before_row from public.olli_schedule_pickups x where id=p;
 r:=public.olli_schedule_set_pickup_day_cancelled('bad',a,p,d,true);
 if r->>'ok'<>'false' then raise exception 'invalid session'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',b,p,d,true);
 if r->>'ok'<>'false' then raise exception 'wrong academy'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d+7,true);
 if r->>'ok'<>'false' then raise exception 'future date accepted'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d,true);
 if r->>'ok'<>'true' then raise exception 'cancel failed %',r; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d,true);
 if (select count(*) from private.olli_schedule_pickup_day_cancellations)<>1 then raise exception 'duplicate cancellation'; end if;
 r:=public.olli_schedule_pickup_day_cancellations('fixture',a,d,d+5);
 if jsonb_array_length(r->'cancellations')<>1 then raise exception 'cancel not readable'; end if;
 r:=public.olli_schedule_pickup_day_cancellations('fixture',a,d+7,d+12);
 if jsonb_array_length(r->'cancellations')<>0 then raise exception 'future recurrence excluded'; end if;
 r:=public.olli_schedule_pickup_day_cancellations('bad',a,d,d+5);
 if r->>'ok'<>'false' then raise exception 'unauthorized read'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d,false);
 if r->>'ok'<>'true' or (select count(*) from private.olli_schedule_pickup_day_cancellations)<>0 then raise exception 'restore failed'; end if;
 if (select to_jsonb(x) from public.olli_schedule_pickups x where id=p) is distinct from before_row then raise exception 'recurrence modified'; end if;
 if (select version from public.revision_fixture where academy_id=a)<>2 then raise exception 'revision did not change exactly twice'; end if;
 if has_table_privilege('anon','private.olli_schedule_pickup_day_cancellations','SELECT') then raise exception 'direct read granted'; end if;
end $$;
rollback;
