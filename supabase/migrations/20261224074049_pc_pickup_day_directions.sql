-- Preserve existing day cancellations as both directions; only the dated cancellation
-- row changes. Recurring pickup/attendance/manual cell memos are untouched.
alter table private.olli_schedule_pickup_day_cancellations
  add column arrival_cancelled boolean not null default true,
  add column dropoff_cancelled boolean not null default true,
  add constraint pickup_day_has_cancelled_direction check (arrival_cancelled or dropoff_cancelled);
drop trigger olli_schedule_sync_revision_trg on private.olli_schedule_pickup_day_cancellations;
create trigger olli_schedule_sync_revision_trg
after insert or update or delete on private.olli_schedule_pickup_day_cancellations
for each row execute function private.olli_schedule_bump_sync_revision();

create function public.olli_schedule_pickup_day_cancellations_v2(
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
    select jsonb_agg(jsonb_build_object('student_id',c.student_id,'pickup_date',c.pickup_date,'class_time',c.class_time,
      'arrival_cancelled',c.arrival_cancelled,'dropoff_cancelled',c.dropoff_cancelled)
      order by c.pickup_date,c.student_id,c.class_time)
    from private.olli_schedule_pickup_day_cancellations c
    where c.academy_id=p_academy_id and c.pickup_date between p_start_date and p_end_date
  ),'[]'::jsonb));
end;
$$;
revoke all on function public.olli_schedule_pickup_day_cancellations_v2(text,uuid,date,date) from public;
grant execute on function public.olli_schedule_pickup_day_cancellations_v2(text,uuid,date,date) to anon,authenticated,service_role;

create function public.olli_schedule_set_pickup_day_cancelled_v2(
  p_session_token text,p_academy_id uuid,p_pickup_id uuid,p_pickup_date date,p_direction text,p_cancelled boolean
) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  v_pickup public.olli_schedule_pickups%rowtype;
  v_actor uuid;
  v_arrival boolean;
  v_dropoff boolean;
  v_previous_arrival boolean;
  v_previous_dropoff boolean;
begin
  if not private.olli_schedule_can_access(p_session_token,p_academy_id) then
    return jsonb_build_object('ok',false,'message','픽업을 변경할 권한이 없습니다.');
  end if;
  if p_pickup_date is distinct from (now() at time zone 'Asia/Seoul')::date or p_cancelled is null then
    return jsonb_build_object('ok',false,'message','당일 픽업만 취소하거나 다시 이용할 수 있습니다.');
  end if;
  if p_direction is null or p_direction not in ('arrival','dropoff','both') then
    return jsonb_build_object('ok',false,'message','등원 또는 하원 픽업을 선택해 주세요.');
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
  if (p_direction='arrival' and (v_pickup.is_dropoff or nullif(btrim(v_pickup.pickup_label),'') is null or v_pickup.pickup_time is null))
    or (p_direction='dropoff' and not v_pickup.is_dropoff and nullif(btrim(v_pickup.dropoff_label),'') is null) then
    return jsonb_build_object('ok',false,'message','해당 방향의 픽업이 등록되어 있지 않습니다.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_academy_id::text || ':pickup-day-cancel:' || p_pickup_date::text || ':' ||
    v_pickup.student_id::text || ':' || v_pickup.class_time::text,0));
  select arrival_cancelled,dropoff_cancelled into v_previous_arrival,v_previous_dropoff
    from private.olli_schedule_pickup_day_cancellations
    where academy_id=p_academy_id and pickup_date=p_pickup_date
      and student_id=v_pickup.student_id and class_time=v_pickup.class_time;
  v_arrival := case when p_direction in ('arrival','both') then p_cancelled else coalesce(v_previous_arrival,false) end;
  v_dropoff := case when p_direction in ('dropoff','both') then p_cancelled else coalesce(v_previous_dropoff,false) end;
  if v_arrival or v_dropoff then
    insert into private.olli_schedule_pickup_day_cancellations as c
      (academy_id,pickup_date,student_id,class_time,cancelled_by_account_id,arrival_cancelled,dropoff_cancelled)
    values(p_academy_id,p_pickup_date,v_pickup.student_id,v_pickup.class_time,v_actor,v_arrival,v_dropoff)
    on conflict (academy_id,pickup_date,student_id,class_time) do update
      set arrival_cancelled=excluded.arrival_cancelled,dropoff_cancelled=excluded.dropoff_cancelled,
          cancelled_by_account_id=excluded.cancelled_by_account_id
      where (c.arrival_cancelled,c.dropoff_cancelled) is distinct from (excluded.arrival_cancelled,excluded.dropoff_cancelled);
  else
    delete from private.olli_schedule_pickup_day_cancellations
    where academy_id=p_academy_id and pickup_date=p_pickup_date
      and student_id=v_pickup.student_id and class_time=v_pickup.class_time;
  end if;
  return jsonb_build_object('ok',true,'cancelled',p_cancelled,'pickup_date',p_pickup_date,
    'student_id',v_pickup.student_id,'class_time',v_pickup.class_time,
    'arrival_cancelled',v_arrival,'dropoff_cancelled',v_dropoff);
end;
$$;
revoke all on function public.olli_schedule_set_pickup_day_cancelled_v2(text,uuid,uuid,date,text,boolean) from public;
grant execute on function public.olli_schedule_set_pickup_day_cancelled_v2(text,uuid,uuid,date,text,boolean) to anon,authenticated,service_role;

-- Keep the previous API callable for already-open PC sessions. It only exposes
-- complete cancellation, never falsely strikes a card with an active direction.
create or replace function public.olli_schedule_pickup_day_cancellations(
  p_session_token text,p_academy_id uuid,p_start_date date,p_end_date date
) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare v_result jsonb;
begin
  v_result := public.olli_schedule_pickup_day_cancellations_v2(p_session_token,p_academy_id,p_start_date,p_end_date);
  if v_result->>'ok' <> 'true' then return v_result; end if;
  return jsonb_build_object('ok',true,'cancellations',coalesce((
    select jsonb_agg(c order by c->>'pickup_date',c->>'student_id',c->>'class_time')
    from jsonb_array_elements(v_result->'cancellations') c
    where ((c->>'arrival_cancelled')::boolean and (c->>'dropoff_cancelled')::boolean)
      or exists (
        select 1 from public.olli_schedule_pickups p
        where p.academy_id=p_academy_id and p.student_id=(c->>'student_id')::uuid
          and p.class_time=(c->>'class_time')::smallint and p.status='active'
          and p.weekday=extract(isodow from (c->>'pickup_date')::date)::integer
          and p.effective_from<=(c->>'pickup_date')::date
          and (p.effective_to is null or p.effective_to>=(c->>'pickup_date')::date)
          and (p.pickup_scope='daily' or not exists (
            select 1 from public.olli_schedule_pickups q
            where q.academy_id=p.academy_id and q.student_id=p.student_id and q.class_time=p.class_time
              and q.weekday=p.weekday and q.status='active' and q.pickup_scope='daily'
              and q.effective_from<=(c->>'pickup_date')::date
              and (q.effective_to is null or q.effective_to>=(c->>'pickup_date')::date)
          ))
          and ((p.is_dropoff or nullif(btrim(p.pickup_label),'') is null or p.pickup_time is null) or (c->>'arrival_cancelled')::boolean)
          and ((not p.is_dropoff and nullif(btrim(p.dropoff_label),'') is null) or (c->>'dropoff_cancelled')::boolean)
      )
  ),'[]'::jsonb));
end;
$$;

-- Older clients still explicitly cancel/restore both. The new writer is the
-- sole mutation implementation and retains the original authorization/lock.
create or replace function public.olli_schedule_set_pickup_day_cancelled(
  p_session_token text,p_academy_id uuid,p_pickup_id uuid,p_pickup_date date,p_cancelled boolean
) returns jsonb
language sql security definer set search_path=''
as $$
  select public.olli_schedule_set_pickup_day_cancelled_v2(
    p_session_token,p_academy_id,p_pickup_id,p_pickup_date,'both',p_cancelled);
$$;
