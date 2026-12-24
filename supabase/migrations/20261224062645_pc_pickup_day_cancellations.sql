-- Date-only transport cancellation is independent of attendance and recurring pickup configuration.
create table private.olli_schedule_pickup_day_cancellations (
  academy_id uuid not null references public.academies(id) on delete cascade,
  pickup_date date not null,
  student_id uuid not null,
  class_time smallint not null,
  cancelled_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (academy_id,pickup_date,student_id,class_time)
);
alter table private.olli_schedule_pickup_day_cancellations enable row level security;
revoke all on table private.olli_schedule_pickup_day_cancellations from public, anon, authenticated;
create trigger olli_schedule_sync_revision_trg
after insert or delete on private.olli_schedule_pickup_day_cancellations
for each row execute function private.olli_schedule_bump_sync_revision();

create function public.olli_schedule_pickup_day_cancellations(
  p_session_token text,p_academy_id uuid,p_start_date date,p_end_date date
) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','픽업 조회 권한이 없습니다.');
  end if;
  if p_start_date is null or p_end_date is null or p_end_date<p_start_date or p_end_date-p_start_date>31 then
    return jsonb_build_object('ok',false,'message','픽업 조회 기간을 확인해 주세요.');
  end if;
  return jsonb_build_object('ok',true,'cancellations',coalesce((
    select jsonb_agg(jsonb_build_object('student_id',c.student_id,'pickup_date',c.pickup_date,'class_time',c.class_time)
      order by c.pickup_date,c.student_id,c.class_time)
    from private.olli_schedule_pickup_day_cancellations c
    where c.academy_id=p_academy_id and c.pickup_date between p_start_date and p_end_date
  ),'[]'::jsonb));
end;
$$;
revoke all on function public.olli_schedule_pickup_day_cancellations(text,uuid,date,date) from public;
grant execute on function public.olli_schedule_pickup_day_cancellations(text,uuid,date,date) to anon,authenticated,service_role;

create function public.olli_schedule_set_pickup_day_cancelled(
  p_session_token text,p_academy_id uuid,p_pickup_id uuid,p_pickup_date date,p_cancelled boolean
) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  v_pickup public.olli_schedule_pickups%rowtype;
  v_actor uuid;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','픽업을 변경할 권한이 없습니다.');
  end if;
  if p_pickup_date is distinct from (now() at time zone 'Asia/Seoul')::date or p_cancelled is null then
    return jsonb_build_object('ok',false,'message','당일 픽업만 취소하거나 다시 이용할 수 있습니다.');
  end if;
  v_actor := public.olli_account_id_from_session(p_session_token);
  if v_actor is null then
    return jsonb_build_object('ok',false,'message','로그인 세션을 확인해 주세요.');
  end if;
  select p.* into v_pickup from public.olli_schedule_pickups p
    where p.academy_id=p_academy_id and p.id=p_pickup_id and p.status='active'
      and p.weekday=extract(isodow from p_pickup_date)::integer
      and p.effective_from<=p_pickup_date and (p.effective_to is null or p.effective_to>=p_pickup_date)
    for update;
  if not found then
    return jsonb_build_object('ok',false,'message','오늘 픽업 일정을 찾지 못했습니다. 새로고침해 주세요.');
  end if;
  -- Use the same dated occurrence key for a daily override or its weekly template.
  -- This preserves a cancellation if the pickup details are corrected on the same day.
  if v_pickup.pickup_scope='weekly' and exists (
    select 1 from public.olli_schedule_pickups p
    where p.academy_id=p_academy_id and p.student_id=v_pickup.student_id
      and p.weekday=v_pickup.weekday and p.class_time=v_pickup.class_time and p.status='active'
      and p.pickup_scope='daily' and p.effective_from<=p_pickup_date
      and (p.effective_to is null or p.effective_to>=p_pickup_date)
  ) then
    return jsonb_build_object('ok',false,'message','오늘의 별도 픽업이 등록되어 있습니다. 새로고침해 주세요.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':pickup-day-cancel:' || p_pickup_date::text || ':' ||
    v_pickup.student_id::text || ':' || v_pickup.class_time::text,0));
  if p_cancelled then
    insert into private.olli_schedule_pickup_day_cancellations(academy_id,pickup_date,student_id,class_time,cancelled_by_account_id)
    values(p_academy_id,p_pickup_date,v_pickup.student_id,v_pickup.class_time,v_actor)
    on conflict (academy_id,pickup_date,student_id,class_time) do nothing;
  else
    delete from private.olli_schedule_pickup_day_cancellations
    where academy_id=p_academy_id and pickup_date=p_pickup_date
      and student_id=v_pickup.student_id and class_time=v_pickup.class_time;
  end if;
  return jsonb_build_object('ok',true,'cancelled',p_cancelled,'pickup_date',p_pickup_date,
    'student_id',v_pickup.student_id,'class_time',v_pickup.class_time);
end;
$$;
revoke all on function public.olli_schedule_set_pickup_day_cancelled(text,uuid,uuid,date,boolean) from public;
grant execute on function public.olli_schedule_set_pickup_day_cancelled(text,uuid,uuid,date,boolean) to anon,authenticated,service_role;
