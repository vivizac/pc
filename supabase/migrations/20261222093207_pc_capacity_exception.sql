-- Capacity exceptions: preserve existing public signatures and all original
-- registration logic, moving the single implementation of each into private.
-- Existing callers always pass null approval counts and cannot bypass capacity.
create function private.olli_schedule_capacity_override_role(p_session_token text,p_academy_id uuid)
returns boolean language sql stable security invoker set search_path=''
as $$
 select exists(select 1 from public.academy_members m
 where m.academy_id=p_academy_id
 and m.account_id=public.olli_account_id_from_session(p_session_token)
 and m.status='active' and m.role in ('owner','manager'));
$$;
revoke all on function private.olli_schedule_capacity_override_role(text,uuid) from public,anon,authenticated,service_role;

CREATE FUNCTION private.olli_schedule_change_capacity_impl(p_session_token text, p_academy_id uuid, p_student_id uuid, p_source_enrollment_id uuid, p_target_weekday integer, p_target_time_slot integer, p_effective_date date, p_change_type text, p_allow_wait boolean, p_target_class_group text, p_expected_capacity integer, p_expected_occupancy integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  v_effective date := coalesce(p_effective_date, current_date);
  v_target_session_date date;
  v_division text;
  v_class_group text := upper(coalesce(nullif(btrim(p_target_class_group), ''), 'A'));
  v_capacity integer;
  v_occupancy integer;
  v_target_id uuid;
  v_change_id uuid;
  v_wait_id uuid;
  v_source public.olli_schedule_enrollments%rowtype;
  v_source_last_date date;
  v_target_order smallint;
  v_existing_count integer;
  v_existing_id uuid;
  v_existing_order smallint;
  v_return_week date := date_trunc('week',current_date)::date;
  v_return_cursor uuid;
  v_return_change public.olli_schedule_changes%rowtype;
  v_return_original public.olli_schedule_enrollments%rowtype;
  v_return_changes uuid[] := array[]::uuid[];
  v_return_targets uuid[] := array[]::uuid[];
  v_return_found boolean := false;
  v_return_count integer;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '시간표를 변경할 권한이 없습니다.');
  end if;
  if p_target_weekday not between 1 and 6 or p_change_type not in ('move','add') or v_effective < current_date then
    return jsonb_build_object('ok', false, 'message', '수업 변경 값을 확인해 주세요.');
  end if;
  -- Only same-week recurring moves apply now; adds/future-week moves are unchanged.
  if p_change_type = 'move'
     and v_effective < (date_trunc('week', current_date)::date + 7) then
    v_effective := current_date;
  end if;
  -- Check one-time capacity on the destination weekday, never on an unrelated day.
  v_target_session_date := private.olli_schedule_first_occurrence_on_or_after(
    v_effective, p_target_weekday
  );

  select s.division into v_division
  from public.students s
  where s.id = p_student_id and s.academy_id = p_academy_id and s.status = 'active'
    and coalesce(s.is_deleted, false) = false;
  if v_division is null then
    return jsonb_build_object('ok', false, 'message', '학생을 찾을 수 없습니다.');
  end if;
  if not private.olli_schedule_slot_is_valid(p_academy_id, v_division, p_target_weekday, p_target_time_slot) then
    return jsonb_build_object('ok', false, 'message', '선택한 요일의 수업 시간을 확인해 주세요.');
  end if;
  if not private.olli_schedule_group_is_enabled(p_academy_id, v_division, p_target_weekday, p_target_time_slot, private.olli_schedule_first_occurrence_on_or_after(v_effective, p_target_weekday)) then
    v_class_group := 'A';
  elsif v_class_group not in ('A','B') then
    return jsonb_build_object('ok', false, 'message', '수업 반을 A반 또는 B반으로 선택해 주세요.');
  end if;

  if p_change_type = 'move' then
    select * into v_source
    from public.olli_schedule_enrollments e
    where e.id = p_source_enrollment_id
      and e.academy_id = p_academy_id
      and e.student_id = p_student_id
      and e.status = 'active';
    if not found then
      return jsonb_build_object('ok', false, 'message', '이동할 기존 수업을 선택해 주세요.');
    end if;
    if v_source.weekday = p_target_weekday
       and v_source.time_slot = p_target_time_slot
       and coalesce(v_source.class_group,'A') = v_class_group then
      return jsonb_build_object('ok', true, 'result', 'unchanged', 'message', '현재 수업과 같은 시간입니다.');
    end if;
    v_target_order := v_source.session_order;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || p_target_weekday::text || ':' || p_target_time_slot::text || ':' || v_class_group,
    0
  ));

  if exists (
    select 1 from public.olli_schedule_enrollments e
    where e.academy_id = p_academy_id
      and e.student_id = p_student_id
      and e.weekday = p_target_weekday
      and e.time_slot = p_target_time_slot
      and e.status = 'active'
      and e.effective_from <= v_effective
      and (e.effective_to is null or e.effective_to >= v_effective)
      and (p_change_type <> 'move' or e.id <> p_source_enrollment_id)
  ) then
    return jsonb_build_object('ok', false, 'message', '이미 같은 요일과 시간에 등록되어 있습니다.');
  end if;

  v_capacity := private.olli_schedule_capacity(p_academy_id, v_division);
  select
    (select count(*)
       from public.olli_schedule_enrollments e
       join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
      where e.academy_id=p_academy_id and s.division=v_division
      and s.status in ('active', 'paused')
      and coalesce(s.is_deleted, false) = false
        and e.weekday=p_target_weekday and e.time_slot=p_target_time_slot
        and (private.olli_schedule_timetable_mode(p_academy_id)='half_hour' or e.class_group=v_class_group)
        and e.status='active'
        and e.effective_from<=v_target_session_date and (e.effective_to is null or e.effective_to>=v_target_session_date)
        and (p_change_type<>'move' or e.id<>p_source_enrollment_id))
    +
    (select count(*)
       from public.olli_schedule_one_time_sessions o
       left join public.students s on s.id=o.student_id
      where o.academy_id=p_academy_id
        and coalesce(s.division, o.guest_division)=v_division
        and (o.student_id is null or (s.status = 'active' and coalesce(s.is_deleted, false) = false))
        and o.session_date=v_target_session_date and o.time_slot=p_target_time_slot
        and (private.olli_schedule_timetable_mode(p_academy_id)='half_hour' or o.class_group=v_class_group)
        and o.status<>'cancelled')
  into v_occupancy;

  if v_occupancy >= v_capacity and not (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (p_change_type='add' and p_source_enrollment_id is null and not coalesce(p_allow_wait,true)) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    if not coalesce(p_allow_wait,true) then
      return jsonb_build_object('ok',false,'message','선택한 시간의 정원이 가득 찼습니다.','full',true, 'capacity',v_capacity,'occupied',v_occupancy,'can_override',(p_change_type='add' and p_source_enrollment_id is null and not coalesce(p_allow_wait,true)) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id));
    end if;
    if exists (
      select 1 from public.olli_schedule_waitlist w
      where w.academy_id=p_academy_id
        and w.target_division=v_division
        and w.target_weekday=p_target_weekday
        and w.target_time_slot=p_target_time_slot
        and w.target_class_group=v_class_group
        and w.status in('waiting','offered')
    ) then
      return jsonb_build_object('ok',false,'message','이 시간에는 이미 대기 학생이 있습니다.','waitlist_full',true);
    end if;
    insert into public.olli_schedule_waitlist(
      academy_id,student_id,target_division,target_weekday,target_time_slot,target_class_group,
      request_type,source_enrollment_id,desired_effective_date
    ) values (
      p_academy_id,p_student_id,v_division,p_target_weekday,p_target_time_slot,v_class_group,
      p_change_type,case when p_change_type='move' then p_source_enrollment_id else null end,v_effective
    ) returning id into v_wait_id;
    return jsonb_build_object('ok',true,'result','waitlisted','waitlist_id',v_wait_id);
  end if;

  if v_occupancy >= v_capacity and (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (p_change_type='add' and p_source_enrollment_id is null and not coalesce(p_allow_wait,true)) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    perform set_config('olli.actor_account_id',public.olli_account_id_from_session(p_session_token)::text,true);
    perform set_config('olli.schedule_action','capacity_override_regular',true);
  end if;

  -- A same-week return is an undo, not another forward move. Walk only the
  -- exact enrollment lineage, never another enrollment of a twice-weekly student.
  if p_change_type='move' and v_effective=current_date then
    select * into v_source from public.olli_schedule_enrollments e
      where e.id=p_source_enrollment_id and e.academy_id=p_academy_id
        and e.student_id=p_student_id and e.status='active' for update;
    if not found then
      return jsonb_build_object('ok',false,'message','이동할 수업이 변경되었습니다. 시간표를 새로고침해 주세요.');
    end if;
    v_return_cursor := v_source.id;
    loop
      select count(*) into v_return_count from public.olli_schedule_changes c
        where c.academy_id=p_academy_id and c.student_id=p_student_id
          and c.change_type='move' and c.status='applied'
          and c.target_enrollment_id=v_return_cursor
          and c.effective_date between v_return_week and current_date;
      exit when v_return_count=0;
      if v_return_count<>1 then
        return jsonb_build_object('ok',false,'message','연결된 수업 이동 기록을 확인해 주세요.');
      end if;
      select * into v_return_change from public.olli_schedule_changes c
        where c.academy_id=p_academy_id and c.student_id=p_student_id
          and c.change_type='move' and c.status='applied'
          and c.target_enrollment_id=v_return_cursor
          and c.effective_date between v_return_week and current_date
        for update;
      if not found or v_return_change.id=any(v_return_changes) then
        return jsonb_build_object('ok',false,'message','수업 이동 기록이 변경되었습니다.');
      end if;
      select * into v_return_original from public.olli_schedule_enrollments e
        where e.id=v_return_change.source_enrollment_id and e.academy_id=p_academy_id
          and e.student_id=p_student_id for update;
      if not found then
        return jsonb_build_object('ok',false,'message','원래 수업을 확인할 수 없습니다.');
      end if;
      v_return_changes := array_append(v_return_changes,v_return_change.id);
      v_return_targets := array_append(v_return_targets,v_return_cursor);
      if v_return_original.weekday=p_target_weekday
         and v_return_original.time_slot=p_target_time_slot
         and (private.olli_schedule_timetable_mode(p_academy_id)='half_hour'
           or not private.olli_schedule_group_is_enabled(p_academy_id,v_division,p_target_weekday,p_target_time_slot,v_target_session_date)
           or coalesce(v_return_original.class_group,'A')=v_class_group) then
        v_return_found := true;
        exit;
      end if;
      v_return_cursor := v_return_original.id;
    end loop;

    if v_return_found then
      if v_source.effective_from>current_date
         or (v_source.effective_to is not null and v_source.effective_to<current_date) then
        return jsonb_build_object('ok',false,'message','이동할 수업의 적용 기간이 변경되었습니다.');
      end if;
      -- Do not undo history that already has attendance, or invalidate a
      -- later scheduled change / independently active enrollment.
      if exists(select 1 from public.olli_schedule_attendance a
          where a.academy_id=p_academy_id and a.student_id=p_student_id
            and a.session_kind='regular' and a.session_date between v_return_week and v_return_week+6)
         or exists(select 1 from public.olli_schedule_attendance_register_overrides a
          where a.academy_id=p_academy_id and a.student_id=p_student_id
            and a.session_kind='regular' and a.session_date between v_return_week and v_return_week+6) then
        return jsonb_build_object('ok',false,'message','이번 주 출석 기록이 있어 기존 수업 이동을 자동 취소할 수 없습니다.');
      end if;
      if exists(select 1 from public.olli_schedule_changes c
          where c.academy_id=p_academy_id and c.student_id=p_student_id
            and c.status in ('applied','scheduled') and not(c.id=any(v_return_changes))
            and (c.source_enrollment_id=any(v_return_targets)
              or c.source_enrollment_id=v_return_original.id
              or c.target_enrollment_id=any(v_return_targets))) then
        return jsonb_build_object('ok',false,'message','연결된 다른 이동 예약을 먼저 확인해 주세요.');
      end if;
      if v_source.effective_to is not null then
        return jsonb_build_object('ok',false,'message','이후 예약이 연결된 수업은 자동 취소할 수 없습니다.');
      end if;
      update public.olli_schedule_enrollments set status='cancelled',updated_at=now()
        where academy_id=p_academy_id and student_id=p_student_id and id=any(v_return_targets);
      update public.olli_schedule_enrollments set status='active',effective_to=v_source.effective_to,updated_at=now()
        where id=v_return_original.id and academy_id=p_academy_id and student_id=p_student_id;
      update public.olli_schedule_changes set status='cancelled',cancelled_at=now(),updated_at=now()
        where academy_id=p_academy_id and student_id=p_student_id and id=any(v_return_changes);
      perform private.olli_schedule_sync_student(p_student_id,current_date);
      return jsonb_build_object('ok',true,'result','cancelled',
        'change_id',v_return_change.id,'target_enrollment_id',v_return_original.id,
        'effective_date',v_effective);
    end if;
  end if;

  if p_change_type = 'add' then
    select count(*) into v_existing_count
    from public.olli_schedule_enrollments e
    where e.academy_id = p_academy_id
      and e.student_id = p_student_id
      and e.status = 'active'
      and e.effective_from <= v_effective
      and (e.effective_to is null or e.effective_to >= v_effective);

    if v_existing_count = 0 then
      v_target_order := 1;
    elsif v_existing_count = 1 then
      select e.id, e.session_order into v_existing_id, v_existing_order
      from public.olli_schedule_enrollments e
      where e.academy_id = p_academy_id
        and e.student_id = p_student_id
        and e.status = 'active'
        and e.effective_from <= v_effective
        and (e.effective_to is null or e.effective_to >= v_effective)
      limit 1;
      if v_existing_order is null or v_existing_order not in (1,2) then
        v_existing_order := 1;
        update public.olli_schedule_enrollments set session_order = 1, updated_at = now() where id = v_existing_id;
      end if;
      v_target_order := (3 - v_existing_order)::smallint;
    else
      v_target_order := null;
    end if;
  end if;

  if p_change_type = 'move' then
    -- A future move releases the whole target week, not only the dates
    -- after the target lesson. Same-week moves still preserve prior days.
    v_source_last_date := case
      when v_effective >= (date_trunc('week', current_date)::date + 7)
        then date_trunc('week', v_effective)::date - 1
      else v_effective - 1
    end;
    if v_source_last_date < v_source.effective_from then
      update public.olli_schedule_enrollments set status='cancelled', updated_at=now() where id=v_source.id;
    else
      update public.olli_schedule_enrollments set effective_to=v_source_last_date, updated_at=now() where id=v_source.id;
    end if;
  end if;

  insert into public.olli_schedule_enrollments(
    academy_id,student_id,weekday,time_slot,class_group,session_order,effective_from,source
  ) values (
    p_academy_id,p_student_id,p_target_weekday,p_target_time_slot,v_class_group,v_target_order,v_effective,
    case when p_change_type='move' then 'move' else 'add' end
  ) returning id into v_target_id;

  insert into public.olli_schedule_changes(
    academy_id,student_id,change_type,source_enrollment_id,target_enrollment_id,
    target_class_group,effective_date,status
  ) values (
    p_academy_id,p_student_id,p_change_type,
    case when p_change_type='move' then p_source_enrollment_id else null end,
    v_target_id,v_class_group,v_effective,
    case when v_effective<=current_date then 'applied' else 'scheduled' end
  ) returning id into v_change_id;

  if v_effective <= current_date then
    perform private.olli_schedule_sync_student(p_student_id,current_date);
  end if;
  return jsonb_build_object(
    'ok',true,
    'result',case when v_effective<=current_date then 'applied' else 'scheduled' end,
    'change_id',v_change_id,
    'target_enrollment_id',v_target_id,
    'effective_date',v_effective
  );
end;
$function$;

revoke all on function private.olli_schedule_change_capacity_impl(text,uuid,uuid,uuid,integer,integer,date,text,boolean,text,integer,integer) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.olli_schedule_change(p_session_token text, p_academy_id uuid, p_student_id uuid, p_source_enrollment_id uuid, p_target_weekday integer, p_target_time_slot integer, p_effective_date date, p_change_type text, p_allow_wait boolean, p_target_class_group text)
 returns jsonb language sql security definer set search_path=''
 as $$ select private.olli_schedule_change_capacity_impl(p_session_token,p_academy_id,p_student_id,p_source_enrollment_id,p_target_weekday,p_target_time_slot,p_effective_date,p_change_type,p_allow_wait,p_target_class_group,null::integer,null::integer); $$;

CREATE FUNCTION private.olli_schedule_add_one_time_capacity_impl(p_session_token text, p_academy_id uuid, p_student_id uuid, p_session_date date, p_time_slot integer, p_note text, p_class_group text, p_expected_capacity integer, p_expected_occupancy integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  v_division text;
  v_class_group text := upper(coalesce(nullif(btrim(p_class_group), ''), 'A'));
  v_capacity integer;
  v_weekday integer;
  v_occupancy integer;
  v_group_enabled boolean;
  v_id uuid;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '보강을 등록할 권한이 없습니다.');
  end if;

  if p_session_date is null or p_session_date < current_date then
    return jsonb_build_object('ok', false, 'message', '보강 날짜를 확인해 주세요.');
  end if;

  v_weekday := extract(isodow from p_session_date)::integer;
  if v_weekday not between 1 and 6 then
    return jsonb_build_object('ok', false, 'message', '일요일에는 보강을 등록할 수 없습니다.');
  end if;

  if private.olli_schedule_is_closed_day(p_academy_id, p_session_date) then
    return jsonb_build_object('ok', false, 'message', '공휴일에는 보강을 등록할 수 없습니다. 정상수업으로 전환한 뒤 다시 시도해 주세요.');
  end if;

  select s.division into v_division
  from public.students s
  where s.id = p_student_id
    and s.academy_id = p_academy_id
    and s.status = 'active'
    and coalesce(s.is_deleted, false) = false;

  if v_division is null then
    return jsonb_build_object('ok', false, 'message', '학생을 찾을 수 없습니다.');
  end if;

  if not private.olli_schedule_slot_is_valid(p_academy_id, v_division, v_weekday, p_time_slot) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜의 수업 시간을 확인해 주세요.');
  end if;

  v_group_enabled := private.olli_schedule_group_is_enabled(
    p_academy_id, v_division, v_weekday, p_time_slot, p_session_date
  );
  if not v_group_enabled then
    v_class_group := 'A';
  elsif v_class_group not in ('A', 'B') then
    return jsonb_build_object('ok', false, 'message', '수업 반을 A반 또는 B반으로 선택해 주세요.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':makeup-student:' || p_student_id::text || ':' || p_session_date::text || ':' || p_time_slot::text,
    0
  ));

  select o.id into v_id
  from public.olli_schedule_one_time_sessions o
  where o.academy_id = p_academy_id
    and o.student_id = p_student_id
    and o.session_date = p_session_date
    and o.time_slot = p_time_slot
    and o.status <> 'cancelled'
  limit 1;

  if v_id is not null then
    return jsonb_build_object('ok', true, 'result', 'scheduled', 'one_time_session_id', v_id, 'unchanged', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || p_session_date::text || ':' || p_time_slot::text || ':' || v_class_group,
    0
  ));

  v_capacity := private.olli_schedule_capacity(p_academy_id, v_division);

  select
    (select count(*)
       from public.olli_schedule_enrollments e
       join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
      where e.academy_id = p_academy_id
        and s.division = v_division
        and s.status in ('active', 'paused')
        and coalesce(s.is_deleted, false) = false
        and e.weekday = v_weekday
        and e.time_slot = p_time_slot
        and (not v_group_enabled or upper(coalesce(nullif(btrim(e.class_group), ''), 'A')) = v_class_group)
        and e.status = 'active'
        and e.effective_from <= p_session_date
        and (e.effective_to is null or e.effective_to >= p_session_date)
        and not exists (
          select 1
          from private.olli_schedule_attendance_session_overrides a
          where a.academy_id = p_academy_id
            and a.student_id = e.student_id
            and a.session_date = p_session_date
            and a.time_slot = p_time_slot
            and (not v_group_enabled or upper(coalesce(nullif(btrim(a.class_group), ''), 'A')) = v_class_group)
            and a.session_kind = 'regular'
            and s.status = 'active' and a.status = 'absent'
        ))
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

  if v_occupancy >= v_capacity and not (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (true) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true, 'capacity',v_capacity,'occupied',v_occupancy,'can_override',(true) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id));
  end if;

  if v_occupancy >= v_capacity and (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (true) and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    perform set_config('olli.actor_account_id',public.olli_account_id_from_session(p_session_token)::text,true);
    perform set_config('olli.schedule_action','capacity_override_makeup',true);
  end if;

  begin
    insert into public.olli_schedule_one_time_sessions as ots (
      academy_id, student_id, session_date, time_slot, class_group, note
    ) values (
      p_academy_id, p_student_id, p_session_date, p_time_slot, v_class_group, left(coalesce(p_note, ''), 500)
    ) returning ots.id into v_id;
  exception
    when unique_violation then
      select o.id into v_id
      from public.olli_schedule_one_time_sessions o
      where o.academy_id = p_academy_id
        and o.student_id = p_student_id
        and o.session_date = p_session_date
        and o.time_slot = p_time_slot
        and o.status <> 'cancelled'
      limit 1;
      if v_id is not null then
        return jsonb_build_object('ok', true, 'result', 'scheduled', 'one_time_session_id', v_id, 'unchanged', true);
      end if;
      raise;
  end;

  return jsonb_build_object('ok', true, 'result', 'scheduled', 'one_time_session_id', v_id, 'unchanged', false);
end;
$function$;

revoke all on function private.olli_schedule_add_one_time_capacity_impl(text,uuid,uuid,date,integer,text,text,integer,integer) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.olli_schedule_add_one_time(p_session_token text, p_academy_id uuid, p_student_id uuid, p_session_date date, p_time_slot integer, p_note text, p_class_group text)
 returns jsonb language sql security definer set search_path=''
 as $$ select private.olli_schedule_add_one_time_capacity_impl(p_session_token,p_academy_id,p_student_id,p_session_date,p_time_slot,p_note,p_class_group,null::integer,null::integer); $$;

CREATE FUNCTION private.olli_schedule_add_guest_entry_capacity_impl(p_session_token text, p_academy_id uuid, p_guest_name text, p_division text, p_entry_type text, p_session_date date, p_time_slot integer, p_class_group text, p_expected_capacity integer, p_expected_occupancy integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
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
       join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
      where e.academy_id = p_academy_id
        and s.division = v_division
        and s.status in ('active', 'paused')
        and coalesce(s.is_deleted, false) = false
        and e.weekday = v_weekday
        and e.time_slot = p_time_slot
        and (not v_group_enabled or upper(coalesce(nullif(btrim(e.class_group), ''), 'A')) = v_class_group)
        and e.status = 'active'
        and e.effective_from <= p_session_date
        and (e.effective_to is null or e.effective_to >= p_session_date)
        and (s.status = 'paused' or not private.olli_schedule_has_temporary_move(p_academy_id,e.student_id,e.id,p_session_date)))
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

  if v_occupancy >= v_capacity and not (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (v_entry_type='trial') and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true, 'capacity',v_capacity,'occupied',v_occupancy,'can_override',(v_entry_type='trial') and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id));
  end if;

  if v_occupancy >= v_capacity and (coalesce(p_expected_capacity=v_capacity and p_expected_occupancy=v_occupancy,false) and (v_entry_type='trial') and private.olli_schedule_capacity_override_role(p_session_token,p_academy_id)) then
    perform set_config('olli.actor_account_id',public.olli_account_id_from_session(p_session_token)::text,true);
    perform set_config('olli.schedule_action','capacity_override_trial',true);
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

revoke all on function private.olli_schedule_add_guest_entry_capacity_impl(text,uuid,text,text,text,date,integer,text,integer,integer) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.olli_schedule_add_guest_entry(p_session_token text, p_academy_id uuid, p_guest_name text, p_division text, p_entry_type text, p_session_date date, p_time_slot integer, p_class_group text DEFAULT 'A'::text)
 returns jsonb language sql security definer set search_path=''
 as $$ select private.olli_schedule_add_guest_entry_capacity_impl(p_session_token,p_academy_id,p_guest_name,p_division,p_entry_type,p_session_date,p_time_slot,p_class_group,null::integer,null::integer); $$;

-- Approved retry is an authenticated, operation-specific endpoint. It cannot be
-- used for moves, waitlist admission, existing makeup changes or parent booking.
create function public.olli_schedule_register_over_capacity(
 p_session_token text,p_academy_id uuid,p_action text,p_params jsonb,
 p_expected_capacity integer,p_expected_occupancy integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_date date; v_actor uuid;
begin
 if not private.olli_schedule_capacity_override_role(p_session_token,p_academy_id) then
  return jsonb_build_object('ok',false,'message','원장 또는 매니저만 정원 초과 등록을 승인할 수 있습니다.');
 end if;
 if p_expected_capacity is null or p_expected_occupancy is null
    or p_expected_capacity<1 or p_expected_occupancy<p_expected_capacity
    or jsonb_typeof(p_params) is distinct from 'object' then
  return jsonb_build_object('ok',false,'message','정원 확인 후 다시 승인해 주세요.');
 end if;
 v_date := case when p_action='change' then (p_params->>'effective_date')::date
                else (p_params->>'session_date')::date end;
 if v_date is null or v_date<current_date or private.olli_schedule_is_closed_day(p_academy_id,v_date) then
  return jsonb_build_object('ok',false,'message','등록할 수업 날짜를 확인해 주세요.');
 end if;
 v_actor:=public.olli_account_id_from_session(p_session_token);
 perform set_config('olli.actor_account_id',v_actor::text,true);
 case p_action
 when 'change' then
  if p_params->>'change_type' is distinct from 'add' or nullif(p_params->>'source_enrollment_id','') is not null
     or extract(isodow from v_date)::integer is distinct from (p_params->>'target_weekday')::integer
  then return jsonb_build_object('ok',false,'message','신규 정규등록만 예외 허용됩니다.');end if;
  perform set_config('olli.schedule_action','add',true);
  return private.olli_schedule_change_capacity_impl(
   p_session_token,p_academy_id,(p_params->>'student_id')::uuid,null::uuid,
   (p_params->>'target_weekday')::integer,(p_params->>'target_time_slot')::integer,
   v_date,'add',false,coalesce(p_params->>'target_class_group','A'),
   p_expected_capacity,p_expected_occupancy);
 when 'add_one_time' then
  perform set_config('olli.schedule_action','makeup_add',true);
  return private.olli_schedule_add_one_time_capacity_impl(
   p_session_token,p_academy_id,(p_params->>'student_id')::uuid,v_date,
   (p_params->>'time_slot')::integer,coalesce(p_params->>'note',''),coalesce(p_params->>'class_group','A'),
   p_expected_capacity,p_expected_occupancy);
 when 'guest_trial' then
  perform set_config('olli.schedule_action','trial_add',true);
  return private.olli_schedule_add_guest_entry_capacity_impl(
   p_session_token,p_academy_id,p_params->>'guest_name',p_params->>'division','trial',
   v_date,(p_params->>'time_slot')::integer,coalesce(p_params->>'class_group','A'),
   p_expected_capacity,p_expected_occupancy);
 else return jsonb_build_object('ok',false,'message','지원하지 않는 예외 등록입니다.');
 end case;
exception when invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range then
 return jsonb_build_object('ok',false,'message','예외 등록 값을 확인해 주세요.');
end;$$;
revoke all on function public.olli_schedule_register_over_capacity(text,uuid,text,jsonb,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.olli_schedule_register_over_capacity(text,uuid,text,jsonb,integer,integer) to anon,authenticated,service_role;
