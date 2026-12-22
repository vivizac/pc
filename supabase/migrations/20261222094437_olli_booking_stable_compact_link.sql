-- Reuse compact student links without storing their plaintext bearer codes.
-- Existing links/reservations and all other issuance paths are unchanged.
create table olli_booking_private.compact_student_link_reuse (
 academy_id uuid not null,
 student_id uuid not null,
 link_id uuid not null unique references public.olli_booking_links(id) on delete cascade,
 seed text not null check (seed ~ '^[0-9a-f]{64}$'),
 primary key(academy_id,student_id)
);
alter table olli_booking_private.compact_student_link_reuse enable row level security;
revoke all on olli_booking_private.compact_student_link_reuse from public,anon,authenticated,service_role;

create function public.olli_booking_staff_compact_link_get_or_issue(
 p_session_token text,p_academy_id uuid,p_student_id uuid,p_seed text,p_token_hash text
) returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare
 v_existing record; v_issued jsonb;
begin
 -- Match the currently deployed consultation access policy, including authorized teachers.
 perform olli_consultation_private.require_record_access(p_session_token,p_academy_id);
 if not exists(select 1 from public.academies a where a.id=p_academy_id
    and a.status='active' and a.access_status='active' and a.deleted_at is null)
 then raise exception 'ACADEMY_INACTIVE' using errcode='42501'; end if;
 if p_student_id is null or p_seed is null or p_seed !~ '^[0-9a-f]{64}$'
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
 then raise exception 'LINK_INPUT_INVALID' using errcode='22023';end if;
 if not exists(select 1 from public.students s where s.id=p_student_id
   and s.academy_id=p_academy_id and s.status='active' and s.is_deleted=false)
 then raise exception 'STUDENT_UNAVAILABLE' using errcode='22023';end if;

 -- Serialize all copy requests for the same academy/student, including across devices.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
   'olli:compact-link-reuse:v1:'||p_academy_id::text||':'||p_student_id::text,0));
 select m.seed,l.token_hash,l.expires_at into v_existing
 from olli_booking_private.compact_student_link_reuse m
 join public.olli_booking_links l on l.id=m.link_id
   and l.academy_id=m.academy_id and l.student_id=m.student_id
 where m.academy_id=p_academy_id and m.student_id=p_student_id
   and l.intake_id is null and l.revoked_at is null and l.expires_at>clock_timestamp()
 for share of l;
 if found then
   return jsonb_build_object('ok',true,'seed',v_existing.seed,
      'token_hash',v_existing.token_hash,'expires_at',v_existing.expires_at,'reused',true);
 end if;

 -- Reuse the canonical issuance RPC (validity, permissions, FK and uniqueness checks).
 v_issued:=public.olli_booking_staff_link_manage(p_session_token,p_academy_id,'issue',
   p_student_id,null,p_token_hash,clock_timestamp()+interval '30 days',null);
 if v_issued->>'ok' is distinct from 'true' then raise exception 'LINK_ISSUE_FAILED';end if;
 insert into olli_booking_private.compact_student_link_reuse(academy_id,student_id,link_id,seed)
 values(p_academy_id,p_student_id,(v_issued->>'link_id')::uuid,p_seed)
 on conflict(academy_id,student_id) do update set link_id=excluded.link_id,seed=excluded.seed;
 return jsonb_build_object('ok',true,'seed',p_seed,'token_hash',p_token_hash,
    'expires_at',v_issued->>'expires_at','reused',false);
end;
$fn$;
revoke all on function public.olli_booking_staff_compact_link_get_or_issue(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.olli_booking_staff_compact_link_get_or_issue(text,uuid,uuid,text,text) to service_role;
