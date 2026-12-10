-- Run against a disposable PostgreSQL database only.
-- Calendar schema and unique indexes mirror the existing production contract.
create table public.olli_schedule_calendar_days (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid,
  session_date date not null,
  day_type text not null default 'holiday' check (day_type in ('holiday','normal')),
  name text not null default '',
  kind text not null default 'holiday',
  source text not null default 'system',
  created_by_account_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index olli_schedule_calendar_global_date_uidx on public.olli_schedule_calendar_days(session_date) where academy_id is null;
create unique index olli_schedule_calendar_academy_date_uidx on public.olli_schedule_calendar_days(academy_id,session_date) where academy_id is not null;
insert into public.olli_schedule_calendar_days (academy_id,session_date,day_type,name,kind,source) values
  (null,'2026-12-25','holiday','기독탄신일','holiday','대한민국 2026 공휴일'),
  ('00000000-0000-0000-0000-000000000001','2027-07-17','normal','정상수업','override','academy_override'),
  ('00000000-0000-0000-0000-000000000001','2027-04-10','holiday','학원 휴원','override','academy_override');
create temporary table before_seed as select * from public.olli_schedule_calendar_days;
\ir ../../supabase/migrations/20261211000000_olli_seed_2027_public_holidays.sql
create temporary table after_seed as select * from public.olli_schedule_calendar_days;
\ir ../../supabase/migrations/20261211000000_olli_seed_2027_public_holidays.sql
do $$
declare
  actual_dates date[];
  expected_dates date[] := array[
    '2027-01-01','2027-02-06','2027-02-07','2027-02-08','2027-02-09','2027-03-01',
    '2027-05-01','2027-05-03','2027-05-05','2027-05-13','2027-06-06','2027-07-17',
    '2027-07-19','2027-08-15','2027-08-16','2027-09-14','2027-09-15','2027-09-16',
    '2027-10-03','2027-10-04','2027-10-09','2027-10-11','2027-12-25','2027-12-27'
  ]::date[];
  actual_substitutes date[];
begin
  select array_agg(session_date order by session_date) into actual_dates
  from public.olli_schedule_calendar_days where academy_id is null and session_date between '2027-01-01' and '2027-12-31';
  if actual_dates is distinct from expected_dates then raise exception 'Incorrect 2027 dates: %', actual_dates; end if;
  select array_agg(session_date order by session_date) into actual_substitutes
  from public.olli_schedule_calendar_days where academy_id is null and kind='substitute' and session_date between '2027-01-01' and '2027-12-31';
  if actual_substitutes is distinct from array['2027-02-09','2027-05-03','2027-07-19','2027-08-16','2027-10-04','2027-10-11','2027-12-27']::date[]
    then raise exception 'Incorrect substitute dates: %',actual_substitutes; end if;
  if (select count(*) from public.olli_schedule_calendar_days where academy_id is null and day_type='holiday' and source='대한민국 2027 공휴일' and name<>'' and kind in ('holiday','substitute') and session_date between '2027-01-01' and '2027-12-31') <> 24 then
    raise exception 'Incorrect holiday metadata';
  end if;
  if exists(select * from before_seed except select * from public.olli_schedule_calendar_days) then raise exception 'Existing data changed'; end if;
  if exists(select * from after_seed except select * from public.olli_schedule_calendar_days) or exists(select * from public.olli_schedule_calendar_days except select * from after_seed) then raise exception 'Re-run changed data'; end if;
  if (select count(*) from public.olli_schedule_calendar_days) <> 27 then raise exception 'Unexpected additional dates'; end if;
end $$;
select 'PASS: 24 dates, 7 substitute holidays, existing rows preserved, idempotent rerun' as result;
