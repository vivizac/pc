-- A substitute assignment must not be hidden by a recurring management schedule.
-- A one-day automatic exception suppresses only that day's recurring manual work.
begin;
alter table private.olli_teacher_work_day_rules drop constraint olli_teacher_work_day_rules_check;
create or replace function public.olli_teacher_work_day_get(p_session_token text,p_academy_id uuid,p_date date)
returns jsonb language plpgsql security definer set search_path to '' as $$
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
    select x.teacher_id,bool_or(x.is_substitute) as is_substitute from (
      select case when a.override_id is not null and a.substitute_teacher_member_id is not null
        then a.substitute_teacher_member_id else a.regular_teacher_member_id end as teacher_id,
        (a.override_id is not null and a.substitute_teacher_member_id is not null
          and a.substitute_teacher_member_id is distinct from a.regular_teacher_member_id) as is_substitute
      from assigned_slots a
    ) x group by x.teacher_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'name',m.display_name,'automatic',a.teacher_id is not null,
    'substitute',coalesce(a.is_substitute,false),
    'status',case when r.status='absent' then 'absent'
      when a.is_substitute then 'teaching'
      when r.status is not null and r.status<>'auto' then r.status
      when a.teacher_id is not null then 'teaching' else null end,
    'scope',r.scope,'rule_status',r.status,'rule_date',r.work_date,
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
  where m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher');
  return jsonb_build_object('ok',true,'rows',v_rows,'revision',private.olli_teacher_work_day_revision(p_academy_id),
    'holiday',private.olli_teacher_work_day_is_holiday(p_academy_id,p_date));
end $$;
create or replace function public.olli_teacher_work_day_save(p_session_token text,p_academy_id uuid,p_date date,p_expected_revision text,p_changes jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_owner uuid; v_item jsonb; v_teacher uuid; v_scope text; v_status text;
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
    if v_scope is null or v_scope not in ('once','weekly') or v_status is null or v_status not in ('teaching','management','absent','auto','skip')
       or (v_scope='weekly' and v_status in ('absent','skip')) then raise exception '근무 형태를 확인해 주세요.'; end if;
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
      values(p_academy_id,v_teacher,p_date,v_scope,case when v_status='skip' then 'auto' else v_status end,v_owner)
      on conflict(academy_id,teacher_member_id,work_date,scope) do update set status=excluded.status,updated_by=excluded.updated_by,updated_at=clock_timestamp();
      if v_scope='weekly' then
        delete from private.olli_teacher_work_day_rules where academy_id=p_academy_id and teacher_member_id=v_teacher and work_date=p_date and scope='once';
      end if;
    end if;
  end loop;
  return public.olli_teacher_work_day_get(p_session_token,p_academy_id,p_date);
end $$;
commit;
