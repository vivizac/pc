create role anon;
create role authenticated;
create role service_role;
create table public.olli_schedule_calendar_days(
 academy_id uuid, session_date date not null, day_type text not null, name text not null, kind text not null
);
grant select on public.olli_schedule_calendar_days to service_role;
insert into public.olli_schedule_calendar_days values
 (null,'2027-02-07','holiday','설날','holiday'),
 (null,'2027-02-09','holiday','대체공휴일(설날)','substitute'),
 ('00000000-0000-0000-0000-000000000001','2027-02-07','normal','정상수업','override'),
 ('00000000-0000-0000-0000-000000000001','2027-02-10','holiday','학원 휴원','override'),
 (null,'2027-03-01','holiday','3·1절','holiday'),
 (null,'2026-02-17','holiday','설날','holiday');
\ir ../../supabase/migrations/20261211003100_olli_kasi_holiday_preview.sql
do $$
begin
 if has_function_privilege('anon','public.olli_kasi_holiday_preview_existing(integer,integer)','EXECUTE')
 or has_function_privilege('authenticated','public.olli_kasi_holiday_preview_existing(integer,integer)','EXECUTE')
 or not has_function_privilege('service_role','public.olli_kasi_holiday_preview_existing(integer,integer)','EXECUTE')
 then raise exception 'Incorrect RPC privileges'; end if;
end $$;
set role service_role;
do $$
begin
 if (select array_agg(session_date order by session_date) from public.olli_kasi_holiday_preview_existing(2027,2))
 is distinct from array['2027-02-07','2027-02-09']::date[] then raise exception 'Incorrect preview dates'; end if;
 if exists(select 1 from public.olli_kasi_holiday_preview_existing(2027,4)) then raise exception 'Nonempty April'; end if;
 begin
  perform public.olli_kasi_holiday_preview_existing(2027,13);
  raise exception 'Invalid month accepted';
 exception when invalid_parameter_value then null;
 end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.olli_schedule_calendar_days) <> 6 then raise exception 'Calendar modified'; end if;
end $$;
