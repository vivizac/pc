-- An owner/manager can check a source class in a pending review. No student
-- association, eligibility decision, booking, or review state is written.
create function public.olli_automation_source_check(
  p_session_token text,p_academy_id uuid,p_event_key text,p_revision integer,
  p_student_name text,p_source_date date,p_enrollment_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  v_draft jsonb;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_check_date date;
  v_choices jsonb;
begin
  if not exists (
    select 1 from public.academy_members m join public.academies a on a.id=m.academy_id
    where m.academy_id=p_academy_id and m.account_id=public.olli_account_id_from_session(p_session_token)
      and m.status='active' and m.role in ('owner','manager') and a.status='active' and a.deleted_at is null
  ) then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;

  select i.draft into v_draft from private.olli_automation_review_inbox i
  where i.academy_id=p_academy_id and i.event_key=p_event_key and i.revision=p_revision
    and i.review_state='pending' and i.draft->>'kind' in ('makeup_preview','regular_move_preview');
  if not found then return jsonb_build_object('ok',false,'code','STALE_REVIEW'); end if;
  if coalesce(v_draft->>'division','') not in ('kinder','elementary') then
    return jsonb_build_object('ok',true,'outcome','division_required');
  end if;
  if p_source_date is null or p_source_date not between v_today-365 and v_today+365
    or p_student_name is null or length(trim(p_student_name)) not between 1 and 80
    or extract(isodow from p_source_date)=7 then
    return jsonb_build_object('ok',true,'outcome','invalid_source');
  end if;

  if v_draft->>'kind'='regular_move_preview' then
    if coalesce(v_draft->>'moveStart','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return jsonb_build_object('ok',true,'outcome','move_start_required');
    end if;
    v_check_date := (v_draft->>'moveStart')::date;
    if v_check_date not between v_today and v_today+365
      or abs(p_source_date-v_check_date)>6 then
      return jsonb_build_object('ok',true,'outcome','move_source_date_required');
    end if;
  else
    -- Validate the original regular class, not a right to a makeup.
    v_check_date := p_source_date;
    if p_source_date>v_today then return jsonb_build_object('ok',true,'outcome','invalid_source'); end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('enrollmentId',c.id,'timeLabel',c.time_label,
    'classGroup',c.class_group) order by c.time_slot,c.class_group,c.id),'[]'::jsonb)
  into v_choices from (
    select b.*,count(*) over (partition by b.time_label,b.class_group) as same_label
    from (
      select e.id,e.time_slot,e.class_group,
        private.olli_schedule_time_slot_label(p_academy_id,s.division, e.weekday::integer,e.time_slot::integer) as time_label
      from public.students s
      join public.olli_schedule_enrollments e on e.student_id=s.id and e.academy_id=s.academy_id
      where s.academy_id=p_academy_id and s.name=trim(p_student_name)
        and s.division=v_draft->>'division' and s.status='active'
        and not coalesce(s.is_deleted,false) and not coalesce(s.is_stat_only,false)
        and e.status='active' and e.weekday=extract(isodow from p_source_date)
        and e.effective_from<=least(p_source_date,v_check_date)
        and (e.effective_to is null or e.effective_to>=greatest(p_source_date,v_check_date))
        and private.olli_student_lifecycle_at_date(s.academy_id,s.id,p_source_date,s.status,s.paused_at,s.withdrawn_at,s.status_changed_at)->>'status'='active'
        and not exists (select 1 from private.olli_student_lifecycle_requests l
          where l.academy_id=s.academy_id and l.student_id=s.id and l.state in ('pending','blocked')
            and l.effective_date<=greatest(p_source_date,v_check_date))
    ) b
  ) c where c.same_label=1;
  if jsonb_array_length(v_choices)>8 then return jsonb_build_object('ok',true,'outcome','too_many_matches'); end if;
  if p_enrollment_id is not null then
    if exists(select 1 from jsonb_array_elements(v_choices) c where c->>'enrollmentId'=p_enrollment_id::text) then
      return jsonb_build_object('ok',true,'outcome','source_verified');
    end if;
    return jsonb_build_object('ok',true,'outcome','source_unverified');
  end if;
  if jsonb_array_length(v_choices)=0 then return jsonb_build_object('ok',true,'outcome','source_unverified'); end if;
  return jsonb_build_object('ok',true,'outcome','selection_required','choices',v_choices);
end;
$$;
revoke all on function public.olli_automation_source_check(text,uuid,text,integer,text,date,uuid)
  from public,anon,authenticated;
grant execute on function public.olli_automation_source_check(text,uuid,text,integer,text,date,uuid)
  to service_role;
