-- Reuse the existing isolated Stage 4 schema and production RPC fixtures.
\ir olli-kasi-holiday-stage4.test.sql
\ir ../../supabase/migrations/20261211030000_olli_kasi_renewal_reminder.sql
create temp table reminder_before_calendar as select * from public.olli_schedule_calendar_days;
create temp table reminder_before_estimates as select * from private.olli_kasi_holiday_estimates;
create temp table reminder_before_bookings as select * from public.test_bookings;
truncate net.calls;
delete from vault.decrypted_secrets;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001'; v jsonb; mid bigint;
begin
 if not exists(select 1 from private.olli_kasi_renewal_settings where registered_on='2026-12-10' and expires_on='2028-12-10' and not expiry_verified) then raise exception 'Wrong estimated deadline';end if;
 if private.olli_kasi_renewal_reminder(date '2028-12-02')<>0 then raise exception 'Early notification';end if;
 if private.olli_kasi_renewal_reminder(date '2028-12-03')<>2 then raise exception 'Expected one reminder per eligible academy at D-7';end if;
 if private.olli_kasi_renewal_reminder(date '2028-12-03')<>0 or private.olli_kasi_renewal_reminder(date '2028-12-04')<>0 then raise exception 'Duplicate reminder';end if;
 if (select count(*) from public.olli_team_chat_messages where body like '공휴일 API 이용 기간 연장 안내%')<>2 then raise exception 'Incorrect reminder count';end if;
 if exists(select 1 from public.olli_team_chat_messages where body like '공휴일 API 이용 기간 연장 안내%' and (audience<>'owner' or body not like '%공공데이터포털%' or body not like '%한국천문연구원_특일 정보%' or body not like '%예상 만료일: 2028-12-10%' or body not like '%https://www.data.go.kr/data/15012690/openapi.do%' or academy_id='00000000-0000-0000-0000-000000000003')) then raise exception 'Invalid reminder content or recipient';end if;
 select id into mid from public.olli_team_chat_messages where academy_id=a and body like '공휴일 API 이용 기간 연장 안내%';
 if not private.olli_team_chat_message_visible_to_member(a,mid,'owner','10000000-0000-0000-0000-000000000001','owner') then raise exception 'Owner blocked';end if;
 if exists(select 1 from public.academy_members m where m.id<>'10000000-0000-0000-0000-000000000001' and private.olli_team_chat_message_visible_to_member(a,mid,'owner',m.id,m.role)) then raise exception 'Reminder leaked';end if;
 v:=public.olli_team_chat_list('20000000-0000-0000-0000-000000000001',a,null,50);
 if not exists(select 1 from jsonb_array_elements(v->'messages') m where m->>'body' like '공휴일 API 이용 기간 연장 안내%') then raise exception 'Owner list missing reminder';end if;
 v:=public.olli_team_chat_list('20000000-0000-0000-0000-000000000002',a,null,50);
 if exists(select 1 from jsonb_array_elements(v->'messages') m where m->>'body' like '공휴일 API 이용 기간 연장 안내%') then raise exception 'Manager list leaked reminder';end if;
 if has_function_privilege('anon','private.olli_kasi_renewal_reminder(date)','execute') or has_function_privilege('authenticated','private.olli_kasi_renewal_reminder(date)','execute') then raise exception 'Public reminder execution';end if;
 if exists(select 1 from net.calls) then raise exception 'Reminder used network';end if;
 -- Explicit operator update after renewal starts a new dedup period.
 update private.olli_kasi_renewal_settings set registered_on='2028-12-03',expires_on='2030-12-03',expiry_verified=true;
 if private.olli_kasi_renewal_reminder(date '2030-11-25')<>0 then raise exception 'Renewal reminder too early';end if;
 if private.olli_kasi_renewal_reminder(date '2030-11-27')<>2 then raise exception 'Missed D-7 not caught up';end if;
 if private.olli_kasi_renewal_reminder(date '2030-11-28')<>0 then raise exception 'Renewal duplicate';end if;
 if (select count(*) from cron.jobs where name='olli-kasi-renewal-reminder' and schedule='0 0 * * *')<>1 or (select count(*) from cron.jobs where name='olli-kasi-holiday-daily' and schedule='* 17-18 * * *')<>1 then raise exception 'Cron schedule changed';end if;
 if exists(select * from reminder_before_calendar except select * from public.olli_schedule_calendar_days) or exists(select * from reminder_before_estimates except select * from private.olli_kasi_holiday_estimates) or exists(select * from reminder_before_bookings except select * from public.test_bookings) then raise exception 'Protected data changed';end if;
end $$;

\ir ../../supabase/migrations/20261211030100_olli_kasi_actual_expiry_notice.sql
-- Isolated test only. Clear fixture queue errors so recovery is observable.
update private.olli_kasi_sync_jobs set status='done',error_code=null,lease=null,lease_until=null;
update private.olli_kasi_notice_state set active=false,last_notice_day=null;
update private.olli_kasi_sync_control set blocked_until=null,finished_on=null,cycle_day=null;
create temp table expiry_before_calendar as select * from public.olli_schedule_calendar_days;
create temp table expiry_before_estimates as select * from private.olli_kasi_holiday_estimates;
create temp table expiry_before_bookings as select * from public.test_bookings;
set role service_role;
do $$
declare j jsonb; n integer; a uuid:='00000000-0000-0000-0000-000000000001';v jsonb;
begin
 j:=public.test_claim();
 if j='null'::jsonb then raise exception 'No job';end if;
 perform public.test_finish(j,'API_EXPIRED',null);
 if public.test_claim() is distinct from 'null'::jsonb then raise exception 'Expired API not paused';end if;
 if (select count(*) from public.olli_team_chat_messages where body like '공휴일 API 이용 기간이 만료되었습니다.%')<>2 then raise exception 'Missing actual expiry notices';end if;
 if exists(select 1 from public.olli_team_chat_messages where body like '공휴일 API 이용 기간이 만료되었습니다.%' and (audience<>'owner' or body not like '%공공데이터포털%' or body not like '%오류 코드 31%' or body not like '%활용 기간 연장 신청%' or body not like '%https://www.data.go.kr/data/15012690/openapi.do%')) then raise exception 'Wrong expiry notice';end if;
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j:=public.test_claim();perform public.test_finish(j,'API_EXPIRED',null);
 if (select count(*) from public.olli_team_chat_messages where body like '공휴일 API 이용 기간이 만료되었습니다.%')<>2 then raise exception 'Duplicate expiry notices';end if;
 n:=(select count(*) from public.olli_team_chat_messages where body like '%감지된 오류가 모두 해소되었습니다.%');
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j:=public.test_claim();perform public.test_finish(j,null,'[]');
 if (select count(*) from public.olli_team_chat_messages where body like '%감지된 오류가 모두 해소되었습니다.%')<>n+2 then raise exception 'Missing recovery';end if;
 perform private.olli_kasi_refresh_notices();
 if (select count(*) from public.olli_team_chat_messages where body like '%감지된 오류가 모두 해소되었습니다.%')<>n+2 then raise exception 'Duplicate recovery';end if;
end $$;
reset role;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001';v jsonb;m record;
begin
 for m in select account_id,role from public.academy_members where academy_id=a and status='active' loop
  v:=public.olli_team_chat_list(m.account_id::text,a,null,50);
  if exists(select 1 from jsonb_array_elements(v->'messages') x where x->>'body' like '공휴일 API 이용 기간이 만료되었습니다.%') is distinct from (m.role='owner') then raise exception 'Expiry visibility failed';end if;
 end loop;
 if exists(select * from expiry_before_calendar except select * from public.olli_schedule_calendar_days) or exists(select * from expiry_before_estimates except select * from private.olli_kasi_holiday_estimates) or exists(select * from expiry_before_bookings except select * from public.test_bookings) then raise exception 'Expiry modified protected data';end if;
end $$;
