-- Dated lifecycle changes; existing student/status and schedule tables remain authoritative.
-- No migration-time student or enrollment mutations.
create table private.olli_student_lifecycle_requests (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  student_id uuid not null,
  target_status text not null check (target_status in ('active','paused','withdrawn')),
  effective_date date not null,
  release_seats boolean not null default false,
  expected_status text not null,
  expected_changed_at timestamptz,
  expected_paused_at timestamptz,
  expected_withdrawn_at timestamptz,
  requested_account_id uuid,
  state text not null default 'pending' check (state in ('pending','applied','blocked','cancelled')),
  message text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  applied_at timestamptz
);
alter table private.olli_student_lifecycle_requests enable row level security;
revoke all on private.olli_student_lifecycle_requests from public, anon, authenticated;
create unique index olli_student_lifecycle_one_open on private.olli_student_lifecycle_requests(academy_id,student_id) where state in ('pending','blocked');
create index olli_student_lifecycle_due on private.olli_student_lifecycle_requests(effective_date,id) where state='pending';
create index olli_student_lifecycle_history on private.olli_student_lifecycle_requests(academy_id,student_id,effective_date desc,applied_at desc) where state='applied';
create trigger olli_student_lifecycle_revision after insert or update on private.olli_student_lifecycle_requests for each row execute function private.olli_schedule_bump_sync_revision();

create function private.olli_student_lifecycle_apply_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  r private.olli_student_lifecycle_requests%rowtype;
  s public.students%rowtype;
  e record;
  v_now timestamptz;
  v_release date;
  v_reason text;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  select * into r from private.olli_student_lifecycle_requests where id=p_request_id for update;
  if not found then return jsonb_build_object('ok',false,'message','예약을 찾을 수 없습니다.'); end if;
  if r.state <> 'pending' or r.effective_date>v_today then
    return jsonb_build_object('ok',true,'state',r.state,'id',r.id);
  end if;
  begin
    select * into s from public.students where id=r.student_id and academy_id=r.academy_id
      and not coalesce(is_deleted,false) and not coalesce(is_stat_only,false) for update;
    if not found or s.status is distinct from r.expected_status or s.status_changed_at is distinct from r.expected_changed_at then
      raise exception using message='학생 상태가 변경되었습니다. 기존 예약을 취소한 뒤 다시 설정해 주세요.',errcode='P0001';
    end if;
    if r.target_status in ('paused','withdrawn') and (
      exists(select 1 from public.olli_schedule_attendance a where a.academy_id=r.academy_id and a.student_id=r.student_id and a.session_date>=r.effective_date)
      or exists(select 1 from private.olli_schedule_attendance_session_overrides a where a.academy_id=r.academy_id and a.student_id=r.student_id and a.session_date>=r.effective_date and a.status='present')
    ) then
      raise exception using message='적용일 이후 출석 기록이 있습니다. 출석 기록을 확인하고 날짜를 다시 선택해 주세요.',errcode='P0001';
    end if;
    if r.target_status='withdrawn' or (r.target_status='paused' and r.release_seats) then
      v_release:=r.effective_date;
    elsif r.target_status='active' and s.status='withdrawn' then
      -- Old withdrawn rows might still reserve an open-ended enrollment. Never resurrect it.
      v_release:=coalesce((s.withdrawn_at at time zone 'Asia/Seoul')::date,r.effective_date);
    end if;
    if v_release is not null then
      if exists(select 1 from public.olli_schedule_changes c where c.academy_id=r.academy_id and c.student_id=r.student_id and c.status='scheduled') then
        raise exception using message='수업 이동 예약이 있습니다. 이동 예약을 먼저 확인 또는 취소해 주세요.',errcode='P0001';
      end if;
      for e in select id,effective_from from public.olli_schedule_enrollments
        where academy_id=r.academy_id and student_id=r.student_id and status='active'
        and (effective_to is null or effective_to>=v_release) for update
      loop
        if e.effective_from>=v_release then
          update public.olli_schedule_enrollments set status='cancelled',updated_at=now() where id=e.id;
        else
          update public.olli_schedule_enrollments set effective_to=v_release-1,updated_at=now() where id=e.id;
        end if;
        insert into public.olli_schedule_changes(academy_id,student_id,change_type,source_enrollment_id,effective_date,status)
          values(r.academy_id,r.student_id,'remove',e.id,v_release,'applied');
        update public.olli_schedule_waitlist set status='cancelled',resolved_at=now(),updated_at=now()
          where academy_id=r.academy_id and student_id=r.student_id and source_enrollment_id=e.id
          and status in ('waiting','offered');
      end loop;
    end if;
    v_now:=clock_timestamp();
    update public.students set status=r.target_status,
      paused_at=case when r.target_status='paused' then r.effective_date::timestamp at time zone 'Asia/Seoul' else null end,
      withdrawn_at=case when r.target_status='withdrawn' then r.effective_date::timestamp at time zone 'Asia/Seoul' else null end,
      status_changed_at=v_now,updated_at=v_now
      where id=r.student_id and academy_id=r.academy_id;
    if v_release is not null then
      perform private.olli_schedule_sync_student(r.student_id,v_today);
    end if;
    update private.olli_student_lifecycle_requests set state='applied',applied_at=v_now,resolved_at=v_now,message=null where id=r.id;
    return jsonb_build_object('ok',true,'state','applied','id',r.id);
  exception when others then
    if sqlstate='P0001' then v_reason:=sqlerrm; else v_reason:='서버에서 상태 변경을 완료하지 못했습니다. 예약을 확인해 주세요.'; end if;
    update private.olli_student_lifecycle_requests set state='blocked',message=v_reason where id=r.id;
    return jsonb_build_object('ok',true,'state','blocked','id',r.id,'message',v_reason);
  end;
end;
$$;

create function public.olli_student_lifecycle_get(p_session_token text,p_academy_id uuid,p_student_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.students%rowtype; v_pending jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then return jsonb_build_object('ok',false,'message','권한이 없습니다.');end if;
  select * into s from public.students where id=p_student_id and academy_id=p_academy_id and not coalesce(is_deleted,false) and not coalesce(is_stat_only,false);
  if not found then return jsonb_build_object('ok',false,'message','학생을 찾을 수 없습니다.');end if;
  select jsonb_build_object('id',id,'target_status',target_status,'effective_date',effective_date,'release_seats',release_seats,'state',state,'message',message)
    into v_pending from private.olli_student_lifecycle_requests where academy_id=p_academy_id and student_id=p_student_id and state in ('pending','blocked');
  return jsonb_build_object('ok',true,'status',s.status,'status_changed_at',s.status_changed_at,'pending',v_pending);
end;
$$;

create function public.olli_student_lifecycle_submit(p_session_token text,p_academy_id uuid,p_student_id uuid,p_target_status text,p_effective_date date,p_release_seats boolean,p_expected_status text,p_expected_changed_at timestamptz) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.students%rowtype; v_id uuid; v_latest date; v_today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then return jsonb_build_object('ok',false,'message','권한이 없습니다.');end if;
  select * into s from public.students where id=p_student_id and academy_id=p_academy_id and not coalesce(is_deleted,false) and not coalesce(is_stat_only,false) for update;
  if not found then return jsonb_build_object('ok',false,'message','학생을 찾을 수 없습니다.');end if;
  if s.status is distinct from p_expected_status or s.status_changed_at is distinct from p_expected_changed_at then return jsonb_build_object('ok',false,'message','학생 상태가 변경되었습니다. 다시 열어 주세요.');end if;
  if p_target_status is null or p_target_status not in ('active','paused','withdrawn') or s.status is null or s.status not in ('active','paused','withdrawn') or s.status=p_target_status or (s.status='withdrawn' and p_target_status='paused') then
    return jsonb_build_object('ok',false,'message','현재 상태에서는 선택한 변경을 할 수 없습니다.');
  end if;
  select max(effective_date) into v_latest from private.olli_student_lifecycle_requests where academy_id=p_academy_id and student_id=p_student_id and state='applied';
  if p_effective_date is null or not isfinite(p_effective_date)
    or p_effective_date<coalesce(s.enrolled_at,'0001-01-01'::date)
    or p_effective_date<coalesce(v_latest,'0001-01-01'::date)
    or (s.status='paused' and p_effective_date<(s.paused_at at time zone 'Asia/Seoul')::date)
    or (s.status='withdrawn' and p_effective_date<(s.withdrawn_at at time zone 'Asia/Seoul')::date) then
    return jsonb_build_object('ok',false,'message','등록일 및 이전 상태 변경일 이후의 날짜를 선택해 주세요.');
  end if;
  if exists(select 1 from private.olli_student_lifecycle_requests where academy_id=p_academy_id and student_id=p_student_id and state in ('pending','blocked')) then
    return jsonb_build_object('ok',false,'message','기존 상태 변경 예약을 먼저 확인해 주세요.');
  end if;
  insert into private.olli_student_lifecycle_requests(academy_id,student_id,target_status,effective_date,release_seats,expected_status,expected_changed_at,expected_paused_at,expected_withdrawn_at,requested_account_id)
  values(p_academy_id,p_student_id,p_target_status,p_effective_date,p_target_status='withdrawn' or (p_target_status='paused' and coalesce(p_release_seats,false)),s.status,s.status_changed_at,s.paused_at,s.withdrawn_at,public.olli_account_id_from_session(p_session_token))
  returning id into v_id;
  if p_effective_date<=v_today then return private.olli_student_lifecycle_apply_request(v_id); end if;
  return jsonb_build_object('ok',true,'state','pending','id',v_id);
end;
$$;

create function public.olli_student_lifecycle_cancel(p_session_token text,p_academy_id uuid,p_student_id uuid,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then return jsonb_build_object('ok',false,'message','권한이 없습니다.');end if;
  update private.olli_student_lifecycle_requests set state='cancelled',resolved_at=now() where id=p_request_id and academy_id=p_academy_id and student_id=p_student_id and state in ('pending','blocked');
  if not found then return jsonb_build_object('ok',false,'message','취소 가능한 예약이 없습니다.');end if;
  return jsonb_build_object('ok',true,'state','cancelled');
end;
$$;

create function private.olli_student_lifecycle_apply_due() returns integer
language plpgsql security definer set search_path='' as $$
declare r record; v_count integer:=0;
begin
  for r in select id from private.olli_student_lifecycle_requests where state='pending' and effective_date<=(now() at time zone 'Asia/Seoul')::date order by effective_date,id limit 100 for update skip locked
  loop
    perform private.olli_student_lifecycle_apply_request(r.id);
    v_count:=v_count+1;
  end loop;
  return v_count;
end;
$$;

-- Project applied history only when the latest event still matches the live status version.
-- Old direct edits remain authoritative; do not infer unknown historical transitions.
create function private.olli_student_lifecycle_at_date(p_academy uuid,p_student uuid,p_date date,p_status text,p_paused timestamptz,p_withdrawn timestamptz,p_changed timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r private.olli_student_lifecycle_requests%rowtype; v_status text:=p_status; v_paused timestamptz:=p_paused;
begin
  select * into r from private.olli_student_lifecycle_requests where academy_id=p_academy and student_id=p_student and state='applied' order by effective_date desc,applied_at desc limit 1;
  if found and r.applied_at is not distinct from p_changed and r.target_status=p_status then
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

revoke all on function private.olli_student_lifecycle_apply_request(uuid),private.olli_student_lifecycle_apply_due(),private.olli_student_lifecycle_at_date(uuid,uuid,date,text,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;
revoke all on function public.olli_student_lifecycle_get(text,uuid,uuid),public.olli_student_lifecycle_submit(text,uuid,uuid,text,date,boolean,text,timestamptz),public.olli_student_lifecycle_cancel(text,uuid,uuid,uuid) from public;
grant execute on function public.olli_student_lifecycle_get(text,uuid,uuid),public.olli_student_lifecycle_submit(text,uuid,uuid,text,date,boolean,text,timestamptz),public.olli_student_lifecycle_cancel(text,uuid,uuid,uuid) to anon,authenticated,service_role;

do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('olli-student-lifecycle-due-v1','*/5 * * * *','select private.olli_student_lifecycle_apply_due();');
  end if;
end $$;

-- Update the original weekly source, preserving the other schedule branches.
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
           e.weekday, e.time_slot, e.class_group, e.session_order,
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
