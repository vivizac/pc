-- Team Chat uses Olli account sessions, including callers using the public API key.
-- Keep the retry receipt internal and verify the original academy message before any write.
create table private.olli_team_chat_enrollment_receipts (
  academy_id uuid not null,
  source_message_id bigint not null,
  student_id uuid not null,
  first_class_date date not null,
  primary key (academy_id, source_message_id)
);
alter table private.olli_team_chat_enrollment_receipts enable row level security;
revoke all on private.olli_team_chat_enrollment_receipts from public, anon, authenticated;

create function public.olli_team_chat_register_student(
  p_session_token text,
  p_academy_id uuid,
  p_source_message_id bigint,
  p_student jsonb,
  p_pairs jsonb,
  p_phone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_student->>'name', ''));
  v_division text := coalesce(p_student->>'division', '');
  v_age text := nullif(p_student->>'age', '');
  v_grade text := nullif(p_student->>'grade', '');
  v_date date;
  v_first_date date;
  v_pair_date date;
  v_pair jsonb;
  v_pairs jsonb := '[]'::jsonb;
  v_weekday integer;
  v_group text;
  v_split boolean;
  v_hour integer;
  v_minute integer;
  v_period text;
  v_slots integer[];
  v_horizon jsonb;
  v_capacity integer;
  v_regular integer;
  v_makeup integer;
  v_trial integer;
  v_conflict_date date;
  v_conflict_reason text;
  v_reason text;
  v_slot integer;
  v_id uuid;
  v_result jsonb;
begin
  if not private.olli_schedule_can_access(p_session_token, p_academy_id) or not exists (
    select 1
    from public.olli_team_chat_messages m
    join public.academy_members member on member.id = m.sender_member_id and member.academy_id = m.academy_id
    join public.academies a on a.id = m.academy_id
    where m.id = p_source_message_id
      and m.academy_id = p_academy_id
      and a.status = 'active' and a.deleted_at is null
      and member.status = 'active'
      and member.account_id = public.olli_account_id_from_session(p_session_token)
      and m.message_type = 'text' and m.deleted_at is null
      and m.body ~ '^@올리[[:space:]]'
      and m.body ~ '(신규[[:space:]]*(학생[[:space:]]*)?등록|신입(생)?[[:space:]]*등록|새[[:space:]]*학생[[:space:]]*등록)'
      and m.body ~ '(해[[:space:]]*(줘|주세요|주십시오)|부탁(해요|합니다|드립니다|해[[:space:]]*줘)?|등록(해[[:space:]]*)?요청)[[:space:]]*[.!]?$'
      and m.body !~ '[?？]|가능|자리|조회|알려|확인|체험|보강|대기|취소|말고|하지[[:space:]]*마'
  ) then
    return jsonb_build_object('ok', false, 'message', '현재 학원의 본인 신규등록 요청을 찾지 못했어요.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('team_chat_enrollment:' || p_academy_id || ':' || p_source_message_id, 0));
  select r.student_id, r.first_class_date into v_id, v_first_date
  from private.olli_team_chat_enrollment_receipts r
  where r.academy_id = p_academy_id and r.source_message_id = p_source_message_id;
  if found then
    return jsonb_build_object('ok', true, 'student_id', v_id, 'first_class_date', v_first_date);
  end if;

  if char_length(v_name) not between 2 and 80
    or v_division not in ('kinder','elementary')
    or (v_age is not null and v_age !~ '^([1-9]|1[0-9])$')
    or (v_grade is not null and v_grade !~ '^[1-6]$')
    or (v_division = 'kinder' and (v_age is null or v_grade is not null))
    or (v_division = 'elementary' and v_age is null and v_grade is null)
    or coalesce(p_student->>'enrolled_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(p_pairs) is distinct from 'array'
  then
    return jsonb_build_object('ok', false, 'message', '이름, 나이 또는 학년, 신규등록 날짜, 수업 요일과 시간을 확인해 주세요.');
  end if;
  v_date := (p_student->>'enrolled_at')::date;
  if v_date < (now() at time zone 'Asia/Seoul')::date or extract(year from v_date) > 2100
    or jsonb_array_length(p_pairs) not between 1 and 2 then
    return jsonb_build_object('ok', false, 'message', '오늘 이후 신규등록 날짜와 수업 요일·시간을 확인해 주세요.');
  end if;
  if p_phone is null and p_student->>'phone_redacted' = 'true' then
    return jsonb_build_object('ok',false,'message','이전 메시지의 연락처는 비공개 처리됐어요. 등록되지 않았으면 연락처를 포함해 다시 요청해 주세요.');
  end if;
  if p_phone is not null then
    if p_phone !~ '^01[016789][0-9]{7,8}$' then
      return jsonb_build_object('ok', false, 'message', '보호자 휴대전화 번호를 확인해 주세요.');
    end if;
    perform olli_consultation_private.require_owner(p_session_token, p_academy_id);
  end if;

  -- Serialize two submissions for the same student and date. Existing rows are never overwritten.
  perform pg_advisory_xact_lock(hashtextextended('new_student:' || p_academy_id || ':' || v_name || ':' || v_date, 0));
  if exists (
    select 1 from public.students s
    where s.academy_id = p_academy_id and s.name = v_name and s.enrolled_at = v_date
      and not coalesce(s.is_deleted, false) and s.deleted_at is null
  ) then
    return jsonb_build_object('ok', false, 'message', '현재 학원에 같은 이름과 등록일의 학생이 이미 있어요.');
  end if;

  for v_pair in select value from jsonb_array_elements(p_pairs) loop
    if coalesce(v_pair->>'weekday', '') !~ '^[1-6]$'
      or coalesce(v_pair->>'hour', '') !~ '^([0-9]|1[0-9]|2[0-3])$'
      or coalesce(v_pair->>'minute', '') !~ '^[0-5]?[0-9]$'
      or coalesce(v_pair->>'group', '') not in ('','A','B')
      or coalesce(v_pair->>'period', '') not in ('','오전','오후')
    then
      return jsonb_build_object('ok', false, 'message', '수업 요일과 시간을 확인해 주세요.');
    end if;
    v_weekday := (v_pair->>'weekday')::integer;
    v_hour := (v_pair->>'hour')::integer;
    v_minute := (v_pair->>'minute')::integer;
    v_period := coalesce(v_pair->>'period', '');
    v_group := coalesce(v_pair->>'group', '');
    v_pair_date := private.olli_schedule_first_occurrence_on_or_after(v_date, v_weekday);
    select array_agg(t.slot) into v_slots
    from generate_series(1,12) t(slot)
    cross join lateral (select private.olli_schedule_time_slot_label(p_academy_id,v_division,v_weekday,t.slot) as label) l
    where private.olli_schedule_slot_is_valid(p_academy_id,v_division,v_weekday,t.slot)
      and case
        -- Saturday uses the clock hour in the registration popup.
        when v_division = 'elementary' and v_weekday = 6 then
          v_hour = t.slot and v_minute = 0
          and (v_period = '' or (v_period = '오전' and v_hour < 12) or (v_period = '오후' and v_hour = 12))
        else
          v_hour > 0 and v_period <> '오전'
          and ((v_hour % 12)::text || '시'
            || case when v_minute = 0 then '' else ' ' || v_minute::text || '분' end) = l.label
      end;
    if cardinality(v_slots) is distinct from 1 then
      return jsonb_build_object('ok', false, 'message', '현재 학원의 시간표에서 해당 수업 시간을 찾지 못했어요.');
    end if;
    v_slot := v_slots[1];
    v_split := private.olli_schedule_group_is_enabled(p_academy_id,v_division,v_weekday,v_slot,v_pair_date);
    if v_split and v_group = '' then
      return jsonb_build_object('ok', false, 'message', '이 시간은 분반 수업이에요. A반 또는 B반을 알려 주세요.');
    elsif not v_split and v_group = 'B' then
      return jsonb_build_object('ok', false, 'message', '해당 시간에는 B반이 없어요. 수업 반을 확인해 주세요.');
    end if;
    v_pairs := v_pairs || jsonb_build_array(jsonb_build_object(
      'weekday',v_weekday, 'time_slot',v_slot, 'class_group',coalesce(nullif(v_group,''),'A')
    ));
    while v_pair_date <= v_date + 364 and private.olli_schedule_is_closed_day(p_academy_id,v_pair_date) loop
      v_pair_date := v_pair_date + 7;
    end loop;
    if v_pair_date > v_date + 364 then
      return jsonb_build_object('ok', false, 'message', '수업 시작일부터 1년 이내에 진행하는 수업을 찾지 못했어요.');
    end if;
    v_first_date := least(v_first_date,v_pair_date);
  end loop;

  -- Take the same slot locks as the weekly schedule writer, in the same order.
  for v_pair in select value from jsonb_array_elements(v_pairs)
    order by (value->>'weekday')::integer, (value->>'time_slot')::integer, value->>'class_group'
  loop
    perform pg_advisory_xact_lock(hashtextextended(
      p_academy_id::text || ':' || (v_pair->>'weekday') || ':' || (v_pair->>'time_slot') || ':' || (v_pair->>'class_group'), 0
    ));
  end loop;

  v_horizon := public.olli_schedule_availability_horizon(p_session_token,p_academy_id,v_date,v_date + 364);
  if v_horizon->>'ok' is distinct from 'true' then
    return jsonb_build_object('ok',false,'message','신규등록일 이후 365일의 시간표를 조회하지 못했어요.');
  end if;
  v_capacity := private.olli_schedule_capacity(p_academy_id,v_division);
  for v_pair in select value from jsonb_array_elements(v_pairs) loop
    v_weekday := (v_pair->>'weekday')::integer;
    v_slot := (v_pair->>'time_slot')::integer;
    v_group := v_pair->>'class_group';
    v_pair_date := private.olli_schedule_first_occurrence_on_or_after(v_date,v_weekday);
    while v_pair_date <= v_date + 364 and (v_conflict_date is null or v_pair_date < v_conflict_date) loop
      if not private.olli_schedule_is_closed_day(p_academy_id,v_pair_date) then
        v_split := private.olli_schedule_group_is_enabled(p_academy_id,v_division,v_weekday,v_slot,v_pair_date);
        select count(*) into v_regular
        from jsonb_to_recordset(v_horizon->'enrollments') as e(
          division text, weekday integer, time_slot integer, class_group text, effective_from date, effective_to date
        )
        where e.division = v_division and e.weekday = v_weekday and e.time_slot = v_slot
          and (not v_split or e.class_group = v_group)
          and e.effective_from <= v_pair_date and (e.effective_to is null or e.effective_to >= v_pair_date);
        select count(*) filter (where o.session_type is distinct from 'trial'),
               count(*) filter (where o.session_type = 'trial')
        into v_makeup, v_trial
        from jsonb_to_recordset(v_horizon->'one_time_sessions') as o(
          division text, session_date date, time_slot integer, class_group text, session_type text
        )
        where o.division = v_division and o.session_date = v_pair_date and o.time_slot = v_slot
          and (not v_split or o.class_group = v_group);

        if v_group = 'B' and not v_split then
          v_reason := 'B반 운영 종료';
        elsif v_regular >= v_capacity then
          v_reason := '정규수업 정원 마감';
        elsif v_regular + v_makeup + v_trial >= v_capacity then
          v_reason := concat_ws('·', case when v_makeup > 0 then '보강' end,
            case when v_trial > 0 then '체험' end) || ' 예약으로 정원 마감';
        else
          v_reason := null;
        end if;
        if v_reason is not null then
          v_conflict_date := v_pair_date;
          v_conflict_reason := v_reason;
          exit;
        end if;
      end if;
      v_pair_date := v_pair_date + 7;
    end loop;
  end loop;
  if v_conflict_date is not null then
    return jsonb_build_object('ok',false,'message',
      format('신규등록일부터 365일 중 %s에 자리가 없어요. 사유는 %s입니다.',v_conflict_date,v_conflict_reason));
  end if;

  v_id := gen_random_uuid();
  v_result := public.olli_student_data_access(
    p_session_token, p_academy_id, 'write', 'upsert', jsonb_build_object('id',v_id),
    jsonb_build_object('name',v_name, 'division',v_division, 'enrolled_at',v_date,
      'age',coalesce(v_age,(v_grade::integer + 7)::text), 'grade',v_grade,
      'birth_year',case when v_division = 'kinder' then extract(year from v_date)::integer - v_age::integer + 1 end,
      'school_entry_year',case when v_division = 'elementary' and v_grade is not null then
        extract(year from v_date - interval '2 months')::integer - v_grade::integer + 1 end,
      'kindergarten',case when v_division = 'kinder' then left(p_student->>'kindergarten',120) end,
      'school',case when v_division = 'elementary' then left(p_student->>'school',120) end)
  );
  if v_result->>'ok' is distinct from 'true' or v_result#>>'{rows,0,id}' is distinct from v_id::text then
    raise exception using errcode='P0001', message=coalesce(v_result->>'message', '학생 정보를 저장하지 못했어요.');
  end if;

  v_result := public.olli_schedule_set_student_weekly_schedule(p_session_token,p_academy_id,v_id,v_pairs,v_date);
  if v_result->>'ok' is distinct from 'true' then
    raise exception using errcode='P0001', message=coalesce(v_result->>'message', '정규수업을 저장하지 못했어요.');
  end if;

  if p_phone is not null then
    v_result := public.olli_consultation_messages_manage(
      p_session_token,p_academy_id,'contact',
      jsonb_build_object('student_id',v_id,'phone',p_phone,'enabled',true,'confirmed',false)
    );
    if v_result->>'ok' is distinct from 'true' then
      raise exception using errcode='P0001', message='보호자 연락처를 저장하지 못했어요.';
    end if;
  end if;

  insert into private.olli_team_chat_enrollment_receipts values (p_academy_id,p_source_message_id,v_id,v_first_date);
  return jsonb_build_object('ok',true,'student_id',v_id,'first_class_date',v_first_date);
exception
  when insufficient_privilege then
    return jsonb_build_object('ok',false,'message','보호자 연락처 등록은 현재 학원의 원장 계정에서 할 수 있어요.');
  when invalid_datetime_format or datetime_field_overflow then
    return jsonb_build_object('ok',false,'message','신규등록 날짜를 확인해 주세요.');
  when raise_exception then
    return jsonb_build_object('ok',false,'message',sqlerrm);
end;
$$;

revoke all on function public.olli_team_chat_register_student(text,uuid,bigint,jsonb,jsonb,text) from public, anon, authenticated;
grant execute on function public.olli_team_chat_register_student(text,uuid,bigint,jsonb,jsonb,text) to anon, authenticated;
