-- Preserve historical timetable cards for legacy withdrawals and exclude pre-launch attendance.
-- Read-side only: no student, enrollment, attendance, override or sync rows are modified.
CREATE OR REPLACE FUNCTION private.olli_student_lifecycle_at_date(p_academy uuid, p_student uuid, p_date date, p_status text, p_paused timestamp with time zone, p_withdrawn timestamp with time zone, p_changed timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r private.olli_student_lifecycle_requests%rowtype; v_status text:=p_status; v_paused timestamptz:=p_paused; v_changed timestamptz:=p_changed; v_previous timestamptz;
begin
  -- Follow cancelled pause events back to the preceding applied status version.
  -- The current student version stays fresh for conflict detection.
  for i in 1..100 loop
    select expected_changed_at into v_previous from private.olli_student_lifecycle_requests
      where academy_id=p_academy and student_id=p_student and target_status='paused' and state='cancelled'
        and message='pause_undone' and resolved_at=v_changed order by created_at desc limit 1;
    exit when not found or v_previous is not distinct from v_changed;
    v_changed:=v_previous;
  end loop;
  select * into r from private.olli_student_lifecycle_requests where academy_id=p_academy and student_id=p_student and state='applied' order by effective_date desc,applied_at desc limit 1;
  if found and r.applied_at is not distinct from v_changed and r.target_status=p_status then
    select * into r from private.olli_student_lifecycle_requests where academy_id=p_academy and student_id=p_student and state='applied' and effective_date<=p_date order by effective_date desc,applied_at desc limit 1;
    if found then
      v_status:=r.target_status;
      v_paused:=case when v_status='paused' then r.effective_date::timestamp at time zone 'Asia/Seoul' else null end;
    else
      select * into r from private.olli_student_lifecycle_requests where academy_id=p_academy and student_id=p_student and state='applied' order by effective_date,applied_at limit 1;
      v_status:=r.expected_status; v_paused:=r.expected_paused_at;
    end if;
  elsif p_status='withdrawn' and p_withdrawn is not null
    and p_date < (p_withdrawn at time zone 'Asia/Seoul')::date then
    -- Legacy/direct status changes have no matching dated lifecycle event.
    -- Existing valid enrollment periods still represent lessons before withdrawal.
    v_status:='active'; v_paused:=null;
  end if;
  if v_status='paused' and v_paused is not null and p_date<(v_paused at time zone 'Asia/Seoul')::date then v_status:='active';v_paused:=null;end if;
  return jsonb_build_object('status',v_status,'paused_at',v_paused);
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_attendance_month(p_session_token text, p_academy_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start date := date_trunc('month', coalesce(p_month, current_date))::date;
  v_end date;
  v_rows jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '출석부를 볼 권한이 없습니다.');
  end if;

  v_end := (v_start + interval '1 month - 1 day')::date;

  -- Olli timetable attendance began on 2026-09-01. Keep earlier stored
  -- records intact but do not derive or return attendance for earlier months.
  if v_end < date '2026-09-01' then
    return jsonb_build_object('ok', true, 'month_start', v_start,
      'month_end', v_end, 'attendance', '[]'::jsonb);
  end if;

  select coalesce(
    jsonb_agg(to_jsonb(x) order by x.session_date, x.student_id, x.time_slot, x.session_kind, x.register_session_kind),
    '[]'::jsonb
  )
  into v_rows
  from (
    select
      a.student_id,
      a.session_date,
      a.time_slot,
      a.class_group,
      a.session_kind,
      null::text as register_session_kind,
      a.marked_at,
      true as attended,
      null::text as register_status
    from public.olli_schedule_attendance a
    where a.academy_id = p_academy_id
      and a.session_date between v_start and v_end

    union all

    select distinct
      e.student_id,
      d.session_date,
      e.time_slot,
      e.class_group,
      'regular_expected'::text as session_kind,
      null::text as register_session_kind,
      null::timestamptz as marked_at,
      false as attended,
      null::text as register_status
    from public.olli_schedule_enrollments e
    join public.students s
      on s.id = e.student_id
     and s.academy_id = e.academy_id
     and s.status = 'active'
     and coalesce(s.is_deleted, false) = false
    cross join lateral (
      select gs::date as session_date
      from generate_series(v_start::timestamp, v_end::timestamp, interval '1 day') gs
    ) d
    where e.academy_id = p_academy_id
      and e.status = 'active'
      and e.effective_from <= d.session_date
      and (e.effective_to is null or e.effective_to >= d.session_date)
      and e.weekday = extract(isodow from d.session_date)::integer

    union all

    select
      o.student_id,
      o.session_date,
      o.time_slot,
      coalesce(nullif(o.class_group, ''), 'A') as class_group,
      'makeup_expected'::text as session_kind,
      null::text as register_session_kind,
      null::timestamptz as marked_at,
      false as attended,
      null::text as register_status
    from public.olli_schedule_one_time_sessions o
    join public.students s
      on s.id = o.student_id
     and s.academy_id = o.academy_id
     and s.status = 'active'
     and coalesce(s.is_deleted, false) = false
    where o.academy_id = p_academy_id
      and o.session_date between v_start and v_end
      and o.status <> 'cancelled'

    union all

    select
      o.student_id,
      o.session_date,
      0::integer as time_slot,
      'A'::text as class_group,
      'register_override'::text as session_kind,
      o.session_kind as register_session_kind,
      o.updated_at as marked_at,
      (o.status in ('present','makeup')) as attended,
      o.status as register_status
    from public.olli_schedule_attendance_register_overrides o
    where o.academy_id = p_academy_id
      and o.session_date between v_start and v_end

    union all

    select
      o.student_id,
      o.session_date,
      o.time_slot::integer,
      o.class_group,
      'register_override'::text as session_kind,
      o.session_kind as register_session_kind,
      o.updated_at as marked_at,
      (o.status in ('present','makeup')) as attended,
      o.status as register_status
    from private.olli_schedule_attendance_session_overrides o
    where o.academy_id = p_academy_id
      and o.session_date between v_start and v_end
  ) x;

  return jsonb_build_object(
    'ok', true,
    'month_start', v_start,
    'month_end', v_end,
    'attendance', v_rows
  );
end;
$function$;

