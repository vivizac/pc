-- Preserve explicitly retained regular enrollment seats while a student is paused.
-- Only valid active enrollment rows count; cancelled/released/deleted/withdrawn rows do not.
-- No student, attendance, enrollment, pickup or other data is mutated by this migration.
-- Existing function signatures, authorization, locks, and write paths are unchanged.
-- Paused reservations are never opened by ordinary absence or temporary move.

-- Baseline olli_makeup_parent_slots (p_token_hash text, p_date date); definition MD5 5ee02f4ccfeb69893d422a0eb8dff75e
CREATE OR REPLACE FUNCTION public.olli_makeup_parent_slots(p_token_hash text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_s public.olli_makeup_parent_sessions%rowtype;
v_division text;v_weekday integer;v_slots jsonb;
begin
  select * into v_s from public.olli_makeup_parent_sessions
  where token_hash=p_token_hash and expires_at>now();
  if not found then return jsonb_build_object('ok',false,'code','ACCESS_DENIED');end if;
  select s.division into v_division from public.students s
    where s.id=v_s.student_id and s.academy_id=v_s.academy_id
    and s.status='active' and not s.is_deleted and not coalesce(s.is_stat_only,false);
  if v_division is null then return jsonb_build_object('ok',false,'code','ACCESS_DENIED');end if;
  if p_date is null or p_date<(now() at time zone 'Asia/Seoul')::date
    or p_date>(now() at time zone 'Asia/Seoul')::date+90
    or extract(isodow from p_date)=7
    or private.olli_schedule_is_closed_day(v_s.academy_id,p_date)
  then return jsonb_build_object('ok',true,'slots','[]'::jsonb);end if;
  v_weekday:=extract(isodow from p_date)::integer;
  select coalesce(jsonb_agg(jsonb_build_object('date',p_date,
    'time_slot',x.time_slot,'group',x.class_group,
    'label',private.olli_makeup_slot_label(v_s.academy_id,v_division,p_date,x.time_slot)) order by x.time_slot,x.class_group),'[]'::jsonb)
    into v_slots
  from (
    select t.slot as time_slot,g.grp as class_group
    from generate_series(1,12) t(slot)
    cross join (values('A'),('B')) g(grp)
    where private.olli_schedule_slot_is_valid(v_s.academy_id,v_division,v_weekday,t.slot)
      and (g.grp='A' or private.olli_schedule_group_is_enabled(
        v_s.academy_id,v_division,v_weekday,t.slot,p_date))
      and not exists (
        select 1 from public.olli_schedule_enrollments e
        where e.academy_id=v_s.academy_id and e.student_id=v_s.student_id
          and e.status='active' and e.weekday=v_weekday and e.time_slot=t.slot
          and e.effective_from<=p_date and (e.effective_to is null or e.effective_to>=p_date))
      and not exists (
        select 1 from public.olli_schedule_one_time_sessions o
        where o.academy_id=v_s.academy_id and o.student_id=v_s.student_id
          and o.status<>'cancelled' and o.session_date=p_date and o.time_slot=t.slot)
      and (
        (select count(*) from public.olli_schedule_enrollments e
          join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
          where e.academy_id=v_s.academy_id and s.division=v_division
          and s.status in ('active', 'paused') and not s.is_deleted and e.status='active'
          and e.weekday=v_weekday and e.time_slot=t.slot
          and (not private.olli_schedule_group_is_enabled(
            v_s.academy_id,v_division,v_weekday,t.slot,p_date)
            or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=g.grp)
          and e.effective_from<=p_date and (e.effective_to is null or e.effective_to>=p_date)
          and not exists(select 1 from private.olli_schedule_attendance_session_overrides a
            where a.academy_id=v_s.academy_id and a.student_id=e.student_id
              and a.session_date=p_date and a.time_slot=t.slot
              and a.session_kind='regular' and s.status = 'active' and a.status = 'absent'
              and (not private.olli_schedule_group_is_enabled(
                v_s.academy_id,v_division,v_weekday,t.slot,p_date)
                or a.class_group=g.grp)))
        +
        (select count(*) from public.olli_schedule_one_time_sessions o
          left join public.students s on s.id=o.student_id
          where o.academy_id=v_s.academy_id
            and coalesce(s.division,o.guest_division)=v_division
            and (o.student_id is null or (s.status='active' and not s.is_deleted))
            and o.status<>'cancelled' and o.session_date=p_date and o.time_slot=t.slot
            and (not private.olli_schedule_group_is_enabled(
              v_s.academy_id,v_division,v_weekday,t.slot,p_date)
              or o.class_group=g.grp))
      ) < private.olli_schedule_capacity(v_s.academy_id,v_division)
  ) x;
  return jsonb_build_object('ok',true,'slots',v_slots);
end;
$function$;

-- Baseline olli_makeup_parent_submit (p_token_hash text, p_request_key uuid, p_absences jsonb, p_makeups jsonb); definition MD5 1b53295e59bc8b7d76ba32827c3cbe70
CREATE OR REPLACE FUNCTION public.olli_makeup_parent_submit(p_token_hash text, p_request_key uuid, p_absences jsonb, p_makeups jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_s public.olli_makeup_parent_sessions%rowtype;
v_division text;v_request uuid;v_existing public.olli_makeup_requests%rowtype;
v_item jsonb;v_date date;v_slot int;v_group text;v_weekday int;
v_old_status text;v_enabled boolean;v_capacity int;v_occupancy int;
v_session_id uuid;v_abs_credit int;v_makeup_count int;
v_today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  if p_request_key is null or jsonb_typeof(p_absences)<>'array'
    or jsonb_typeof(p_makeups)<>'array'
    or jsonb_array_length(p_absences)>10 or jsonb_array_length(p_makeups)>10
    or jsonb_array_length(p_absences)+jsonb_array_length(p_makeups)=0
  then raise exception 'FORM_INVALID';end if;
  select * into v_s from public.olli_makeup_parent_sessions
    where token_hash=p_token_hash and expires_at>now();
  if not found then raise exception 'ACCESS_DENIED';end if;
  select s.division into v_division from public.students s
    join public.academies a on a.id=s.academy_id
    where s.id=v_s.student_id and s.academy_id=v_s.academy_id
      and s.status='active' and not s.is_deleted and not coalesce(s.is_stat_only,false)
      and a.status='active' and a.access_status='active' and a.deleted_at is null;
  if v_division is null then raise exception 'ACCESS_DENIED';end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('makeup-parent:'||v_s.academy_id||':'||v_s.student_id,0));
  select * into v_existing from public.olli_makeup_requests
    where academy_id=v_s.academy_id and student_id=v_s.student_id
      and request_key=p_request_key;
  if found then
    if v_existing.requested_absences<>p_absences
      or v_existing.requested_makeups<>p_makeups then raise exception 'REQUEST_CONFLICT';end if;
    return jsonb_build_object('ok',true,'request_id',v_existing.id,'unchanged',true);
  end if;

  -- Validate all input shapes before any timetable mutation.
  for v_item in select value from jsonb_array_elements(p_absences||p_makeups)
  loop
    if jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(v_item->>'time_slot','') !~ '^[0-9]{1,2}$'
      or coalesce(v_item->>'group','') not in ('A','B')
    then raise exception 'FORM_INVALID';end if;
    begin
      v_date:=(v_item->>'date')::date;
      v_slot:=(v_item->>'time_slot')::integer;
    exception when others then raise exception 'FORM_INVALID';end;
    if v_date<v_today or v_date>v_today+90 or v_slot not between 1 and 12
    then raise exception 'DATE_INVALID';end if;
  end loop;
  insert into public.olli_makeup_requests(
    academy_id,student_id,request_key,requested_absences,requested_makeups)
  values(v_s.academy_id,v_s.student_id,p_request_key,p_absences,p_makeups)
  returning id into v_request;

  for v_item in select value from jsonb_array_elements(p_absences)
  loop
    v_date:=(v_item->>'date')::date;
    v_slot:=(v_item->>'time_slot')::integer;
    v_group:=v_item->>'group';
    v_weekday:=extract(isodow from v_date)::integer;
    if private.olli_schedule_is_closed_day(v_s.academy_id,v_date)
      or not exists(select 1 from public.olli_schedule_enrollments e
        where e.academy_id=v_s.academy_id and e.student_id=v_s.student_id
          and e.status='active' and e.weekday=v_weekday and e.time_slot=v_slot
          and e.class_group=v_group and e.effective_from<=v_date
          and (e.effective_to is null or e.effective_to>=v_date))
    then raise exception 'ABSENCE_INVALID';end if;
    select status into v_old_status
      from private.olli_schedule_attendance_session_overrides
      where academy_id=v_s.academy_id and student_id=v_s.student_id
        and session_date=v_date and time_slot=v_slot
        and class_group=v_group and session_kind='regular';
    if v_old_status='present' then raise exception 'ABSENCE_INVALID';end if;
    insert into private.olli_schedule_attendance_session_overrides(
      academy_id,student_id,session_date,time_slot,class_group,
      session_kind,status,updated_by_account_id,updated_at)
    values(v_s.academy_id,v_s.student_id,v_date,v_slot,v_group,
      'regular','absent',null,now())
    on conflict(academy_id,student_id,session_date,time_slot,class_group,session_kind)
    do update set status='absent',updated_at=now()
      where private.olli_schedule_attendance_session_overrides.status<>'absent';
    insert into public.olli_makeup_request_items(
      request_id,kind,session_date,time_slot,class_group)
    values(v_request,'absence',v_date,v_slot,v_group);
  end loop;

  -- Only real recorded absences create makeup entitlement. Future planned
  -- absences count, so parents may book the replacement class beforehand.
  select count(*) into v_abs_credit
  from private.olli_schedule_attendance_session_overrides a
  where a.academy_id=v_s.academy_id and a.student_id=v_s.student_id
    and a.session_kind='regular' and a.status='absent' and a.session_date>=v_today-365;
  select count(*) into v_makeup_count
  from public.olli_schedule_one_time_sessions o
  where o.academy_id=v_s.academy_id and o.student_id=v_s.student_id
    and o.session_type='makeup' and o.status<>'cancelled'
    and o.session_date>=v_today-365;
  if v_makeup_count+jsonb_array_length(p_makeups)>v_abs_credit
  then raise exception 'MAKEUP_CREDIT_REQUIRED';end if;

  for v_item in select value from jsonb_array_elements(p_makeups)
  loop
    v_date:=(v_item->>'date')::date;
    v_slot:=(v_item->>'time_slot')::integer;
    v_group:=v_item->>'group';
    v_weekday:=extract(isodow from v_date)::integer;
    if v_weekday=7 or private.olli_schedule_is_closed_day(v_s.academy_id,v_date)
      or not private.olli_schedule_slot_is_valid(
        v_s.academy_id,v_division,v_weekday,v_slot)
    then raise exception 'SLOT_UNAVAILABLE';end if;
    v_enabled:=private.olli_schedule_group_is_enabled(
      v_s.academy_id,v_division,v_weekday,v_slot,v_date);
    if not v_enabled and v_group<>'A' then raise exception 'SLOT_UNAVAILABLE';end if;
    if exists(select 1 from public.olli_schedule_enrollments e
      where e.academy_id=v_s.academy_id and e.student_id=v_s.student_id
        and e.status='active' and e.weekday=v_weekday and e.time_slot=v_slot
        and e.effective_from<=v_date and (e.effective_to is null or e.effective_to>=v_date))
      or exists(select 1 from public.olli_schedule_one_time_sessions o
        where o.academy_id=v_s.academy_id and o.student_id=v_s.student_id
          and o.session_date=v_date and o.time_slot=v_slot and o.status<>'cancelled')
    then raise exception 'SLOT_CONFLICT';end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_s.academy_id::text||':'||v_date::text||
        ':'||v_slot::text||':'||v_group,0));
    v_capacity:=private.olli_schedule_capacity(v_s.academy_id,v_division);
    select
      (select count(*) from public.olli_schedule_enrollments e
        join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
        where e.academy_id=v_s.academy_id and s.division=v_division
          and s.status in ('active', 'paused') and not s.is_deleted
          and e.status='active' and e.weekday=v_weekday and e.time_slot=v_slot
          and (not v_enabled or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=v_group)
          and e.effective_from<=v_date and (e.effective_to is null or e.effective_to>=v_date)
          and not exists(select 1 from private.olli_schedule_attendance_session_overrides a
            where a.academy_id=v_s.academy_id and a.student_id=e.student_id
              and a.session_date=v_date and a.time_slot=v_slot
              and a.session_kind='regular' and s.status = 'active' and a.status = 'absent'
              and (not v_enabled or a.class_group=v_group)))
      +
      (select count(*) from public.olli_schedule_one_time_sessions o
        left join public.students s on s.id=o.student_id
        where o.academy_id=v_s.academy_id
          and coalesce(s.division,o.guest_division)=v_division
          and (o.student_id is null or (s.status='active' and not s.is_deleted))
          and o.session_date=v_date and o.time_slot=v_slot and o.status<>'cancelled'
          and (not v_enabled or o.class_group=v_group))
      into v_occupancy;
    if v_occupancy>=v_capacity then raise exception 'SLOT_UNAVAILABLE';end if;
    insert into public.olli_schedule_one_time_sessions(
      academy_id,student_id,session_date,time_slot,class_group,session_type,note)
    values(v_s.academy_id,v_s.student_id,v_date,v_slot,v_group,'makeup',
      '학부모 보강 신청')
    returning id into v_session_id;
    insert into public.olli_makeup_request_items(
      request_id,kind,session_date,time_slot,class_group,one_time_session_id)
    values(v_request,'makeup',v_date,v_slot,v_group,v_session_id);
  end loop;
  return jsonb_build_object('ok',true,'request_id',v_request,'unchanged',false);
end;
$function$;

-- Baseline olli_makeup_parent_week (p_token_hash text, p_week_start date); definition MD5 6b75883d7c86632a51abc951cb17b49b
CREATE OR REPLACE FUNCTION public.olli_makeup_parent_week(p_token_hash text, p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.olli_makeup_parent_sessions%rowtype;
  v_division text;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_first_monday date;
  v_rows jsonb;
begin
  select * into v_session
    from public.olli_makeup_parent_sessions
    where token_hash=p_token_hash and expires_at>now();
  if not found then
    return jsonb_build_object('ok',false,'code','ACCESS_DENIED');
  end if;

  select s.division into v_division
    from public.students s
    join public.academies a on a.id=s.academy_id
    where s.id=v_session.student_id and s.academy_id=v_session.academy_id
      and s.status='active' and not s.is_deleted
      and not coalesce(s.is_stat_only,false)
      and a.status='active' and a.access_status='active' and a.deleted_at is null;
  if v_division is null then
    return jsonb_build_object('ok',false,'code','ACCESS_DENIED');
  end if;

  v_first_monday := v_today - (extract(isodow from v_today)::integer-1);
  if p_week_start is null
     or extract(isodow from p_week_start)::integer<>1
     or p_week_start<v_first_monday
     or p_week_start>v_today+90
  then
    return jsonb_build_object('ok',false,'code','DATE_INVALID');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date',d.day,
    'time_slot',t.slot,
    'group',g.grp,
    'label',private.olli_makeup_slot_label(
      v_session.academy_id,v_division,d.day,t.slot),
    'status',case
      when d.day<v_today or d.day>v_today+90 then 'past'
      when private.olli_schedule_is_closed_day(v_session.academy_id,d.day) then 'closed'
      when counts.own_regular or counts.own_once then 'own'
      when counts.regular_count+counts.once_count >= private.olli_schedule_capacity(
        v_session.academy_id,v_division)
        and counts.other_makeup then 'prebooked'
      when counts.regular_count+counts.once_count >= private.olli_schedule_capacity(
        v_session.academy_id,v_division) then 'unavailable'
      else 'available' end
  ) order by d.day,t.slot,g.grp),'[]'::jsonb)
  into v_rows
  from generate_series(0,5) as offset_day(day_index)
  cross join generate_series(1,12) as t(slot)
  cross join (values('A'),('B')) as g(grp)
  cross join lateral (
    select (p_week_start+offset_day.day_index)::date as day
  ) d
  cross join lateral (
    select extract(isodow from d.day)::integer as weekday,
      private.olli_schedule_group_is_enabled(
        v_session.academy_id,v_division,
        extract(isodow from d.day)::integer,t.slot,d.day) as is_split
  ) context
  cross join lateral (
    select
      (select count(*)
        from public.olli_schedule_enrollments e
        join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
        where e.academy_id=v_session.academy_id and s.division=v_division
          and s.status in ('active', 'paused') and not s.is_deleted
          and e.status='active' and e.weekday=context.weekday
          and e.time_slot=t.slot
          and (not context.is_split
            or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=g.grp)
          and e.effective_from<=d.day
          and (e.effective_to is null or e.effective_to>=d.day)
          and not exists (
            select 1 from private.olli_schedule_attendance_session_overrides a
              where a.academy_id=v_session.academy_id and a.student_id=e.student_id
                and a.session_date=d.day and a.time_slot=t.slot
                and a.session_kind='regular' and s.status = 'active' and a.status = 'absent'
                and (not context.is_split or upper(coalesce(nullif(btrim(a.class_group),''),'A'))=g.grp)
          )
      ) as regular_count,
      (select count(*)
        from public.olli_schedule_one_time_sessions o
        left join public.students s on s.id=o.student_id
        where o.academy_id=v_session.academy_id
          and coalesce(s.division,o.guest_division)=v_division
          and (o.student_id is null or (s.status='active' and not s.is_deleted))
          and o.session_date=d.day and o.time_slot=t.slot
          and o.status<>'cancelled'
          and (not context.is_split or o.class_group=g.grp)
      ) as once_count,
      exists(select 1
        from public.olli_schedule_enrollments e
        where e.academy_id=v_session.academy_id
          and e.student_id=v_session.student_id
          and e.status='active' and e.weekday=context.weekday
          and e.time_slot=t.slot
          and e.effective_from<=d.day
          and (e.effective_to is null or e.effective_to>=d.day)
      ) as own_regular,
      exists(select 1
        from public.olli_schedule_one_time_sessions o
        where o.academy_id=v_session.academy_id
          and o.student_id=v_session.student_id
          and o.session_date=d.day and o.time_slot=t.slot
          and o.status<>'cancelled'
      ) as own_once,
      exists(select 1
        from public.olli_schedule_one_time_sessions o
        join public.students s on s.id=o.student_id
        where o.academy_id=v_session.academy_id
          and o.student_id<>v_session.student_id
          and s.division=v_division
          and s.status='active' and not s.is_deleted
          and o.session_type='makeup'
          and o.status<>'cancelled'
          and o.session_date=d.day and o.time_slot=t.slot
          and (not context.is_split or o.class_group=g.grp)
      ) as other_makeup
  ) counts
  where private.olli_schedule_slot_is_valid(
        v_session.academy_id,v_division,context.weekday,t.slot)
    and (g.grp='A' or context.is_split);

  return jsonb_build_object(
    'ok',true,'week_start',p_week_start,'slots',v_rows);
end;
$function$;

-- Baseline olli_schedule_add_guest_entry (p_session_token text, p_academy_id uuid, p_guest_name text, p_division text, p_entry_type text, p_session_date date, p_time_slot integer, p_class_group text); definition MD5 b8042cdc23553fe627c9fc120ef83274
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

-- Baseline olli_schedule_add_one_time (p_session_token text, p_academy_id uuid, p_student_id uuid, p_session_date date, p_time_slot integer, p_note text, p_class_group text); definition MD5 4ff55a5e6fc0693b24a6b9c81dda396d
CREATE OR REPLACE FUNCTION public.olli_schedule_add_one_time(p_session_token text, p_academy_id uuid, p_student_id uuid, p_session_date date, p_time_slot integer, p_note text, p_class_group text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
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

  if v_occupancy >= v_capacity then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true);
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

-- Baseline olli_schedule_availability_horizon_legacy_v1 (p_session_token text, p_academy_id uuid, p_start_date date, p_end_date date); definition MD5 81636389e3472bf0c022dd71c4fae212
CREATE OR REPLACE FUNCTION public.olli_schedule_availability_horizon_legacy_v1(p_session_token text, p_academy_id uuid, p_start_date date, p_end_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start date := coalesce(p_start_date, current_date);
  v_end date := coalesce(p_end_date, coalesce(p_start_date, current_date) + 365);
  v_enrollments jsonb;
  v_one_time jsonb;
  v_class_splits jsonb;
  v_kinder_merges jsonb;
  v_class_teachers jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '시간표를 볼 권한이 없습니다.');
  end if;

  if v_end < v_start or v_end > v_start + 370 then
    return jsonb_build_object('ok', false, 'message', '시간표 조회 범위를 확인해 주세요.');
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.weekday, x.time_slot, x.student_name), '[]'::jsonb)
  into v_enrollments
  from (
    select
      e.id,
      e.student_id,
      s.name as student_name,
      s.division,
      e.weekday,
      e.time_slot,
      coalesce(nullif(upper(trim(e.class_group)), ''), 'A') as class_group,
      e.session_order,
      e.effective_from,
      e.effective_to,
      e.source,
      s.status as student_status,
      s.paused_at
    from public.olli_schedule_enrollments e
    join public.students s on s.id = e.student_id and s.academy_id = e.academy_id
    where e.academy_id = p_academy_id
      and e.status = 'active'
      and e.effective_from <= v_end
      and (e.effective_to is null or e.effective_to >= v_start)
      and s.status in ('active', 'paused')
      and coalesce(s.is_deleted, false) = false
  ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.session_date, x.time_slot, x.student_name), '[]'::jsonb)
  into v_one_time
  from (
    select
      o.id,
      o.student_id,
      coalesce(s.name, o.guest_name) as student_name,
      coalesce(s.division, o.guest_division) as division,
      (o.student_id is null) as is_guest,
      o.session_date,
      o.time_slot,
      coalesce(nullif(upper(trim(o.class_group)), ''), 'A') as class_group,
      o.session_type,
      o.status
    from public.olli_schedule_one_time_sessions o
    left join public.students s on s.id = o.student_id
    where o.academy_id = p_academy_id
      and o.session_date between v_start and v_end
      and o.status <> 'cancelled'
      and (
        o.student_id is null
        or (s.status = 'active' and coalesce(s.is_deleted, false) = false)
      )
  ) x;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('weekday', s.weekday, 'time_slot', s.time_slot)
      order by s.weekday, s.time_slot
    ),
    '[]'::jsonb
  )
  into v_class_splits
  from public.olli_schedule_class_splits s
  where s.academy_id = p_academy_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('weekday', m.weekday, 'time_slot', m.time_slot)
      order by m.weekday, m.time_slot
    ),
    '[]'::jsonb
  )
  into v_kinder_merges
  from public.olli_schedule_kinder_class_merges m
  where m.academy_id = p_academy_id;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.division, x.weekday, x.time_slot, x.class_group), '[]'::jsonb)
  into v_class_teachers
  from (
    select
      ct.division,
      ct.weekday,
      ct.time_slot,
      coalesce(nullif(upper(trim(ct.class_group)), ''), 'A') as class_group,
      ct.teacher_member_id,
      coalesce(ct.teacher_name, '') as teacher_name
    from public.olli_schedule_class_teachers ct
    where ct.academy_id = p_academy_id
  ) x;

  return jsonb_build_object(
    'ok', true,
    'start_date', v_start,
    'end_date', v_end,
    'elementary_capacity',
      coalesce((select st.elementary_capacity from public.olli_schedule_settings st where st.academy_id = p_academy_id), 5),
    'kinder_capacity', 5,
    'enrollments', v_enrollments,
    'one_time_sessions', v_one_time,
    'class_splits', v_class_splits,
    'kinder_class_merges', v_kinder_merges,
    'class_teachers', v_class_teachers
  );
end;
$function$;

-- Baseline olli_schedule_availability_slots (p_session_token text, p_academy_id uuid, p_start_date date, p_end_date date, p_division text, p_purpose text); definition MD5 a6e19c5ec41bc1eb4568c7f60870799f
CREATE OR REPLACE FUNCTION public.olli_schedule_availability_slots(p_session_token text, p_academy_id uuid, p_start_date date, p_end_date date, p_division text, p_purpose text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start date := coalesce(p_start_date, current_date);
  v_end date := coalesce(p_end_date, p_start_date, current_date);
  v_division text := lower(btrim(coalesce(p_division, '')));
  v_purpose text := lower(btrim(coalesce(p_purpose, 'regular')));
  v_mode text;
  v_capacity integer;
  v_slots jsonb;
  v_closed_dates jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '시간표 가용성을 볼 권한이 없습니다.');
  end if;
  if v_division not in ('elementary', 'kinder') then
    return jsonb_build_object('ok', false, 'message', '초등부 또는 유치부를 확인해 주세요.');
  end if;
  if v_purpose not in ('regular', 'makeup', 'trial', 'wait') then
    return jsonb_build_object('ok', false, 'message', '시간표 가용성 조회 목적을 확인해 주세요.');
  end if;
  if v_start < current_date or v_end < v_start or v_end > v_start + 31 then
    return jsonb_build_object('ok', false, 'message', '시간표 가용성 조회 기간을 확인해 주세요.');
  end if;

  v_mode := private.olli_schedule_timetable_mode(p_academy_id);
  v_capacity := private.olli_schedule_capacity(p_academy_id, v_division);

  with dates as (
    select gs::date as session_date
    from generate_series(v_start::timestamp, v_end::timestamp, interval '1 day') gs
  ),
  base_slots as (
    select d.session_date, extract(isodow from d.session_date)::integer as weekday, t.time_slot
    from dates d cross join generate_series(1, 12) as t(time_slot)
    where extract(isodow from d.session_date)::integer between 1 and 6
      and private.olli_schedule_slot_is_valid(
        p_academy_id,v_division,extract(isodow from d.session_date)::integer,t.time_slot
      )
      and not private.olli_schedule_is_closed_day(p_academy_id, d.session_date)
  ),
  grouped_slots as (
    select b.session_date,b.weekday,b.time_slot,g.class_group,
      private.olli_schedule_group_is_enabled(
        p_academy_id,v_division,b.weekday,b.time_slot,b.session_date
      ) as group_enabled
    from base_slots b cross join (values ('A'::text), ('B'::text)) as g(class_group)
    where g.class_group='A'
       or private.olli_schedule_group_is_enabled(
            p_academy_id,v_division,b.weekday,b.time_slot,b.session_date
          )
  ),
  counted as (
    select g.*,
      (
        select count(*)::integer
        from public.olli_schedule_enrollments e
        join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
        where e.academy_id=p_academy_id
          and s.status in ('active', 'paused')
          and coalesce(s.is_deleted,false)=false
          and s.division=v_division
          and e.weekday=g.weekday
          and e.time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=g.class_group)
          and e.status='active'
          and e.effective_from<=g.session_date
          and (e.effective_to is null or e.effective_to>=g.session_date)
      ) as regular_count,
      case when v_purpose='makeup' then (
        select count(*)::integer
        from public.olli_schedule_enrollments e
        join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
        where e.academy_id=p_academy_id
          and s.status = 'active'
          and coalesce(s.is_deleted,false)=false
          and s.division=v_division
          and e.weekday=g.weekday
          and e.time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=g.class_group)
          and e.status='active'
          and e.effective_from<=g.session_date
          and (e.effective_to is null or e.effective_to>=g.session_date)
          and exists (
            select 1
            from private.olli_schedule_attendance_session_overrides a
            where a.academy_id=p_academy_id
              and a.student_id=e.student_id
              and a.session_date=g.session_date
              and a.time_slot=g.time_slot
              and (not g.group_enabled or upper(coalesce(nullif(btrim(a.class_group),''),'A'))=g.class_group)
              and a.session_kind='regular'
              and a.status='absent'
          )
      ) else 0 end as absent_count,
      (
        select count(*)::integer
        from public.olli_schedule_one_time_sessions o
        left join public.students s on s.id=o.student_id
        where o.academy_id=p_academy_id
          and coalesce(s.division,o.guest_division)=v_division
          and o.session_date=g.session_date
          and o.time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(o.class_group),''),'A'))=g.class_group)
          and o.status<>'cancelled'
          and coalesce(o.session_type,'makeup')<>'trial'
      ) as makeup_count,
      (
        select count(*)::integer
        from public.olli_schedule_one_time_sessions o
        left join public.students s on s.id=o.student_id
        where o.academy_id=p_academy_id
          and coalesce(s.division,o.guest_division)=v_division
          and o.session_date=g.session_date
          and o.time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(o.class_group),''),'A'))=g.class_group)
          and o.status<>'cancelled'
          and o.session_type='trial'
      ) as trial_count,
      (
        select count(*)::integer
        from public.olli_schedule_waitlist w
        where w.academy_id=p_academy_id
          and w.target_division=v_division
          and w.target_weekday=g.weekday
          and w.target_time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(w.target_class_group),''),'A'))=g.class_group)
          and w.status in ('waiting','offered')
      ) as waitlist_count,
      exists (
        select 1
        from public.olli_schedule_class_teachers ct
        where ct.academy_id=p_academy_id
          and ct.division=v_division
          and ct.weekday=g.weekday
          and ct.time_slot=g.time_slot
          and (not g.group_enabled or upper(coalesce(nullif(btrim(ct.class_group),''),'A'))=g.class_group)
      ) as teacher_exists
    from grouped_slots g
  ),
  calculated as (
    select c.*,
      greatest(0,c.regular_count-c.absent_count) as effective_regular_count,
      c.makeup_count+c.trial_count as one_time_count
    from counted c
  ),
  final_slots as (
    select c.*,
      c.effective_regular_count+c.one_time_count as occupancy,
      greatest(0,v_capacity-(c.effective_regular_count+c.one_time_count)) as remaining
    from calculated c
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date',f.session_date,'weekday',f.weekday,'time_slot',f.time_slot,
      'class_group',f.class_group,'grouped',f.group_enabled,'capacity',v_capacity,
      'regular_count',f.regular_count,'absent_count',f.absent_count,
      'effective_regular_count',f.effective_regular_count,
      'makeup_count',f.makeup_count,'trial_count',f.trial_count,
      'one_time_count',f.one_time_count,'occupancy',f.occupancy,'remaining',f.remaining,
      'waitlist_count',f.waitlist_count,'waitlist_open',f.waitlist_count=0,
      'class_full',f.remaining<=0,
      'available',case when v_purpose='wait' then f.waitlist_count=0 else f.remaining>0 end
    ) order by f.session_date,f.time_slot,f.class_group
  ),'[]'::jsonb)
  into v_slots
  from final_slots f
  where f.regular_count+f.one_time_count>0 or f.teacher_exists;

  with dates as (
    select gs::date as session_date
    from generate_series(v_start::timestamp,v_end::timestamp,interval '1 day') gs
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date',d.session_date,
      'reason',case when extract(isodow from d.session_date)::integer=7 then '일요일' else '휴원일' end
    ) order by d.session_date
  ),'[]'::jsonb)
  into v_closed_dates
  from dates d
  where extract(isodow from d.session_date)::integer=7
     or private.olli_schedule_is_closed_day(p_academy_id,d.session_date);

  return jsonb_build_object(
    'ok',true,'start_date',v_start,'end_date',v_end,'division',v_division,
    'purpose',v_purpose,'timetable_mode',v_mode,'capacity',v_capacity,
    'slots',v_slots,'slot_count',jsonb_array_length(v_slots),'closed_dates',v_closed_dates
  );
end;
$function$;

-- Baseline olli_schedule_cancel_temporary_move_v1 (p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_return_date date, p_return_time integer, p_return_group text); definition MD5 7d927a8e2bdf0e19b8d348f4ebecb6e4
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
        join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
        where e.academy_id=p_academy_id and s.division=v_source_division
          and s.status in ('active', 'paused') and not coalesce(s.is_deleted,false)
          and e.weekday=v_source.weekday and e.time_slot=v_source.time_slot
          and (not v_source_split or upper(coalesce(nullif(btrim(e.class_group),''),'A'))=v_capacity_group)
          and e.status='active' and e.effective_from<=v_source_date
          and (e.effective_to is null or e.effective_to>=v_source_date)
          and e.id<>v_source.id
          and not exists (select 1 from private.olli_schedule_attendance_session_overrides a
            where a.academy_id=p_academy_id and a.student_id=e.student_id
              and a.session_date=v_source_date and a.time_slot=e.time_slot
              and upper(coalesce(nullif(btrim(a.class_group),''),'A'))=upper(coalesce(nullif(btrim(e.class_group),''),'A'))
              and a.session_kind='regular' and s.status = 'active' and a.status = 'absent'))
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

-- Baseline olli_schedule_change (p_session_token text, p_academy_id uuid, p_student_id uuid, p_source_enrollment_id uuid, p_target_weekday integer, p_target_time_slot integer, p_effective_date date, p_change_type text, p_allow_wait boolean, p_target_class_group text); definition MD5 039f535da2158964b279a65bb5daae9d
CREATE OR REPLACE FUNCTION public.olli_schedule_change(p_session_token text, p_academy_id uuid, p_student_id uuid, p_source_enrollment_id uuid, p_target_weekday integer, p_target_time_slot integer, p_effective_date date, p_change_type text, p_allow_wait boolean, p_target_class_group text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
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

  if v_occupancy >= v_capacity then
    if not coalesce(p_allow_wait,true) then
      return jsonb_build_object('ok',false,'message','선택한 시간의 정원이 가득 찼습니다.','full',true);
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

-- Baseline olli_schedule_resolve_waitlist_legacy_ab_v2 (p_session_token text, p_academy_id uuid, p_waitlist_id uuid, p_action text, p_effective_date date); definition MD5 4faa837fd0f93c9fa9f310c5b182cf91
CREATE OR REPLACE FUNCTION public.olli_schedule_resolve_waitlist_legacy_ab_v2(p_session_token text, p_academy_id uuid, p_waitlist_id uuid, p_action text, p_effective_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_wait public.olli_schedule_waitlist%rowtype;
  v_source public.olli_schedule_enrollments%rowtype;
  v_division text;
  v_class_group text;
  v_capacity integer;
  v_occupancy integer;
  v_effective date := coalesce(p_effective_date,current_date);
  v_target_id uuid;
  v_change_id uuid;
  v_target_order smallint;
  v_existing_count integer;
  v_existing_id uuid;
  v_existing_order smallint;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','대기 명단을 변경할 권한이 없습니다.');
  end if;
  select * into v_wait
  from public.olli_schedule_waitlist w
  where w.id=p_waitlist_id and w.academy_id=p_academy_id and w.status in('waiting','offered')
  for update;
  if not found then return jsonb_build_object('ok',false,'message','대기 정보를 찾을 수 없습니다.'); end if;
  if p_action='cancel' then
    update public.olli_schedule_waitlist set status='cancelled',resolved_at=now(),updated_at=now() where id=v_wait.id;
    return jsonb_build_object('ok',true,'result','cancelled');
  end if;
  if p_action<>'accept' then return jsonb_build_object('ok',false,'message','대기 처리 방법을 확인해 주세요.'); end if;
  if v_effective<current_date then return jsonb_build_object('ok',false,'message','지난 날짜로는 입장시킬 수 없습니다.'); end if;

  select s.division into v_division
  from public.students s
  where s.id=v_wait.student_id and s.academy_id=p_academy_id and s.status = 'active'
    and coalesce(s.is_deleted, false) = false;
  if v_division is null then return jsonb_build_object('ok',false,'message','학생을 찾을 수 없습니다.'); end if;
  v_class_group := case
    when private.olli_schedule_group_is_enabled(p_academy_id,v_division,v_wait.target_weekday,v_wait.target_time_slot,private.olli_schedule_first_occurrence_on_or_after(v_effective,v_wait.target_weekday))
      then coalesce(v_wait.target_class_group,'A')
    else 'A'
  end;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text||':'||v_wait.target_weekday::text||':'||v_wait.target_time_slot::text||':'||v_class_group,0
  ));
  v_capacity := private.olli_schedule_capacity(p_academy_id,v_division);
  select count(*) into v_occupancy
  from public.olli_schedule_enrollments e
  join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
  where e.academy_id=p_academy_id and s.division=v_division
  and s.status in ('active', 'paused')
  and coalesce(s.is_deleted, false) = false
    and e.weekday=v_wait.target_weekday and e.time_slot=v_wait.target_time_slot
    and e.class_group=v_class_group and e.status='active'
    and e.effective_from<=v_effective and(e.effective_to is null or e.effective_to>=v_effective);
  if v_occupancy>=v_capacity then
    return jsonb_build_object('ok',false,'message','아직 입장 가능한 자리가 없습니다.','full',true);
  end if;

  if v_wait.request_type='move' then
    select * into v_source
    from public.olli_schedule_enrollments e
    where e.id=v_wait.source_enrollment_id and e.academy_id=p_academy_id
      and e.student_id=v_wait.student_id and e.status='active';
    if not found then return jsonb_build_object('ok',false,'message','기존 수업 정보를 찾을 수 없습니다.'); end if;
    v_target_order := v_source.session_order;
    if v_effective<=v_source.effective_from then
      update public.olli_schedule_enrollments set status='cancelled',updated_at=now() where id=v_source.id;
    else
      update public.olli_schedule_enrollments set effective_to=v_effective-1,updated_at=now() where id=v_source.id;
    end if;
  else
    select count(*) into v_existing_count
    from public.olli_schedule_enrollments e
    where e.academy_id=p_academy_id and e.student_id=v_wait.student_id and e.status='active'
      and e.effective_from<=v_effective and(e.effective_to is null or e.effective_to>=v_effective);
    if v_existing_count=0 then
      v_target_order:=1;
    elsif v_existing_count=1 then
      select e.id,e.session_order into v_existing_id,v_existing_order
      from public.olli_schedule_enrollments e
      where e.academy_id=p_academy_id and e.student_id=v_wait.student_id and e.status='active'
        and e.effective_from<=v_effective and(e.effective_to is null or e.effective_to>=v_effective)
      limit 1;
      if v_existing_order is null or v_existing_order not in(1,2) then
        v_existing_order:=1;
        update public.olli_schedule_enrollments set session_order=1,updated_at=now() where id=v_existing_id;
      end if;
      v_target_order:=(3-v_existing_order)::smallint;
    else
      v_target_order:=null;
    end if;
  end if;

  insert into public.olli_schedule_enrollments(
    academy_id,student_id,weekday,time_slot,class_group,session_order,effective_from,source
  ) values (
    p_academy_id,v_wait.student_id,v_wait.target_weekday,v_wait.target_time_slot,v_class_group,v_target_order,v_effective,'waitlist'
  ) returning id into v_target_id;

  insert into public.olli_schedule_changes(
    academy_id,student_id,change_type,source_enrollment_id,target_enrollment_id,
    target_class_group,effective_date,status,waitlist_id
  ) values (
    p_academy_id,v_wait.student_id,v_wait.request_type,
    case when v_wait.request_type='move' then v_wait.source_enrollment_id else null end,
    v_target_id,v_class_group,v_effective,
    case when v_effective<=current_date then'applied'else'scheduled'end,v_wait.id
  ) returning id into v_change_id;

  update public.olli_schedule_waitlist set status='accepted',resolved_at=now(),updated_at=now() where id=v_wait.id;
  if v_effective<=current_date then perform private.olli_schedule_sync_student(v_wait.student_id,current_date); end if;
  return jsonb_build_object('ok',true,'result','accepted','change_id',v_change_id);
end;
$function$;

-- Baseline olli_schedule_update_one_time_date_legacy_ab_v2 (p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_session_date date); definition MD5 1ad5e90e515d76b157026abcefe7ec9d
CREATE OR REPLACE FUNCTION public.olli_schedule_update_one_time_date_legacy_ab_v2(p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_session_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item public.olli_schedule_one_time_sessions%rowtype;
  v_division text;
  v_class_group text;
  v_capacity integer;
  v_weekday integer;
  v_occupancy integer;
  v_account_id uuid;
  v_type_label text;
  v_identity_key text;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) then
    return jsonb_build_object('ok', false, 'message', '1회 수업 날짜를 변경할 권한이 없습니다.');
  end if;

  if p_one_time_session_id is null or p_session_date is null or p_session_date < current_date then
    return jsonb_build_object('ok', false, 'message', '변경할 날짜를 확인해 주세요.');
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

  v_type_label := case when v_item.session_type = 'trial' then '체험' else '보강' end;

  if p_session_date = v_item.session_date then
    return jsonb_build_object(
      'ok', true,
      'result', 'unchanged',
      'one_time_session_id', v_item.id,
      'session_date', v_item.session_date,
      'unchanged', true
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
    return jsonb_build_object('ok', false, 'message', '출결 정보가 있는 보강은 날짜를 변경할 수 없습니다.');
  end if;

  v_weekday := extract(isodow from p_session_date)::integer;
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

  if (v_division = 'elementary' and v_weekday = 6 and v_item.time_slot not in (10, 11, 12))
     or (v_division = 'elementary' and v_weekday <> 6 and v_item.time_slot not between 1 and 6)
     or (v_division = 'kinder' and v_item.time_slot not in (4, 5)) then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜에는 현재 ' || v_type_label || ' 시간으로 수업할 수 없습니다.');
  end if;

  v_class_group := upper(coalesce(nullif(btrim(v_item.class_group), ''), 'A'));
  if not private.olli_schedule_group_is_enabled(p_academy_id, v_division, v_weekday, v_item.time_slot, p_session_date) then
    v_class_group := 'A';
  elsif v_class_group not in ('A', 'B') then
    return jsonb_build_object('ok', false, 'message', '수업 반 정보를 확인해 주세요.');
  end if;

  v_identity_key := case
    when v_item.student_id is not null then 'student:' || v_item.student_id::text
    else 'guest:' || lower(btrim(v_item.guest_name))
  end;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || v_item.session_type || ':' || v_identity_key || ':' || p_session_date::text || ':' || v_item.time_slot::text,
    0
  ));

  if v_item.student_id is not null then
    if exists (
      select 1
      from public.olli_schedule_one_time_sessions o
      where o.academy_id = p_academy_id
        and o.student_id = v_item.student_id
        and o.session_date = p_session_date
        and o.time_slot = v_item.time_slot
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
        and o.session_date = p_session_date
        and o.time_slot = v_item.time_slot
        and upper(coalesce(nullif(btrim(o.class_group), ''), 'A')) = v_class_group
        and o.status <> 'cancelled'
        and o.id <> v_item.id
    ) then
      return jsonb_build_object('ok', false, 'message', '같은 날짜와 시간에 이미 등록된 체험수업이 있습니다.');
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':' || p_session_date::text || ':' || v_item.time_slot::text || ':' || v_class_group,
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
        and e.time_slot = v_item.time_slot
        and e.class_group = v_class_group
        and e.status = 'active'
        and e.effective_from <= p_session_date
        and (e.effective_to is null or e.effective_to >= p_session_date)
        and not exists (
          select 1
          from private.olli_schedule_attendance_session_overrides a
          where a.academy_id = p_academy_id
            and a.student_id = e.student_id
            and a.session_date = p_session_date
            and a.time_slot = v_item.time_slot
            and upper(coalesce(nullif(btrim(a.class_group), ''), 'A')) = v_class_group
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
        and o.time_slot = v_item.time_slot
        and o.class_group = v_class_group
        and o.status <> 'cancelled'
        and o.id <> v_item.id)
  into v_occupancy;

  if v_capacity is not null and v_occupancy >= v_capacity then
    return jsonb_build_object('ok', false, 'message', '선택한 날짜와 시간의 정원이 가득 찼습니다.', 'full', true);
  end if;

  v_account_id := public.olli_account_id_from_session(p_session_token);
  perform set_config('olli.actor_account_id', v_account_id::text, true);
  perform set_config(
    'olli.schedule_action',
    case when v_item.session_type = 'trial' then 'trial_date_change' else 'makeup_date_change' end,
    true
  );

  update public.olli_schedule_one_time_sessions
  set session_date = p_session_date,
      class_group = v_class_group,
      updated_at = now()
  where id = v_item.id
    and academy_id = p_academy_id;

  return jsonb_build_object(
    'ok', true,
    'result', 'updated',
    'session_type', v_item.session_type,
    'one_time_session_id', v_item.id,
    'old_session_date', v_item.session_date,
    'session_date', p_session_date,
    'unchanged', false
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'message', '같은 날짜와 시간에 이미 등록된 수업이 있습니다.');
end;
$function$;

-- Baseline olli_schedule_update_one_time_session (p_session_token text, p_academy_id uuid, p_one_time_session_id uuid, p_session_date date, p_time_slot integer, p_class_group text); definition MD5 9d71bae94efb8632a5a65319a1a03690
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
       join public.students s on s.id=e.student_id and s.academy_id=e.academy_id
      where e.academy_id = p_academy_id
        and s.division = v_division
        and s.status in ('active', 'paused')
        and coalesce(s.is_deleted, false) = false
        and e.weekday = v_weekday
        and e.time_slot = v_target_time
        and (not v_group_enabled or upper(coalesce(nullif(btrim(e.class_group), ''), 'A')) = v_target_group)
        and e.status = 'active'
        and e.effective_from <= v_target_date
        and (e.effective_to is null or e.effective_to >= v_target_date)
        and (
          s.status = 'paused'
          or (v_item.session_type = 'trial'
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

-- Baseline olli_schedule_week_legacy_v1 (p_session_token text, p_academy_id uuid, p_week_start date); definition MD5 e9d80002c0b07e19b56d0fc0beccee75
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
           s.status as student_status, s.paused_at,
           ct.teacher_member_id, coalesce(ct.teacher_name, '') as teacher_name
    from public.olli_schedule_enrollments e
    join public.students s on s.id = e.student_id and s.academy_id = e.academy_id
    left join public.olli_schedule_class_teachers ct
      on ct.academy_id = e.academy_id
     and ct.division = s.division
     and ct.weekday = e.weekday
     and ct.time_slot = e.time_slot
     and ct.class_group = coalesce(nullif(upper(trim(e.class_group)), ''), 'A')
    where e.academy_id = p_academy_id and e.status = 'active'
      and e.effective_from <= v_week_end
      and (e.effective_to is null or e.effective_to >= v_week_start)
      and s.status in ('active', 'paused')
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
      and s.status = 'active'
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

