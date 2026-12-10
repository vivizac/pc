-- KASI renewal reminder: registration date supplied by the owner; expiry is an estimate.
-- Independent of the holiday sync queue, service key, and cron invocation token.
create table private.olli_kasi_renewal_settings (
 singleton boolean primary key default true check(singleton),
 registered_on date not null,
 expires_on date not null check(expires_on>registered_on),
 expiry_verified boolean not null default false
);
alter table private.olli_kasi_renewal_settings enable row level security;
revoke all on private.olli_kasi_renewal_settings from public,anon,authenticated,service_role;
insert into private.olli_kasi_renewal_settings(singleton,registered_on,expires_on,expiry_verified)
values(true,date '2026-12-10',(date '2026-12-10'+interval '2 years')::date,false);

create table private.olli_kasi_renewal_notices (
 academy_id uuid not null,
 expires_on date not null,
 sent_at timestamptz not null default now(),
 primary key(academy_id,expires_on)
);
alter table private.olli_kasi_renewal_notices enable row level security;
revoke all on private.olli_kasi_renewal_notices from public,anon,authenticated,service_role;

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
 -- One notice per academy per registered expiry. Claim and message insert
 -- commit atomically; the existing owner-only audience controls visibility.
 with recipients as (
  insert into private.olli_kasi_renewal_notices(academy_id,expires_on)
  select a.id,v_settings.expires_on from public.academies a
  where a.status='active' and a.deleted_at is null
  and exists(select 1 from public.academy_members m where m.academy_id=a.id
    and m.role='owner' and m.status='active' and m.account_id is not null)
  on conflict(academy_id,expires_on) do nothing returning academy_id
 )
 insert into public.olli_team_chat_messages(academy_id,sender_name_snapshot,message_type,body,audience)
 select academy_id,'올리','system',v_body,'owner' from recipients;
 get diagnostics v_count=row_count;
 return v_count;
end $$;
revoke all on function private.olli_kasi_renewal_reminder(date) from public,anon,authenticated,service_role;
-- Separate daily 09:00 KST reminder; no changes to existing KASI sync cron.
select cron.schedule('olli-kasi-renewal-reminder','0 0 * * *','select private.olli_kasi_renewal_reminder();');
