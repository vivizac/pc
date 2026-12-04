-- Undo erroneous pauses without inserting a re-registration event.
-- Only retained seats are automatically reversible: no released seat is silently reclaimed.
create function public.olli_student_lifecycle_undo_pause(p_session_token text,p_academy_id uuid,p_student_id uuid,p_expected_changed_at timestamptz) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  s public.students%rowtype;
  r private.olli_student_lifecycle_requests%rowtype;
  p private.olli_student_lifecycle_requests%rowtype;
  v_dated boolean:=false;
  v_pause date;
  v_now timestamptz;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','권한이 없습니다.');
  end if;
  select * into s from public.students where id=p_student_id and academy_id=p_academy_id
    and not coalesce(is_deleted,false) and not coalesce(is_stat_only,false) for update;
  if not found or s.status is distinct from 'paused' or s.status_changed_at is distinct from p_expected_changed_at then
    return jsonb_build_object('ok',false,'message','학생 상태가 변경되었습니다. 다시 열어 주세요.');
  end if;
  -- NOWAIT avoids waiting on a due job that has locked the request and is waiting on the student.
  select * into p from private.olli_student_lifecycle_requests where academy_id=p_academy_id
    and student_id=p_student_id and state in ('pending','blocked') for update nowait;
  if found and p.target_status<>'active' then
    return jsonb_build_object('ok',false,'message','다른 상태 변경 예약을 먼저 확인해 주세요.');
  end if;
  select * into r from private.olli_student_lifecycle_requests where academy_id=p_academy_id
    and student_id=p_student_id and state='applied' and target_status='paused'
    and applied_at is not distinct from s.status_changed_at for update nowait;
  v_dated:=found;
  v_pause:=coalesce(r.effective_date,(s.paused_at at time zone 'Asia/Seoul')::date);
  if v_dated and (r.expected_status<>'active' or r.release_seats) then
    return jsonb_build_object('ok',false,'message','휴원하면서 수업 자리를 비웠거나 이전 상태를 확인할 수 없습니다. 기존 자리를 확인해 주세요.');
  end if;
  -- Legacy pauses have no release snapshot. Only undo a verified retained schedule,
  -- never recreate enrollment rows or silently reclaim a released seat.
  if not v_dated and (v_pause is null or not exists(
    select 1 from public.olli_schedule_enrollments e where e.academy_id=p_academy_id and e.student_id=p_student_id
      and e.status='active' and (e.effective_to is null or e.effective_to>=v_pause)
  ) or exists(
    select 1 from public.olli_schedule_changes c where c.academy_id=p_academy_id and c.student_id=p_student_id
      and c.change_type='remove' and c.status='applied' and c.effective_date>=v_pause
  ) or exists(
    select 1 from public.olli_schedule_enrollments e where e.academy_id=p_academy_id and e.student_id=p_student_id
      and e.effective_to=v_pause-1
  )) then
    return jsonb_build_object('ok',false,'message','이전 휴원 시 수업 자리 유지 여부를 안전하게 확인할 수 없습니다. 시간표를 확인해 주세요.');
  end if;
  v_now:=clock_timestamp();
  if p.id is not null then
    update private.olli_student_lifecycle_requests set state='cancelled',resolved_at=v_now,message='pause_undo_cancelled_reenrollment'
      where id=p.id;
  end if;
  if v_dated then
    update private.olli_student_lifecycle_requests set state='cancelled',resolved_at=v_now,message='pause_undone' where id=r.id;
  end if;
  update public.students set status='active',
    paused_at=case when v_dated then r.expected_paused_at else null end,
    withdrawn_at=case when v_dated then r.expected_withdrawn_at else null end,
    status_changed_at=v_now,updated_at=v_now
    where id=p_student_id and academy_id=p_academy_id;
  return jsonb_build_object('ok',true,'state','undone','cancelled_reenrollment',p.id is not null);
exception when lock_not_available then
  return jsonb_build_object('ok',false,'message','상태 변경이 처리 중입니다. 다시 확인해 주세요.');
end;
$$;
revoke all on function public.olli_student_lifecycle_undo_pause(text,uuid,uuid,timestamptz) from public;
grant execute on function public.olli_student_lifecycle_undo_pause(text,uuid,uuid,timestamptz) to anon,authenticated,service_role;

create or replace function private.olli_student_lifecycle_at_date(p_academy uuid,p_student uuid,p_date date,p_status text,p_paused timestamptz,p_withdrawn timestamptz,p_changed timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
  end if;
  if v_status='paused' and v_paused is not null and p_date<(v_paused at time zone 'Asia/Seoul')::date then v_status:='active';v_paused:=null;end if;
  return jsonb_build_object('status',v_status,'paused_at',v_paused);
end;
$$;
