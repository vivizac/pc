create role anon;
create role authenticated;
create role service_role bypassrls;
create schema private;
grant usage on schema private to service_role;
create table public.olli_schedule_calendar_days (
 id uuid primary key default gen_random_uuid(),academy_id uuid,session_date date not null,
 day_type text not null,name text not null,kind text not null,source text not null
);
create unique index global_date on public.olli_schedule_calendar_days(session_date) where academy_id is null;
create unique index academy_date on public.olli_schedule_calendar_days(academy_id,session_date) where academy_id is not null;
grant select,insert on public.olli_schedule_calendar_days to service_role;
create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$select $1='allowed'$$;
-- Simulated existing booked classes: no relationship to the forecast tables.
create table public.test_bookings(id int primary key,session_date date,kind text);
insert into public.test_bookings values(1,'2027-05-05','makeup'),(2,'2027-05-05','trial');
insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source) values
 (null,'2026-12-25','holiday','기독탄신일','holiday','2026'),
 (null,make_date(greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::int),1,1),'holiday','원본 공휴일','holiday','manual'),
 ('00000000-0000-0000-0000-000000000001',make_date(greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::int),5,5),'normal','정상수업','override','academy_override');
create temp table before_calendar as select * from public.olli_schedule_calendar_days;
\ir ../../supabase/migrations/20261211010000_olli_kasi_holiday_certainty.sql
do $$
declare y int:=greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::int);
 a uuid:='00000000-0000-0000-0000-000000000001';
 r jsonb; d date:=make_date(y,5,5);
begin
 if has_function_privilege('anon','public.olli_kasi_apply_confirmed_month(integer,integer,jsonb)','EXECUTE')
 or has_function_privilege('authenticated','public.olli_kasi_apply_confirmed_month(integer,integer,jsonb)','EXECUTE')
 or not has_function_privilege('service_role','public.olli_kasi_apply_confirmed_month(integer,integer,jsonb)','EXECUTE')
 then raise exception 'Incorrect write privilege'; end if;
 r:=public.olli_schedule_calendar_range('allowed',a,d,d);
 if r#>>'{days,0,holiday_certainty}' is distinct from 'estimated' or r#>>'{days,0,is_holiday}' is distinct from 'false' then raise exception 'Estimate closes class or lacks status: %',r; end if;
 r:=public.olli_schedule_calendar_range('denied',a,d,d);
 if r->>'ok' is distinct from 'false' then raise exception 'Unauthorized calendar access';end if;
 if not exists(select 1 from private.olli_kasi_holiday_estimates where session_date=make_date(y+3,12,25)) then raise exception 'Missing far-future estimate';end if;
end $$;
set role service_role;
do $$
declare y int:=greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::int); r jsonb;
begin
 r:=public.olli_kasi_apply_confirmed_month(y,5,jsonb_build_array(jsonb_build_object('session_date',make_date(y,5,5),'name','어린이날','kind','holiday')));
 if r->>'inserted' is distinct from '1' then raise exception 'No confirmed insertion';end if;
 r:=public.olli_kasi_apply_confirmed_month(y,5,jsonb_build_array(jsonb_build_object('session_date',make_date(y,5,5),'name','다른 이름','kind','holiday')));
 if r->>'inserted' is distinct from '0' then raise exception 'Not idempotent';end if;
 perform public.olli_kasi_apply_confirmed_month(y,1,jsonb_build_array(jsonb_build_object('session_date',make_date(y,1,1),'name','변경 금지','kind','holiday')));
 perform public.olli_kasi_apply_confirmed_month(y,5,'[]');
 begin
 perform public.olli_kasi_apply_confirmed_month(y,5,jsonb_build_array(jsonb_build_object('session_date',make_date(y,6,1),'name','잘못된 날짜','kind','holiday')));
 raise exception 'Accepted wrong month';
 exception when invalid_parameter_value then null; end;
end $$;
reset role;
do $$
declare y int:=greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::int);d date:=make_date(y,5,5);r jsonb;
begin
 r:=public.olli_schedule_calendar_range('allowed','00000000-0000-0000-0000-000000000001',d,d);
 if r#>>'{days,0,holiday_certainty}' is distinct from 'confirmed' or r#>>'{days,0,is_holiday}' is distinct from 'false' or r#>>'{days,0,name}' is distinct from '어린이날' then raise exception 'Promotion or override failed: %',r;end if;
 r:=public.olli_schedule_calendar_range('allowed','00000000-0000-0000-0000-000000000002',d,d);
 if r#>>'{days,0,is_holiday}' is distinct from 'true' then raise exception 'Confirmed holiday not applied';end if;
 if exists(select * from before_calendar except select * from public.olli_schedule_calendar_days) then raise exception 'Existing calendar data altered';end if;
 if (select count(*) from public.olli_schedule_calendar_days)<>4 or (select count(*) from public.test_bookings)<>2 then raise exception 'Existing bookings/calendar changed';end if;
end $$;
-- Mock only the dispatch extensions: no external calls, secrets or actual cron jobs.
create schema vault;
create schema net;
create schema cron;
create table vault.decrypted_secrets(name text,decrypted_secret text);
create table net.calls(url text,headers jsonb,body jsonb,timeout_milliseconds integer);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$
 insert into net.calls values(url,headers,body,timeout_milliseconds) returning 1::bigint
$$;
create table cron.jobs(name text,schedule text,command text);
create function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.jobs values($1,$2,$3) returning 1::bigint$$;
\ir ../../supabase/migrations/20261211010100_olli_kasi_holiday_daily_cron.sql
select private.olli_kasi_dispatch_daily();
do $$begin if exists(select 1 from net.calls) then raise exception 'Missing token should skip';end if;end$$;
-- Synthetic invocation token for the mocked internal transport only, not an API key.
insert into vault.decrypted_secrets values('olli_kasi_cron_token',repeat('x',32));
select private.olli_kasi_dispatch_daily();
do $$
begin
 if (select count(*) from cron.jobs where name='olli-kasi-holiday-daily' and schedule='*/5 17 * * *')<>1 then raise exception 'Incorrect schedule';end if;
 if (select count(*) from net.calls) not between 4 and 5 or exists(select 1 from net.calls where (body->>'month')::int not between 1 and 12 or headers->>'x-olli-cron-token' is null) then raise exception 'Invalid rolling dispatch';end if;
end $$;
