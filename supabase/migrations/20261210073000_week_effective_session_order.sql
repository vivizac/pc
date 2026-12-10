-- Date-effective weekly session orders. The legacy value remains the baseline
-- and the enrollment IDs and date ranges stay stable for attendance and move reservations.
alter table public.olli_schedule_enrollments
  add column session_order_by_week jsonb;

create index if not exists olli_schedule_changes_session_order_moves_idx
  on public.olli_schedule_changes (academy_id, student_id)
  where change_type = 'move';

-- Move records connect consecutive IDs for the same regular lesson. Include
-- cancelled moves so an order change follows the lesson if a move is undone.
create function private.olli_schedule_session_order_at(
  p_academy_id uuid, p_student_id uuid, p_enrollment_id uuid,
  p_baseline smallint, p_date date
) returns smallint
language sql stable set search_path to ''
as $function$
  with recursive lesson_ids(id) as (
    select p_enrollment_id
    union
    select case when c.source_enrollment_id = l.id
           then c.target_enrollment_id else c.source_enrollment_id end
    from lesson_ids l
    join public.olli_schedule_changes c
      on c.academy_id = p_academy_id and c.student_id = p_student_id
      and c.change_type = 'move'
      and c.source_enrollment_id is not null and c.target_enrollment_id is not null
      and l.id in (c.source_enrollment_id, c.target_enrollment_id)
  )
  select coalesce((
    select (entry.value->>'order')::smallint
    from lesson_ids l
    join public.olli_schedule_enrollments e on e.id = l.id
      and e.academy_id = p_academy_id and e.student_id = p_student_id
    cross join lateral jsonb_each(e.session_order_by_week) entry
    where entry.key::date <= p_date
    order by entry.key::date desc, (entry.value->>'edited_at')::timestamptz desc, e.id
    limit 1
  ), p_baseline);
$function$;

revoke all on function private.olli_schedule_session_order_at(uuid,uuid,uuid,smallint,date)
  from public, anon, authenticated;


CREATE OR REPLACE FUNCTION public.olli_schedule_week_legacy_v1(p_session_token text, p_academy_id uuid, p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_week_start date := coalesce(p_week_start, current_date - (extract(isodow from current_date)::integer - 1));
  v_week_end date;
  v_enrollments jsonb;
  v_waitlist jsonb;
  v_one_time jsonb;
  v_changes jsonb;
  v_attendance jsonb;
  v_pickups jsonb;
  v_class_splits jsonb;
  v_cell_memos jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '시간표를 볼 권한이 없습니다.');
  end if;
  v_week_end := v_week_start + 5;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.weekday, x.time_slot, x.student_name), '[]'::jsonb)
  into v_enrollments
  from (
    select e.id, e.student_id, s.name as student_name, s.division,
           e.weekday, e.time_slot, e.class_group,
           private.olli_schedule_session_order_at(e.academy_id,e.student_id,e.id,e.session_order,v_week_start) as session_order,
           e.effective_from, e.effective_to, e.source,
           ls.snapshot->>'status' as student_status, (ls.snapshot->>'paused_at')::timestamptz as paused_at,
           lp.target_status as lifecycle_pending_status, lp.effective_date as lifecycle_effective_date,
           ct.teacher_member_id, coalesce(ct.teacher_name, '') as teacher_name
    from public.olli_schedule_enrollments e
    join public.students s on s.id = e.student_id and s.academy_id = e.academy_id
    cross join lateral (select private.olli_student_lifecycle_at_date(s.academy_id,s.id,v_week_start+(e.weekday::integer-1),s.status,s.paused_at,s.withdrawn_at,s.status_changed_at) as snapshot) ls
    left join private.olli_student_lifecycle_requests lp on lp.academy_id=s.academy_id and lp.student_id=s.id and lp.state='pending' and lp.expected_status=s.status and lp.expected_changed_at is not distinct from s.status_changed_at
    left join public.olli_schedule_class_teachers ct
      on ct.academy_id = e.academy_id
     and ct.division = s.division
     and ct.weekday = e.weekday
     and ct.time_slot = e.time_slot
     and ct.class_group = coalesce(nullif(upper(trim(e.class_group)), ''), 'A')
    where e.academy_id = p_academy_id and e.status = 'active'
      and e.effective_from <= v_week_end
      and (e.effective_to is null or e.effective_to >= v_week_start)
      and ls.snapshot->>'status' in ('active', 'paused')
      and coalesce(s.is_deleted, false) = false
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.target_weekday, x.target_time_slot, x.requested_at), '[]'::jsonb)
  into v_waitlist
  from (
    select w.id, w.student_id,
           coalesce(s.name, w.guest_name) as student_name,
           coalesce(s.division, w.guest_division) as division,
           (w.student_id is null) as is_guest,
           w.target_weekday, w.target_time_slot, w.target_class_group, w.request_type,
           w.source_enrollment_id, w.desired_effective_date, w.status, w.requested_at
    from public.olli_schedule_waitlist w
    left join public.students s on s.id = w.student_id
    where w.academy_id = p_academy_id and w.status in ('waiting','offered')
      and (w.requested_at at time zone 'Asia/Seoul')::date <= v_week_end
      and (
        w.student_id is null
        or (s.status = 'active' and coalesce(s.is_deleted, false) = false)
      )
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.session_date, x.time_slot, x.student_name), '[]'::jsonb)
  into v_one_time
  from (
    select o.id, o.student_id,
           coalesce(s.name, o.guest_name) as student_name,
           coalesce(s.division, o.guest_division) as division,
           (o.student_id is null) as is_guest,
           o.session_date, o.time_slot, o.class_group, o.session_type, o.status, o.note,
           ct.teacher_member_id, coalesce(ct.teacher_name, '') as teacher_name
    from public.olli_schedule_one_time_sessions o
    left join public.students s on s.id = o.student_id
    left join public.olli_schedule_class_teachers ct
      on ct.academy_id = o.academy_id
     and ct.division = coalesce(s.division, o.guest_division)
     and ct.weekday = extract(isodow from o.session_date)::integer
     and ct.time_slot = o.time_slot
     and ct.class_group = coalesce(nullif(upper(trim(o.class_group)), ''), 'A')
    where o.academy_id = p_academy_id
      and o.session_date between v_week_start and v_week_end
      and o.status <> 'cancelled'
      and (
        o.student_id is null
        or (s.status = 'active' and coalesce(s.is_deleted, false) = false)
      )
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.effective_date, x.student_name), '[]'::jsonb)
  into v_changes
  from (
    select c.id, c.student_id, s.name as student_name, s.division,
           c.change_type, c.source_enrollment_id, c.target_enrollment_id,
           c.target_class_group, c.effective_date, c.status, c.waitlist_id
    from public.olli_schedule_changes c
    join public.students s on s.id = c.student_id
    where c.academy_id = p_academy_id and c.status in ('scheduled','applied')
      and c.effective_date >= v_week_start - 35
      and c.effective_date <= v_week_end + 365
      and s.status = 'active'
      and coalesce(s.is_deleted, false) = false
  ) x;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.session_date, a.time_slot, a.student_id), '[]'::jsonb)
  into v_attendance
  from (
    select atn.id, atn.student_id, atn.session_date, atn.time_slot, atn.class_group, atn.session_kind, atn.marked_at
    from public.olli_schedule_attendance atn
    join public.students s on s.id = atn.student_id
    where atn.academy_id = p_academy_id
      and atn.session_date between v_week_start and v_week_end
      and private.olli_student_lifecycle_at_date(s.academy_id,s.id,atn.session_date,s.status,s.paused_at,s.withdrawn_at,s.status_changed_at)->>'status' = 'active'
      and coalesce(s.is_deleted, false) = false
  ) a;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.weekday, x.class_time, x.pickup_time, x.student_name), '[]'::jsonb)
  into v_pickups
  from (
    select p.id, p.student_id, s.name as student_name, p.weekday, p.class_time,
           p.pickup_label, p.pickup_time, p.effective_from, p.effective_to
    from public.olli_schedule_pickups p
    join public.students s on s.id = p.student_id
    where p.academy_id = p_academy_id and p.status = 'active'
      and p.effective_from <= v_week_end
      and (p.effective_to is null or p.effective_to >= v_week_start)
      and s.status = 'active'
      and coalesce(s.is_deleted, false) = false
  ) x;

  select coalesce(
    jsonb_agg(jsonb_build_object('weekday', s.weekday, 'time_slot', s.time_slot) order by s.weekday, s.time_slot),
    '[]'::jsonb
  )
  into v_class_splits
  from public.olli_schedule_class_splits s
  where s.academy_id = p_academy_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'division', m.division,
        'session_date', m.session_date,
        'time_slot', m.time_slot,
        'note', m.note,
        'updated_at', m.updated_at
      )
      order by m.session_date, m.time_slot, m.division
    ),
    '[]'::jsonb
  )
  into v_cell_memos
  from public.olli_schedule_cell_memos m
  where m.academy_id = p_academy_id
    and m.session_date between v_week_start and v_week_end;

  return jsonb_build_object(
    'ok', true,
    'week_start', v_week_start,
    'week_end', v_week_end,
    'elementary_capacity', coalesce((select st.elementary_capacity from public.olli_schedule_settings st where st.academy_id = p_academy_id), 5),
    'kinder_capacity', 5,
    'waitlist_capacity', coalesce((select st.waitlist_capacity from public.olli_schedule_settings st where st.academy_id = p_academy_id), 1),
    'enrollments', v_enrollments,
    'waitlist', v_waitlist,
    'one_time_sessions', v_one_time,
    'changes', v_changes,
    'attendance', v_attendance,
    'pickups', v_pickups,
    'class_splits', v_class_splits,
    'cell_memos', v_cell_memos
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_student_enrollments(p_session_token text, p_academy_id uuid, p_student_id uuid, p_reference_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_date date := coalesce(p_reference_date, current_date);
  v_division text;
  v_rows jsonb;
  v_pickups jsonb;
  v_week_start date := v_date - (extract(isodow from v_date)::integer - 1);
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '학생 시간표를 확인할 권한이 없습니다.');
  end if;

  select s.division
    into v_division
  from public.students s
  where s.id = p_student_id
    and s.academy_id = p_academy_id
    and coalesce(s.is_deleted, false) = false;

  if v_division is null then
    return jsonb_build_object('ok', false, 'message', '학생을 찾을 수 없습니다.');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', e.id,
        'weekday', e.weekday,
        'time_slot', e.time_slot,
        'class_group', coalesce(e.class_group, 'A'),
        'session_order', so.session_order,
        'effective_from', e.effective_from,
        'effective_to', e.effective_to,
        'teacher_member_id', ct.teacher_member_id,
        'teacher_name', coalesce(ct.teacher_name, '')
      )
      order by coalesce(so.session_order, 99), e.weekday, e.time_slot, e.class_group
    ),
    '[]'::jsonb
  )
  into v_rows
  from public.olli_schedule_enrollments e
  cross join lateral (
    select private.olli_schedule_session_order_at(e.academy_id,e.student_id,e.id,e.session_order,v_date) as session_order
  ) so
  left join public.olli_schedule_class_teachers ct
    on ct.academy_id = e.academy_id
   and ct.division = v_division
   and ct.weekday = e.weekday
   and ct.time_slot = e.time_slot
   and ct.class_group = coalesce(nullif(upper(trim(e.class_group)), ''), 'A')
  where e.academy_id = p_academy_id
    and e.student_id = p_student_id
    and e.status = 'active'
    and e.effective_from <= v_date
    and (e.effective_to is null or e.effective_to >= v_date);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'weekday', p.weekday,
        'class_time', p.class_time,
        'pickup_label', p.pickup_label,
        'pickup_time', to_char(p.pickup_time, 'HH24:MI'),
        'is_dropoff', p.is_dropoff,
        'dropoff_label', p.dropoff_label,
        'dropoff_time', to_char(p.dropoff_time, 'HH24:MI'),
        'pickup_scope', p.pickup_scope,
        'effective_from', p.effective_from,
        'effective_to', p.effective_to
      )
      order by p.weekday, p.class_time, p.pickup_time, p.id
    ),
    '[]'::jsonb
  )
  into v_pickups
  from public.olli_schedule_pickups p
  where p.academy_id = p_academy_id
    and p.student_id = p_student_id
    and p.status = 'active'
    -- Match the weekday actually shown in the current-week timetable.
    and p.weekday between 1 and 6
    and p.effective_from <= v_week_start + (p.weekday - 1)
    and (p.effective_to is null or p.effective_to >= v_week_start + (p.weekday - 1))
    -- The student's one-day pickup overrides their recurring pickup for that same slot.
    and not (coalesce(p.pickup_scope, 'weekly')='weekly' and exists (
      select 1 from public.olli_schedule_pickups d
      where d.academy_id=p.academy_id and d.student_id=p.student_id
        and d.weekday=p.weekday and d.class_time=p.class_time
        and d.pickup_scope='daily' and d.status='active'
        and d.effective_from<=v_week_start+(p.weekday-1)
        and (d.effective_to is null or d.effective_to>=v_week_start+(p.weekday-1))
    ));

  return jsonb_build_object(
    'ok', true,
    'division', v_division,
    'reference_date', v_date,
    'enrollments', v_rows,
    'pickups', v_pickups
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_sync_feedback_teacher_for_student(
  p_academy_id uuid, p_student_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $sync$
DECLARE
  v_teacher text;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
BEGIN
  WITH lessons AS (
    SELECT private.olli_schedule_session_order_at(e.academy_id,e.student_id,e.id,e.session_order,v_today) as session_order,
           nullif(btrim(ct.teacher_name),'') teacher_name
    FROM public.olli_schedule_enrollments e
    JOIN public.students s ON s.id=e.student_id AND s.academy_id=e.academy_id
    LEFT JOIN public.olli_schedule_class_teachers ct
      ON ct.academy_id=e.academy_id AND ct.division=s.division
      AND ct.weekday=e.weekday AND ct.time_slot=e.time_slot
      AND ct.class_group=coalesce(nullif(upper(trim(e.class_group)),''),'A')
    WHERE e.academy_id=p_academy_id AND e.student_id=p_student_id
      AND e.status='active' AND e.effective_from<=v_today
      AND (e.effective_to is null OR e.effective_to>=v_today)
      AND s.status='active' AND coalesce(s.is_deleted,false)=false
  )
  SELECT CASE
    WHEN count(*) FILTER (WHERE session_order=1)=1 THEN max(teacher_name) FILTER (WHERE session_order=1)
    WHEN count(*)=1 THEN max(teacher_name)
    ELSE NULL END INTO v_teacher FROM lessons;
  IF v_teacher IS NULL THEN RETURN; END IF;
  UPDATE public.students s SET feedback_teacher=v_teacher
    WHERE s.id=p_student_id AND s.academy_id=p_academy_id
      AND s.status='active' AND coalesce(s.is_deleted,false)=false
      AND s.feedback_teacher IS DISTINCT FROM v_teacher;
END;
$sync$;

create or replace function public.olli_schedule_set_session_order(
  p_session_token text,
  p_academy_id uuid,
  p_student_id uuid,
  p_enrollment_id uuid,
  p_session_order integer,
  p_effective_date date default null::date
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_week_start date := date_trunc('week', coalesce(p_effective_date, v_today)::timestamp)::date;
  v_week_end date := v_week_start + 5;
  v_enrollment_ids uuid[];
  v_edited_at timestamptz;
  v_orders jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '수업 회차를 변경할 권한이 없습니다.');
  end if;
  if p_session_order is null or p_session_order not in (1, 2) then
    return jsonb_build_object('ok', false, 'message', '수업 회차를 1회차 또는 2회차로 선택해 주세요.');
  end if;
  if p_student_id is null or p_enrollment_id is null then
    return jsonb_build_object('ok', false, 'message', '변경할 수업 정보를 확인해 주세요.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':session-order:' || p_student_id::text, 0
  ));

  -- Use the same end-of-week roster as the timetable settings. Classes
  -- starting midweek and permanent moves are eligible in their first week.
  select array_agg(eligible.id) into v_enrollment_ids
  from (
    select e.id
    from public.olli_schedule_enrollments e
    where e.academy_id = p_academy_id and e.student_id = p_student_id
      and e.status = 'active' and e.effective_from <= v_week_end
      and (e.effective_to is null or e.effective_to >= v_week_end)
    order by e.id
    for update
  ) eligible;

  if coalesce(cardinality(v_enrollment_ids), 0) <> 2 then
    return jsonb_build_object('ok', false, 'message', '해당 주의 정규수업이 2개인 학생만 회차를 변경할 수 있습니다.');
  end if;
  if not (p_enrollment_id = any(v_enrollment_ids)) then
    return jsonb_build_object('ok', false, 'message', '선택한 정규수업을 찾을 수 없습니다.');
  end if;

  v_edited_at := clock_timestamp();
  update public.olli_schedule_enrollments e
  set session_order_by_week = coalesce(e.session_order_by_week, '{}'::jsonb)
      || jsonb_build_object(to_char(v_week_start,'YYYY-MM-DD'), jsonb_build_object(
        'order', case when e.id = p_enrollment_id then p_session_order else 3 - p_session_order end,
        'edited_at', v_edited_at
      )),
      updated_at = now()
  where e.academy_id = p_academy_id and e.student_id = p_student_id
    and e.id = any(v_enrollment_ids);

  if v_week_start <= v_today then
    perform public.olli_sync_feedback_teacher_for_student(p_academy_id, p_student_id);
  end if;

  select jsonb_agg(jsonb_build_object('id', e.id, 'session_order', o.session_order)
                   order by o.session_order, e.weekday, e.time_slot, e.class_group)
  into v_orders
  from public.olli_schedule_enrollments e
  cross join lateral (
    select private.olli_schedule_session_order_at(e.academy_id,e.student_id,e.id,e.session_order,v_week_start)
      as session_order
  ) o
  where e.academy_id = p_academy_id and e.student_id = p_student_id
    and e.id = any(v_enrollment_ids);

  return jsonb_build_object('ok', true, 'session_orders', v_orders, 'effective_date', v_week_start);
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_restore_history(p_session_token text, p_academy_id uuid, p_transaction_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_role text;
  v_item public.olli_schedule_audit_log%rowtype;
  v_current jsonb;
  v_restore_txid bigint;
  v_student_id uuid;
  v_found boolean := false;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  select m.role into v_role
  from public.academy_members m
  where m.academy_id = p_academy_id
    and m.account_id = v_account_id
    and m.status = 'active'
    and m.role in ('owner','manager')
  order by case m.role when 'owner' then 1 else 2 end
  limit 1;

  if v_role is null then
    return jsonb_build_object('ok', false, 'message', '시간표 복구는 원장 또는 관리자만 할 수 있습니다.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_academy_id::text || ':schedule-restore', 0));

  if not exists (
    select 1 from public.olli_schedule_audit_log a
    where a.academy_id = p_academy_id
      and a.transaction_id = p_transaction_id
      and a.created_at >= now() - interval '30 days'
  ) then
    return jsonb_build_object('ok', false, 'message', '복구할 변경 이력을 찾지 못했습니다.');
  end if;
  if exists (
    select 1 from public.olli_schedule_audit_log a
    where a.academy_id = p_academy_id
      and a.transaction_id = p_transaction_id
      and (a.restore_of_transaction_id is not null or a.restored_at is not null)
  ) then
    return jsonb_build_object('ok', false, 'message', '이미 복구했거나 복구 작업으로 생성된 이력입니다.');
  end if;

  -- Refuse a stale restore. A later edit to any affected row must be reviewed first.
  for v_item in
    select * from public.olli_schedule_audit_log a
    where a.academy_id = p_academy_id
      and a.transaction_id = p_transaction_id
    order by a.id
    for update
  loop
    v_found := true;
    v_current := null;
    if v_item.table_name = 'olli_schedule_enrollments' then
      select to_jsonb(e) into v_current from public.olli_schedule_enrollments e where e.id = v_item.row_id;
    elsif v_item.table_name = 'olli_schedule_waitlist' then
      select to_jsonb(w) into v_current from public.olli_schedule_waitlist w where w.id = v_item.row_id;
    elsif v_item.table_name = 'olli_schedule_changes' then
      select to_jsonb(c) into v_current from public.olli_schedule_changes c where c.id = v_item.row_id;
    else
      select to_jsonb(o) into v_current from public.olli_schedule_one_time_sessions o where o.id = v_item.row_id;
    end if;

    if v_item.operation in ('INSERT','UPDATE') then
      -- Older enrollment audit entries predate the nullable weekly history column.
      if v_item.table_name = 'olli_schedule_enrollments' and v_current->'session_order_by_week' = 'null'::jsonb
         and not (v_item.new_data ? 'session_order_by_week') then
        v_current := v_current - 'session_order_by_week';
      end if;
      if v_current is null or (v_current - 'updated_at') <> (v_item.new_data - 'updated_at') then
        return jsonb_build_object(
          'ok', false,
          'conflict', true,
          'message', '이 변경 이후 같은 시간표가 다시 수정되었습니다. 최근 변경부터 확인해 주세요.'
        );
      end if;
    elsif v_item.operation = 'DELETE' and v_current is not null then
      return jsonb_build_object(
        'ok', false,
        'conflict', true,
        'message', '이 변경 이후 같은 시간표가 다시 생성되었습니다. 최근 변경부터 확인해 주세요.'
      );
    end if;
  end loop;

  if not v_found then
    return jsonb_build_object('ok', false, 'message', '복구할 변경 내용이 없습니다.');
  end if;

  v_restore_txid := txid_current();
  perform set_config('olli.actor_account_id', v_account_id::text, true);
  perform set_config('olli.schedule_action', 'restore', true);
  perform set_config('olli.restore_of_transaction_id', p_transaction_id::text, true);

  -- Reverse child rows before parent rows by replaying the audit in reverse order.
  for v_item in
    select * from public.olli_schedule_audit_log a
    where a.academy_id = p_academy_id
      and a.transaction_id = p_transaction_id
    order by a.id desc
  loop
    v_student_id := coalesce(v_student_id, v_item.student_id);
    if v_item.operation = 'INSERT' then
      if v_item.table_name = 'olli_schedule_changes' then
        delete from public.olli_schedule_changes where id = v_item.row_id;
      elsif v_item.table_name = 'olli_schedule_waitlist' then
        delete from public.olli_schedule_waitlist where id = v_item.row_id;
      elsif v_item.table_name = 'olli_schedule_one_time_sessions' then
        delete from public.olli_schedule_one_time_sessions where id = v_item.row_id;
      else
        delete from public.olli_schedule_enrollments where id = v_item.row_id;
      end if;
    elsif v_item.operation = 'UPDATE' then
      if v_item.table_name = 'olli_schedule_enrollments' then
        update public.olli_schedule_enrollments set
          academy_id = (v_item.old_data->>'academy_id')::uuid,
          student_id = (v_item.old_data->>'student_id')::uuid,
          weekday = (v_item.old_data->>'weekday')::smallint,
          time_slot = (v_item.old_data->>'time_slot')::smallint,
          class_group = coalesce(nullif(v_item.old_data->>'class_group', ''), 'A'),
          session_order = nullif(v_item.old_data->>'session_order', '')::smallint,
          session_order_by_week = nullif(v_item.old_data->'session_order_by_week', 'null'::jsonb),
          effective_from = (v_item.old_data->>'effective_from')::date,
          effective_to = nullif(v_item.old_data->>'effective_to', '')::date,
          status = v_item.old_data->>'status',
          source = v_item.old_data->>'source',
          created_at = (v_item.old_data->>'created_at')::timestamptz,
          updated_at = now()
        where id = v_item.row_id;
      elsif v_item.table_name = 'olli_schedule_waitlist' then
        update public.olli_schedule_waitlist set
          academy_id = (v_item.old_data->>'academy_id')::uuid,
          student_id = (v_item.old_data->>'student_id')::uuid,
          target_weekday = (v_item.old_data->>'target_weekday')::smallint,
          target_time_slot = (v_item.old_data->>'target_time_slot')::smallint,
          target_class_group = coalesce(nullif(v_item.old_data->>'target_class_group', ''), 'A'),
          request_type = v_item.old_data->>'request_type',
          source_enrollment_id = nullif(v_item.old_data->>'source_enrollment_id', '')::uuid,
          desired_effective_date = nullif(v_item.old_data->>'desired_effective_date', '')::date,
          status = v_item.old_data->>'status',
          requested_at = (v_item.old_data->>'requested_at')::timestamptz,
          resolved_at = nullif(v_item.old_data->>'resolved_at', '')::timestamptz,
          guest_name = nullif(v_item.old_data->>'guest_name', ''),
          guest_division = nullif(v_item.old_data->>'guest_division', ''),
          updated_at = now()
        where id = v_item.row_id;
      elsif v_item.table_name = 'olli_schedule_changes' then
        update public.olli_schedule_changes set
          academy_id = (v_item.old_data->>'academy_id')::uuid,
          student_id = (v_item.old_data->>'student_id')::uuid,
          change_type = v_item.old_data->>'change_type',
          source_enrollment_id = nullif(v_item.old_data->>'source_enrollment_id', '')::uuid,
          target_enrollment_id = nullif(v_item.old_data->>'target_enrollment_id', '')::uuid,
          target_class_group = nullif(v_item.old_data->>'target_class_group', ''),
          effective_date = (v_item.old_data->>'effective_date')::date,
          status = v_item.old_data->>'status',
          waitlist_id = nullif(v_item.old_data->>'waitlist_id', '')::uuid,
          created_at = (v_item.old_data->>'created_at')::timestamptz,
          updated_at = now(),
          cancelled_at = nullif(v_item.old_data->>'cancelled_at', '')::timestamptz
        where id = v_item.row_id;
      else
        update public.olli_schedule_one_time_sessions set
          academy_id = (v_item.old_data->>'academy_id')::uuid,
          student_id = (v_item.old_data->>'student_id')::uuid,
          session_date = (v_item.old_data->>'session_date')::date,
          time_slot = (v_item.old_data->>'time_slot')::smallint,
          class_group = coalesce(nullif(v_item.old_data->>'class_group', ''), 'A'),
          session_type = v_item.old_data->>'session_type',
          status = v_item.old_data->>'status',
          note = coalesce(v_item.old_data->>'note', ''),
          guest_name = nullif(v_item.old_data->>'guest_name', ''),
          guest_division = nullif(v_item.old_data->>'guest_division', ''),
          created_at = (v_item.old_data->>'created_at')::timestamptz,
          updated_at = now()
        where id = v_item.row_id;
      end if;
    else
      if v_item.table_name = 'olli_schedule_changes' then
        insert into public.olli_schedule_changes
          select * from jsonb_populate_record(null::public.olli_schedule_changes, v_item.old_data);
      elsif v_item.table_name = 'olli_schedule_waitlist' then
        insert into public.olli_schedule_waitlist
          select * from jsonb_populate_record(null::public.olli_schedule_waitlist, v_item.old_data);
      elsif v_item.table_name = 'olli_schedule_one_time_sessions' then
        insert into public.olli_schedule_one_time_sessions
          select * from jsonb_populate_record(null::public.olli_schedule_one_time_sessions, v_item.old_data);
      else
        insert into public.olli_schedule_enrollments
          select * from jsonb_populate_record(null::public.olli_schedule_enrollments, v_item.old_data);
      end if;
    end if;
  end loop;

  for v_student_id in
    select distinct a.student_id
    from public.olli_schedule_audit_log a
    where a.academy_id = p_academy_id
      and a.transaction_id = p_transaction_id
      and a.student_id is not null
  loop
    perform private.olli_schedule_sync_student(v_student_id, current_date);
    perform public.olli_sync_feedback_teacher_for_student(p_academy_id, v_student_id);
  end loop;

  update public.olli_schedule_audit_log
  set restored_at = now(),
      restored_by_account_id = v_account_id,
      restore_transaction_id = v_restore_txid
  where academy_id = p_academy_id
    and transaction_id = p_transaction_id;

  return jsonb_build_object(
    'ok', true,
    'result', 'restored',
    'restored_transaction_id', p_transaction_id::text,
    'restore_transaction_id', v_restore_txid::text
  );
end;
$function$;

-- The feedback teacher is persisted separately. Reconcile a scheduled
-- change when its week starts even if nobody has opened the timetable.
create function private.olli_schedule_sync_due_session_order_teachers() returns void
language plpgsql security definer set search_path to ''
as $function$
declare
  v_week text := to_char(date_trunc('week', now() at time zone 'Asia/Seoul'), 'YYYY-MM-DD');
  v_student record;
begin
  for v_student in
    select distinct e.academy_id,e.student_id
    from public.olli_schedule_enrollments e
    where e.session_order_by_week ? v_week
  loop
    perform public.olli_sync_feedback_teacher_for_student(v_student.academy_id, v_student.student_id);
  end loop;
end;
$function$;

revoke all on function private.olli_schedule_sync_due_session_order_teachers()
  from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('olli-session-order-feedback-teachers', '0 * * * *',
      'select private.olli_schedule_sync_due_session_order_teachers()');
  end if;
end;
$cron$;
