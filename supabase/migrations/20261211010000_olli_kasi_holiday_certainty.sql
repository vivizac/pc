-- Stage 3 only. Confirmed public holidays continue to use the existing global
-- calendar. Estimates are isolated so no existing scheduling/write rule sees them as closures.
create table if not exists private.olli_kasi_holiday_estimates (
 session_date date primary key,
 name text not null,
 certainty text not null default 'estimated' check (certainty='estimated'),
 source text not null default 'fixed_solar_dates_current_law'
);
alter table private.olli_kasi_holiday_estimates enable row level security;
revoke all on private.olli_kasi_holiday_estimates from public,anon,authenticated;
grant select,insert on private.olli_kasi_holiday_estimates to service_role;
-- Fixed solar dates only. Uncalculated lunar/substitute/temporary holidays remain unknown.
-- Current year plus four future years is a rolling planning horizon, not an API coverage claim.
create or replace function private.olli_kasi_seed_estimates(p_year integer)
returns void language sql security invoker set search_path='' as $$
 insert into private.olli_kasi_holiday_estimates(session_date,name)
 select make_date(y,m,d),n
 from generate_series(p_year,p_year+4) y
 cross join (values (1,1,'1월 1일'),(3,1,'3·1절'),(5,1,'노동절'),(5,5,'어린이날'),
 (6,6,'현충일'),(7,17,'제헌절'),(8,15,'광복절'),(10,3,'개천절'),(10,9,'한글날'),(12,25,'기독탄신일')) v(m,d,n)
 where not exists(select 1 from public.olli_schedule_calendar_days c
 where c.academy_id is null and c.session_date=make_date(y,m,d))
 on conflict(session_date) do nothing;
$$;
revoke all on function private.olli_kasi_seed_estimates(integer) from public,anon,authenticated;
grant execute on function private.olli_kasi_seed_estimates(integer) to service_role;
-- Explicitly sourced positive dates only. Empty responses never mark a month or year complete.
create or replace function public.olli_kasi_apply_confirmed_month(p_year integer,p_month integer,p_holidays jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 v_start date; v_end date; v_count integer; v_current integer;
begin
 v_current := extract(year from now() at time zone 'Asia/Seoul')::integer;
 if p_year is null or p_month is null or p_year not between greatest(2027,v_current) and v_current+4
 or p_month not between 1 and 12 or p_holidays is null or jsonb_typeof(p_holidays)<>'array' then
  raise exception 'Invalid holiday month' using errcode='22023';
 end if;
 v_start:=make_date(p_year,p_month,1); v_end:=(v_start+interval '1 month')::date;
 if jsonb_array_length(p_holidays)>31 or exists(
  select 1 from jsonb_to_recordset(p_holidays) as r(session_date date,name text,kind text)
  where r.session_date is null or r.session_date<v_start or r.session_date>=v_end
  or r.name is null or length(trim(r.name)) not between 1 and 300
  or r.kind is null or r.kind not in ('holiday','substitute','election')
 ) or (select count(distinct r.session_date) from jsonb_to_recordset(p_holidays) r(session_date date))<>jsonb_array_length(p_holidays)
 then raise exception 'Invalid holiday rows' using errcode='22023'; end if;
 insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source)
 select null,r.session_date,'holiday',r.name,r.kind,'KASI official API'
 from jsonb_to_recordset(p_holidays) r(session_date date,name text,kind text)
 on conflict(session_date) where academy_id is null do nothing;
 get diagnostics v_count=row_count;
 perform private.olli_kasi_seed_estimates(greatest(2027,v_current));
 return jsonb_build_object('ok',true,'inserted',v_count);
end $$;
revoke all on function public.olli_kasi_apply_confirmed_month(integer,integer,jsonb) from public,anon,authenticated;
grant execute on function public.olli_kasi_apply_confirmed_month(integer,integer,jsonb) to service_role;
-- Seed estimates once; the daily successful fetch extends the rolling horizon.
select private.olli_kasi_seed_estimates(greatest(2027,extract(year from now() at time zone 'Asia/Seoul')::integer));

-- Preserve the existing authorization and holiday/override semantics exactly.
-- Only add display metadata; estimates never set default_holiday or is_holiday.
create or replace function public.olli_schedule_calendar_range(p_session_token text,p_academy_id uuid,p_start_date date,p_end_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_start date:=least(coalesce(p_start_date,current_date),coalesce(p_end_date,current_date));
 v_end date:=greatest(coalesce(p_start_date,current_date),coalesce(p_end_date,current_date));
 v_days jsonb;
begin
 if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
  return jsonb_build_object('ok',false,'message','수업일 정보를 볼 권한이 없습니다.');
 end if;
 if v_end-v_start>370 then return jsonb_build_object('ok',false,'message','수업일 조회 범위가 너무 큽니다.'); end if;
 with dates as (select gs::date session_date from generate_series(v_start::timestamp,v_end::timestamp,interval '1 day') gs),
 resolved as (
  select d.session_date,g.name holiday_name,g.kind holiday_kind,
   (g.id is not null) default_holiday,(a.id is not null) has_override,
   (a.day_type='normal') normal_class_override,
   case when a.day_type='normal' then false when a.day_type='holiday' then true when g.id is not null then true else false end is_holiday,
   case when g.id is not null then 'confirmed' when e.session_date is not null then 'estimated' else 'unknown' end holiday_certainty,
   case when g.id is null then e.name else null end estimated_holiday_name
  from dates d
  left join public.olli_schedule_calendar_days g on g.academy_id is null and g.session_date=d.session_date
  left join public.olli_schedule_calendar_days a on a.academy_id=p_academy_id and a.session_date=d.session_date
  left join private.olli_kasi_holiday_estimates e on e.session_date=d.session_date
 )
 select coalesce(jsonb_agg(jsonb_build_object('session_date',r.session_date,'name',coalesce(r.holiday_name,''),
 'kind',coalesce(r.holiday_kind,''),'default_holiday',r.default_holiday,'has_override',r.has_override,
 'normal_class_override',r.normal_class_override,'is_holiday',r.is_holiday,
 'holiday_certainty',r.holiday_certainty,'estimated_holiday_name',r.estimated_holiday_name) order by r.session_date),'[]'::jsonb)
 into v_days from resolved r where r.default_holiday or r.has_override or r.holiday_certainty='estimated';
 return jsonb_build_object('ok',true,'start_date',v_start,'end_date',v_end,'days',v_days);
end $$;
-- CREATE OR REPLACE preserves the existing RPC ACL.
