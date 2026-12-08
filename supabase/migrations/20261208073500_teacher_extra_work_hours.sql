-- Date-only extra minutes, independent of existing attendance rules and class overrides.
begin;
create table private.olli_teacher_extra_work (
  academy_id uuid not null references public.academies(id) on delete cascade,
  teacher_member_id uuid not null references public.academy_members(id) on delete cascade,
  work_date date not null check(extract(isodow from work_date) between 1 and 6),
  minutes integer not null check(minutes between 30 and 1440 and minutes%30=0),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references public.academy_members(id) on delete set null,
  primary key(academy_id,teacher_member_id,work_date)
);
alter table private.olli_teacher_extra_work enable row level security;
revoke all on private.olli_teacher_extra_work from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.olli_teacher_work_day_revision(p_academy_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select md5(
    coalesce((select jsonb_agg(to_jsonb(r) order by r.teacher_member_id,r.work_date,r.scope)::text from private.olli_teacher_work_day_rules r where r.academy_id=p_academy_id),'[]')
    || ':' ||
    coalesce((select jsonb_agg(to_jsonb(e) order by e.teacher_member_id,e.work_date)::text from private.olli_teacher_extra_work e where e.academy_id=p_academy_id),'[]')
  )
$function$;

CREATE OR REPLACE FUNCTION public.olli_teacher_work_day_get(p_session_token text, p_academy_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rows jsonb;
begin
  perform private.olli_teacher_work_day_owner(p_session_token,p_academy_id);
  if p_date is null or extract(isodow from p_date) not between 1 and 6 then raise exception '근무 날짜를 확인해 주세요.'; end if;
  with dates as (
    select gs::date as session_date, extract(isodow from gs)::integer as weekday
    from generate_series(p_date::timestamp,p_date::timestamp,interval '1 day') gs
    where extract(isodow from gs) between 1 and 6
  ),
  resolved_dates as (
    select d.session_date,d.weekday,
      case
        when academy_day.day_type='normal' then false
        when academy_day.day_type='holiday' then true
        when global_day.id is not null then true
        else false
      end as is_holiday
    from dates d
    left join lateral (
      select c.id,c.day_type
      from public.olli_schedule_calendar_days c
      where c.academy_id is null and c.session_date=d.session_date
      order by c.updated_at desc,c.created_at desc
      limit 1
    ) global_day on true
    left join lateral (
      select c.id,c.day_type
      from public.olli_schedule_calendar_days c
      where c.academy_id=p_academy_id and c.session_date=d.session_date
      order by c.updated_at desc,c.created_at desc
      limit 1
    ) academy_day on true
  ),
  active_slots as (
    select distinct
      rd.session_date,
      rd.weekday,
      s.division,
      e.time_slot,
      coalesce(nullif(upper(trim(e.class_group)),''),'A') as class_group
    from resolved_dates rd
    join public.olli_schedule_enrollments e
      on e.academy_id=p_academy_id
     and e.weekday=rd.weekday
     and e.status='active'
     and e.effective_from<=rd.session_date
     and (e.effective_to is null or e.effective_to>=rd.session_date)
    join public.students s
      on s.id=e.student_id
     and s.academy_id=p_academy_id
     and s.status='active'
     and coalesce(s.is_deleted,false)=false
    where rd.is_holiday=false

    union

    select distinct
      rd.session_date,
      rd.weekday,
      coalesce(s.division,o.guest_division) as division,
      o.time_slot,
      coalesce(nullif(upper(trim(o.class_group)),''),'A') as class_group
    from resolved_dates rd
    join public.olli_schedule_one_time_sessions o
      on o.academy_id=p_academy_id
     and o.session_date=rd.session_date
     and o.status<>'cancelled'
    left join public.students s
      on s.id=o.student_id
    where rd.is_holiday=false
      and (
        o.student_id is null
        or (
          s.academy_id=p_academy_id
          and s.status='active'
          and coalesce(s.is_deleted,false)=false
        )
      )
  ),
  regular_slots as (
    select
      a.session_date,
      a.weekday,
      a.division,
      a.time_slot,
      a.class_group,
      coalesce(ct.teacher_member_id,class_member.teacher_member_id) as regular_teacher_member_id
    from active_slots a
    join public.olli_schedule_class_teachers ct
      on ct.academy_id=p_academy_id
     and ct.division=a.division
     and ct.weekday=a.weekday
     and ct.time_slot=a.time_slot
     and coalesce(nullif(upper(trim(ct.class_group)),''),'A')=a.class_group
    left join lateral (
      select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
      from public.academy_members m
      where m.academy_id=ct.academy_id
        and m.status='active'
        and m.role in ('owner','manager','teacher')
        and ct.teacher_member_id is null
        and nullif(trim(ct.teacher_name),'') is not null
        and trim(m.display_name)=trim(ct.teacher_name)
      having count(*)=1
    ) class_member on true
  ),
  regular_slot_shares as (
    select
      r.*,
      coalesce(
        day_snapshot.payroll_source_weekday_hours,
        greatest(
          0,
          least(
            24,
            coalesce(nullif(rs.weekday_hours->>r.weekday::text,'')::numeric,0)
          )
        )
      ) as regular_day_hours,
      coalesce(
        day_snapshot.payroll_source_slot_count,
        count(*) over (
          partition by r.session_date,r.weekday,r.regular_teacher_member_id
        )
      ) as regular_active_slot_count
    from regular_slots r
    left join private.olli_teacher_payroll_settings rs
      on rs.academy_id=p_academy_id
     and rs.teacher_member_id=r.regular_teacher_member_id
    left join lateral (
      select
        o.payroll_source_weekday_hours,
        o.payroll_source_slot_count
      from public.olli_schedule_teacher_overrides o
      where o.academy_id=p_academy_id
        and o.session_date=r.session_date
        and coalesce(o.payroll_source_teacher_member_id,o.regular_teacher_member_id)=r.regular_teacher_member_id
        and o.payroll_source_weekday_hours is not null
        and o.payroll_source_slot_count is not null
      order by o.payroll_snapshot_at desc nulls last,o.updated_at desc,o.id
      limit 1
    ) day_snapshot on true
  ),
  assigned_slots as (
    select
      r.*,
      case
        when r.regular_teacher_member_id is null or r.regular_active_slot_count<=0 then 0::numeric
        else r.regular_day_hours / r.regular_active_slot_count
      end as regular_slot_hours,
      o.id as override_id,
      coalesce(o.teacher_member_id,override_member.teacher_member_id) as substitute_teacher_member_id,
      o.payroll_hours as snapshot_payroll_hours
    from regular_slot_shares r
    left join public.olli_schedule_teacher_overrides o
      on o.academy_id=p_academy_id
     and o.session_date=r.session_date
     and o.division=r.division
     and o.time_slot=r.time_slot
     and coalesce(nullif(upper(trim(o.class_group)),''),'A')=r.class_group
    left join lateral (
      select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
      from public.academy_members m
      where m.academy_id=p_academy_id
        and m.status='active'
        and m.role in ('owner','manager','teacher')
        and o.id is not null
        and o.teacher_member_id is null
        and nullif(trim(o.teacher_name),'') is not null
        and trim(m.display_name)=trim(o.teacher_name)
      having count(*)=1
    ) override_member on true
  )
,
  auto_teachers as (
    select distinct case when a.override_id is not null and a.substitute_teacher_member_id is not null
      then a.substitute_teacher_member_id else a.regular_teacher_member_id end as teacher_id from assigned_slots a
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'name',m.display_name,'automatic',a.teacher_id is not null,
    'status',case when r.status is not null and r.status<>'auto' then r.status
      when a.teacher_id is not null then 'teaching' else null end,
    'scope',r.scope,'rule_status',r.status,'rule_date',r.work_date,
    'extra_minutes',coalesce(e.minutes,0),
    'weekly_active',exists(select 1 from private.olli_teacher_work_day_rules w
      where w.academy_id=p_academy_id and w.teacher_member_id=m.id and w.scope='weekly'
        and w.work_date=(select max(w2.work_date) from private.olli_teacher_work_day_rules w2
          where w2.academy_id=p_academy_id and w2.teacher_member_id=m.id and w2.scope='weekly'
          and w2.work_date<=p_date and extract(isodow from w2.work_date)=extract(isodow from p_date))
        and w.status<>'auto'),
    'locked',exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id
      and p.teacher_member_id=m.id and p.finalized_at is not null and p_date between p.period_start and p.period_end)
  ) order by m.display_name,m.id),'[]'::jsonb) into v_rows
  from public.academy_members m
  left join auto_teachers a on a.teacher_id=m.id
  left join lateral private.olli_teacher_work_day_rule(p_academy_id,m.id,p_date) r on true
  left join private.olli_teacher_extra_work e on e.academy_id=p_academy_id and e.teacher_member_id=m.id and e.work_date=p_date
  where m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher');
  return jsonb_build_object('ok',true,'rows',v_rows,'revision',private.olli_teacher_work_day_revision(p_academy_id),
    'holiday',private.olli_teacher_work_day_is_holiday(p_academy_id,p_date));
end $function$;

CREATE OR REPLACE FUNCTION public.olli_teacher_work_day_save(p_session_token text, p_academy_id uuid, p_date date, p_expected_revision text, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid; v_item jsonb; v_teacher uuid; v_scope text; v_status text; v_minutes integer;
begin
  v_owner:=private.olli_teacher_work_day_owner(p_session_token,p_academy_id);
  if p_date is null or extract(isodow from p_date) not between 1 and 6 then raise exception '근무 날짜를 확인해 주세요.'; end if;
  if private.olli_teacher_work_day_is_holiday(p_academy_id,p_date) then raise exception '공휴일은 정상수업으로 변경한 뒤 설정해 주세요.'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes)>200 then raise exception '출근 설정을 확인해 주세요.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('teacher-work-day:'||p_academy_id::text,0));
  if p_expected_revision is distinct from private.olli_teacher_work_day_revision(p_academy_id) then
    raise exception '다른 기기에서 출근 설정이 변경되었습니다. 다시 열어 확인해 주세요.';
  end if;
  for v_item in select value from jsonb_array_elements(p_changes) loop
    v_teacher:=(v_item->>'id')::uuid; v_scope:=v_item->>'scope'; v_status:=v_item->>'status';
    if v_scope='extra' then
      if jsonb_typeof(v_item->'minutes') is distinct from 'number' or (v_item->>'minutes') !~ '^[0-9]+ or v_status is null or v_status not in ('teaching','management','absent','auto')
       or (v_scope='weekly' and v_status='absent') then raise exception '근무 형태를 확인해 주세요.'; end if;
    if not exists(select 1 from public.academy_members m where m.id=v_teacher and m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher')) then
      raise exception '현재 학원의 선생님을 찾지 못했습니다.';
    end if;
    if exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=v_teacher
      and p.finalized_at is not null and ((v_scope='once' and p_date between p.period_start and p.period_end)
        or (v_scope='weekly' and p.period_end>=p_date))) then
      raise exception '급여가 확정된 기간은 변경할 수 없습니다.';
    end if;
    if v_scope='once' and v_status='auto' then
      delete from private.olli_teacher_work_day_rules where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date and scope='once';
    else
      insert into private.olli_teacher_work_day_rules(academy_id,teacher_member_id,work_date,scope,status,updated_by)
      values(p_academy_id,v_teacher,p_date,v_scope,v_status,v_owner)
      on conflict(academy_id,teacher_member_id,work_date,scope) do update set status=excluded.status,updated_by=excluded.updated_by,updated_at=clock_timestamp();
      if v_scope='weekly' then
        delete from private.olli_teacher_work_day_rules where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date and scope='once';
      end if;
    end if;
  end loop;
  if exists(
    select 1 from private.olli_teacher_extra_work e
    join lateral private.olli_teacher_work_day_rule(p_academy_id,e.teacher_member_id,p_date) r on true
    where e.academy_id=p_academy_id and e.work_date=p_date and r.status='absent'
      and exists(select 1 from jsonb_array_elements(p_changes) c where c->>'id'=e.teacher_member_id::text)
  ) then raise exception '결근과 추가근무는 동시에 설정할 수 없습니다. 추가근무를 0시간으로 변경해 주세요.'; end if;
  return public.olli_teacher_work_day_get(p_session_token,p_academy_id,p_date);
end $function$
 then raise exception '추가 근무시간을 확인해 주세요.'; end if;
      v_minutes:=(v_item->>'minutes')::integer;
      if v_minutes<0 or v_minutes>1440 or v_minutes%30<>0 then raise exception '추가근무는 30분 단위로 설정해 주세요.'; end if;
      if not exists(select 1 from public.academy_members m where m.id=v_teacher and m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher')) then raise exception '현재 학원의 선생님을 찾지 못했습니다.'; end if;
      if exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=v_teacher and p.finalized_at is not null and p_date between p.period_start and p.period_end) then raise exception '급여가 확정된 기간은 변경할 수 없습니다.'; end if;
      if v_minutes=0 then
        delete from private.olli_teacher_extra_work where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date;
      else
        insert into private.olli_teacher_extra_work(academy_id,teacher_member_id,work_date,minutes,updated_by)
        values(p_academy_id,v_teacher,p_date,v_minutes,v_owner)
        on conflict(academy_id,teacher_member_id,work_date) do update set minutes=excluded.minutes,updated_by=excluded.updated_by,updated_at=clock_timestamp();
      end if;
      continue;
    end if;
    if v_scope is null or v_scope not in ('once','weekly') or v_status is null or v_status not in ('teaching','management','absent','auto')
       or (v_scope='weekly' and v_status='absent') then raise exception '근무 형태를 확인해 주세요.'; end if;
    if not exists(select 1 from public.academy_members m where m.id=v_teacher and m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher')) then
      raise exception '현재 학원의 선생님을 찾지 못했습니다.';
    end if;
    if exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=v_teacher
      and p.finalized_at is not null and ((v_scope='once' and p_date between p.period_start and p.period_end)
        or (v_scope='weekly' and p.period_end>=p_date))) then
      raise exception '급여가 확정된 기간은 변경할 수 없습니다.';
    end if;
    if v_scope='once' and v_status='auto' then
      delete from private.olli_teacher_work_day_rules where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date and scope='once';
    else
      insert into private.olli_teacher_work_day_rules(academy_id,teacher_member_id,work_date,scope,status,updated_by)
      values(p_academy_id,v_teacher,p_date,v_scope,v_status,v_owner)
      on conflict(academy_id,teacher_member_id,work_date,scope) do update set status=excluded.status,updated_by=excluded.updated_by,updated_at=clock_timestamp();
      if v_scope='weekly' then
        delete from private.olli_teacher_work_day_rules where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date and scope='once';
      end if;
    end if;
  end loop;
  return public.olli_teacher_work_day_get(p_session_token,p_academy_id,p_date);
end $function$;

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_calculate(p_academy_id uuid, p_teacher_member_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_month date := date_trunc('month', coalesce(p_month, current_date))::date;
  v_month_end date := (date_trunc('month', coalesce(p_month, current_date)) + interval '1 month - 1 day')::date;
  v_prev_month date := (date_trunc('month', coalesce(p_month, current_date)) - interval '1 month')::date;
  v_prev_month_end date := (date_trunc('month', coalesce(p_month, current_date)) - interval '1 day')::date;
  v_hourly_wage bigint := 0;
  v_monthly_salary bigint := 0;
  v_payday integer := 15;
  v_pay_date date;
  v_prev_pay_date date;
  v_period_start date;
  v_period_end date;
  v_weekday_hours jsonb := '{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0}'::jsonb;
  v_breakdown jsonb := '[]'::jsonb;
  v_weekday_workdays jsonb := '{}'::jsonb;
  v_workday_count integer := 0;
  v_total_hours numeric(10,2) := 0;
  v_regular_hours numeric(10,2) := 0;
  v_substitute_hours numeric(10,2) := 0;
  v_extra_hours numeric(10,2) := 0;
  v_substitute_slot_count integer := 0;
  v_unresolved_substitute_slot_count integer := 0;
  v_amount bigint := 0;
  v_pay_type text := 'hourly';
begin
  select s.hourly_wage,s.monthly_salary,s.payday,s.weekday_hours
    into v_hourly_wage,v_monthly_salary,v_payday,v_weekday_hours
  from private.olli_teacher_payroll_settings s
  where s.academy_id=p_academy_id
    and s.teacher_member_id=p_teacher_member_id;

  v_hourly_wage := coalesce(v_hourly_wage,0);
  v_monthly_salary := coalesce(v_monthly_salary,0);
  v_payday := greatest(1,least(31,coalesce(v_payday,15)));
  v_weekday_hours := coalesce(v_weekday_hours,'{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0}'::jsonb);
  v_pay_type := case when v_monthly_salary > 0 then 'monthly' else 'hourly' end;

  v_pay_date := (v_month + (least(v_payday,extract(day from v_month_end)::integer)-1) * interval '1 day')::date;
  v_prev_pay_date := (v_prev_month + (least(v_payday,extract(day from v_prev_month_end)::integer)-1) * interval '1 day')::date;
  v_period_start := (v_prev_pay_date + interval '1 day')::date;
  v_period_end := v_pay_date;

  with dates as (
    select gs::date as session_date, extract(isodow from gs)::integer as weekday
    from generate_series(v_period_start::timestamp, v_period_end::timestamp, interval '1 day') gs
    where extract(isodow from gs) between 1 and 6
  ),
  resolved_dates as (
    select d.session_date,d.weekday,
      case
        when academy_day.day_type='normal' then false
        when academy_day.day_type='holiday' then true
        when global_day.id is not null then true
        else false
      end as is_holiday
    from dates d
    left join lateral (
      select c.id,c.day_type
      from public.olli_schedule_calendar_days c
      where c.academy_id is null and c.session_date=d.session_date
      order by c.updated_at desc,c.created_at desc
      limit 1
    ) global_day on true
    left join lateral (
      select c.id,c.day_type
      from public.olli_schedule_calendar_days c
      where c.academy_id=p_academy_id and c.session_date=d.session_date
      order by c.updated_at desc,c.created_at desc
      limit 1
    ) academy_day on true
  ),
  active_slots as (
    select distinct
      rd.session_date,
      rd.weekday,
      s.division,
      e.time_slot,
      coalesce(nullif(upper(trim(e.class_group)),''),'A') as class_group
    from resolved_dates rd
    join public.olli_schedule_enrollments e
      on e.academy_id=p_academy_id
     and e.weekday=rd.weekday
     and e.status='active'
     and e.effective_from<=rd.session_date
     and (e.effective_to is null or e.effective_to>=rd.session_date)
    join public.students s
      on s.id=e.student_id
     and s.academy_id=p_academy_id
     and s.status='active'
     and coalesce(s.is_deleted,false)=false
    where rd.is_holiday=false

    union

    select distinct
      rd.session_date,
      rd.weekday,
      coalesce(s.division,o.guest_division) as division,
      o.time_slot,
      coalesce(nullif(upper(trim(o.class_group)),''),'A') as class_group
    from resolved_dates rd
    join public.olli_schedule_one_time_sessions o
      on o.academy_id=p_academy_id
     and o.session_date=rd.session_date
     and o.status<>'cancelled'
    left join public.students s
      on s.id=o.student_id
    where rd.is_holiday=false
      and (
        o.student_id is null
        or (
          s.academy_id=p_academy_id
          and s.status='active'
          and coalesce(s.is_deleted,false)=false
        )
      )
  ),
  regular_slots as (
    select
      a.session_date,
      a.weekday,
      a.division,
      a.time_slot,
      a.class_group,
      coalesce(ct.teacher_member_id,class_member.teacher_member_id) as regular_teacher_member_id
    from active_slots a
    join public.olli_schedule_class_teachers ct
      on ct.academy_id=p_academy_id
     and ct.division=a.division
     and ct.weekday=a.weekday
     and ct.time_slot=a.time_slot
     and coalesce(nullif(upper(trim(ct.class_group)),''),'A')=a.class_group
    left join lateral (
      select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
      from public.academy_members m
      where m.academy_id=ct.academy_id
        and m.status='active'
        and m.role in ('owner','manager','teacher')
        and ct.teacher_member_id is null
        and nullif(trim(ct.teacher_name),'') is not null
        and trim(m.display_name)=trim(ct.teacher_name)
      having count(*)=1
    ) class_member on true
  ),
  regular_slot_shares as (
    select
      r.*,
      coalesce(
        day_snapshot.payroll_source_weekday_hours,
        greatest(
          0,
          least(
            24,
            coalesce(nullif(rs.weekday_hours->>r.weekday::text,'')::numeric,0)
          )
        )
      ) as regular_day_hours,
      coalesce(
        day_snapshot.payroll_source_slot_count,
        count(*) over (
          partition by r.session_date,r.weekday,r.regular_teacher_member_id
        )
      ) as regular_active_slot_count
    from regular_slots r
    left join private.olli_teacher_payroll_settings rs
      on rs.academy_id=p_academy_id
     and rs.teacher_member_id=r.regular_teacher_member_id
    left join lateral (
      select
        o.payroll_source_weekday_hours,
        o.payroll_source_slot_count
      from public.olli_schedule_teacher_overrides o
      where o.academy_id=p_academy_id
        and o.session_date=r.session_date
        and coalesce(o.payroll_source_teacher_member_id,o.regular_teacher_member_id)=r.regular_teacher_member_id
        and o.payroll_source_weekday_hours is not null
        and o.payroll_source_slot_count is not null
      order by o.payroll_snapshot_at desc nulls last,o.updated_at desc,o.id
      limit 1
    ) day_snapshot on true
  ),
  assigned_slots as (
    select
      r.*,
      case
        when r.regular_teacher_member_id is null or r.regular_active_slot_count<=0 then 0::numeric
        else r.regular_day_hours / r.regular_active_slot_count
      end as regular_slot_hours,
      o.id as override_id,
      coalesce(o.teacher_member_id,override_member.teacher_member_id) as substitute_teacher_member_id,
      o.payroll_hours as snapshot_payroll_hours
    from regular_slot_shares r
    left join public.olli_schedule_teacher_overrides o
      on o.academy_id=p_academy_id
     and o.session_date=r.session_date
     and o.division=r.division
     and o.time_slot=r.time_slot
     and coalesce(nullif(upper(trim(o.class_group)),''),'A')=r.class_group
    left join lateral (
      select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
      from public.academy_members m
      where m.academy_id=p_academy_id
        and m.status='active'
        and m.role in ('owner','manager','teacher')
        and o.id is not null
        and o.teacher_member_id is null
        and nullif(trim(o.teacher_name),'') is not null
        and trim(m.display_name)=trim(o.teacher_name)
      having count(*)=1
    ) override_member on true
  ),
  teacher_slots as (
    select
      a.session_date,
      a.weekday,
      a.regular_slot_hours as regular_hours,
      0::numeric as substitute_hours,
      0::integer as substitute_slots,
      0::integer as unresolved_substitute_slots
    from assigned_slots a
    where a.regular_teacher_member_id=p_teacher_member_id
      and (
        a.override_id is null
        or a.substitute_teacher_member_id is null
        or a.substitute_teacher_member_id=a.regular_teacher_member_id
      )

    union all

    select
      a.session_date,
      a.weekday,
      0::numeric as regular_hours,
      coalesce(a.snapshot_payroll_hours,a.regular_slot_hours) as substitute_hours,
      1::integer as substitute_slots,
      case
        when a.snapshot_payroll_hours is null and coalesce(a.regular_slot_hours,0)<=0 then 1
        else 0
      end as unresolved_substitute_slots
    from assigned_slots a
    where a.override_id is not null
      and a.substitute_teacher_member_id=p_teacher_member_id
      and a.substitute_teacher_member_id is distinct from a.regular_teacher_member_id
  ),
  manual_days as (
    select rd.session_date,rd.weekday,r.status
    from resolved_dates rd
    join lateral private.olli_teacher_work_day_rule(p_academy_id,p_teacher_member_id,rd.session_date) r on true
    where rd.is_holiday=false and r.status<>'auto'
  ),
  payable_slots as (
    select t.* from teacher_slots t
    where not exists(select 1 from manual_days m where m.session_date=t.session_date and m.status='absent')
    union all
    select m.session_date,m.weekday,
      greatest(0,least(24,coalesce(nullif(v_weekday_hours->>m.weekday::text,'')::numeric,0))),
      0::numeric,0::integer,0::integer
    from manual_days m where m.status in ('teaching','management')
      and not exists(select 1 from teacher_slots t where t.session_date=m.session_date)
  ),
  teacher_days as (
    select
      t.session_date,
      t.weekday,
      sum(t.regular_hours) as regular_hours,
      sum(t.substitute_hours) as substitute_hours,
      sum(t.substitute_slots)::integer as substitute_slots,
      sum(t.unresolved_substitute_slots)::integer as unresolved_substitute_slots
    from payable_slots t
    group by t.session_date,t.weekday
  ),
  extra_by_weekday as (
    select extract(isodow from e.work_date)::integer as weekday,
      sum(e.minutes)::numeric/60 as extra_hours,
      count(*) filter(where not exists(select 1 from teacher_days td where td.session_date=e.work_date))::integer as extra_only_days
    from private.olli_teacher_extra_work e
    where e.academy_id=p_academy_id and e.teacher_member_id=p_teacher_member_id and e.work_date between v_period_start and v_period_end
    group by 1
  ),
  counts as (
    select
      g.weekday,
      count(td.session_date)::integer as workdays,
      coalesce(max(e.extra_hours),0)::numeric as extra_hours,
      coalesce(max(e.extra_only_days),0)::integer as extra_only_days,
      coalesce(sum(td.regular_hours),0)::numeric as regular_hours,
      coalesce(sum(td.substitute_hours),0)::numeric as substitute_hours,
      coalesce(sum(td.substitute_slots),0)::integer as substitute_slots,
      coalesce(sum(td.unresolved_substitute_slots),0)::integer as unresolved_substitute_slots
    from generate_series(1,6) as g(weekday)
    left join teacher_days td on td.weekday=g.weekday
    left join extra_by_weekday e on e.weekday=g.weekday
    group by g.weekday
    order by g.weekday
  ),
  totals as (
    select
      coalesce(sum(c.workdays+c.extra_only_days),0)::integer as workday_count,
      coalesce(sum(c.regular_hours+c.substitute_hours+c.extra_hours),0)::numeric(10,2) as total_hours,
      coalesce(sum(c.extra_hours),0)::numeric(10,2) as extra_hours,
      coalesce(sum(c.regular_hours),0)::numeric(10,2) as regular_hours,
      coalesce(sum(c.substitute_hours),0)::numeric(10,2) as substitute_hours,
      coalesce(sum(c.substitute_slots),0)::integer as substitute_slot_count,
      coalesce(sum(c.unresolved_substitute_slots),0)::integer as unresolved_substitute_slot_count
    from counts c
  )
  select
    coalesce(jsonb_object_agg(c.weekday::text,c.workdays order by c.weekday),'{}'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'weekday',c.weekday,
      'workdays',c.workdays,
      'hours_per_day',greatest(0,least(24,coalesce(nullif(v_weekday_hours->>c.weekday::text,'')::numeric,0))),
      'regular_hours',round(c.regular_hours,2),
      'substitute_hours',round(c.substitute_hours,2),
      'extra_hours',round(c.extra_hours,2),
      'substitute_slots',c.substitute_slots,
      'unresolved_substitute_slots',c.unresolved_substitute_slots,
      'hours',round(c.regular_hours+c.substitute_hours+c.extra_hours,2)
    ) order by c.weekday),'[]'::jsonb),
    t.workday_count,
    t.total_hours,
    t.regular_hours,
    t.substitute_hours,
    t.extra_hours,
    t.substitute_slot_count,
    t.unresolved_substitute_slot_count
  into
    v_weekday_workdays,
    v_breakdown,
    v_workday_count,
    v_total_hours,
    v_regular_hours,
    v_substitute_hours,
    v_extra_hours,
    v_substitute_slot_count,
    v_unresolved_substitute_slot_count
  from counts c
  cross join totals t
  group by
    t.workday_count,t.total_hours,t.regular_hours,t.substitute_hours,t.extra_hours,
    t.substitute_slot_count,t.unresolved_substitute_slot_count;

  v_amount := case
    when v_monthly_salary > 0 then v_monthly_salary + round(v_extra_hours * v_hourly_wage)::bigint
    else round(v_total_hours * v_hourly_wage)::bigint
  end;

  return jsonb_build_object(
    'month',to_char(v_month,'YYYY-MM'),
    'pay_type',v_pay_type,
    'pay_date',v_pay_date,
    'period_start',v_period_start,
    'period_end',v_period_end,
    'weekday_workdays',v_weekday_workdays,
    'breakdown',v_breakdown,
    'workday_count',v_workday_count,
    'total_hours',v_total_hours,
    'regular_hours',v_regular_hours,
    'substitute_hours',v_substitute_hours,
    'extra_hours',v_extra_hours,
    'has_unpriced_extra_work',v_extra_hours>0 and v_hourly_wage<=0,
    'substitute_slot_count',v_substitute_slot_count,
    'unresolved_substitute_slot_count',v_unresolved_substitute_slot_count,
    'monthly_salary',v_monthly_salary,
    'hourly_wage',v_hourly_wage,
    'has_unpriced_substitute_work',(
      v_monthly_salary<=0
      and v_hourly_wage<=0
      and v_substitute_slot_count>0
    ),
    'amount',v_amount
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_statement_payload(p_academy_id uuid, p_teacher_member_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_calc jsonb;
  v_teacher_name text;
  v_period_start date;
  v_period_end date;
  v_regular_days jsonb := '[]'::jsonb;
  v_substitute_days jsonb := '[]'::jsonb;
  v_extra_days jsonb := '[]'::jsonb;
begin
  v_calc := private.olli_teacher_payroll_calculate_payout(
    p_academy_id,p_teacher_member_id,p_month
  );

  select m.display_name
    into v_teacher_name
  from public.academy_members m
  where m.id=p_teacher_member_id
    and m.academy_id=p_academy_id
  limit 1;

  v_period_start := nullif(v_calc->>'period_start','')::date;
  v_period_end := nullif(v_calc->>'period_end','')::date;

  if v_period_start is not null and v_period_end is not null then
    with dates as (
      select
        gs::date as session_date,
        extract(isodow from gs)::integer as weekday
      from generate_series(v_period_start::timestamp,v_period_end::timestamp,interval '1 day') gs
      where extract(isodow from gs) between 1 and 6
    ),
    resolved_dates as (
      select
        d.session_date,
        d.weekday,
        case
          when academy_day.day_type='normal' then false
          when academy_day.day_type='holiday' then true
          when global_day.id is not null then true
          else false
        end as is_holiday
      from dates d
      left join lateral (
        select c.id,c.day_type
        from public.olli_schedule_calendar_days c
        where c.academy_id is null
          and c.session_date=d.session_date
        order by c.updated_at desc,c.created_at desc
        limit 1
      ) global_day on true
      left join lateral (
        select c.id,c.day_type
        from public.olli_schedule_calendar_days c
        where c.academy_id=p_academy_id
          and c.session_date=d.session_date
        order by c.updated_at desc,c.created_at desc
        limit 1
      ) academy_day on true
    ),
    active_slots as (
      select distinct
        rd.session_date,rd.weekday,rd.is_holiday,
        s.division,e.time_slot,
        coalesce(nullif(upper(trim(e.class_group)),''),'A') as class_group
      from resolved_dates rd
      join public.olli_schedule_enrollments e
        on e.academy_id=p_academy_id
       and e.weekday=rd.weekday
       and e.status='active'
       and e.effective_from<=rd.session_date
       and (e.effective_to is null or e.effective_to>=rd.session_date)
      join public.students s
        on s.id=e.student_id
       and s.academy_id=p_academy_id
       and s.status='active'
       and coalesce(s.is_deleted,false)=false

      union

      select distinct
        rd.session_date,rd.weekday,rd.is_holiday,
        coalesce(s.division,o.guest_division) as division,
        o.time_slot,
        coalesce(nullif(upper(trim(o.class_group)),''),'A') as class_group
      from resolved_dates rd
      join public.olli_schedule_one_time_sessions o
        on o.academy_id=p_academy_id
       and o.session_date=rd.session_date
       and o.status<>'cancelled'
      left join public.students s on s.id=o.student_id
      where o.student_id is null
         or (
           s.academy_id=p_academy_id
           and s.status='active'
           and coalesce(s.is_deleted,false)=false
         )
    ),
    regular_slots as (
      select
        a.*,
        coalesce(ct.teacher_member_id,class_member.teacher_member_id) as regular_teacher_member_id
      from active_slots a
      join public.olli_schedule_class_teachers ct
        on ct.academy_id=p_academy_id
       and ct.division=a.division
       and ct.weekday=a.weekday
       and ct.time_slot=a.time_slot
       and coalesce(nullif(upper(trim(ct.class_group)),''),'A')=a.class_group
      left join lateral (
        select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
        from public.academy_members m
        where m.academy_id=ct.academy_id
          and m.status='active'
          and m.role in ('owner','manager','teacher')
          and ct.teacher_member_id is null
          and nullif(trim(ct.teacher_name),'') is not null
          and trim(m.display_name)=trim(ct.teacher_name)
        having count(*)=1
      ) class_member on true
    ),
    regular_slot_shares as (
      select
        r.*,
        coalesce(
          day_snapshot.payroll_source_weekday_hours,
          greatest(
            0,
            least(
              24,
              coalesce(nullif(rs.weekday_hours->>r.weekday::text,'')::numeric,0)
            )
          )
        ) as regular_day_hours,
        coalesce(
          day_snapshot.payroll_source_slot_count,
          count(*) over (
            partition by r.session_date,r.weekday,r.regular_teacher_member_id
          )
        ) as regular_active_slot_count
      from regular_slots r
      left join private.olli_teacher_payroll_settings rs
        on rs.academy_id=p_academy_id
       and rs.teacher_member_id=r.regular_teacher_member_id
      left join lateral (
        select o.payroll_source_weekday_hours,o.payroll_source_slot_count
        from public.olli_schedule_teacher_overrides o
        where o.academy_id=p_academy_id
          and o.session_date=r.session_date
          and coalesce(o.payroll_source_teacher_member_id,o.regular_teacher_member_id)=r.regular_teacher_member_id
          and o.payroll_source_weekday_hours is not null
          and o.payroll_source_slot_count is not null
        order by o.payroll_snapshot_at desc nulls last,o.updated_at desc,o.id
        limit 1
      ) day_snapshot on true
    ),
    assigned_slots as (
      select
        r.*,
        case
          when r.regular_teacher_member_id is null or r.regular_active_slot_count<=0
            then 0::numeric
          else r.regular_day_hours/r.regular_active_slot_count
        end as regular_slot_hours,
        o.id as override_id,
        coalesce(o.teacher_member_id,override_member.teacher_member_id) as substitute_teacher_member_id,
        o.payroll_hours as snapshot_payroll_hours
      from regular_slot_shares r
      left join public.olli_schedule_teacher_overrides o
        on o.academy_id=p_academy_id
       and o.session_date=r.session_date
       and o.division=r.division
       and o.time_slot=r.time_slot
       and coalesce(nullif(upper(trim(o.class_group)),''),'A')=r.class_group
      left join lateral (
        select (array_agg(m.id order by m.created_at,m.id))[1] as teacher_member_id
        from public.academy_members m
        where m.academy_id=p_academy_id
          and m.status='active'
          and m.role in ('owner','manager','teacher')
          and o.id is not null
          and o.teacher_member_id is null
          and nullif(trim(o.teacher_name),'') is not null
          and trim(m.display_name)=trim(o.teacher_name)
        having count(*)=1
      ) override_member on true
    ),
    manual_days as (
      select rd.session_date,rd.weekday,r.status
      from resolved_dates rd join lateral private.olli_teacher_work_day_rule(p_academy_id,p_teacher_member_id,rd.session_date) r on true
      where rd.is_holiday=false and r.status<>'auto'
    ),
    regular_by_day as (
      select
        a.session_date,
        a.weekday,
        bool_or(a.is_holiday) as is_holiday,
        count(*)::integer as slot_count,
        count(*) filter (
          where a.override_id is not null
            and a.substitute_teacher_member_id is not null
            and a.substitute_teacher_member_id is distinct from a.regular_teacher_member_id
        )::integer as replaced_slot_count,
        coalesce(sum(
          case
            when a.is_holiday then 0
            when a.override_id is null
              or a.substitute_teacher_member_id is null
              or a.substitute_teacher_member_id=a.regular_teacher_member_id
            then a.regular_slot_hours
            else 0
          end
        ),0)::numeric(10,2) as worked_hours
      from assigned_slots a
      where a.regular_teacher_member_id=p_teacher_member_id
      group by a.session_date,a.weekday
    ),
    substitute_by_day as (
      select
        a.session_date,
        a.weekday,
        coalesce(sum(coalesce(a.snapshot_payroll_hours,a.regular_slot_hours)),0)::numeric(10,2) as worked_hours
      from assigned_slots a
      where a.is_holiday=false
        and a.override_id is not null
        and a.substitute_teacher_member_id=p_teacher_member_id
        and a.substitute_teacher_member_id is distinct from a.regular_teacher_member_id
      group by a.session_date,a.weekday
    ),
    manual_regular_days as (
      select r.session_date,r.weekday,
        case when r.is_holiday then 'holiday' when m.status='absent' then 'absent'
          when r.slot_count>0 and r.replaced_slot_count=r.slot_count and m.status in ('teaching','management')
            and not exists(select 1 from substitute_by_day s where s.session_date=r.session_date) then
            case when m.status='management' then 'management' else 'normal' end
          when r.slot_count>0 and r.replaced_slot_count=r.slot_count then 'absent'
          when m.status='management' then 'management' else 'normal' end as status,
        case when m.status='absent' then 0::numeric
          when r.slot_count>0 and r.replaced_slot_count=r.slot_count and m.status in ('teaching','management')
            and not exists(select 1 from substitute_by_day s where s.session_date=r.session_date)
          then greatest(0,least(24,coalesce(nullif(ps.weekday_hours->>r.weekday::text,'')::numeric,0)))
          else r.worked_hours end as worked_hours
      from regular_by_day r left join manual_days m on m.session_date=r.session_date
      left join private.olli_teacher_payroll_settings ps on ps.academy_id=p_academy_id and ps.teacher_member_id=p_teacher_member_id
      union all
      select m.session_date,m.weekday,
        case when m.status='absent' then 'absent' when m.status='management' then 'management' else 'normal' end,
        case when m.status='absent' then 0::numeric else greatest(0,least(24,coalesce(nullif(ps.weekday_hours->>m.weekday::text,'')::numeric,0))) end
      from manual_days m
      left join private.olli_teacher_payroll_settings ps on ps.academy_id=p_academy_id and ps.teacher_member_id=p_teacher_member_id
      where not exists(select 1 from regular_by_day r where r.session_date=m.session_date)
        and (m.status='absent' or not exists(select 1 from substitute_by_day s where s.session_date=m.session_date))
    )
    select
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'date',r.session_date,
          'weekday',r.weekday,
          'status',r.status,
          'hours',round(r.worked_hours,2)
        ) order by r.session_date)
        from manual_regular_days r
      ),'[]'::jsonb),
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'date',s.session_date,
          'weekday',s.weekday,
          'status','substitute',
          'hours',round(s.worked_hours,2)
        ) order by s.session_date)
        from substitute_by_day s
        where not exists(select 1 from manual_days m where m.session_date=s.session_date and m.status='absent')
      ),'[]'::jsonb)
    into v_regular_days,v_substitute_days;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('date',e.work_date,'weekday',extract(isodow from e.work_date)::integer,'status','extra','hours',e.minutes::numeric/60) order by e.work_date),'[]'::jsonb)
    into v_extra_days
  from private.olli_teacher_extra_work e
  where e.academy_id=p_academy_id and e.teacher_member_id=p_teacher_member_id and e.work_date between v_period_start and v_period_end;
  return jsonb_build_object(
    'teacher_member_id',p_teacher_member_id,
    'teacher_name',coalesce(nullif(trim(v_teacher_name),''),'선생님'),
    'payroll_month',to_char(date_trunc('month',coalesce(p_month,current_date)),'YYYY-MM'),
    'pay_date',v_calc->>'pay_date',
    'period_start',v_calc->>'period_start',
    'period_end',v_calc->>'period_end',
    'pay_type',coalesce(v_calc->>'pay_type','hourly'),
    'hourly_wage',coalesce((v_calc->>'hourly_wage')::bigint,0),
    'monthly_salary',coalesce((v_calc->>'monthly_salary')::bigint,0),
    'total_hours',coalesce((v_calc->>'total_hours')::numeric,0),
    'regular_hours',coalesce((v_calc->>'regular_hours')::numeric,0),
    'substitute_hours',coalesce((v_calc->>'substitute_hours')::numeric,0),
    'deduction_mode',coalesce(v_calc->>'deduction_mode','none'),
    'gross_amount',coalesce((v_calc->>'gross_amount')::bigint,0),
    'deduction_amount',coalesce((v_calc->>'deduction_amount')::bigint,0),
    'net_amount',coalesce((v_calc->>'net_amount')::bigint,0),
    'regular_days',v_regular_days,
    'substitute_days',v_substitute_days,
    'extra_days',v_extra_days,
    'extra_hours',coalesce((v_calc->>'extra_hours')::numeric,0),
    'has_unpriced_extra_work',coalesce((v_calc->>'has_unpriced_extra_work')::boolean,false)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_teacher_payload(p_academy_id uuid, p_teacher_member_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_member public.academy_members%rowtype;
  v_setting private.olli_teacher_payroll_settings%rowtype;
  v_calc jsonb;
begin
  select m.* into v_member
  from public.academy_members m
  where m.id=p_teacher_member_id
    and m.academy_id=p_academy_id
  limit 1;

  if v_member.id is null then return null; end if;

  select s.* into v_setting
  from private.olli_teacher_payroll_settings s
  where s.academy_id=p_academy_id
    and s.teacher_member_id=p_teacher_member_id
  limit 1;

  v_calc := private.olli_teacher_payroll_calculate_payout(
    p_academy_id,p_teacher_member_id,p_month
  );

  return jsonb_build_object(
    'teacher_member_id',v_member.id,
    'teacher_name',v_member.display_name,
    'role',v_member.role,
    'monthly_salary',coalesce(v_setting.monthly_salary,0),
    'hourly_wage',coalesce(v_setting.hourly_wage,0),
    'payday',coalesce(v_setting.payday,15),
    'weekday_hours',coalesce(
      v_setting.weekday_hours,
      '{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0}'::jsonb
    ),
    'deduction_mode',coalesce(v_calc->>'deduction_mode','none'),
    'is_enabled',coalesce(v_setting.is_enabled,true),
    'pay_type',coalesce(v_calc->>'pay_type','hourly'),
    'pay_date',v_calc->>'pay_date',
    'period_start',v_calc->>'period_start',
    'period_end',v_calc->>'period_end',
    'weekday_workdays',coalesce(v_calc->'weekday_workdays','{}'::jsonb),
    'breakdown',coalesce(v_calc->'breakdown','[]'::jsonb),
    'workday_count',coalesce((v_calc->>'workday_count')::integer,0),
    'total_hours',coalesce((v_calc->>'total_hours')::numeric,0),
    'regular_hours',coalesce((v_calc->>'regular_hours')::numeric,0),
    'substitute_hours',coalesce((v_calc->>'substitute_hours')::numeric,0),
    'extra_hours',coalesce((v_calc->>'extra_hours')::numeric,0),
    'has_unpriced_extra_work',coalesce((v_calc->>'has_unpriced_extra_work')::boolean,false),
    'substitute_slot_count',coalesce((v_calc->>'substitute_slot_count')::integer,0),
    'unresolved_substitute_slot_count',coalesce((v_calc->>'unresolved_substitute_slot_count')::integer,0),
    'has_unpriced_substitute_work',coalesce((v_calc->>'has_unpriced_substitute_work')::boolean,false),
    'gross_amount',coalesce((v_calc->>'gross_amount')::bigint,0),
    'deduction_amount',coalesce((v_calc->>'deduction_amount')::bigint,0),
    'net_amount',coalesce((v_calc->>'net_amount')::bigint,0),
    'total_amount',coalesce((v_calc->>'net_amount')::bigint,0)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_teacher_payroll_overview(p_session_token text, p_academy_id uuid, p_month date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_owner public.academy_members%rowtype;
  v_month date := date_trunc('month',coalesce(p_month,current_date))::date;
  v_today date := timezone('Asia/Seoul',now())::date;
  v_teachers jsonb;
  v_warnings jsonb;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then
    raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.';
  end if;

  select m.* into v_owner
  from public.academy_members m
  join public.academies a on a.id=m.academy_id
  where m.academy_id=p_academy_id
    and m.account_id=v_account_id
    and m.status='active'
    and m.role='owner'
    and a.status='active'
    and a.deleted_at is null
  order by m.created_at
  limit 1;

  if v_owner.id is null then
    raise exception '선생님 급여는 원장만 확인할 수 있습니다.';
  end if;

  with live_candidates as (
    select distinct m.id as teacher_member_id
    from public.academy_members m
    left join private.olli_teacher_payroll_settings s
      on s.academy_id=m.academy_id
     and s.teacher_member_id=m.id
    where m.academy_id=p_academy_id
      and m.status='active'
      and (
        m.role in ('manager','teacher')
        or s.teacher_member_id is not null
      )
      and (
        s.teacher_member_id is not null
        or exists (select 1 from private.olli_teacher_extra_work e where e.academy_id=p_academy_id and e.teacher_member_id=m.id)
        or exists (
          select 1
          from public.olli_schedule_class_teachers ct
          where ct.academy_id=p_academy_id
            and (
              ct.teacher_member_id=m.id
              or (
                ct.teacher_member_id is null
                and nullif(trim(ct.teacher_name),'') is not null
                and trim(ct.teacher_name)=trim(m.display_name)
              )
            )
        )
        or exists (
          select 1
          from public.olli_schedule_teacher_overrides o
          where o.academy_id=p_academy_id
            and (
              o.teacher_member_id=m.id
              or (
                o.teacher_member_id is null
                and nullif(trim(o.teacher_name),'') is not null
                and trim(o.teacher_name)=trim(m.display_name)
              )
            )
        )
      )
  ),
  period_candidates as (
    select p.teacher_member_id
    from private.olli_teacher_payroll_periods p
    where p.academy_id=p_academy_id
      and p.payroll_month=v_month
  ),
  candidates as (
    select teacher_member_id from live_candidates
    union
    select teacher_member_id from period_candidates
  ),
  payloads as (
    select
      c.teacher_member_id,
      p.finalized_at,
      case
        when p.finalized_at is not null then
          p.snapshot || jsonb_build_object(
            'is_finalized',true,
            'finalized_at',p.finalized_at,
            'snapshot_status','finalized'
          )
        else
          coalesce(
            private.olli_teacher_payroll_teacher_payload(
              p_academy_id,
              c.teacher_member_id,
              v_month
            ),
            p.snapshot
          ) || jsonb_build_object(
            'is_finalized',false,
            'finalized_at',null,
            'snapshot_status',case when p.id is null then 'live' else 'open' end
          )
      end as data
    from candidates c
    left join private.olli_teacher_payroll_periods p
      on p.academy_id=p_academy_id
     and p.teacher_member_id=c.teacher_member_id
     and p.payroll_month=v_month
  ),
  usable as (
    select *
    from payloads p
    where p.data is not null
  )
  select coalesce(
    jsonb_agg(u.data order by u.data->>'teacher_name',u.teacher_member_id),
    '[]'::jsonb
  )
  into v_teachers
  from usable u;

  with teacher_rows as (
    select value as data
    from jsonb_array_elements(coalesce(v_teachers,'[]'::jsonb))
  ),
  warning_rows as (
    select jsonb_build_object(
      'type','substitute_hours_unresolved',
      'teacher_member_id',t.data->>'teacher_member_id',
      'teacher_name',t.data->>'teacher_name',
      'count',coalesce((t.data->>'unresolved_substitute_slot_count')::integer,0),
      'message',(t.data->>'teacher_name') || ' 선생님의 대체근무 중 급여 시간을 계산할 수 없는 수업이 있습니다.'
    ) as warning
    from teacher_rows t
    where coalesce((t.data->>'unresolved_substitute_slot_count')::integer,0)>0

    union all

    select jsonb_build_object(
      'type','substitute_wage_missing',
      'teacher_member_id',t.data->>'teacher_member_id',
      'teacher_name',t.data->>'teacher_name',
      'hours',coalesce((t.data->>'substitute_hours')::numeric,0),
      'message',(t.data->>'teacher_name') || ' 선생님의 대체근무는 반영됐지만 시급 또는 월급 설정이 없습니다.'
    ) as warning
    from teacher_rows t
    where coalesce((t.data->>'has_unpriced_substitute_work')::boolean,false)

    union all
    select jsonb_build_object(
      'type','extra_wage_missing',
      'teacher_member_id',t.data->>'teacher_member_id',
      'teacher_name',t.data->>'teacher_name',
      'message',(t.data->>'teacher_name') || ' 선생님의 추가근무 시급이 미설정되어 급여에 반영되지 않았습니다.'
    ) as warning
    from teacher_rows t
    where coalesce((t.data->>'has_unpriced_extra_work')::boolean,false)
    union all

    select jsonb_build_object(
      'type','historical_payroll_unfinalized',
      'teacher_member_id',t.data->>'teacher_member_id',
      'teacher_name',t.data->>'teacher_name',
      'message',(t.data->>'teacher_name') || ' 선생님의 지난 급여가 확정본 없이 실시간 계산되고 있습니다.'
    ) as warning
    from teacher_rows t
    where coalesce((t.data->>'is_finalized')::boolean,false)=false
      and nullif(t.data->>'pay_date','') is not null
      and (t.data->>'pay_date')::date<v_today
  )
  select coalesce(jsonb_agg(w.warning),'[]'::jsonb)
    into v_warnings
  from warning_rows w;

  return jsonb_build_object(
    'ok',true,
    'month',to_char(v_month,'YYYY-MM'),
    'teachers',v_teachers,
    'warnings',v_warnings
  );
end;
$function$;
commit;
