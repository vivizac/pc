begin;
create function private.olli_teacher_payroll_next_edit_month(p_academy_id uuid,p_teacher_member_id uuid)
returns date language sql stable set search_path to '' as $function$
 select greatest(date_trunc('month',timezone('Asia/Seoul',now()))::date,
 coalesce((max(p.payroll_month)+interval '1 month')::date,date_trunc('month',timezone('Asia/Seoul',now()))::date))
 from private.olli_teacher_payroll_periods p
 where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.finalized_at is not null
$function$;
revoke all on function private.olli_teacher_payroll_next_edit_month(uuid,uuid) from public,anon,authenticated;

create function public.olli_teacher_payroll_card_get(p_session_token text,p_academy_id uuid,p_teacher_member_id uuid,p_month date default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
 v_owner uuid;
 v_member public.academy_members%rowtype;
 v_period private.olli_teacher_payroll_periods%rowtype;
 v_month date;
 v_next date;
 v_data jsonb;
 v_active boolean;
begin
 select m.id into v_owner from public.academy_members m join public.academies a on a.id=m.academy_id
 where m.academy_id=p_academy_id and m.account_id=public.olli_account_id_from_session(p_session_token) and m.status='active' and m.role='owner' and a.status='active' and a.deleted_at is null limit 1;
 if v_owner is null then raise exception '원장만 급여를 확인할 수 있습니다.'; end if;
 select m.* into v_member from public.academy_members m where m.id=p_teacher_member_id and m.academy_id=p_academy_id;
 if v_member.id is null then raise exception '현재 학원의 선생님을 찾지 못했습니다.'; end if;
 v_active:=v_member.status='active' and v_member.role in ('teacher','manager');
 if p_month is null then
   if not v_active then raise exception '퇴직 또는 비활성 선생님의 급여 설정은 변경할 수 없습니다.'; end if;
   perform private.olli_teacher_payroll_sync_due(timezone('Asia/Seoul',now())::date,p_academy_id);
 end if;
 v_next:=private.olli_teacher_payroll_next_edit_month(p_academy_id,p_teacher_member_id);
 v_month:=date_trunc('month',coalesce(p_month,v_next))::date;
 if v_month<'2000-01-01'::date or v_month>'2100-12-01'::date then raise exception '지급월을 확인해 주세요.'; end if;
 select * into v_period from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.payroll_month=v_month;
 if v_period.finalized_at is not null then
   v_data:=v_period.snapshot||jsonb_build_object('is_finalized',true,'finalized_at',v_period.finalized_at,'snapshot_status','finalized','teacher_member_id',p_teacher_member_id,'teacher_name',v_period.teacher_name_snapshot);
 elsif v_month<v_next or not v_active then
   v_data:=jsonb_build_object('teacher_member_id',p_teacher_member_id,'teacher_name',v_member.display_name,'record_unavailable',true);
 else
   v_data:=private.olli_teacher_payroll_teacher_payload(p_academy_id,p_teacher_member_id,v_month)||jsonb_build_object('is_finalized',false);
 end if;
 return jsonb_build_object('ok',true,'month',to_char(v_month,'YYYY-MM'),'next_edit_month',to_char(v_next,'YYYY-MM'),'teacher',v_data||jsonb_build_object('next_edit_month',to_char(v_next,'YYYY-MM'),'can_edit',v_active));
end;
$function$;
revoke all on function public.olli_teacher_payroll_card_get(text,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.olli_teacher_payroll_card_get(text,uuid,uuid,date) to anon,authenticated;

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
  -- A changed payday must not overlap or skip the already paid period.
  v_prev_pay_date:=coalesce((select p.period_end from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.payroll_month=v_prev_month and p.finalized_at is not null),v_prev_pay_date);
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

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_notification_refresh(p_academy_id uuid, p_teacher_member_id uuid, p_month date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_month date := date_trunc('month',coalesce(p_month,current_date))::date;
  v_calc jsonb;
  v_statement jsonb;
  v_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(60261208001::bigint);
  if exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.payroll_month=v_month and p.finalized_at is not null) then
    select n.id into v_id from private.olli_teacher_payroll_notifications n where n.academy_id=p_academy_id and n.teacher_member_id=p_teacher_member_id and n.payroll_month=v_month;
    return v_id;
  end if;
  v_calc := private.olli_teacher_payroll_calculate_payout(
    p_academy_id,p_teacher_member_id,v_month
  );
  v_statement := private.olli_teacher_payroll_statement_payload(
    p_academy_id,p_teacher_member_id,v_month
  );

  insert into private.olli_teacher_payroll_notifications(
    academy_id,teacher_member_id,payroll_month,pay_date,
    amount,workday_count,total_hours,breakdown,
    gross_amount,deduction_mode,deduction_amount,net_amount,statement_snapshot
  ) values (
    p_academy_id,
    p_teacher_member_id,
    v_month,
    (v_calc->>'pay_date')::date,
    coalesce((v_calc->>'net_amount')::bigint,0),
    coalesce((v_calc->>'workday_count')::integer,0),
    coalesce((v_calc->>'total_hours')::numeric,0),
    coalesce(v_calc->'breakdown','[]'::jsonb),
    coalesce((v_calc->>'gross_amount')::bigint,0),
    coalesce(v_calc->>'deduction_mode','none'),
    coalesce((v_calc->>'deduction_amount')::bigint,0),
    coalesce((v_calc->>'net_amount')::bigint,0),
    coalesce(v_statement,'{}'::jsonb)
  )
  on conflict (academy_id,teacher_member_id,payroll_month)
  do update set
    pay_date=excluded.pay_date,
    amount=excluded.amount,
    workday_count=excluded.workday_count,
    total_hours=excluded.total_hours,
    breakdown=excluded.breakdown,
    gross_amount=excluded.gross_amount,
    deduction_mode=excluded.deduction_mode,
    deduction_amount=excluded.deduction_amount,
    net_amount=excluded.net_amount,
    statement_snapshot=excluded.statement_snapshot
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_sync_due(p_today date, p_academy_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := coalesce(p_today,timezone('Asia/Seoul',now())::date);
  v_month date := date_trunc('month',coalesce(p_today,timezone('Asia/Seoul',now())::date))::date;
  v_prev_month date := (date_trunc('month',coalesce(p_today,timezone('Asia/Seoul',now())::date)) - interval '1 month')::date;
  v_month_end date := (date_trunc('month',coalesce(p_today,timezone('Asia/Seoul',now())::date)) + interval '1 month - 1 day')::date;
  v_row record;
  v_period record;
  v_pay_date date;
  v_candidate_month date;
  v_candidate_end date;
  v_candidate_pay_date date;
  v_refreshed integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(60261208001::bigint);
  for v_row in
    select s.academy_id,s.teacher_member_id,s.payday
    from private.olli_teacher_payroll_settings s
    join public.academy_members m
      on m.id=s.teacher_member_id and m.academy_id=s.academy_id
    join public.academies a on a.id=s.academy_id
    where s.is_enabled=true
      and (p_academy_id is null or s.academy_id=p_academy_id)
      and m.status='active'
      and m.role in ('owner','manager','teacher')
      and a.status='active'
      and a.deleted_at is null
  loop
    for v_candidate_month in
      select v_month
      union all
      select v_prev_month
    loop
      v_candidate_end := (
        date_trunc('month',v_candidate_month) + interval '1 month - 1 day'
      )::date;
      v_candidate_pay_date := (
        v_candidate_month
        + (
          least(v_row.payday,extract(day from v_candidate_end)::integer)-1
        ) * interval '1 day'
      )::date;

      if v_candidate_pay_date<v_today
         and not exists (
           select 1
           from private.olli_teacher_payroll_periods p
           where p.academy_id=v_row.academy_id
             and p.teacher_member_id=v_row.teacher_member_id
             and p.payroll_month=v_candidate_month
         ) then
        perform private.olli_teacher_payroll_period_capture(
          v_row.academy_id,v_row.teacher_member_id,v_candidate_month
        );
      end if;
    end loop;

    v_pay_date := (
      v_month
      + (
        least(v_row.payday,extract(day from v_month_end)::integer)-1
      ) * interval '1 day'
    )::date;

    if v_pay_date=v_today then
      perform private.olli_teacher_payroll_period_capture(
        v_row.academy_id,v_row.teacher_member_id,v_month
      );
      perform private.olli_teacher_payroll_notification_refresh(
        v_row.academy_id,v_row.teacher_member_id,v_month
      );
      v_refreshed := v_refreshed + 1;
    end if;
  end loop;

  -- 지급일 다음 날 첫 동기화 때 한 번 더 최신 계산을 저장한 뒤 고정합니다.
  -- 따라서 지급일 당일 늦게 수정한 대체근무도 최종 급여에 반영됩니다.
  for v_period in
    select p.academy_id,p.teacher_member_id,p.payroll_month
    from private.olli_teacher_payroll_periods p
    where p.finalized_at is null
      and p.pay_date<v_today
      and (p_academy_id is null or p.academy_id=p_academy_id)
    order by p.pay_date,p.teacher_member_id
  loop
    perform private.olli_teacher_payroll_period_capture(
      v_period.academy_id,v_period.teacher_member_id,v_period.payroll_month
    );
    perform private.olli_teacher_payroll_notification_refresh(
      v_period.academy_id,v_period.teacher_member_id,v_period.payroll_month
    );

    update private.olli_teacher_payroll_periods p
    set finalized_at=coalesce(p.finalized_at,now()),
        updated_at=now()
    where p.academy_id=v_period.academy_id
      and p.teacher_member_id=v_period.teacher_member_id
      and p.payroll_month=v_period.payroll_month
      and p.finalized_at is null;
  end loop;

  return v_refreshed;
end;
$function$;

CREATE OR REPLACE FUNCTION private.olli_teacher_payroll_send_due_statements(p_now timestamp with time zone DEFAULT now(), p_academy_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := timezone('Asia/Seoul',coalesce(p_now,now()))::date;
  v_month date := date_trunc('month',timezone('Asia/Seoul',coalesce(p_now,now()))::date)::date;
  v_month_end date := (date_trunc('month',timezone('Asia/Seoul',coalesce(p_now,now()))::date) + interval '1 month - 1 day')::date;
  v_row record;
  v_notification private.olli_teacher_payroll_notifications%rowtype;
  v_pay_date date;
  v_message_id bigint;
  v_teacher_label text;
  v_sent integer := 0;
begin
  perform private.olli_teacher_payroll_sync_due(v_today,p_academy_id);

  for v_row in
    select s.academy_id,s.teacher_member_id,s.payday,m.display_name,m.account_id
    from private.olli_teacher_payroll_settings s
    join public.academy_members m
      on m.id=s.teacher_member_id and m.academy_id=s.academy_id
    join public.academies a on a.id=s.academy_id
    where s.is_enabled=true
      and (p_academy_id is null or s.academy_id=p_academy_id)
      and m.status='active'
      and m.account_id is not null
      and m.role in ('owner','manager','teacher')
      and a.status='active'
      and a.deleted_at is null
  loop
    v_pay_date := (
      v_month
      + (
        least(v_row.payday,extract(day from v_month_end)::integer)-1
      ) * interval '1 day'
    )::date;

    v_pay_date:=coalesce((select p.pay_date from private.olli_teacher_payroll_periods p where p.academy_id=v_row.academy_id and p.teacher_member_id=v_row.teacher_member_id and p.payroll_month=v_month and p.finalized_at is not null),v_pay_date);
    if v_pay_date<>v_today then continue; end if;

    perform private.olli_teacher_payroll_notification_refresh(
      v_row.academy_id,v_row.teacher_member_id,v_month
    );

    select * into v_notification
    from private.olli_teacher_payroll_notifications n
    where n.academy_id=v_row.academy_id
      and n.teacher_member_id=v_row.teacher_member_id
      and n.payroll_month=v_month
    limit 1;

    if v_notification.id is null or v_notification.message_id is not null then
      continue;
    end if;

    v_teacher_label := case
      when trim(coalesce(v_row.display_name,'')) ~ '선생님$'
        then trim(v_row.display_name)
      else trim(coalesce(v_row.display_name,'선생님')) || ' 선생님'
    end;

    insert into public.olli_team_chat_messages(
      academy_id,sender_member_id,sender_name_snapshot,
      message_type,body,client_message_id,audience
    ) values (
      v_row.academy_id,
      null,
      '올리',
      'ai',
      format(
        '%s월 %s일 급여 지급 안내%s오늘 지급 예정인 급여 내역을 확인해 주세요.%s%s에게만 표시되는 개인 안내입니다.',
        extract(month from v_pay_date)::integer,
        extract(day from v_pay_date)::integer,
        E'\n',
        E'\n',
        v_teacher_label
      ),
      v_notification.id,
      'management'
    )
    returning id into v_message_id;

    update private.olli_teacher_payroll_notifications
    set message_id=v_message_id,
        statement_message_version=1
    where id=v_notification.id;

    insert into public.olli_team_chat_mentions(
      academy_id,message_id,member_id
    ) values (
      v_row.academy_id,v_message_id,v_row.teacher_member_id
    )
    on conflict (message_id,member_id) do nothing;

    perform private.olli_realtime_send_signal(
      v_row.academy_id,'chat',v_message_id
    );

    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_teacher_payroll_setting_upsert(p_session_token text, p_academy_id uuid, p_teacher_member_id uuid, p_hourly_wage bigint, p_payday integer, p_weekday_hours jsonb, p_month date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_owner public.academy_members%rowtype;
  v_teacher public.academy_members%rowtype;
  v_month date:=date_trunc('month',coalesce(p_month,current_date))::date;
  v_hours jsonb;
  v_calc jsonb;
  v_day integer;
  v_value numeric;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.'; end if;

  select m.* into v_owner
  from public.academy_members m
  where m.academy_id=p_academy_id and m.account_id=v_account_id and m.status='active' and m.role='owner'
  order by m.created_at limit 1;
  if v_owner.id is null then raise exception '선생님 급여 설정은 원장만 변경할 수 있습니다.'; end if;

  select m.* into v_teacher
  from public.academy_members m
  where m.id=p_teacher_member_id and m.academy_id=p_academy_id and m.status='active' and m.role in ('manager','teacher')
  limit 1;
  if v_teacher.id is null then raise exception '현재 학원의 선생님을 찾지 못했습니다.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(60261208001::bigint);
  perform private.olli_teacher_payroll_sync_due(timezone('Asia/Seoul',now())::date,p_academy_id);
  if v_month is distinct from private.olli_teacher_payroll_next_edit_month(p_academy_id,p_teacher_member_id) then raise exception '다음 미확정 지급월의 급여 설정에서 변경해 주세요.'; end if;
  if coalesce(p_hourly_wage,-1) < 0 or p_hourly_wage > 10000000 then
    raise exception '시급을 확인해 주세요.';
  end if;
  if coalesce(p_payday,0) not between 1 and 31 then
    raise exception '급여일은 1일부터 31일까지 선택할 수 있습니다.';
  end if;
  if (v_month+(least(p_payday,extract(day from (v_month+interval '1 month - 1 day'))::integer)-1))<timezone('Asia/Seoul',now())::date then raise exception '이미 지난 날짜를 이번 지급일로 설정할 수 없습니다.'; end if;
  if p_weekday_hours is null or jsonb_typeof(p_weekday_hours) <> 'object' then
    raise exception '요일별 근무시간을 확인해 주세요.';
  end if;

  v_hours := '{}'::jsonb;
  for v_day in 1..6 loop
    begin
      v_value := coalesce(nullif(p_weekday_hours->>v_day::text,'')::numeric,0);
    exception when others then
      raise exception '요일별 근무시간을 숫자로 입력해 주세요.';
    end;
    if v_value < 0 or v_value > 24 then raise exception '하루 근무시간은 0~24시간으로 입력해 주세요.'; end if;
    v_hours := v_hours || jsonb_build_object(v_day::text,round(v_value,2));
  end loop;

  insert into private.olli_teacher_payroll_settings(
    academy_id,teacher_member_id,hourly_wage,payday,weekday_hours,is_enabled,updated_by_member_id,updated_at
  ) values (
    p_academy_id,p_teacher_member_id,p_hourly_wage,p_payday,v_hours,true,v_owner.id,now()
  )
  on conflict (academy_id,teacher_member_id)
  do update set
    hourly_wage=excluded.hourly_wage,
    payday=excluded.payday,
    weekday_hours=excluded.weekday_hours,
    is_enabled=true,
    updated_by_member_id=excluded.updated_by_member_id,
    updated_at=now();

  v_calc := private.olli_teacher_payroll_calculate(p_academy_id,p_teacher_member_id,p_month);

  update private.olli_teacher_payroll_notifications
  set amount=coalesce((v_calc->>'amount')::bigint,0),
      workday_count=coalesce((v_calc->>'workday_count')::integer,0),
      total_hours=coalesce((v_calc->>'total_hours')::numeric,0),
      breakdown=coalesce(v_calc->'breakdown','[]'::jsonb)
  where academy_id=p_academy_id
    and teacher_member_id=p_teacher_member_id
    and payroll_month=date_trunc('month',coalesce(p_month,current_date))::date;

  return jsonb_build_object(
    'ok',true,
    'teacher_member_id',p_teacher_member_id,
    'hourly_wage',p_hourly_wage,
    'payday',p_payday,
    'weekday_hours',v_hours,
    'payroll',v_calc
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_teacher_payroll_setting_upsert_v2(p_session_token text, p_academy_id uuid, p_teacher_member_id uuid, p_monthly_salary bigint, p_hourly_wage bigint, p_payday integer, p_weekday_hours jsonb, p_month date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_owner public.academy_members%rowtype;
  v_teacher public.academy_members%rowtype;
  v_month date := date_trunc('month',coalesce(p_month,current_date))::date;
  v_hours jsonb;
  v_calc jsonb;
  v_day integer;
  v_value numeric;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then
    raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.';
  end if;

  select m.* into v_owner
  from public.academy_members m
  where m.academy_id=p_academy_id
    and m.account_id=v_account_id
    and m.status='active'
    and m.role='owner'
  order by m.created_at
  limit 1;
  if v_owner.id is null then
    raise exception '선생님 급여 설정은 원장만 변경할 수 있습니다.';
  end if;

  select m.* into v_teacher
  from public.academy_members m
  where m.id=p_teacher_member_id
    and m.academy_id=p_academy_id
    and m.status='active'
    and m.role in ('manager','teacher')
  limit 1;
  if v_teacher.id is null then
    raise exception '현재 학원의 선생님을 찾지 못했습니다.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(60261208001::bigint);
  -- Freeze elapsed payments using the old settings before changing future settings.
  perform private.olli_teacher_payroll_sync_due(timezone('Asia/Seoul',now())::date,p_academy_id);
  if v_month is distinct from private.olli_teacher_payroll_next_edit_month(p_academy_id,p_teacher_member_id) then
    raise exception '다음 미확정 지급월의 급여 설정에서 변경해 주세요.';
  end if;
  if exists (
    select 1
    from private.olli_teacher_payroll_periods p
    where p.academy_id=p_academy_id
      and p.teacher_member_id=p_teacher_member_id
      and p.payroll_month=v_month
      and p.finalized_at is not null
  ) then
    raise exception '확정된 과거 급여는 일반 급여 설정 저장으로 변경할 수 없습니다.';
  end if;

  if coalesce(p_monthly_salary,-1)<0 or p_monthly_salary>100000000 then
    raise exception '월급을 확인해 주세요.';
  end if;
  if coalesce(p_hourly_wage,-1)<0 or p_hourly_wage>10000000 then
    raise exception '시급을 확인해 주세요.';
  end if;
  if coalesce(p_payday,0) not between 1 and 31 then
    raise exception '급여일은 1일부터 31일까지 선택할 수 있습니다.';
  end if;
  if (v_month+(least(p_payday,extract(day from (v_month+interval '1 month - 1 day'))::integer)-1))<timezone('Asia/Seoul',now())::date then
    raise exception '이미 지난 날짜를 이번 지급일로 설정할 수 없습니다.';
  end if;
  if p_weekday_hours is null or jsonb_typeof(p_weekday_hours)<>'object' then
    raise exception '요일별 근무시간을 확인해 주세요.';
  end if;

  v_hours := '{}'::jsonb;
  for v_day in 1..6 loop
    begin
      v_value := coalesce(
        nullif(p_weekday_hours->>v_day::text,'')::numeric,
        0
      );
    exception when others then
      raise exception '요일별 근무시간을 숫자로 입력해 주세요.';
    end;

    if v_value<0 or v_value>24 then
      raise exception '하루 근무시간은 0~24시간으로 입력해 주세요.';
    end if;

    v_hours := v_hours || jsonb_build_object(
      v_day::text,
      round(v_value,2)
    );
  end loop;

  insert into private.olli_teacher_payroll_settings(
    academy_id,teacher_member_id,monthly_salary,hourly_wage,payday,
    weekday_hours,is_enabled,updated_by_member_id,updated_at
  ) values (
    p_academy_id,p_teacher_member_id,p_monthly_salary,p_hourly_wage,p_payday,
    v_hours,true,v_owner.id,now()
  )
  on conflict (academy_id,teacher_member_id)
  do update set
    monthly_salary=excluded.monthly_salary,
    hourly_wage=excluded.hourly_wage,
    payday=excluded.payday,
    weekday_hours=excluded.weekday_hours,
    is_enabled=true,
    updated_by_member_id=excluded.updated_by_member_id,
    updated_at=now();

  v_calc := private.olli_teacher_payroll_calculate(
    p_academy_id,
    p_teacher_member_id,
    v_month
  );

  update private.olli_teacher_payroll_notifications
  set amount=coalesce((v_calc->>'amount')::bigint,0),
      workday_count=coalesce((v_calc->>'workday_count')::integer,0),
      total_hours=coalesce((v_calc->>'total_hours')::numeric,0),
      breakdown=coalesce(v_calc->'breakdown','[]'::jsonb)
  where academy_id=p_academy_id
    and teacher_member_id=p_teacher_member_id
    and payroll_month=v_month;

  if exists (
    select 1
    from private.olli_teacher_payroll_periods p
    where p.academy_id=p_academy_id
      and p.teacher_member_id=p_teacher_member_id
      and p.payroll_month=v_month
      and p.finalized_at is null
  ) then
    perform private.olli_teacher_payroll_period_capture(
      p_academy_id,
      p_teacher_member_id,
      v_month
    );
  end if;

  return jsonb_build_object(
    'ok',true,
    'teacher_member_id',p_teacher_member_id,
    'monthly_salary',p_monthly_salary,
    'hourly_wage',p_hourly_wage,
    'payday',p_payday,
    'weekday_hours',v_hours,
    'payroll',v_calc
  );
end;
$function$;
commit;
