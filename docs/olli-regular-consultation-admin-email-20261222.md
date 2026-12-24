# 재원생 정기상담 관리자 메일 — 승인 전 준비 및 운영 절차

## 상태
작업 브랜치 전용. 실제 메일 발송, 운영 migration 영구 적용, Edge Function 배포, cron 등록, 활성화 모두 미실행. 기존 상담 화면·링크·예약 RPC·동기화는 유지한다.

운영 상담 링크 조회로 확인한 대상: **비비작아이성향미술학원**. 발송 수신자: `ipro721@gmail.com`. DB 설정은 학원 ID 단위이며 기본 비활성이다. Migration의 초기 설정 행은 정확한 학원명과 유일성 조건으로만 생성된다. 활성화 전에 기존 공개 상담 링크 slug와 학원 ID가 일치하는지 다시 확인한다. 다른 학원에는 설정 행을 만들거나 활성화하지 않는다.

## 동작
예약 테이블의 실제 신규 확정·시작 시각 변경·취소만 포착한다. 학생 ID가 있는 예약이고 신규 상담 intake ID가 없는 경우에 한한다. 기존 재원생 예약의 due_month/rule_key는 비어 있을 수 있으므로 필수로 사용하지 않는다. 동일 상태/시각 및 동일 RPC 요청 재시도는 새 알림을 만들지 않는다. 같은 시간으로 되돌아가는 실제 별도 변경은 별도 알림이다.

메일 outbox는 예약과 같은 트랜잭션에서 생성되므로 롤백된 예약은 알림도 롤백된다. 발송은 별도 주기 워커에서만 발생한다. outbox 저장 자체가 실패하면 PII 없는 경고만 남기고 예약을 보존한다. 실패한 outbox 이벤트는 자동 복원되지 않으므로 운영 경고를 점검해야 한다.

내부 워커는 임대 잠금과 claim token으로 중복 처리를 방지하고 동일 이벤트 ID를 Resend Idempotency-Key로 사용한다. 같은 예약의 알림은 발생 순서대로 처리된다. 일시적 오류는 최대 8회, 이벤트 생성 후 23시간 이내에만 재시도한다(Resend의 24시간 멱등 키 보존 시간 이내). 이후 모호한 전송이나 영구 오류는 failed 상태로 종료하며 자동 재발송하지 않는다. 수락(sent)은 공급자 API 수락을 의미하고 Gmail 받은편지함 도착을 보증하지 않는다. 종결 후 학생명은 outbox에서 제거된다. 발송 주소·API 키·서명 비밀은 프론트에 노출하지 않는다.

## 승인 후 활성화 순서 (현재 실행 금지)
1. 발송 사업자 승인: Resend API의 발송 전용 키와 검증된 발신 주소/도메인을 확보한다. Gmail은 수신 주소일 뿐 Gmail 계정 비밀번호나 Gmail API는 사용하지 않는다. Resend를 통한 학생 이름·상담 시각 전달에 대한 원장님 승인을 받는다. 가격/무료 한도는 활성화 시점에 확인한다.
2. 작업 브랜치 자동검사와 저장소 migration 이력 검증 후 운영에 migration을 한 번 적용한다. Supabase 기록에 실제 적용된 버전과 저장소 파일명을 일치시킨다. 비비작 설정은 enabled=false여야 한다. 롤백 fixture를 실행하고 전후 실데이터 건수·테스트 잔존 여부를 확인한다.
3. Edge Function `olli-consultation-admin-email`을 배포하되 `OLLI_BOOKING_EMAIL_ENABLED=false`로 둔다. `OLLI_BOOKING_EMAIL_WORKER_SECRET`은 32자 이상 고엔트로피 임의값이며 동일한 값을 Vault의 전용 비밀에 저장한다. `RESEND_API_KEY`, `OLLI_BOOKING_EMAIL_FROM`은 Supabase Edge secrets로 저장한다. `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`는 Edge 서버에만 둔다. JWT gateway를 끌 경우에도 전용 헤더 인증은 반드시 유지한다.
4. 실제 외부 발송 전 워커 비활성 응답과 인증 거절을 점검한다. 설정 단계에서 실학생 정보를 이용한 시험 발송 금지. 별도 승인된 가짜 학생 메일로 공급자 연결을 검증할 수 있다.
5. 승인된 정확한 학원 설정만 ON: 공개 링크에서 학원 ID를 재조회하고 정확히 한 행인지 확인한 뒤 실행한다.
   ```sql
   -- Read-only identification first, verified against the existing academy link:
   select a.id,a.academy_name,c.recipient,c.enabled
   from public.olli_booking_public_academies p
   join public.academies a on a.id=p.academy_id
   left join olli_booking_private.admin_email_settings c on c.academy_id=a.id
   where p.slug='e45e9422c8cb45c788d3b951d01117f64176'
     and a.academy_name='비비작아이성향미술학원';

   -- Only after approval; no backfill.
   update olli_booking_private.admin_email_settings c
   set enabled=true
   from public.olli_booking_public_academies p,public.academies a
   where p.academy_id=c.academy_id and a.id=c.academy_id
     and p.slug='e45e9422c8cb45c788d3b951d01117f64176'
     and a.academy_name='비비작아이성향미술학원'
     and c.recipient='ipro721@gmail.com' and a.status='active'
     and a.access_status='active' and a.deleted_at is null;
   ```
   Enable the worker secret gate only after configuration and scheduling verification. Schedule every minute, using Vault and a dedicated worker secret (not public/publishable key):
   ```sql
   -- Example only. Do not embed real secrets into a migration or query log.
   select cron.schedule('olli-regular-consultation-admin-email','* * * * *',$cron$
     select net.http_post(
       url:='https://fvkxipjwgeyosgnfhdnx.supabase.co/functions/v1/olli-consultation-admin-email',
       headers:=jsonb_build_object('Content-Type','application/json','x-olli-mail-worker-secret',
         (select decrypted_secret from vault.decrypted_secrets where name='olli_consultation_admin_email_worker_secret')),
       body:='{}'::jsonb,
       timeout_milliseconds:=120000
     )
     where exists(select 1 from olli_booking_private.admin_email_settings where enabled);
   $cron$);
   ```
6. 발송·실패 상태/대기량만 확인한다. 예약 화면을 조작하거나 기존 학생 데이터를 변경하지 않는다. 비활성화 필요 시 academy 설정을 false, Edge gate false, cron unschedule 순으로 신규 처리를 차단한다. 이미 공급자에게 수락된 전송은 취소할 수 없다.

## 테스트
`node --test tests/consultation-admin-email.test.mjs`: 실제 네트워크 호출 없이 예약/변경/취소 초안 3건, 중복 키, 전송 불명, 상태 기록 실패, 공급자 장애, 비활성 및 접근 제한 검증.
`tests/consultation-admin-email-db.test.sql`: 신규 migration을 BEGIN 내부에서 적용한 뒤 합성 학원·합성 학생으로 기존 예약 RPC를 호출하고 ROLLBACK한다. 본 SQL은 운영에 영구 적용하지 않는다.
