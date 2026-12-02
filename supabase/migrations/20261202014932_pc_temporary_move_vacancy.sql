-- An active temporary session frees only its exact original dated enrollment.
-- Use the persisted v1/v2 marker; ordinary absences remain unchanged for trials.
create or replace function private.olli_schedule_has_temporary_move(
  p_academy_id uuid, p_student_id uuid, p_enrollment_id uuid, p_source_date date
) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from public.olli_schedule_one_time_sessions o
    where o.academy_id=p_academy_id and o.student_id=p_student_id
      and o.session_type='makeup' and o.status<>'cancelled'
      and o.note in (
        '일시변경 [olli:temporary-move-v1:' || p_enrollment_id::text || ':' || p_source_date::text || ']',
        '일시변경 [olli:temporary-move-v2:' || p_enrollment_id::text || ':' || p_source_date::text || ':blank]',
        '일시변경 [olli:temporary-move-v2:' || p_enrollment_id::text || ':' || p_source_date::text || ':keep]'
      )
  );
$$;
revoke all on function private.olli_schedule_has_temporary_move(uuid,uuid,uuid,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.olli_schedule_add_guest_entry(p_session_token text, p_academy_id uuid, p_guest_name text, p_division text, p_entry_type text, p_session_date date, p_time_slot integer, p_class_group text DEFAULT 'A'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_name text := left(btrim(coalesce(p_guest_name, '')), 60);
  v_division text := lower(btrim(coalesce(p_division, '')));
  v_entry_type text := lower(btrim(coalesce(p_entry_type, '')));
  v_class_group text := upper(coalesce(nullif(btrim(p_class_group), ''), 'A'));
  v_weekday integer;
  v_capacity integer;
  v_occupancy integer;
  v_group_enabled boolean;
  v_id uuid;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null or not exists (
    select 1 from public.academy_members m
    where m.academy_id = p_academy_id
      and m.account_id = v_account_id
      and m.status = 'active'
      and m.role in ('owner','manager','teacher')
  ) then
    return jsonb_build_object('ok', false, 'message', '시간표를 변경할 권한이 없습니다.');
  end if;

  if v_name = '' then
    return jsonb_build_object('ok', false, 'message', '학생 이름을 입력해 주세요.');
  end if;
  if v_division not in ('elementary','kinder') then
    return jsonb_build_object('ok', false, 'message', '초등부 또는 유치부를 확인해 주세요.');
  end if;
  if v_entry_type not in ('wait','trial') then
    return jsonb_build_object('ok', false, 'message', '등록 유형을 확인해 주세요.');
  end if;
  if p_session_date is null or p_session_date < current_date then
    return jsonb_build_object('ok', false, 'message', '등록 날짜를 확인해 주세요.');
  end if;

  v_weekday := extract(isodow from p_session_date)::integer;
  if v_weekday not between 1 and 6 then
    return jsonb_build_object('ok', false, 'message', '일요일에는 등록할 수 없습니다.');
  end if;
  if private.olli_schedule_is_closed_day(p_academy_id, p_session_date) then
    return jsonb_build_object('ok', false, 'message', '공휴일에는 등록할 수 없습니다. 정상수업으로 전환한 뒤 다시 시도해 주세요.');
  end if;

  if not private.olli_schedule_slot_is_valid(p_academy_id, v_division, v_weekday, p_time_slot) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜의 수업 시간을 확인해 주세요.');
  end if;

  v_group_enabled := private.olli_schedule_group_is_enabled(
    p_academy_id, v_division, v_weekday, p_time_slot, p_session_date
  );
  if not v_group_enabled then
    v_class_group := 'A';
  elsif v_class_group not in ('A','B') then
    return jsonb_build_object('ok', false, 'message', '수업 반을 A반 또는 B반으로 선택해 주세요.');
  end if;

  perform set_config('olli.actor_account_id', v_account_id::text, true);

  if v_entry_type = 'wait' then
    perform set_config('olli.schedule_action', 'guest_wait_add', true);
    perform pg_advisory_xact_lock(hashtextextended(
      p_academy_id::text || ':wait:' || v_division || ':' || v_weekday::text || ':' || p_time_slot::text || ':' || v_class_group,
      0
    ));

    if exists (
      select 1 from public.olli_schedule_waitlist w
      where w.academy_id = p_academy_id
        and w.target_division = v_division
        and w.target_weekday = v_weekday
        and w.target_time_slot = p_time_slot
        and (not v_group_enabled or upper(coalesce(nullif(btrim(w.target_class_group), ''), 'A')) = v_class_group)
        and w.status in ('waiting','offered')
    ) then
      return jsonb_build_object('ok', false, 'message', '이 시간에는 이미 대기 학생이 있습니다.', 'waitlist_full', true);
    end if;

    insert into public.olli_schedule_waitlist (
      academy_id, student_id, guest_name, guest_division, target_division,
      target_weekday, target_time_slot, target_class_group,
      request_type, source_enrollment_id, desired_effective_date
    ) values (
      p_academy_id, null, v_name, v_division, v_division,
      v_weekday, p_time_slot, v_class_group,
      'add', null, p_session_date
    ) returning id into v_id;

    return jsonb_build_object('ok', true, 'result', 'waitlisted', 'waitlist_id', v_id, 'guest', true);
  end if;

  perform set_config('olli.schedule_action', 'trial_add', true);
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':trial:' || v_division || ':' || p_session_date::text || ':' || p_time_slot::text || ':' || v_class_group,
    0
  ));

  if exists (
    select 1 from public.olli_schedule_one_time_sessions o
    where o.academy_id = p_academy_id
      and o.student_id is null
      and o.session_type = 'trial'
      and lower(btrim(o.guest_name)) = lower(v_name)
      and o.session_date = p_session_date
      and o.time_slot = p_time_slot
      and o.class_group = v_class_group
      and o.status <> 'cancelled'
  ) then
    return jsonb_build_object('ok', false, 'message', '같은 이름의 체험수업이 이미 등록되어 있습니다.');
  end if;

  -- Serialize against the existing makeup / one-time move capacity check.
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || p_session_date::text || ':' || p_time_slot::text || ':' || v_class_group, 0
  ));
  v_capacity := private.olli_schedule_capacity(p_academy_id, v_division);
  select
    (select count(*)
       from public.olli_schedule_enrollments e
       join public.students s on s.id = e.student_id
      where e.academy_id = p_academy_id
        and s.division = v_division
        and s.status = 'active'
        and coalesce(s.is_deleted, false) = false
        and e.weekday = v_weekday
        and e.time_slot = p_time_slot
        and (not v_group_enabled or upper(coalesce(nullif(btrim(e.class_group), ''), 'A')) = v_class_group)
        and e.status = 'active'
        and e.effective_from <= p_session_date
        and (e.effective_to is null or e.effective_to >= p_session_date)
        and not private.olli_schedule_has_temporary_move(p_academy_id,e.student_id,e.id,p_session_date))
    +
    (select count(*)
       from public.olli_schedule_one_time_sessions o
       left join public.students s on s.id = o.student_id
      where o.academy_id = p_academy_id
        and coalesce(s.division, o.guest_division) = v_division
        and (o.student_id is null or (s.status = 'active' and coalesce(s.is_deleted, false) = false))
        and o.session_date = p_session_date
        and o.time_slot = p_time_slot
        and (not v_group_enabled or upper(coalesce(nullif(btrim(o.class_group), ''), 'A')) = v_class_group)
        and o.status <> 'cancelled')
  into v_occupancy;

  if v_occupancy >= v_capacity then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true);
  end if;

  insert into public.olli_schedule_one_time_sessions (
    academy_id, student_id, guest_name, guest_division,
    session_date, time_slot, class_group, session_type, note
  ) values (
    p_academy_id, null, v_name, v_division,
    p_session_date, p_time_slot, v_class_group, 'trial', ''
  ) returning id into v_id;

  return jsonb_build_object('ok', true, 'result', 'scheduled', 'one_time_session_id', v_id, 'guest', true, 'session_type', 'trial');
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_update_one_time_session(p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_session_date date DEFAULT NULL::date, p_time_slot integer DEFAULT NULL::integer, p_class_group text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item public.olli_schedule_one_time_sessions%rowtype;
  v_division text;
  v_target_date date;
  v_target_time integer;
  v_target_group text;
  v_capacity integer;
  v_weekday integer;
  v_group_enabled boolean;
  v_occupancy integer;
  v_account_id uuid;
  v_type_label text;
  v_identity_key text;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '보강·체험 수업을 변경할 권한이 없습니다.');
  end if;

  if p_one_time_session_id is null then
    return jsonb_build_object('ok', false, 'message', '변경할 보강·체험 수업을 확인해 주세요.');
  end if;

  select o.* into v_item
  from public.olli_schedule_one_time_sessions o
  where o.id = p_one_time_session_id
    and o.academy_id = p_academy_id
  for update;

  if not found
     or v_item.session_type not in ('makeup', 'trial')
     or v_item.status = 'cancelled'
     or (v_item.session_type = 'makeup' and v_item.student_id is null)
     or (v_item.session_type = 'trial' and v_item.student_id is null and nullif(btrim(v_item.guest_name), '') is null) then
    return jsonb_build_object('ok', false, 'message', '변경할 보강·체험 수업을 찾을 수 없습니다.');
  end if;

  v_target_date := coalesce(p_session_date, v_item.session_date);
  v_target_time := coalesce(p_time_slot, v_item.time_slot);
  v_target_group := upper(coalesce(nullif(btrim(p_class_group), ''), nullif(btrim(v_item.class_group), ''), 'A'));
  v_type_label := case when v_item.session_type = 'trial' then '체험' else '보강' end;

  if v_target_date is null or v_target_date < current_date then
    return jsonb_build_object('ok', false, 'message', '변경할 날짜를 확인해 주세요.');
  end if;

  if private.olli_schedule_is_closed_day(p_academy_id, v_target_date) then
    return jsonb_build_object(
      'ok', false,
      'message', '공휴일에는 보강·체험 수업을 변경할 수 없습니다. 정상수업으로 전환한 뒤 다시 시도해 주세요.'
    );
  end if;

  if v_item.session_type = 'makeup' and (
    exists (
      select 1
      from public.olli_schedule_attendance a
      where a.academy_id = p_academy_id
        and a.student_id = v_item.student_id
        and a.session_date = v_item.session_date
        and a.time_slot = v_item.time_slot
        and upper(coalesce(nullif(btrim(a.class_group), ''), 'A')) = upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A'))
        and a.session_kind = 'makeup'
    )
    or exists (
      select 1
      from private.olli_schedule_attendance_session_overrides a
      where a.academy_id = p_academy_id
        and a.student_id = v_item.student_id
        and a.session_date = v_item.session_date
        and a.time_slot = v_item.time_slot
        and upper(coalesce(nullif(btrim(a.class_group), ''), 'A')) = upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A'))
        and a.session_kind = 'makeup'
    )
  ) then
    return jsonb_build_object('ok', false, 'message', '출결 정보가 있는 보강은 날짜·시간·반을 변경할 수 없습니다.');
  end if;

  v_weekday := extract(isodow from v_target_date)::integer;
  if v_weekday not between 1 and 6 then
    return jsonb_build_object('ok', false, 'message', '일요일에는 보강·체험 수업을 등록할 수 없습니다.');
  end if;

  if v_item.student_id is not null then
    select s.division into v_division
    from public.students s
    where s.id = v_item.student_id
      and s.academy_id = p_academy_id
      and s.status = 'active'
      and coalesce(s.is_deleted, false) = false;
  else
    v_division := nullif(btrim(v_item.guest_division), '');
  end if;

  if v_division is null then
    return jsonb_build_object('ok', false, 'message', '수업 구분 정보를 찾을 수 없습니다.');
  end if;

  if not private.olli_schedule_slot_is_valid(
    p_academy_id,
    v_division,
    v_weekday,
    v_target_time
  ) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 수업 시간을 확인해 주세요.');
  end if;

  v_group_enabled := private.olli_schedule_group_is_enabled(
    p_academy_id,
    v_division,
    v_weekday,
    v_target_time,
    v_target_date
  );
  if not v_group_enabled then
    v_target_group := 'A';
  elsif v_target_group not in ('A', 'B') then
    return jsonb_build_object('ok', false, 'message', '수업 반을 A반 또는 B반으로 선택해 주세요.');
  end if;

  if v_target_date = v_item.session_date
     and v_target_time = v_item.time_slot
     and v_target_group = upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A')) then
    return jsonb_build_object(
      'ok', true,
      'result', 'unchanged',
      'session_type', v_item.session_type,
      'one_time_session_id', v_item.id,
      'session_date', v_item.session_date,
      'time_slot', v_item.time_slot,
      'class_group', upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A')),
      'unchanged', true
    );
  end if;

  v_identity_key := case
    when v_item.student_id is not null then 'student:' || v_item.student_id::text
    else 'guest:' || lower(btrim(v_item.guest_name))
  end;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':one-time-update:' || v_item.id::text,
    0
  ));
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || v_item.session_type || ':' || v_identity_key || ':' ||
    v_target_date::text || ':' || v_target_time::text || ':' || v_target_group,
    0
  ));

  if v_item.student_id is not null then
    if exists (
      select 1
      from public.olli_schedule_one_time_sessions o
      where o.academy_id = p_academy_id
        and o.student_id = v_item.student_id
        and o.session_date = v_target_date
        and o.time_slot = v_target_time
        and o.status <> 'cancelled'
        and o.id <> v_item.id
    ) then
      return jsonb_build_object('ok', false, 'message', '같은 날짜와 시간에 이미 등록된 수업이 있습니다.');
    end if;
  else
    if exists (
      select 1
      from public.olli_schedule_one_time_sessions o
      where o.academy_id = p_academy_id
        and o.student_id is null
        and o.session_type = 'trial'
        and lower(btrim(o.guest_name)) = lower(btrim(v_item.guest_name))
        and o.session_date = v_target_date
        and o.time_slot = v_target_time
        and upper(coalesce(nullif(btrim(o.class_group), ''), 'A')) = v_target_group
        and o.status <> 'cancelled'
        and o.id <> v_item.id
    ) then
      return jsonb_build_object('ok', false, 'message', '같은 날짜와 시간에 이미 등록된 체험수업이 있습니다.');
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || v_target_date::text || ':' || v_target_time::text || ':' || v_target_group,
    0
  ));

  v_capacity := private.olli_schedule_capacity(p_academy_id, v_division);

  select
    (select count(*)
       from public.olli_schedule_enrollments e
       join public.students s on s.id = e.student_id
      where e.academy_id = p_academy_id
        and s.division = v_division
        and s.status = 'active'
        and coalesce(s.is_deleted, false) = false
        and e.weekday = v_weekday
        and e.time_slot = v_target_time
        and (not v_group_enabled or upper(coalesce(nullif(btrim(e.class_group), ''), 'A')) = v_target_group)
        and e.status = 'active'
        and e.effective_from <= v_target_date
        and (e.effective_to is null or e.effective_to >= v_target_date)
        and (
          (v_item.session_type = 'trial'
            and not private.olli_schedule_has_temporary_move(p_academy_id,e.student_id,e.id,v_target_date))
          or (v_item.session_type <> 'trial' and not exists (
            select 1
            from private.olli_schedule_attendance_session_overrides a
            where a.academy_id = p_academy_id
              and a.student_id = e.student_id
              and a.session_date = v_target_date
              and a.time_slot = v_target_time
              and (not v_group_enabled or upper(coalesce(nullif(btrim(a.class_group), ''), 'A')) = v_target_group)
              and a.session_kind = 'regular'
              and a.status = 'absent'
          ))
        ))
    +
    (select count(*)
       from public.olli_schedule_one_time_sessions o
       left join public.students s on s.id = o.student_id
      where o.academy_id = p_academy_id
        and coalesce(s.division, o.guest_division) = v_division
        and (o.student_id is null or (s.status = 'active' and coalesce(s.is_deleted, false) = false))
        and o.session_date = v_target_date
        and o.time_slot = v_target_time
        and (not v_group_enabled or upper(coalesce(nullif(btrim(o.class_group), ''), 'A')) = v_target_group)
        and o.status <> 'cancelled'
        and o.id <> v_item.id)
  into v_occupancy;

  if v_capacity is not null and v_occupancy >= v_capacity then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true);
  end if;

  v_account_id := public.olli_account_id_from_session(p_session_token);
  perform set_config('olli.actor_account_id', coalesce(v_account_id::text, ''), true);
  perform set_config('olli.schedule_effective_date', v_target_date::text, true);
  perform set_config(
    'olli.schedule_action',
    case when v_item.session_type = 'trial' then 'trial_session_change' else 'makeup_session_change' end,
    true
  );

  update public.olli_schedule_one_time_sessions
  set session_date = v_target_date,
      time_slot = v_target_time,
      class_group = v_target_group,
      updated_at = now()
  where id = v_item.id
    and academy_id = p_academy_id;

  return jsonb_build_object(
    'ok', true,
    'result', 'updated',
    'session_type', v_item.session_type,
    'one_time_session_id', v_item.id,
    'old_session_date', v_item.session_date,
    'old_time_slot', v_item.time_slot,
    'old_class_group', upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A')),
    'session_date', v_target_date,
    'time_slot', v_target_time,
    'class_group', v_target_group,
    'unchanged', false
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'message', '같은 날짜와 시간에 이미 등록된 수업이 있습니다.');
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_schedule_cancel_temporary_move_v1(p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_return_date date, p_return_time integer, p_return_group text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_move public.olli_schedule_one_time_sessions%rowtype;
  v_source public.olli_schedule_enrollments%rowtype;
  v_override private.olli_schedule_attendance_session_overrides%rowtype;
  v_parts text[];
  v_source_id uuid;
  v_source_date date;
  v_source_group text;
  v_target_group text;
  v_clear boolean := false;
  v_status jsonb;
  v_cancel jsonb;
  v_source_division text;
  v_source_split boolean;
  v_capacity_group text;
  v_occupancy integer;
  v_capacity integer;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','일시변경을 취소할 권한이 없습니다.');
  end if;
  select * into v_move from public.olli_schedule_one_time_sessions
    where id=p_one_time_session_id and academy_id=p_academy_id and session_type='makeup';
  if not found then
    return jsonb_build_object('ok',false,'message','일시변경 수업을 찾을 수 없습니다.');
  end if;
  v_parts := regexp_match(v_move.note,
    '^일시변경 \[olli:temporary-move-v([12]):([0-9a-fA-F-]{36}):([0-9]{4}-[0-9]{2}-[0-9]{2})(:(blank|keep))?\]$');
  if v_parts is null or (v_parts[1]='1' and v_parts[5] is not null)
     or (v_parts[1]='2' and v_parts[5] is null) then
    return jsonb_build_object('ok',false,'message','일시변경으로 등록된 수업만 취소할 수 있습니다.');
  end if;
  v_source_id := v_parts[2]::uuid;
  v_source_date := v_parts[3]::date;
  if p_return_date is distinct from v_source_date
     or v_source_date < current_date
     or v_move.session_date < current_date
     or date_trunc('week',v_source_date) <> date_trunc('week',v_move.session_date) then
    return jsonb_build_object('ok',false,'message','원래 수업의 오늘 이후 날짜로 이동해 주세요.');
  end if;
  -- Same lock ordering as the creator: source enrollment then attendance.
  select * into v_source from public.olli_schedule_enrollments
    where id=v_source_id and academy_id=p_academy_id and student_id=v_move.student_id
      and status='active' and weekday=extract(isodow from v_source_date)::integer
      and effective_from<=v_source_date and (effective_to is null or effective_to>=v_source_date)
    for update;
  if not found then
    return jsonb_build_object('ok',false,'message','원래 정규수업이 변경되었습니다. 새로고침해 주세요.');
  end if;
  v_source_group := upper(coalesce(nullif(btrim(v_source.class_group),''),'A'));
  if v_source.time_slot is distinct from p_return_time or v_source_group is distinct from p_return_group then
    return jsonb_build_object('ok',false,'message','원래 수업 시간과 반으로 이동해 주세요.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':attendance-session-v2:' || v_move.student_id::text || ':' ||
    v_source_date::text || ':regular:' || v_source.time_slot::text || ':' || v_source_group,0));
  v_target_group := upper(coalesce(nullif(btrim(v_move.class_group),''),'A'));
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':attendance-session-v2:' || v_move.student_id::text || ':' ||
    v_move.session_date::text || ':makeup:' || v_move.time_slot::text || ':' || v_target_group,0));
  -- Revalidate after the locks; never cancel a stale/moved card.
  perform 1 from public.olli_schedule_one_time_sessions o
    where o.id=v_move.id and o.academy_id=p_academy_id and o.student_id=v_move.student_id
      and o.note=v_move.note and o.session_date=v_move.session_date
      and o.time_slot=v_move.time_slot and o.class_group is not distinct from v_move.class_group
      and o.status=v_move.status for update;
  if not found then
    return jsonb_build_object('ok',false,'message','일시변경 일정이 변경되었습니다. 새로고침해 주세요.');
  end if;
  if v_move.status='cancelled' then
    return jsonb_build_object('ok',true,'result','cancelled','unchanged',true);
  end if;
  if v_move.status<>'scheduled'
     or exists(select 1 from public.olli_schedule_attendance a
        where a.academy_id=p_academy_id and a.student_id=v_move.student_id
          and a.session_date=v_move.session_date and a.time_slot=v_move.time_slot
          and coalesce(nullif(a.class_group,''),'A')=v_target_group and a.session_kind='makeup')
     or exists(select 1 from private.olli_schedule_attendance_session_overrides a
        where a.academy_id=p_academy_id and a.student_id=v_move.student_id
          and a.session_date=v_move.session_date and a.time_slot=v_move.time_slot
          and a.class_group=v_target_group and a.session_kind='makeup' and a.status='makeup') then
    return jsonb_build_object('ok',false,'message','이미 출석 처리된 일시변경은 자동 취소할 수 없습니다.');
  end if;
  select * into v_override from private.olli_schedule_attendance_session_overrides a
    where a.academy_id=p_academy_id and a.student_id=v_move.student_id
      and a.session_date=v_source_date and a.time_slot=v_source.time_slot
      and a.class_group=v_source_group and a.session_kind='regular'
    for update;
  if found then
    -- v1: clear only a provably new override written in the creation transaction.
    -- v2: explicit provenance also covers an existing blank override.
    v_clear := v_override.status='absent' and v_override.updated_at=v_move.created_at
      and ((v_parts[1]='1' and v_override.created_at=v_override.updated_at)
        or (v_parts[1]='2' and v_parts[5]='blank'));
  end if;
  if v_clear and exists(select 1 from public.olli_schedule_attendance a
       where a.academy_id=p_academy_id and a.student_id=v_move.student_id
         and a.session_date=v_source_date and a.time_slot=v_source.time_slot
         and coalesce(nullif(a.class_group,''),'A')=v_source_group and a.session_kind='regular') then
    v_clear := false;
  end if;
  -- Returning to the original class consumes the freed seat again. Reject
  -- before changing either record if a makeup/trial already filled the seat.
  if v_clear then
    select s.division into v_source_division from public.students s
      where s.id=v_source.student_id and s.academy_id=p_academy_id;
    v_source_split := private.olli_schedule_group_is_enabled(p_academy_id,v_source_division,
      v_source.weekday,v_source.time_slot,v_source_date);
    v_capacity_group := case when v_source_split then v_source_group else 'A' end;
    perform pg_advisory_xact_lock(hashtextextended(
      p_academy_id::text || ':' || v_source_date::text || ':' || v_source.time_slot::text || ':' || v_capacity_group,0));
    v_capacity := private.olli_schedule_capacity(p_academy_id,v_source_division);
    select
      (select count(*) from public.olli_schedule_enrollments e
        join public.students s on s.id=e.student_id
        where e.academy_id=p_academy_id and s.division=v_source_division
          and s.status='active' and not coalesce(s.is_deleted,false)
          and e.weekday=v_source.weekday and e.time_slot=v_source.time_slot
          and (not v_source_split or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=v_capacity_group)
          and e.status='active' and e.effective_from<=v_source_date
          and (e.effective_to is null or e.effective_to>=v_source_date)
          and e.id<>v_source.id
          and not exists (select 1 from private.olli_schedule_attendance_session_overrides a
            where a.academy_id=p_academy_id and a.student_id=e.student_id
              and a.session_date=v_source_date and a.time_slot=e.time_slot
              and upper(coalesce(nullif(btrim(a.class_group),''),'A'))=upper(coalesce(nullif(btrim(e.class_group),''),'A'))
              and a.session_kind='regular' and a.status='absent'))
      + (select count(*) from public.olli_schedule_one_time_sessions o
        left join public.students s on s.id=o.student_id
        where o.academy_id=p_academy_id and coalesce(s.division,o.guest_division)=v_source_division
          and (o.student_id is null or (s.status='active' and not coalesce(s.is_deleted,false)))
          and o.session_date=v_source_date and o.time_slot=v_source.time_slot
          and (not v_source_split or upper(coalesce(nullif(btrim(o.class_group),''),'A'))=v_capacity_group)
          and o.status<>'cancelled' and o.id<>v_move.id)
      into v_occupancy;
    if v_capacity is not null and v_occupancy>=v_capacity then
      return jsonb_build_object('ok',false,'full',true,'message','원래 수업의 빈자리가 보강 또는 체험으로 채워졌습니다. 해당 수업을 먼저 변경해 주세요.');
    end if;
  end if;
  v_cancel := public.olli_schedule_execute(p_session_token,p_academy_id,'cancel_one_time',
    jsonb_build_object('one_time_session_id',v_move.id));
  if not coalesce((v_cancel->>'ok')::boolean,false) then
    raise exception using message=coalesce(v_cancel->>'message','일시변경 취소에 실패했습니다.');
  end if;
  if v_clear then
    v_status := public.olli_schedule_set_attendance_session_status_v2(
      p_session_token,p_academy_id,v_move.student_id,v_source_date,'regular',
      v_source.time_slot,v_source_group,'blank');
    if not coalesce((v_status->>'ok')::boolean,false) then
      raise exception using message=coalesce(v_status->>'message','원래 수업 복원에 실패했습니다.');
    end if;
  end if;
  return jsonb_build_object('ok',true,'result','cancelled','source_date',v_source_date,
    'target_date',v_move.session_date,'absence_cleared',v_clear,
    'absence_preserved',not v_clear and coalesce(v_override.status='absent',false));
end;
$function$;
