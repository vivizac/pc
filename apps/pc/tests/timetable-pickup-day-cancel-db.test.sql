\set ON_ERROR_STOP on
begin;
create schema private;
create role anon;
create role authenticated;
create role service_role;
create table public.academies(id uuid primary key);
create table public.olli_schedule_pickups(id uuid primary key,academy_id uuid,student_id uuid,weekday smallint,class_time smallint,pickup_scope text,effective_from date,effective_to date,status text,is_dropoff boolean not null default false,pickup_label text, pickup_time time,dropoff_label text,dropoff_time time);
create table public.revision_fixture(academy_id uuid primary key,version int default 1);
create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$ select $1='fixture' and $2='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid $$;
create function public.olli_account_id_from_session(text) returns uuid language sql as $$ select 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid where $1='fixture' $$;
create function private.olli_schedule_bump_sync_revision() returns trigger language plpgsql as $$
begin
 insert into public.revision_fixture values(coalesce(new.academy_id,old.academy_id),1) on conflict(academy_id) do update set version=revision_fixture.version+1;
 return null;
end; $$;
\ir ../../../supabase/migrations/20261224062645_pc_pickup_day_cancellations.sql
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
 insert into public.olli_schedule_pickups values(p,a,s,extract(isodow from d)::smallint,4,'weekly',d-14,null,'active',false,'school','15:30','home','17:30');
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
-- Test legacy data survival across migration, not just freshly created rows.
insert into private.olli_schedule_pickup_day_cancellations(academy_id,pickup_date,student_id,class_time,cancelled_by_account_id)
values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',(now() at time zone 'Asia/Seoul')::date,
  'cccccccc-cccc-cccc-cccc-cccccccccccc',4,'ffffffff-ffff-ffff-ffff-ffffffffffff');
\ir ../../../supabase/migrations/20261224080000_pc_pickup_day_directions.sql
do $$
declare
 a uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 b uuid:='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 s uuid:='cccccccc-cccc-cccc-cccc-cccccccccccc';
 p uuid:='dddddddd-dddd-dddd-dddd-dddddddddddd';
 d date:=(now() at time zone 'Asia/Seoul')::date;
 r jsonb;
 before_row jsonb;
 before_revision integer;
begin
 select to_jsonb(x) into before_row from public.olli_schedule_pickups x where id=p;
 if not exists(select 1 from private.olli_schedule_pickup_day_cancellations where arrival_cancelled and dropoff_cancelled) then raise exception 'legacy cancellation lost'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('bad',a,p,d,'arrival',false);
 if r->>'ok'<>'false' then raise exception 'invalid session'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',b,p,d,'arrival',false);
 if r->>'ok'<>'false' then raise exception 'wrong academy'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d+7,'arrival',false);
 if r->>'ok'<>'false' then raise exception 'future date accepted'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'neither',false);
 if r->>'ok'<>'false' then raise exception 'invalid direction accepted'; end if;
 select version into before_revision from public.revision_fixture where academy_id=a;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',false);
 if r->>'ok'<>'true' or r->>'arrival_cancelled'<>'false' or r->>'dropoff_cancelled'<>'true' then raise exception 'arrival restore changed dropoff %',r; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',false);
 if (select version from public.revision_fixture where academy_id=a)<>before_revision+1 then raise exception 'idempotent request changed revision'; end if;
 r:=public.olli_schedule_pickup_day_cancellations_v2('fixture',a,d,d);
 if jsonb_array_length(r->'cancellations')<>1 or r#>>'{cancellations,0,arrival_cancelled}'<>'false' or r#>>'{cancellations,0,dropoff_cancelled}'<>'true' then raise exception 'read wrong direction %',r; end if;
 r:=public.olli_schedule_pickup_day_cancellations('fixture',a,d,d);
 if jsonb_array_length(r->'cancellations')<>0 then raise exception 'old client would falsely strike partial cancellation'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',true);
 if r->>'arrival_cancelled'<>'true' or r->>'dropoff_cancelled'<>'true' then raise exception 'both flags not saved'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'dropoff',false);
 if r->>'arrival_cancelled'<>'true' or r->>'dropoff_cancelled'<>'false' then raise exception 'dropoff restore changed arrival'; end if;
 r:=public.olli_schedule_pickup_day_cancellations_v2('fixture',a,d+7,d+7);
 if jsonb_array_length(r->'cancellations')<>0 then raise exception 'future recurrence excluded'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',false);
 if r->>'ok'<>'true' or exists(select 1 from private.olli_schedule_pickup_day_cancellations) then raise exception 'last restore must clear dated record'; end if;
 if (select version from public.revision_fixture where academy_id=a)<>before_revision+4 then raise exception 'revision not bumped for each real change'; end if;
 if (select to_jsonb(x) from public.olli_schedule_pickups x where id=p) is distinct from before_row then raise exception 'recurrence modified'; end if;
 -- Existing clients are retained and single-direction pickups are validated.
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d,true);
 if r->>'arrival_cancelled'<>'true' or r->>'dropoff_cancelled'<>'true' then raise exception 'legacy cancellation failed'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled('fixture',a,p,d,false);
 update public.olli_schedule_pickups set dropoff_label=null,dropoff_time=null where id=p;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'dropoff',true);
 if r->>'ok'<>'false' then raise exception 'absent dropoff accepted'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',true);
 if r->>'ok'<>'true' or r->>'arrival_cancelled'<>'true' or r->>'dropoff_cancelled'<>'false' then raise exception 'arrival-only cancellation failed'; end if;
 r:=public.olli_schedule_pickup_day_cancellations('fixture',a,d,d);
 if jsonb_array_length(r->'cancellations')<>1 then raise exception 'arrival-only cancel legacy visibility'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',false);
 update public.olli_schedule_pickups set is_dropoff=true,pickup_time=null,dropoff_label='home' where id=p;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'arrival',true);
 if r->>'ok'<>'false' then raise exception 'absent arrival accepted'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'dropoff',true);
 if r->>'ok'<>'true' or r->>'arrival_cancelled'<>'false' or r->>'dropoff_cancelled'<>'true' then raise exception 'dropoff-only cancellation failed'; end if;
 r:=public.olli_schedule_pickup_day_cancellations('fixture',a,d,d);
 if jsonb_array_length(r->'cancellations')<>1 then raise exception 'dropoff-only cancel legacy visibility'; end if;
 r:=public.olli_schedule_set_pickup_day_cancelled_v2('fixture',a,p,d,'dropoff',false);
 if exists(select 1 from private.olli_schedule_pickup_day_cancellations) then raise exception 'single direction restoration failed'; end if;
 if has_table_privilege('anon','private.olli_schedule_pickup_day_cancellations','SELECT') then raise exception 'direct read granted'; end if;
end $$;
rollback;
