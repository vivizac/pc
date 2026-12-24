-- Run on a disposable/rollback transaction with the proposed migration loaded.
begin;
do $test$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 sid2 uuid:=gen_random_uuid(); sid3 uuid:=gen_random_uuid(); sid4 uuid:=gen_random_uuid();
 i uuid:=gen_random_uuid(); r uuid; other_id uuid; fail_id uuid; k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid();
 h text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 t timestamptz:=((now() at time zone 'Asia/Seoul')::date+1+'14:00'::time) at time zone 'Asia/Seoul';
 new_t timestamptz:=t+interval '1 hour';
 data jsonb; job jsonb; second jsonb; third jsonb; second_id uuid;
begin
 insert into public.academies(id,academy_name) values(a,'rollback regular email fixture'),(b,'rollback other email fixture'),(c,'rollback disabled email fixture');
 insert into public.students(id,academy_id,name,division) values(sid,a,'테스트학생','elementary'),(sid2,b,'다른학원학생','elementary'),(sid3,a,'저장실패검증학생','elementary'),(sid4,c,'비활성학생','elementary');
 insert into public.olli_booking_settings(academy_id,weeks,weekdays,start_time,end_time,slot_minutes,allow_parent_reschedule,allow_parent_cancel)
 select x,array[1,2,3,4,5,6]::smallint[],array[1,2,3,4,5,6,7]::smallint[],'10:00'::time,'18:00'::time,30,true,true
 from unnest(array[a,b,c]) x on conflict(academy_id) do update set weeks=excluded.weeks,weekdays=excluded.weekdays,start_time=excluded.start_time,end_time=excluded.end_time,slot_minutes=30,allow_parent_reschedule=true,allow_parent_cancel=true;
 insert into olli_booking_private.admin_email_settings values(a,'ipro721@gmail.com',true),(c,'disabled@example.invalid',false);
 insert into public.olli_booking_links(academy_id,student_id,token_hash,expires_at) values(a,sid,h,now()+interval '1 day');
 -- Real parent RPCs with synthetic students. Replayed request keys and no-op
 -- writes cannot create another notification.
 data:=public.olli_booking_parent_request(h,'reserve',null,t,k1,null);
 r:=(data->>'reservation_id')::uuid;
 perform public.olli_booking_parent_request(h,'reserve',null,t,k1,null);
 data:=public.olli_booking_parent_request(h,'reschedule',null,new_t,k2,r);
 perform public.olli_booking_parent_request(h,'reschedule',null,new_t,k2,r);
 update public.olli_booking_reservations set start_at=start_at where id=r;
 data:=public.olli_booking_parent_request(h,'cancel',null,null,k3,r);
 perform public.olli_booking_parent_request(h,'cancel',null,null,k3,r);
 update public.olli_booking_reservations set status='cancelled' where id=r;
 if (select count(*) from olli_booking_private.admin_email_outbox where reservation_id=r)<>3 then raise exception 'DUPLICATE_OR_MISSING_EVENT';end if;
 if not exists(select 1 from olli_booking_private.admin_email_outbox where reservation_id=r and action='created' and start_at=t and previous_start_at is null and student_name='테스트학생' and recipient='ipro721@gmail.com') then raise exception 'CREATED_WRONG';end if;
 if not exists(select 1 from olli_booking_private.admin_email_outbox where reservation_id=r and action='rescheduled' and start_at=new_t and previous_start_at=t) then raise exception 'RESCHEDULED_WRONG';end if;
 if not exists(select 1 from olli_booking_private.admin_email_outbox where reservation_id=r and action='cancelled' and start_at=new_t and previous_start_at is null) then raise exception 'CANCEL_WRONG';end if;
 -- Intake, unconfigured academy, and disabled settings do not enqueue.
 insert into public.olli_booking_intakes(id,academy_id,child_name) values(i,a,'신규상담테스트');
 perform public.olli_booking_server_reserve(a,null,i,t,gen_random_uuid(),null,null);
 other_id:=public.olli_booking_server_reserve(b,sid2,null,t,gen_random_uuid(),null,null);
 perform public.olli_booking_server_reserve(c,sid4,null,t,gen_random_uuid(),null,null);
 if (select count(*) from olli_booking_private.admin_email_outbox)<>3 then raise exception 'EXCLUSION_FAILED';end if;
 -- Claim and finish are fenced, ordered, lease-deduplicated and transport independent.
 data:=public.olli_booking_admin_email_claim(5);if jsonb_array_length(data)<>1 then raise exception 'ORDERED_CLAIM_FAILED';end if;
 job:=data->0;if job->>'action'<>'created' then raise exception 'ORDER_FAILED';end if;
 if jsonb_array_length(public.olli_booking_admin_email_claim(5))<>0 then raise exception 'DOUBLE_CLAIM';end if;
 if public.olli_booking_admin_email_finish((job->>'id')::uuid,gen_random_uuid(),'accepted','fake') then raise exception 'STALE_LEASE_ACCEPTED';end if;
 if not public.olli_booking_admin_email_finish((job->>'id')::uuid,(job->>'claim_token')::uuid,'accepted','mock-created') then raise exception 'FINISH_FAILED';end if;
 data:=public.olli_booking_admin_email_claim(5);second:=data->0;second_id:=(second->>'id')::uuid;
 if second->>'action'<>'rescheduled' then raise exception 'SECOND_WRONG';end if;
 perform public.olli_booking_admin_email_finish(second_id,(second->>'claim_token')::uuid,'retry',null);
 if jsonb_array_length(public.olli_booking_admin_email_claim(5))<>0 then raise exception 'BACKOFF_FAILED';end if;
 update olli_booking_private.admin_email_outbox set next_attempt_at=clock_timestamp()-interval '1 second' where id=second_id;
 data:=public.olli_booking_admin_email_claim(5);
 if (data->0->>'id')::uuid<>second_id or data->0->>'claim_token'=second->>'claim_token' then raise exception 'RETRY_ID_FAILED';end if;
 perform public.olli_booking_admin_email_finish(second_id,(data->0->>'claim_token')::uuid,'accepted','mock-rescheduled');
 data:=public.olli_booking_admin_email_claim(5);third:=data->0;
 if third->>'action'<>'cancelled' then raise exception 'THIRD_WRONG';end if;
 perform public.olli_booking_admin_email_finish((third->>'id')::uuid,(third->>'claim_token')::uuid,'accepted','mock-cancelled');
 if (select count(*) from olli_booking_private.admin_email_outbox where status='sent' and student_name is null)<>3 then raise exception 'SENT_SCRUB_FAILED';end if;
 -- Inject an enqueue failure only inside this rolled-back fixture. Booking must persist.
 alter table olli_booking_private.admin_email_outbox add constraint fixture_fail_enqueue check(false) not valid;
 fail_id:=public.olli_booking_server_reserve(a,sid3,null,new_t+interval '1 hour',gen_random_uuid(),null,null);
 if not exists(select 1 from public.olli_booking_reservations where id=fail_id and status='confirmed') then raise exception 'EMAIL_FAILURE_BLOCKED_BOOKING';end if;
 alter table olli_booking_private.admin_email_outbox drop constraint fixture_fail_enqueue;
 if has_function_privilege('anon','public.olli_booking_admin_email_claim(integer)','execute')
 or has_function_privilege('authenticated','public.olli_booking_admin_email_finish(uuid,uuid,text,text)','execute')
 or has_table_privilege('service_role','olli_booking_private.admin_email_outbox','select') then raise exception 'ACCESS_LEAK';end if;
end;
$test$;
select 'real booking RPC create/change/cancel, retry, tenant/intake/disabled exclusion, claim dedup, failure isolation, privacy PASS' as result;
rollback;
