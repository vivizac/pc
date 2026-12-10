-- Existing stage 3 disposable schema and previous data preservation tests.
\ir olli-kasi-holiday-stage3.test.sql
-- Mirror the existing Team Chat schema and actual list/Work-summary SQL contract.
create table public.academies(id uuid primary key,status text not null,deleted_at timestamptz);
create table public.academy_members(id uuid primary key,academy_id uuid,account_id uuid,display_name text,role text,status text,created_at timestamptz default now());
create table public.olli_team_chat_messages(
 id bigint generated always as identity primary key,academy_id uuid not null,sender_member_id uuid,
 sender_name_snapshot text not null,message_type text not null,body text not null,
 audience text not null default 'all',created_at timestamptz default now(),deleted_at timestamptz,
 reply_to_message_id bigint,client_message_id uuid,material_request_id uuid,material_event_id bigint,
 constraint olli_team_chat_messages_audience_check check(audience in ('all','management'))
);
create table public.olli_team_chat_mentions(academy_id uuid,message_id bigint,member_id uuid,read_at timestamptz);
create table public.olli_team_chat_member_state(academy_id uuid,member_id uuid,last_read_message_id bigint,last_read_material_event_id bigint);
create table public.olli_team_material_requests(id uuid,academy_id uuid,deleted_at timestamptz,status text,needed_on date,item_name text,requested_by_name_snapshot text);
create table public.olli_team_material_request_events(id bigint,request_id uuid,academy_id uuid,event_type text);
create table public.olli_team_chat_attachments(id bigint,academy_id uuid,message_id bigint,kind text,file_name text,mime_type text,file_size bigint,thumbnail_storage_path text,thumbnail_mime_type text,thumbnail_size bigint,image_width int,image_height int);
create table public.olli_team_chat_actions(id uuid,academy_id uuid,message_id bigint,action_type text,status text,revision bigint,created_at timestamptz,updated_at timestamptz,resolved_at timestamptz,error_text text,result_message_id bigint,action_payload jsonb);
create table private.olli_teacher_payroll_statement_previews(academy_id uuid,message_id bigint,created_by_member_id uuid);
create table private.olli_teacher_payroll_notifications(academy_id uuid,message_id bigint,statement_message_version smallint,teacher_member_id uuid);
create function private.olli_team_chat_action_display_label(text,text,jsonb) returns text language sql as $$select ''::text$$;
create function public.olli_account_id_from_session(text) returns uuid language sql as $$select $1::uuid$$;
CREATE OR REPLACE FUNCTION public.olli_mobile_work_notification_summary(p_session_token text, p_academy_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_member public.academy_members%rowtype;
  v_chat_unread integer := 0;
  v_latest_message_id bigint;
  v_latest_sender text;
  v_latest_body text;
  v_material_unread integer := 0;
  v_latest_material_event_id bigint;
  v_latest_material_item text;
  v_latest_material_requester text;
  v_last_read_message_id bigint := 0;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then
    raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.';
  end if;

  select m.*
    into v_member
  from public.academy_members m
  join public.academies a on a.id = m.academy_id
  where m.academy_id = p_academy_id
    and m.account_id = v_account_id
    and m.status = 'active'
    and a.status = 'active'
    and a.deleted_at is null
  order by
    case m.role when 'owner' then 1 when 'manager' then 2 when 'teacher' then 3 else 4 end,
    m.created_at
  limit 1;

  if v_member.id is null then
    raise exception '현재 계정은 이 학원의 Work 알림을 사용할 수 없습니다.';
  end if;

  select coalesce(s.last_read_message_id, 0)
    into v_last_read_message_id
  from public.olli_team_chat_member_state s
  where s.academy_id = p_academy_id
    and s.member_id = v_member.id;

  v_last_read_message_id := coalesce(v_last_read_message_id, 0);

  select count(*)::integer, max(msg.id)
    into v_chat_unread, v_latest_message_id
  from public.olli_team_chat_messages msg
  where msg.academy_id = p_academy_id
    and msg.deleted_at is null
    and msg.id > v_last_read_message_id
    and msg.sender_member_id is distinct from v_member.id
    and msg.material_event_id is null
    and (
      private.olli_team_chat_message_visible_to_member(
        msg.academy_id,msg.id,msg.audience,v_member.id,v_member.role
      )
    )
    and (
      (
        exists(
          select 1
          from public.olli_team_chat_mentions any_mt
          where any_mt.academy_id = msg.academy_id
            and any_mt.message_id = msg.id
        )
        and exists(
          select 1
          from public.olli_team_chat_mentions mine
          where mine.academy_id = msg.academy_id
            and mine.message_id = msg.id
            and mine.member_id = v_member.id
            and mine.read_at is null
        )
      )
      or not exists(
        select 1
        from public.olli_team_chat_mentions any_mt
        where any_mt.academy_id = msg.academy_id
          and any_mt.message_id = msg.id
      )
    );

  if v_latest_message_id is not null then
    select msg.sender_name_snapshot, msg.body
      into v_latest_sender, v_latest_body
    from public.olli_team_chat_messages msg
    where msg.academy_id = p_academy_id
      and msg.id = v_latest_message_id
    limit 1;
  end if;

  if v_member.role in ('owner','manager') then
    select count(*)::integer
      into v_material_unread
    from public.olli_team_material_requests r
    where r.academy_id = p_academy_id
      and r.deleted_at is null
      and r.status in ('requested','on_hold')
      and (r.needed_on is null or r.needed_on >= (now() at time zone 'Asia/Seoul')::date);

    select max(e.id)
      into v_latest_material_event_id
    from public.olli_team_material_request_events e
    join public.olli_team_material_requests r
      on r.id = e.request_id
     and r.academy_id = e.academy_id
    where e.academy_id = p_academy_id
      and e.event_type = 'created'
      and r.deleted_at is null
      and r.status in ('requested','on_hold')
      and (r.needed_on is null or r.needed_on >= (now() at time zone 'Asia/Seoul')::date);

    if v_latest_material_event_id is not null then
      select r.item_name, r.requested_by_name_snapshot
        into v_latest_material_item, v_latest_material_requester
      from public.olli_team_material_request_events e
      join public.olli_team_material_requests r
        on r.id = e.request_id
       and r.academy_id = e.academy_id
      where e.academy_id = p_academy_id
        and e.id = v_latest_material_event_id
      limit 1;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'member_id', v_member.id,
    'current_role', v_member.role,
    'chat_unread_count', coalesce(v_chat_unread, 0),
    'mention_unread_count', coalesce(v_chat_unread, 0),
    'material_unread_count', coalesce(v_material_unread, 0),
    'unread_count', coalesce(v_chat_unread, 0) + coalesce(v_material_unread, 0),
    'latest_message_id', v_latest_message_id,
    'latest_sender_name', v_latest_sender,
    'latest_body', v_latest_body,
    'latest_material_event_id', v_latest_material_event_id,
    'latest_material_item', v_latest_material_item,
    'latest_material_requester', v_latest_material_requester
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.olli_team_chat_list(p_session_token text, p_academy_id uuid, p_before_message_id bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_member public.academy_members%rowtype;
  v_limit integer := greatest(1,least(coalesce(p_limit,50),100));
  v_messages jsonb;
  v_deleted_message_ids jsonb;
  v_last_read_material_event_id bigint := 0;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.'; end if;
  if p_academy_id is null then raise exception '학원 ID가 없습니다.'; end if;

  select m.* into v_member
  from public.academy_members m
  join public.academies a on a.id=m.academy_id
  where m.academy_id=p_academy_id
    and m.account_id=v_account_id
    and m.status='active'
    and a.status='active'
    and a.deleted_at is null
  order by case m.role when 'owner' then 1 when 'manager' then 2 when 'teacher' then 3 else 4 end,m.created_at
  limit 1;

  if v_member.id is null then raise exception '현재 계정은 이 학원의 팀톡을 사용할 수 없습니다.'; end if;

  select coalesce(st.last_read_material_event_id,0)
  into v_last_read_material_event_id
  from public.olli_team_chat_member_state st
  where st.academy_id=p_academy_id and st.member_id=v_member.id;
  v_last_read_material_event_id := coalesce(v_last_read_material_event_id,0);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',x.id,
    'academy_id',x.academy_id,
    'sender_member_id',x.sender_member_id,
    'sender_name',x.sender_name_snapshot,
    'message_type',x.message_type,
    'body',x.body,
    'reply_to_message_id',x.reply_to_message_id,
    'client_message_id',x.client_message_id,
    'created_at',x.created_at,
    'material_request_id',x.material_request_id,
    'material_event_id',x.material_event_id,
    'material_confirmed',case
      when x.material_event_id is null then null
      else x.material_event_id <= v_last_read_material_event_id
    end,
    'attachment',(
      select jsonb_build_object(
        'id',a.id,'kind',a.kind,'file_name',a.file_name,'mime_type',a.mime_type,'file_size',a.file_size,
        'thumbnail_storage_path',a.thumbnail_storage_path,
        'thumbnail_mime_type',a.thumbnail_mime_type,
        'thumbnail_size',a.thumbnail_size,
        'image_width',a.image_width,
        'image_height',a.image_height
      )
      from public.olli_team_chat_attachments a
      where a.academy_id=x.academy_id and a.message_id=x.id
      limit 1
    ),
    'action',(
      select jsonb_build_object(
        'id',ac.id,'action_type',ac.action_type,'status',ac.status,'revision',ac.revision,
        'created_at',ac.created_at,'updated_at',ac.updated_at,'resolved_at',ac.resolved_at,
        'error',ac.error_text,'result_message_id',ac.result_message_id,
        'display_label',private.olli_team_chat_action_display_label(
          ac.action_type,ac.status,ac.action_payload
        )
      )
      from public.olli_team_chat_actions ac
      where ac.academy_id=x.academy_id and ac.message_id=x.id
      limit 1
    ),
    'unread_count',
      case
        when x.audience='management' then 0
        when exists (
          select 1 from public.olli_team_chat_mentions mt
          where mt.academy_id=x.academy_id and mt.message_id=x.id
        )
        then (
          select count(*)::integer
          from public.olli_team_chat_mentions mt
          where mt.academy_id=x.academy_id and mt.message_id=x.id and mt.read_at is null
        )
        else (
          select count(*)::integer
          from public.academy_members am
          left join public.olli_team_chat_member_state st
            on st.academy_id=am.academy_id and st.member_id=am.id
          where am.academy_id=x.academy_id
            and am.status='active'
            and am.account_id is not null
            and (x.sender_member_id is null or am.id<>x.sender_member_id)
            and coalesce(st.last_read_message_id,0)<x.id
        )
      end
  ) order by x.id asc),'[]'::jsonb)
  into v_messages
  from (
    select msg.*
    from public.olli_team_chat_messages msg
    where msg.academy_id=p_academy_id
      and msg.deleted_at is null
      and (p_before_message_id is null or msg.id<p_before_message_id)
      and (
        private.olli_team_chat_message_visible_to_member(
          msg.academy_id,msg.id,msg.audience,v_member.id,v_member.role
        )
      )
    order by msg.id desc
    limit v_limit
  ) x;

  select coalesce(jsonb_agg(d.id order by d.id asc),'[]'::jsonb)
  into v_deleted_message_ids
  from (
    select msg.id
    from public.olli_team_chat_messages msg
    where msg.academy_id=p_academy_id
      and msg.deleted_at is not null
      and (
        private.olli_team_chat_message_visible_to_member(
          msg.academy_id,msg.id,msg.audience,v_member.id,v_member.role
        )
      )
    order by msg.id desc
    limit 2000
  ) d;

  return jsonb_build_object(
    'ok',true,
    'academy_id',p_academy_id,
    'current_member_id',v_member.id,
    'current_member_name',v_member.display_name,
    'current_role',v_member.role,
    'deleted_message_ids',v_deleted_message_ids,
    'messages',v_messages
  );
end;
$function$;
grant select on public.academies,public.academy_members to service_role;
grant select,insert on public.olli_team_chat_messages to service_role;
grant usage,select on sequence public.olli_team_chat_messages_id_seq to service_role;
insert into public.academies values
 ('00000000-0000-0000-0000-000000000001','active',null),
 ('00000000-0000-0000-0000-000000000002','active',null),
 ('00000000-0000-0000-0000-000000000003','inactive',null);
insert into public.academy_members(id,academy_id,account_id,display_name,role,status) values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Owner','owner','active'),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','Manager','manager','active'),
 ('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003','Teacher','teacher','active'),
 ('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000004','Parent','parent','active'),
 ('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000005','Other owner','owner','active'),
 ('10000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000006','Inactive academy','owner','active'),
 ('10000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000007','Former owner','owner','inactive');
-- Match the actual named-cron update semantics in the disposable mock.
alter table cron.jobs add primary key(name);
create or replace function cron.schedule(text,text,text) returns bigint language sql as $$
 insert into cron.jobs values($1,$2,$3) on conflict(name) do update set schedule=excluded.schedule,command=excluded.command returning 1::bigint
$$;
\ir ../../supabase/migrations/20261211020000_olli_kasi_holiday_retry_owner_alerts.sql
create temp table stage4_before_calendar as select * from public.olli_schedule_calendar_days;
create temp table stage4_before_estimates as select * from private.olli_kasi_holiday_estimates;
create temp table stage4_before_bookings as select * from public.test_bookings;

-- Helpers drive the real queue/finish functions as service_role, with test-only
-- time advances through queue metadata (no external calls or production state).
create function public.test_claim() returns jsonb language sql as $$select public.olli_kasi_claim_sync_job()->'job'$$;
create function public.test_finish(j jsonb,e text,rows jsonb default null) returns jsonb language sql as $$
 select public.olli_kasi_finish_sync_job((j->>'year')::int,(j->>'month')::int,(j->>'lease')::uuid,rows,e)
$$;
grant execute on function public.test_claim(),public.test_finish(jsonb,text,jsonb) to service_role;
set role service_role;
do $$
declare j jsonb; j2 jsonb; j3 jsonb; v_year int; v_month int; n int;
begin
 j:=public.test_claim();
 if j is null or j='null'::jsonb then raise exception 'No first job';end if;
 if public.test_claim() is distinct from 'null'::jsonb then raise exception 'Concurrent job claimed';end if;
 v_year:=(j->>'year')::int; v_month:=(j->>'month')::int;
 -- Setup is quiet and cannot commit dates.
 perform public.test_finish(j,'SETUP_INCOMPLETE');
 if exists(select 1 from public.olli_team_chat_messages) then raise exception 'Setup sent notification';end if;
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where year=v_year and month=v_month;
 j2:=public.test_claim();
 if j2->>'lease'=j->>'lease' then raise exception 'Lease reused';end if;
 if (public.test_finish(j,null,'[]')->>'code') is distinct from 'STALE_LEASE' then raise exception 'Stale lease accepted';end if;
 -- Successful month: insert one new date, then preserve it through partial failure.
 perform public.test_finish(j2,null,jsonb_build_array(jsonb_build_object('session_date',make_date(v_year,v_month,2),'name','모의 공휴일','kind','holiday')));
 j:=public.test_claim();
 if j->>'year'=j2->>'year' and j->>'month'=j2->>'month' then raise exception 'Successful month retried';end if;
 perform public.test_finish(j,'PARTIAL_RESPONSE',null);
 if (select count(*) from public.olli_team_chat_messages)<>2 then raise exception 'Expected one owner alert per active academy';end if;
 if (select next_attempt_at from private.olli_kasi_sync_jobs where year=(j->>'year')::int and month=(j->>'month')::int)<>now()+interval '5 minutes' then raise exception 'Partial retry interval';end if;
 -- Another month can be completed before the failed month is due.
 j3:=public.test_claim();
 if j3->>'year'=j->>'year' and j3->>'month'=j->>'month' then raise exception 'Retry too early';end if;
 perform public.test_finish(j3,null,'[]');
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where year=(j->>'year')::int and month=(j->>'month')::int;
 j3:=public.test_claim();
 if j3->>'year'<>j->>'year' or j3->>'month'<>j->>'month' then raise exception 'Did not prioritize failed month';end if;
 perform public.test_finish(j3,'PARTIAL_RESPONSE',null);
 if (select count(*) from public.olli_team_chat_messages)<>2 then raise exception 'Repeated error spam';end if;
 -- Auth failure pauses all months; quota changes status and emits once.
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j3:=public.test_claim();perform public.test_finish(j3,'INVALID_SERVICE_KEY',null);
 if public.test_claim() is distinct from 'null'::jsonb then raise exception 'Invalid auth did not block';end if;
 if (select count(*) from public.olli_team_chat_messages)<>4 then raise exception 'Status transition notification missing';end if;
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j3:=public.test_claim();perform public.test_finish(j3,'RATE_LIMIT',null);
 if public.test_claim() is distinct from 'null'::jsonb then raise exception 'Quota did not block';end if;
 if (select count(*) from public.olli_team_chat_messages)<>6 then raise exception 'Quota alert missing';end if;
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j3:=public.test_claim();perform public.test_finish(j3,null,'[]');
 if (select count(*) from public.olli_team_chat_messages)<>8 then raise exception 'Recovery missing';end if;
 -- Daily cap: same error reappears and recovers today, no repeated alerts.
 j3:=public.test_claim();perform public.test_finish(j3,'RATE_LIMIT',null);
 if (select count(*) from public.olli_team_chat_messages)<>8 then raise exception 'Same day duplicate';end if;
 update private.olli_kasi_sync_control set blocked_until=null;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where status='retry';
 j3:=public.test_claim();perform public.test_finish(j3,null,'[]');
 if (select count(*) from public.olli_team_chat_messages)<>8 then raise exception 'Recovery duplicated';end if;
 -- Network and malformed response have different retry delays.
 j3:=public.test_claim();perform public.test_finish(j3,'NETWORK_ERROR',null);
 if (select next_attempt_at from private.olli_kasi_sync_jobs where year=(j3->>'year')::int and month=(j3->>'month')::int)<>now()+interval '10 minutes' then raise exception 'Network delay';end if;
 j3:=public.test_claim();perform public.test_finish(j3,'INVALID_RESPONSE',null);
 if (select next_attempt_at from private.olli_kasi_sync_jobs where year=(j3->>'year')::int and month=(j3->>'month')::int)<>(((now() at time zone 'Asia/Seoul')::date+1)::timestamp at time zone 'Asia/Seoul') then raise exception 'Format delay';end if;
 -- Simulate a new daily cycle without changing the database clock. Retry jobs
 -- survive while previously completed months re-enter only the normal daily scan.
 update private.olli_kasi_sync_control set cycle_day=cycle_day-1;
 update private.olli_kasi_sync_jobs set cycle_day=cycle_day-1;
 update private.olli_kasi_sync_jobs set next_attempt_at=now() where error_code='NETWORK_ERROR';
 j3:=public.test_claim();
 if not exists(select 1 from private.olli_kasi_sync_jobs where year=(j3->>'year')::int and month=(j3->>'month')::int and error_code='NETWORK_ERROR') then raise exception 'Daily scan lost retry priority';end if;
 if not exists(select 1 from private.olli_kasi_sync_jobs where year=v_year and month=v_month and status='queued') then raise exception 'Permanent failure blocked daily refresh';end if;
 n:=(select count(*) from public.olli_team_chat_messages);
 perform public.test_finish(j3,null,'[]');
 if (select count(*) from public.olli_team_chat_messages)<>n then raise exception 'False recovery while another month remains failed';end if;
end $$;
reset role;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001';m uuid;role_name text;acct text;v jsonb;v2 jsonb;mid bigint;
begin
 if has_function_privilege('anon','public.olli_kasi_claim_sync_job()','EXECUTE') or has_function_privilege('authenticated','public.olli_kasi_finish_sync_job(integer,integer,uuid,jsonb,text)','EXECUTE') then raise exception 'Public write/claim access';end if;
 if has_table_privilege('anon','public.olli_team_chat_messages','SELECT') or has_table_privilege('authenticated','public.olli_team_chat_messages','SELECT') then raise exception 'Direct message read';end if;
 if exists(select 1 from public.olli_team_chat_messages where audience<>'owner' or academy_id='00000000-0000-0000-0000-000000000003') then raise exception 'Non-owner audience';end if;
 if exists(select 1 from public.olli_team_chat_mentions) then raise exception 'Unexpected legacy mention';end if;
 select min(id) into mid from public.olli_team_chat_messages where academy_id=a;
 for m,role_name,acct in select id,role,account_id::text from public.academy_members where academy_id=a and status='active' loop
  v:=public.olli_team_chat_list(acct,a,null,50);
  v2:=public.olli_mobile_work_notification_summary(acct,a);
  if role_name='owner' then
   if jsonb_array_length(v->'messages')<1 or (v2->>'chat_unread_count')::int<1 then raise exception 'Owner did not receive alert';end if;
  else
   if jsonb_array_length(v->'messages')<>0 or (v2->>'chat_unread_count')::int<>0 or v2->>'latest_body' is not null then raise exception 'Alert leaked to %',role_name;end if;
   if private.olli_team_chat_message_visible_to_member(a,mid,'owner',m,'owner') then raise exception 'Spoofed role accepted';end if;
  end if;
 end loop;
 if private.olli_team_chat_message_visible_to_member(a,mid,'owner','10000000-0000-0000-0000-000000000005','owner') then raise exception 'Cross-academy leak';end if;
 if private.olli_team_chat_message_visible_to_member(a,mid,'owner','10000000-0000-0000-0000-000000000007','owner') then raise exception 'Inactive owner leak';end if;
 -- Existing visibility remains unchanged.
 if not private.olli_team_chat_message_visible_to_member(a,99999,'all','10000000-0000-0000-0000-000000000003','teacher')
 or not private.olli_team_chat_message_visible_to_member(a,99999,'management','10000000-0000-0000-0000-000000000002','manager')
 or private.olli_team_chat_message_visible_to_member(a,99999,'management','10000000-0000-0000-0000-000000000003','teacher') then raise exception 'Existing audience regressed';end if;
 if exists(select * from stage4_before_calendar except select * from public.olli_schedule_calendar_days)
 or exists(select * from stage4_before_estimates except select * from private.olli_kasi_holiday_estimates)
 or exists(select * from stage4_before_bookings except select * from public.test_bookings)
 then raise exception 'Protected data changed';end if;
 if not exists(select 1 from public.olli_schedule_calendar_days where name='모의 공휴일') then raise exception 'Previously confirmed month lost';end if;
 if (select count(*) from cron.jobs where name='olli-kasi-holiday-daily' and schedule='* 17-18 * * *')<>1 then raise exception 'Cron duplicate/wrong schedule';end if;
end $$;
-- Confirm the dispatch is silent when the cron token is not configured.
truncate net.calls;
delete from vault.decrypted_secrets;
select private.olli_kasi_dispatch_daily();
do $$begin if exists(select 1 from net.calls) then raise exception 'Missing token dispatched';end if;end$$;
-- Mocked token only; no service key in this fixture.
insert into vault.decrypted_secrets values('olli_kasi_cron_token',repeat('x',32));
select private.olli_kasi_dispatch_daily();
do $$begin if (select count(*) from net.calls)<>1 then raise exception 'Expected a single serialized tick';end if;end$$;
