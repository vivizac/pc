-- Platform-owned KASI credentials: bind once to the designated active account.
-- Do not grant the same notices to other academy owners. No account IDs in Git.
create table private.olli_kasi_operator_recipient (
 singleton boolean primary key default true check(singleton),
 academy_id uuid not null references public.academies(id),
 account_id uuid not null references public.olli_accounts(id)
);
alter table private.olli_kasi_operator_recipient enable row level security;
revoke all on private.olli_kasi_operator_recipient from public,anon,authenticated,service_role;
grant select on private.olli_kasi_operator_recipient to service_role;

do $bind$
declare n integer;
begin
 insert into private.olli_kasi_operator_recipient(singleton,academy_id,account_id)
 select true,a.id,m.account_id
 from public.academies a
 join public.academy_members m on m.id=a.owner_member_id and m.academy_id=a.id
 join public.olli_accounts ac on ac.id=m.account_id
 where a.academy_name='비비작아이성향미술학원'
 and a.status='active' and a.deleted_at is null
 and m.role='owner' and m.status='active' and ac.status='active';
 get diagnostics n=row_count;
 if n<>1 then raise exception 'Expected exactly one designated KASI operator'; end if;
end $bind$;

create function private.olli_kasi_active_operator()
returns table(academy_id uuid) language sql stable security invoker set search_path='' as $$
 select r.academy_id
 from private.olli_kasi_operator_recipient r
 join public.academies a on a.id=r.academy_id
 join public.olli_accounts ac on ac.id=r.account_id
 where r.singleton and a.status='active' and a.deleted_at is null and ac.status='active'
 and exists(select 1 from public.academy_members m where m.academy_id=r.academy_id
   and m.account_id=r.account_id and m.role='owner' and m.status='active')
$$;
revoke all on function private.olli_kasi_active_operator() from public,anon,authenticated;
grant execute on function private.olli_kasi_active_operator() to service_role;

alter table public.olli_team_chat_messages drop constraint olli_team_chat_messages_audience_check;
alter table public.olli_team_chat_messages add constraint olli_team_chat_messages_audience_check
 check(audience in ('all','management','owner','kasi_operator'));

CREATE OR REPLACE FUNCTION private.olli_team_chat_message_visible_to_member(p_academy_id uuid, p_message_id bigint, p_audience text, p_member_id uuid, p_member_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p_audience='kasi_operator' then p_member_role='owner' and exists (
      select 1 from private.olli_kasi_operator_recipient r
      join public.academy_members m on m.academy_id=r.academy_id and m.account_id=r.account_id
      join public.olli_accounts ac on ac.id=m.account_id
      join public.academies a on a.id=m.academy_id
      where r.singleton and r.academy_id=p_academy_id and m.id=p_member_id
        and m.role='owner' and m.status='active' and ac.status='active'
        and a.status='active' and a.deleted_at is null
    )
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

create or replace function private.olli_kasi_renewal_reminder(
 p_today date default (now() at time zone 'Asia/Seoul')::date
) returns integer language plpgsql security invoker set search_path='' as $$
declare
 v_settings private.olli_kasi_renewal_settings%rowtype;
 v_body text; v_count integer;
begin
 select * into v_settings from private.olli_kasi_renewal_settings where singleton for update;
 if not found or p_today is null or p_today<v_settings.expires_on-7 then return 0; end if;
 v_body:='공휴일 API 이용 기간 연장 안내 · 공공데이터포털(data.go.kr) · 한국천문연구원_특일 정보'
 ||chr(10)||case when v_settings.expiry_verified then '만료일: ' else '예상 만료일: ' end
 ||to_char(v_settings.expires_on,'YYYY-MM-DD')
 ||chr(10)||case when p_today>v_settings.expires_on then '등록된 만료일이 지났습니다. 실제 이용 상태를 확인해 주세요.'
 when p_today=v_settings.expires_on then '등록된 만료일이 오늘입니다. 실제 이용 상태를 확인해 주세요.'
 else '등록된 만료일까지 '||(v_settings.expires_on-p_today)::text||'일 남았습니다.' end
 ||chr(10)||'공공데이터포털 로그인 → 마이페이지 → 데이터활용 → Open API 활용신청 현황 → 한국천문연구원_특일 정보 활용 기간 연장 신청.'
 ||chr(10)||'https://www.data.go.kr/data/15012690/openapi.do'
 ||chr(10)||'연장 후 포털에서 확인한 새 만료일을 올리 운영 설정에 반영해 주세요.'
 ||case when v_settings.expiry_verified then '' else chr(10)||'등록일로부터 2년을 가정한 예상 날짜입니다. 실제 만료일은 포털에서 확인해 주세요.' end;
 -- One notice to the designated operator academy per registered expiry. Claim and message insert
 -- commit atomically; the existing owner-only audience controls visibility.
 with recipients as (
  insert into private.olli_kasi_renewal_notices(academy_id,expires_on)
  select academy_id,v_settings.expires_on from private.olli_kasi_active_operator()
  on conflict(academy_id,expires_on) do nothing returning academy_id
 )
 insert into public.olli_team_chat_messages(academy_id,sender_name_snapshot,message_type,body,audience)
 select academy_id,'올리','system',v_body,'kasi_operator' from recipients;
 get diagnostics v_count=row_count;
 return v_count;
end $$;
revoke all on function private.olli_kasi_renewal_reminder(date) from public,anon,authenticated,service_role;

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
 select academy_id,'올리','system',v_body || case when p_code='RECOVERED' then '' else ' 기존 공휴일과 예약 데이터는 유지됩니다.' end,'kasi_operator'
 from private.olli_kasi_active_operator();
end $$;
revoke all on function private.olli_kasi_notify_owner(text) from public,anon,authenticated;
grant execute on function private.olli_kasi_notify_owner(text) to service_role;


-- Existing cron, API queue and expiry metadata remain unchanged. No new push
-- broadcasts or emails. Email integration requires separate sender configuration.
