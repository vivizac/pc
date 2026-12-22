-- Independent compact-link throttle. Existing public booking attempts, links,
-- and all student/schedule data are untouched.
create table public.olli_booking_compact_attempts (
 ip_digest text not null check (ip_digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default clock_timestamp()
);
create index olli_booking_compact_attempts_time_idx on public.olli_booking_compact_attempts(created_at);
create index olli_booking_compact_attempts_ip_time_idx on public.olli_booking_compact_attempts(ip_digest,created_at);
alter table public.olli_booking_compact_attempts enable row level security;
revoke all on public.olli_booking_compact_attempts from public,anon,authenticated;
grant select,insert,delete on public.olli_booking_compact_attempts to service_role;

create function public.olli_booking_compact_attempt(p_ip_digest text)
returns jsonb language plpgsql security invoker set search_path=''
as $$
begin
 if p_ip_digest is null or p_ip_digest !~ '^[0-9a-f]{64}$' then
  return jsonb_build_object('ok',false);
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('olli-booking-compact-attempt-v1',0));
 -- Bound retained metadata and serialize counts across serverless instances.
 delete from public.olli_booking_compact_attempts where created_at<now()-interval '1 day';
 if (select count(*) from public.olli_booking_compact_attempts where created_at>now()-interval '1 hour')>=600
  or (select count(*) from public.olli_booking_compact_attempts where ip_digest=p_ip_digest and created_at>now()-interval '1 hour')>=30
 then return jsonb_build_object('ok',false);end if;
 insert into public.olli_booking_compact_attempts(ip_digest) values(p_ip_digest);
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.olli_booking_compact_attempt(text) from public,anon,authenticated;
grant execute on function public.olli_booking_compact_attempt(text) to service_role;
