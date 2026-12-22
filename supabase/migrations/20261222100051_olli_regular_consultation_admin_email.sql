-- Staged only: no enabled recipient, no external request and no cron job.
-- Recipient settings are per academy. Existing booking screens and RPCs are unchanged.
create table olli_booking_private.admin_email_settings (
 academy_id uuid primary key references public.academies(id) on delete cascade,
 recipient text not null check (recipient ~ '^[^[:space:]@,;]+@[^[:space:]@,;]+[.][^[:space:]@,;]+$' and length(recipient)<=254),
 enabled boolean not null default false
);
create table olli_booking_private.admin_email_outbox (
 id uuid primary key default gen_random_uuid(),
 event_seq bigint generated always as identity unique,
 academy_id uuid not null references public.academies(id) on delete cascade,
 reservation_id uuid not null,
 recipient text not null,
 action text not null check (action in ('created','rescheduled','cancelled')),
 student_name text,
 previous_start_at timestamptz,
 start_at timestamptz not null,
 status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
 attempts integer not null default 0 check (attempts between 0 and 8),
 created_at timestamptz not null default clock_timestamp(),
 next_attempt_at timestamptz not null default clock_timestamp(),
 lease_until timestamptz,
 claim_token uuid,
 provider_id text,
 last_error text,
 finished_at timestamptz,
 check ((action='rescheduled')=(previous_start_at is not null)),
 check (status in ('sent','failed') or student_name is not null)
);
create index olli_admin_email_dispatch_idx on olli_booking_private.admin_email_outbox(next_attempt_at,event_seq) where status in ('pending','sending');
create index olli_admin_email_reservation_idx on olli_booking_private.admin_email_outbox(academy_id,reservation_id,event_seq) where status in ('pending','sending');
alter table olli_booking_private.admin_email_settings enable row level security;
alter table olli_booking_private.admin_email_outbox enable row level security;
revoke all on olli_booking_private.admin_email_settings,olli_booking_private.admin_email_outbox from public,anon,authenticated,service_role;

-- The verified academy name is unique in production; ambiguity fails closed.
-- This is a disabled configuration only. It does not queue or send any email.
insert into olli_booking_private.admin_email_settings(academy_id,recipient,enabled)
select a.id,'ipro721@gmail.com',false from public.academies a
where a.academy_name='비비작아이성향미술학원' and a.status='active' and a.deleted_at is null
 and (select count(*) from public.academies b where b.academy_name='비비작아이성향미술학원' and b.status='active' and b.deleted_at is null)=1;


create function olli_booking_private.capture_admin_email()
returns trigger language plpgsql security definer set search_path=''
as $fn$
declare v_action text; v_previous timestamptz; v_start timestamptz; v_recipient text; v_name text;
begin
 -- No mail API, network, or worker action occurs in the booking transaction.
 -- Actual student-backed regular consultations only, never intake/new visitors.
 if new.student_id is null or new.intake_id is not null then return new;end if;
 if tg_op='INSERT' then
  if new.status<>'confirmed' then return new;end if;
  v_action:='created';v_start:=new.start_at;
 else
  -- Immutable appointment identity must not be replaced by an intake/student swap.
  if old.academy_id is distinct from new.academy_id or old.student_id is distinct from new.student_id
     or old.intake_id is not null then return new;end if;
  if old.status='confirmed' and new.status='cancelled' then
   v_action:='cancelled';v_start:=old.start_at;
  elsif old.status='confirmed' and new.status='confirmed' and old.start_at is distinct from new.start_at then
   v_action:='rescheduled';v_previous:=old.start_at;v_start:=new.start_at;
  elsif old.status='cancelled' and new.status='confirmed' then
   v_action:='created';v_start:=new.start_at;
  else return new;end if;
 end if;
 select c.recipient into v_recipient from olli_booking_private.admin_email_settings c
 join public.academies a on a.id=c.academy_id
 where c.academy_id=new.academy_id and c.enabled and a.status='active' and a.access_status='active' and a.deleted_at is null;
 if not found then return new;end if;
 select s.name into v_name from public.students s where s.id=new.student_id and s.academy_id=new.academy_id
   and s.is_deleted=false and (v_action<>'created' or s.status='active');
 if not found or nullif(btrim(v_name),'') is null then return new;end if;
 -- Only a real transition generates a row. Repeated identical updates do not.
 -- A later genuine A->B->A->B transition is a new (distinct) notification.
 insert into olli_booking_private.admin_email_outbox(academy_id,reservation_id,recipient,action,student_name,previous_start_at,start_at)
 values(new.academy_id,new.id,v_recipient,v_action,v_name,v_previous,v_start);
 return new;
exception when others then
 -- Booking remains authoritative even if the optional outbox cannot be written.
 -- No student name, email address, ID, or original error detail in logs.
 raise warning 'OLLI_ADMIN_EMAIL_ENQUEUE_FAILED (%)',sqlstate;
 return new;
end;
$fn$;
revoke all on function olli_booking_private.capture_admin_email() from public,anon,authenticated,service_role;
create trigger olli_booking_admin_email_capture_trg after insert or update of status,start_at on public.olli_booking_reservations
for each row execute function olli_booking_private.capture_admin_email();

-- Lease per job. Worker sees only the fields needed for that email.
-- Stable ID is the provider idempotency key. Never retry beyond 23 hours
-- (provider retains keys for 24 hours). Expired leases can be reclaimed.
create function public.olli_booking_admin_email_claim(p_limit integer default 5)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare v_result jsonb;
begin
 -- No backfill: newly enabled academies only capture future transitions.
 -- Clear terminal PII; retain event ID/status for operational dedup/audit.
 update olli_booking_private.admin_email_outbox o set status='failed', student_name=null,
  last_error='RETRY_WINDOW_EXPIRED',finished_at=clock_timestamp(),claim_token=null,lease_until=null
 where o.status in ('pending','sending') and (o.status='pending' or o.lease_until<=clock_timestamp())
  and (o.attempts>=8 or o.created_at<=clock_timestamp()-interval '23 hours');
 with selected as (
  select o.id from olli_booking_private.admin_email_outbox o
  join olli_booking_private.admin_email_settings c on c.academy_id=o.academy_id and c.enabled and c.recipient=o.recipient
  join public.academies a on a.id=o.academy_id and a.status='active' and a.access_status='active' and a.deleted_at is null
  where o.status in ('pending','sending') and o.next_attempt_at<=clock_timestamp()
   and (o.status='pending' or o.lease_until<=clock_timestamp()) and o.attempts<8
   and o.created_at>clock_timestamp()-interval '23 hours'
   and not exists(select 1 from olli_booking_private.admin_email_outbox prev
     where prev.academy_id=o.academy_id and prev.reservation_id=o.reservation_id and prev.event_seq<o.event_seq
       and prev.status in ('pending','sending'))
  order by o.event_seq limit greatest(1,least(coalesce(p_limit,5),5)) for update of o skip locked
 ), claimed as (
  update olli_booking_private.admin_email_outbox o set status='sending', attempts=o.attempts+1,
   claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
  from selected s where o.id=s.id
  returning o.id,o.event_seq,o.claim_token,o.recipient,o.action,o.student_name,o.previous_start_at,o.start_at
 )
 select coalesce(jsonb_agg(to_jsonb(c)-'event_seq' order by c.event_seq),'[]'::jsonb) into v_result from claimed c;
 return v_result;
end;
$fn$;
revoke all on function public.olli_booking_admin_email_claim(integer) from public,anon,authenticated,service_role;
grant execute on function public.olli_booking_admin_email_claim(integer) to service_role;

create function public.olli_booking_admin_email_finish(p_id uuid,p_claim_token uuid,p_result text,p_provider_id text default null)
returns boolean language plpgsql security definer set search_path=''
as $fn$
declare v_row olli_booking_private.admin_email_outbox%rowtype;
begin
 if p_result is null or p_result not in ('accepted','retry','rejected') then return false;end if;
 select * into v_row from olli_booking_private.admin_email_outbox
 where id=p_id and claim_token=p_claim_token and status='sending' for update;
 if not found then return false;end if;
 if p_result='accepted' and p_provider_id is not null and length(p_provider_id) between 1 and 128 then
  update olli_booking_private.admin_email_outbox set status='sent',provider_id=p_provider_id,student_name=null,
   finished_at=clock_timestamp(),lease_until=null,claim_token=null,last_error=null where id=p_id;
 elsif p_result='retry' and v_row.attempts<8 and v_row.created_at>clock_timestamp()-interval '23 hours' then
  update olli_booking_private.admin_email_outbox set status='pending',last_error='TRANSIENT_PROVIDER_FAILURE',
   next_attempt_at=clock_timestamp()+make_interval(mins=>least(60,2^least(v_row.attempts-1,5))::int),
   lease_until=null,claim_token=null where id=p_id;
 else
  update olli_booking_private.admin_email_outbox set status='failed',last_error='PROVIDER_REJECTED_OR_RETRY_EXHAUSTED',
   student_name=null,finished_at=clock_timestamp(),lease_until=null,claim_token=null where id=p_id;
 end if;
 return true;
end;
$fn$;
revoke all on function public.olli_booking_admin_email_finish(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.olli_booking_admin_email_finish(uuid,uuid,text,text) to service_role;
