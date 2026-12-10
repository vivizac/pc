-- Stage 2: read-only comparison against the existing global calendar.
-- No credential, table mutation, scheduled job or public application access.
create or replace function public.olli_kasi_holiday_preview_existing(p_year integer,p_month integer)
returns table(session_date date,name text,kind text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_start date;
begin
  if p_year is null or p_month is null or p_year not between 1900 and 2100 or p_month not between 1 and 12 then
    raise exception 'Invalid holiday preview period' using errcode='22023';
  end if;
  v_start := make_date(p_year,p_month,1);
  return query
    select c.session_date,c.name,c.kind
    from public.olli_schedule_calendar_days c
    where c.academy_id is null and c.day_type='holiday'
      and c.session_date >= v_start and c.session_date < (v_start + interval '1 month')::date
    order by c.session_date;
end;
$$;
revoke all on function public.olli_kasi_holiday_preview_existing(integer,integer) from public,anon,authenticated;
grant execute on function public.olli_kasi_holiday_preview_existing(integer,integer) to service_role;
