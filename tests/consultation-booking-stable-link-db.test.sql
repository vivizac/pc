-- Run only against an initialized Olli booking schema inside a transaction.
begin;
do $test$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
 student uuid:=gen_random_uuid(); other_student uuid:=gen_random_uuid(); foreign_student uuid:=gen_random_uuid();
 owner_token text:=gen_random_uuid()::text; old_id uuid; first_id uuid;
 r jsonb; first_result jsonb; expired_result jsonb; h1 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 h2 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 h3 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 h4 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 h5 text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
begin
 insert into public.academies(id,academy_name) values(a,'rollback compact reuse fixture'),(b,'rollback compact foreign fixture');
 insert into public.olli_accounts(id,display_name) values(owner_id,'fixture owner');
 insert into public.academy_members(academy_id,account_id,display_name,role) values(a,owner_id,'owner','owner');
 insert into public.olli_account_sessions(account_id,device_id,token_hash) values(owner_id,'fixture-owner',encode(extensions.digest(owner_token,'sha256'),'hex'));
 insert into public.students(id,academy_id,name,division) values(student,a,'fixture same','elementary'),(other_student,a,'fixture same','elementary'),(foreign_student,b,'fixture foreign','elementary');
 r:=public.olli_booking_staff_link_manage(owner_token,a,'issue',student,null,h1,now()+interval '30 days',null);
 old_id:=(r->>'link_id')::uuid;
 first_result:=public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,student,repeat('a',64),h2);
 if first_result->>'reused' is distinct from 'false' or (first_result->>'expires_at')::timestamptz not between now()+interval '29 days 23 hours' and now()+interval '30 days 1 minute' then raise exception 'first issue'; end if;
 select link_id into first_id from olli_booking_private.compact_student_link_reuse where academy_id=a and student_id=student;
 r:=public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,student,repeat('b',64),h3);
 if r->>'seed' is distinct from repeat('a',64) or r->>'reused' is distinct from 'true' or r->>'token_hash' is distinct from h2 or r->>'expires_at' is distinct from first_result->>'expires_at' then raise exception 'same student reuse';end if;
 if (select count(*) from public.olli_booking_links where academy_id=a and student_id=student)<>2 then raise exception 'unexpected link count';end if;
 if not exists(select 1 from public.olli_booking_links where id=old_id and revoked_at is null and expires_at>now()) then raise exception 'old link damaged';end if;
 r:=public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,other_student,repeat('b',64),h3);
 if r->>'token_hash' is distinct from h3 then raise exception 'same name mixed';end if;
 begin
  perform public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,foreign_student,repeat('c',64),h4);
  raise exception 'foreign student accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.olli_booking_staff_compact_link_get_or_issue('invalid',a,student,repeat('c',64),h4);
  raise exception 'unauthorized accepted';
 exception when insufficient_privilege then null; end;
 update public.olli_booking_links set expires_at=now()-interval '1 minute' where id=first_id;
 expired_result:=public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,student,repeat('c',64),h4);
 if expired_result->>'token_hash' is distinct from h4 or expired_result->>'reused' is distinct from 'false' then raise exception 'expired reuse';end if;
 update public.olli_booking_links set revoked_at=now() where token_hash=h4;
 r:=public.olli_booking_staff_compact_link_get_or_issue(owner_token,a,student,repeat('d',64),h5);
 if r->>'token_hash' is distinct from h5 or r->>'reused' is distinct from 'false' then raise exception 'revoked reuse';end if;
 if not exists(select 1 from public.olli_booking_links where id=old_id and revoked_at is null and expires_at>now()) then raise exception 'historical link damaged';end if;
 if has_function_privilege('anon','public.olli_booking_staff_compact_link_get_or_issue(text,uuid,uuid,text,text)','execute')
 or has_function_privilege('authenticated','public.olli_booking_staff_compact_link_get_or_issue(text,uuid,uuid,text,text)','execute')
 or has_table_privilege('service_role','olli_booking_private.compact_student_link_reuse','select') then raise exception 'private access';end if;
end;
$test$;
select 'stable reuse, original validity, different student, wrong academy, unauthorized, expiry and revocation passed' as result;
rollback;
