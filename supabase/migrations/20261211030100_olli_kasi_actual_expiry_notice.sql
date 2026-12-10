-- Distinguish actual upstream expiry from authentication failure. Preserve existing queue, privileges and calendar writer.
create or replace function private.olli_kasi_notify_owner(p_code text)
returns void language plpgsql security invoker set search_path='' as $$
declare v_body text;
begin
 v_body:=case p_code
  when 'API_EXPIRED' then '공휴일 API 이용 기간이 만료되었습니다. 공휴일 자동 갱신을 중단하고 다음 날 다시 확인합니다.' || chr(10)
   || '사이트: 공공데이터포털(data.go.kr)' || chr(10)
   || 'API: 한국천문연구원_특일 정보' || chr(10)
   || '오류 원인: 이용 기간 만료 (API 오류 코드 31)' || chr(10)
   || '로그인 → 마이페이지 → 데이터활용 → Open API 활용신청 현황 → 해당 API 활용 기간 연장 신청' || chr(10)
   || 'https://www.data.go.kr/data/15012690/openapi.do' || chr(10)
   || '연장 후 새 만료일을 올리 운영 설정에 반영해 주세요.'
  when 'INVALID_SERVICE_KEY' then '공휴일 자동 갱신: 공공데이터포털(data.go.kr) 한국천문연구원_특일 정보 인증키 또는 이용 권한 오류. 인증키와 이용 권한을 확인해 주세요. 다음 날 다시 확인합니다.'
  when 'RATE_LIMIT' then '공휴일 자동 갱신: 일일 API 호출 한도 초과. 오늘의 추가 조회를 중단하고 다음 날 재시도합니다.'
  when 'INVALID_RESPONSE' then '공휴일 자동 갱신: 응답 형식 오류. 해당 월의 조회를 다음 날 재시도합니다.'
  when 'NETWORK_ERROR' then '공휴일 자동 갱신: 네트워크 또는 타임아웃 오류. 실패한 월만 다시 조회합니다.'
  when 'PARTIAL_RESPONSE' then '공휴일 자동 갱신: 일부 응답이 누락되었습니다. 해당 월만 다시 조회합니다.'
  when 'DATABASE_ERROR' then '공휴일 자동 갱신: 데이터 저장 오류. 실패한 월만 다음 날 재시도합니다.'
  when 'RECOVERED' then '공휴일 자동 갱신: 공공데이터포털(data.go.kr) 한국천문연구원_특일 정보의 감지된 오류가 모두 해소되었습니다. 기존 공휴일 정보는 유지되었습니다.'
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
 if v_error is not null and v_error not in ('SETUP_INCOMPLETE','INVALID_SERVICE_KEY','API_EXPIRED','RATE_LIMIT','INVALID_RESPONSE','NETWORK_ERROR','PARTIAL_RESPONSE','DATABASE_ERROR') then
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
  if v_error in ('INVALID_SERVICE_KEY','API_EXPIRED','RATE_LIMIT') then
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

