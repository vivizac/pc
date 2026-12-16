-- Academy-specific day closure. Reuse the existing holiday source of truth.
-- No student, attendance, work rule, or payroll snapshot rows are modified.
CREATE OR REPLACE FUNCTION public.olli_schedule_calendar_range(p_session_token text, p_academy_id uuid, p_start_date date, p_end_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   case when a.day_type='holiday' and a.source='academy_closure' and a.kind in ('vacation','temporary_closure') then a.kind else null end closure_kind,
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
 'normal_class_override',r.normal_class_override,'is_holiday',r.is_holiday,'closure_kind',r.closure_kind,
 'holiday_certainty',r.holiday_certainty,'estimated_holiday_name',r.estimated_holiday_name) order by r.session_date),'[]'::jsonb)
 into v_days from resolved r where r.default_holiday or r.has_override or r.holiday_certainty='estimated';
 return jsonb_build_object('ok',true,'start_date',v_start,'end_date',v_end,'days',v_days);
end $function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_set_normal_class_day(p_session_token text, p_academy_id uuid, p_session_date date, p_normal_class boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_name text;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '수업일 설정을 변경할 권한이 없습니다.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('academy-calendar:'||p_academy_id::text,0));
  if exists(select 1 from public.olli_schedule_calendar_days a where a.academy_id=p_academy_id and a.session_date=p_session_date and a.source='academy_closure') then
    return jsonb_build_object('ok',false,'message','학원 휴원 설정을 먼저 해제해 주세요.');
  end if;
  select g.name into v_name
  from public.olli_schedule_calendar_days g
  where g.academy_id is null and g.session_date = p_session_date and g.day_type = 'holiday';
  if not found then
    return jsonb_build_object('ok', false, 'message', '공휴일로 등록된 날짜가 아닙니다.');
  end if;

  v_account_id := public.olli_account_id_from_session(p_session_token);
  if coalesce(p_normal_class, false) then
    insert into public.olli_schedule_calendar_days (
      academy_id, session_date, day_type, name, kind, source, created_by_account_id, updated_at
    ) values (
      p_academy_id, p_session_date, 'normal', coalesce(v_name, ''), 'override', 'academy_override', v_account_id, now()
    )
    on conflict (academy_id, session_date) where academy_id is not null
    do update set day_type = 'normal', name = excluded.name, kind = 'override', source = 'academy_override',
      created_by_account_id = excluded.created_by_account_id, updated_at = now();
  else
    delete from public.olli_schedule_calendar_days
    where academy_id = p_academy_id and session_date = p_session_date;
  end if;

  return jsonb_build_object(
    'ok', true,
    'session_date', p_session_date,
    'normal_class', coalesce(p_normal_class, false),
    'is_holiday', not coalesce(p_normal_class, false),
    'name', coalesce(v_name, '')
  );
end;
$function$;

create or replace function public.olli_schedule_set_academy_closure(
 p_session_token text,p_academy_id uuid,p_session_date date,p_kind text,p_expected_kind text
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
 v_current public.olli_schedule_calendar_days%rowtype;
 v_kind text:='';
begin
 perform private.olli_teacher_work_day_owner(p_session_token,p_academy_id);
 if p_session_date is null or extract(isodow from p_session_date) not between 1 and 6
    or p_session_date < (now() at time zone 'Asia/Seoul')::date then
  raise exception '오늘 이후 월요일~토요일만 휴원 설정을 변경할 수 있습니다.';
 end if;
 if p_kind is null or p_expected_kind is null or p_kind not in ('','vacation','temporary_closure')
    or p_expected_kind not in ('','vacation','temporary_closure') then
  raise exception '휴원 유형을 확인해 주세요.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('academy-calendar:'||p_academy_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('teacher-work-day:'||p_academy_id::text,0));
 select * into v_current from public.olli_schedule_calendar_days
 where academy_id=p_academy_id and session_date=p_session_date for update;
 if found then
   if v_current.source is distinct from 'academy_closure' or v_current.day_type is distinct from 'holiday'
      or v_current.kind not in ('vacation','temporary_closure') then
     raise exception '기존 수업일 설정을 먼저 해제해 주세요.';
   end if;
   v_kind:=v_current.kind;
 end if;
 if v_kind is distinct from p_expected_kind then raise exception '다른 기기에서 휴원 설정이 변경되었습니다. 다시 열어 주세요.'; end if;
 if v_kind=p_kind then return jsonb_build_object('ok',true,'closure_kind',nullif(p_kind,'')); end if;
 if exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id
    and p.finalized_at is not null and p_session_date between p.period_start and p.period_end) then
   raise exception '급여가 확정된 기간은 변경할 수 없습니다.';
 end if;
 if p_kind<>'' and exists(select 1 from private.olli_teacher_extra_work e where e.academy_id=p_academy_id
    and e.work_date=p_session_date and e.minutes>0) then
   raise exception '해당 날짜에 추가근무가 등록되어 있습니다. 먼저 추가근무 기록을 확인해 주세요.';
 end if;
 if p_kind='' then
   delete from public.olli_schedule_calendar_days where id=v_current.id and academy_id=p_academy_id and source='academy_closure';
 elsif v_kind='' then
   insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source,created_by_account_id,updated_at)
   values(p_academy_id,p_session_date,'holiday',case p_kind when 'vacation' then '방학' else '임시 휴원' end,
   p_kind,'academy_closure',public.olli_account_id_from_session(p_session_token),now());
 else
   update public.olli_schedule_calendar_days set kind=p_kind,name=case p_kind when 'vacation' then '방학' else '임시 휴원' end,
   updated_at=now() where id=v_current.id and academy_id=p_academy_id and source='academy_closure';
 end if;
 return jsonb_build_object('ok',true,'closure_kind',nullif(p_kind,''));
end $$;
revoke all on function public.olli_schedule_set_academy_closure(text,uuid,date,text,text) from public;
grant execute on function public.olli_schedule_set_academy_closure(text,uuid,date,text,text) to anon,authenticated;
