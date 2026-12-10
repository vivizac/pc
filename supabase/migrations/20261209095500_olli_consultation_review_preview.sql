-- Read-only consultation preflight for an existing staff-review card.
-- The public staff list RPCs can initialize settings and return personal fields.
-- Reuse the existing private slot calculator instead, without initializing anything.
create function public.olli_consultation_review_preview(
  p_session_token text,p_academy_id uuid,p_event_key text,p_revision integer,
  p_date date,p_time time,p_reservation_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  v_kind text;
  v_timezone text;
  v_start timestamptz;
  v_slots jsonb;
begin
  if not exists (
    select 1 from public.academy_members m join public.academies a on a.id=m.academy_id
    where m.academy_id=p_academy_id and m.account_id=public.olli_account_id_from_session(p_session_token)
      and m.status='active' and m.role='owner' and a.status='active' and a.deleted_at is null
  ) then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;
  perform olli_consultation_private.require_record_access(p_session_token,p_academy_id);

  select i.draft->>'noticeKind' into v_kind
  from private.olli_automation_review_inbox i
  where i.academy_id=p_academy_id and i.event_key=p_event_key and i.revision=p_revision
    and i.review_state='pending' and i.draft->>'kind'='naver_booking_notice'
    and i.draft->>'source'='gmail_naver_notice';
  if v_kind is null or v_kind not in ('request','confirmation','change','cancellation') then
    return jsonb_build_object('ok',false,'code','STALE_REVIEW');
  end if;

  -- Existing Olli reservation match requires an explicit staff-provided ID. Do not
  -- associate an email or a different appointment by name or by time alone.
  if p_reservation_id is not null then
    if exists(select 1 from public.olli_booking_reservations r
      where r.academy_id=p_academy_id and r.id=p_reservation_id and r.status='confirmed') then
      return jsonb_build_object('ok',true,'outcome','existing_reservation');
    end if;
    return jsonb_build_object('ok',true,'outcome','reference_unverified');
  end if;
  if v_kind in ('change','cancellation') then
    return jsonb_build_object('ok',true,'outcome','reference_required');
  end if;
  if p_date is null or p_time is null then
    return jsonb_build_object('ok',true,'outcome','details_required');
  end if;
  if p_date<(now() at time zone 'Asia/Seoul')::date
     or p_date>(now() at time zone 'Asia/Seoul')::date+120 then
    return jsonb_build_object('ok',true,'outcome','outside_window');
  end if;

  select s.timezone into v_timezone from public.olli_booking_settings s where s.academy_id=p_academy_id;
  if v_timezone is distinct from 'Asia/Seoul' then
    return jsonb_build_object('ok',true,'outcome','settings_unverified');
  end if;
  v_start := (p_date+p_time) at time zone v_timezone;
  if v_start<=now() then return jsonb_build_object('ok',true,'outcome','outside_window'); end if;
  if exists(select 1 from public.olli_booking_reservations r where r.academy_id=p_academy_id
    and r.status='confirmed' and r.start_at<=v_start and r.end_at>v_start) then
    return jsonb_build_object('ok',true,'outcome','time_conflict');
  end if;
  v_slots := olli_booking_private.available_slots(p_academy_id,p_date);
  if exists(select 1 from jsonb_array_elements(v_slots) s where (s->>'start_at')::timestamptz=v_start) then
    return jsonb_build_object('ok',true,'outcome','candidate');
  end if;
  return jsonb_build_object('ok',true,'outcome','slot_unavailable');
end;
$$;
revoke all on function public.olli_consultation_review_preview(text,uuid,text,integer,date,time,uuid)
  from public, anon, authenticated;
grant execute on function public.olli_consultation_review_preview(text,uuid,text,integer,date,time,uuid)
  to service_role;
