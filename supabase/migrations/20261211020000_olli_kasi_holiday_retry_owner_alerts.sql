-- Stage 4: persistent retry queue and owner-only Work/Team Chat alerts.
-- Calendar and reservation tables are never updated/deleted by this migration.
-- Existing visibility rules are preserved; only the owner-only audience is added.
alter table public.olli_team_chat_messages drop constraint olli_team_chat_messages_audience_check;
alter table public.olli_team_chat_messages add constraint olli_team_chat_messages_audience_check
 check(audience in ('all','management','owner'));

CREATE OR REPLACE FUNCTION private.olli_team_chat_message_visible_to_member(p_academy_id uuid, p_message_id bigint, p_audience text, p_member_id uuid, p_member_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p_audience='owner' then p_member_role='owner' and exists (
      select 1 from public.academy_members m
      join public.academies a on a.id=m.academy_id
      where m.id=p_member_id and m.academy_id=p_academy_id
        and m.role='owner' and m.status='active' and m.account_id is not null
        and a.status='active' and a.deleted_at is null
    )
    when exists (
      select 1
      from private.olli_teacher_payroll_statement_previews preview
      where preview.academy_id=p_academy_id
        and preview.message_id=p_message_id
    ) then exists (
      select 1
      from private.olli_teacher_payroll_statement_previews preview
      where preview.academy_id=p_academy_id
        and preview.message_id=p_message_id
        and preview.created_by_member_id=p_member_id
        and p_member_role='owner'
    )
    when exists (
      select 1
      from private.olli_teacher_payroll_notifications n
      where n.academy_id=p_academy_id
        and n.message_id=p_message_id
    ) then exists (
      select 1
      from private.olli_teacher_payroll_notifications n
      where n.academy_id=p_academy_id
        and n.message_id=p_message_id
        and (
          (
            n.statement_message_version>=1
            and n.teacher_member_id=p_member_id
          )
          or (
            n.statement_message_version=0
            and p_member_role='owner'
          )
        )
    )
    when p_audience='all' then true
    when p_audience='management' and p_member_role in ('owner','manager') then true
    else false
  end;
$function$;
-- No mention rows: legacy mention summary does not recheck current role.
-- The normal Work summary and chat list already call the visibility predicate.
-- No public broadcast/push RPC is invoked.
create table private.olli_kasi_sync_control(
 singleton boolean primary key default true check(singleton),
 cycle_day date, finished_on date, blocked_until timestamptz
);
insert into private.olli_kasi_sync_control(singleton) values(true);
create table private.olli_kasi_sync_jobs(
 year integer not null, month integer not null check(month between 1 and 12),
 cycle_day date not null, status text not null check(status in ('queued','running','retry','done')),
 next_attempt_at timestamptz not null default now(), lease uuid, lease_until timestamptz,
 error_code text, attempts integer not null default 0, primary key(year,month)
);
create table private.olli_kasi_notice_state(
 code text primary key, active boolean not null default false, last_notice_day date
);
alter table private.olli_kasi_sync_control enable row level security;
alter table private.olli_kasi_sync_jobs enable row level security;
alter table private.olli_kasi_notice_state enable row level security;
revoke all on private.olli_kasi_sync_control,private.olli_kasi_sync_jobs,private.olli_kasi_notice_state from public,anon,authenticated;
grant select,insert,update on private.olli_kasi_sync_control,private.olli_kasi_sync_jobs,private.olli_kasi_notice_state to service_role;

create or replace function private.olli_kasi_notify_owner(p_code text)
returns void language plpgsql security invoker set search_path='' as $$
declare v_body text;
begin
 v_body:=case p_code
  when 'INVALID_SERVICE_KEY' then '공휴일 자동 갱신: 인증키 또는 이용 권한 오류. 인증 정보를 확인해 주세요. 다음 날 다시 확인합니다.'
  when 'RATE_LIMIT' then '공휴일 자동 갱신: 일일 API 호출 한도 초과. 오늘의 추가 조회를 중단하고 다음 날 재시도합니다.'
  when 'INVALID_RESPONSE' then '공휴일 자동 갱신: 응답 형식 오류. 해당 월의 조회를 다음 날 재시도합니다.'
  when 'NETWORK_ERROR' then '공휴일 자동 갱신: 네트워크 또는 타임아웃 오류. 실패한 월만 다시 조회합니다.'
  when 'PARTIAL_RESPONSE' then '공휴일 자동 갱신: 일부 응답이 누락되었습니다. 해당 월만 다시 조회합니다.'
  when 'DATABASE_ERROR' then '공휴일 자동 갱신: 데이터 저장 오류. 실패한 월만 다음 날 재시도합니다.'
  when 'RECOVERED' then '공휴일 자동 갱신: 감지된 오류가 모두 해소되었습니다. 기존 공휴일 정보는 유지되었습니다.'
  else null end;
 if v_body is null then return; end if;
 insert into public.olli_team_chat_messages(academy_id,sender_name_snapshot,message_type,body,audience)
 select a.id,'올리','system',v_body || case when p_code='RECOVERED' then '' else ' 기존 공휴일과 예약 데이터는 유지됩니다.' end,'owner'
 from public.academies a
 where a.status='active' and a.deleted_at is null
 and exists(select 1 from public.academy_members m where m.academy_id=a.id and m.role='owner'
 and m.status='active' and m.account_id is not null);
end $$;
revoke all on function private.olli_kasi_notify_owner(text) from public,anon,authenticated;
grant execute on function private.olli_kasi_notify_owner(text) to service_role;

-- Called under the single control-row lock. Alert on error-type transitions only,
-- max once per type per Seoul day. A recovery is emitted only after no active failures remain.
create or replace function private.olli_kasi_refresh_notices()
returns void language plpgsql security invoker set search_path='' as $$
declare
 v_today date:=(now() at time zone 'Asia/Seoul')::date;
 v_had_errors boolean; v_has_errors boolean; v_code text;
 v_active boolean; v_last date;
begin
 select exists(select 1 from private.olli_kasi_notice_state where active and code<>'RECOVERED') into v_had_errors;
 select exists(select 1 from private.olli_kasi_sync_jobs where error_code is not null and status<>'done') into v_has_errors;
 for v_code in select distinct error_code from private.olli_kasi_sync_jobs where error_code is not null and status<>'done' loop
  insert into private.olli_kasi_notice_state(code) values(v_code) on conflict(code) do nothing;
  select active,last_notice_day into v_active,v_last from private.olli_kasi_notice_state where code=v_code;
  if not v_active and v_last is distinct from v_today then
   perform private.olli_kasi_notify_owner(v_code);
   update private.olli_kasi_notice_state set last_notice_day=v_today where code=v_code;
  end if;
  update private.olli_kasi_notice_state set active=true where code=v_code;
 end loop;
 update private.olli_kasi_notice_state n set active=false
 where n.active and n.code<>'RECOVERED'
 and not exists(select 1 from private.olli_kasi_sync_jobs j where j.error_code=n.code and j.status<>'done');
 if v_had_errors and not v_has_errors then
  insert into private.olli_kasi_notice_state(code) values('RECOVERED') on conflict(code) do nothing;
  select last_notice_day into v_last from private.olli_kasi_notice_state where code='RECOVERED';
  if v_last is distinct from v_today then
   perform private.olli_kasi_notify_owner('RECOVERED');
   update private.olli_kasi_notice_state set last_notice_day=v_today where code='RECOVERED';
  end if;
 end if;
end $$;
revoke all on function private.olli_kasi_refresh_notices() from public,anon,authenticated;
grant execute on function private.olli_kasi_refresh_notices() to service_role;

create or replace function public.olli_kasi_claim_sync_job()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 c private.olli_kasi_sync_control%rowtype;
 j private.olli_kasi_sync_jobs%rowtype;
 v_today date:=(now() at time zone 'Asia/Seoul')::date;
 v_year integer:=extract(year from now() at time zone 'Asia/Seoul')::int;
begin
 select * into c from private.olli_kasi_sync_control where singleton for update;
 if c.blocked_until>now() then return jsonb_build_object('ok',true,'job',null); end if;
 -- An interrupted worker can never commit after a replacement lease.
 update private.olli_kasi_sync_jobs set status='retry',error_code='NETWORK_ERROR',
  lease=null,lease_until=null,next_attempt_at=now()+interval '10 minutes'
 where status='running' and lease_until<=now();
 perform private.olli_kasi_refresh_notices();
 if exists(select 1 from private.olli_kasi_sync_jobs where status='running') then
  return jsonb_build_object('ok',true,'job',null);
 end if;
 -- A new regular daily scan must not be held hostage by a permanently failed month.
 -- Keep the retry metadata; completed months are refreshed only in a new daily scan.
 if c.cycle_day is null or c.cycle_day<v_today then
  update private.olli_kasi_sync_control set cycle_day=v_today,finished_on=null,blocked_until=null where singleton;
  c.cycle_day:=v_today;c.finished_on:=null;
  insert into private.olli_kasi_sync_jobs(year,month,cycle_day,status,next_attempt_at)
  select y,m,v_today,'queued',now()
  from generate_series(greatest(2027,v_year),v_year+4) y cross join generate_series(1,12) m
  on conflict(year,month) do update set cycle_day=excluded.cycle_day,
   status=case when private.olli_kasi_sync_jobs.status='retry' then 'retry' else 'queued' end,
   next_attempt_at=case when private.olli_kasi_sync_jobs.status='retry' then private.olli_kasi_sync_jobs.next_attempt_at else excluded.next_attempt_at end,
   lease=null,lease_until=null,
   error_code=case when private.olli_kasi_sync_jobs.status='retry' then private.olli_kasi_sync_jobs.error_code else null end,
   attempts=case when private.olli_kasi_sync_jobs.status='retry' then private.olli_kasi_sync_jobs.attempts else 0 end;
 end if;
 if c.finished_on is not null then return jsonb_build_object('ok',true,'job',null);end if;
 -- An unfinished cycle can cross New Year. Expired planning periods cannot be
 -- passed to the stage-3 writer; retain their metadata and close them as out of scope.
 update private.olli_kasi_sync_jobs set status='done',lease=null,lease_until=null
 where year<greatest(2027,v_year) and status<>'done';
 -- Retiring an out-of-horizon period is not proof of recovery.
 -- Do not emit a recovery solely because the period is no longer queried.
 update private.olli_kasi_notice_state n set active=false
 where n.active and n.code<>'RECOVERED'
 and not exists(select 1 from private.olli_kasi_sync_jobs active_job where active_job.error_code=n.code and active_job.status<>'done')
 and exists(select 1 from private.olli_kasi_sync_jobs retired_job where retired_job.error_code=n.code and retired_job.year<greatest(2027,v_year));
 select * into j from private.olli_kasi_sync_jobs
 where cycle_day=c.cycle_day and status in ('queued','retry') and next_attempt_at<=now()
 order by case status when 'retry' then 0 else 1 end,next_attempt_at,year,month limit 1;
 if not found then
  if not exists(select 1 from private.olli_kasi_sync_jobs where cycle_day=c.cycle_day and status<>'done') then
   update private.olli_kasi_sync_control set finished_on=v_today where singleton;
  end if;
  return jsonb_build_object('ok',true,'job',null);
 end if;
 update private.olli_kasi_sync_jobs set status='running',lease=gen_random_uuid(),
 lease_until=now()+interval '3 minutes',attempts=attempts+1
 where year=j.year and month=j.month returning * into j;
 return jsonb_build_object('ok',true,'job',jsonb_build_object('year',j.year,'month',j.month,'lease',j.lease));
end $$;
revoke all on function public.olli_kasi_claim_sync_job() from public,anon,authenticated;
grant execute on function public.olli_kasi_claim_sync_job() to service_role;

create or replace function public.olli_kasi_finish_sync_job(p_year integer,p_month integer,p_lease uuid,p_holidays jsonb,p_error text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 c private.olli_kasi_sync_control%rowtype; j private.olli_kasi_sync_jobs%rowtype;
 v_today date:=(now() at time zone 'Asia/Seoul')::date;
 v_next_day timestamptz:=((now() at time zone 'Asia/Seoul')::date+1)::timestamp at time zone 'Asia/Seoul';
 v_error text:=p_error;v_due timestamptz;v_applied jsonb;
begin
 select * into c from private.olli_kasi_sync_control where singleton for update;
 select * into j from private.olli_kasi_sync_jobs where year=p_year and month=p_month;
 if not found or j.status<>'running' or p_lease is null or j.lease is distinct from p_lease or j.lease_until<=now() then
  return jsonb_build_object('ok',false,'code','STALE_LEASE');
 end if;
 if v_error is not null and v_error not in ('SETUP_INCOMPLETE','INVALID_SERVICE_KEY','RATE_LIMIT','INVALID_RESPONSE','NETWORK_ERROR','PARTIAL_RESPONSE','DATABASE_ERROR') then
  raise exception 'Invalid sync error' using errcode='22023';
 end if;
 if v_error is null then
  begin
   if p_holidays is null or jsonb_typeof(p_holidays)<>'array' then raise exception 'Invalid rows';end if;
   if jsonb_array_length(p_holidays)>0 then
    v_applied:=public.olli_kasi_apply_confirmed_month(p_year,p_month,p_holidays);
    if v_applied->>'ok' is distinct from 'true' then raise exception 'Apply failed';end if;
   end if;
  exception when others then v_error:='DATABASE_ERROR';end;
 end if;
 if v_error is null then
  update private.olli_kasi_sync_jobs set status='done',error_code=null,lease=null,lease_until=null
  where year=p_year and month=p_month;
 elsif v_error='SETUP_INCOMPLETE' then
  -- Preserve prior unresolved error, but a missing secret never creates an alert.
  update private.olli_kasi_sync_jobs set status='retry',lease=null,lease_until=null,next_attempt_at=v_next_day
  where year=p_year and month=p_month;
  update private.olli_kasi_sync_control set blocked_until=v_next_day where singleton;
 else
  v_due:=case v_error when 'NETWORK_ERROR' then now()+interval '10 minutes'
    when 'PARTIAL_RESPONSE' then now()+interval '5 minutes' else v_next_day end;
  if v_error in ('INVALID_SERVICE_KEY','RATE_LIMIT') then
   update private.olli_kasi_sync_control set blocked_until=v_next_day where singleton;
  end if;
  update private.olli_kasi_sync_jobs set status='retry',error_code=v_error,
   lease=null,lease_until=null,next_attempt_at=v_due where year=p_year and month=p_month;
 end if;
 if not exists(select 1 from private.olli_kasi_sync_jobs where cycle_day=c.cycle_day and status<>'done') then
  update private.olli_kasi_sync_control set finished_on=v_today where singleton;
 end if;
 if v_error is distinct from 'SETUP_INCOMPLETE' then perform private.olli_kasi_refresh_notices();end if;
 return jsonb_build_object('ok',true,'error',v_error);
end $$;
revoke all on function public.olli_kasi_finish_sync_job(integer,integer,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.olli_kasi_finish_sync_job(integer,integer,uuid,jsonb,text) to service_role;

-- Keep the existing named cron job and token arrangement. One tick per minute,
-- serialized through the DB lease; no per-period parallel calls.
create or replace function private.olli_kasi_dispatch_daily()
returns void language plpgsql security invoker set search_path='' as $$
declare v_token text;
begin
 select decrypted_secret into v_token from vault.decrypted_secrets where name='olli_kasi_cron_token' limit 1;
 if v_token is null or length(trim(v_token))<32 then return; end if;
 if exists(select 1 from private.olli_kasi_sync_control where singleton and
   (blocked_until>now() or finished_on=(now() at time zone 'Asia/Seoul')::date)) then return;end if;
 perform net.http_post(
 url:='https://fvkxipjwgeyosgnfhdnx.supabase.co/functions/v1/olli-kasi-holiday-sync',
 headers:=jsonb_build_object('Content-Type','application/json','x-olli-cron-token',v_token),
 body:='{}'::jsonb,timeout_milliseconds:=120000);
end $$;
revoke all on function private.olli_kasi_dispatch_daily() from public,anon,authenticated,service_role;
select cron.schedule('olli-kasi-holiday-daily','* 17-18 * * *','select private.olli_kasi_dispatch_daily();');
