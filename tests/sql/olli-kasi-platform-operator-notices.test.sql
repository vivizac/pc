\ir olli-kasi-renewal-reminder.test.sql
-- Extend existing isolated fixtures with the designated operator identity.
alter table public.academies add column academy_name text;
alter table public.academies add column owner_member_id uuid;
create table public.olli_accounts(id uuid primary key,status text not null);
insert into public.olli_accounts select distinct account_id,'active' from public.academy_members where account_id is not null;
grant select on public.olli_accounts to service_role;
update public.academies set academy_name='비비작아이성향미술학원',owner_member_id='10000000-0000-0000-0000-000000000001' where id='00000000-0000-0000-0000-000000000001';
insert into public.olli_accounts values('20000000-0000-0000-0000-000000000099','active');
insert into public.academy_members(id,academy_id,account_id,display_name,role,status) values('10000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000099','Additional owner','owner','active');
\ir ../../supabase/migrations/20261211040000_olli_kasi_platform_operator_notices.sql
update private.olli_kasi_renewal_settings set registered_on='2030-12-03',expires_on='2032-12-03',expiry_verified=true;
do $$begin
 if private.olli_kasi_renewal_reminder(date '2032-11-25')<>0 then raise exception 'Early';end if;
 if private.olli_kasi_renewal_reminder(date '2032-11-26')<>1 then raise exception 'Expected exactly one operator reminder';end if;
 if private.olli_kasi_renewal_reminder(date '2032-11-27')<>0 then raise exception 'Duplicate reminder';end if;
end $$;
set role service_role;
select private.olli_kasi_notify_owner('API_EXPIRED');
select private.olli_kasi_notify_owner('NETWORK_ERROR');
select private.olli_kasi_notify_owner('RECOVERED');
reset role;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001'; m record;mid bigint;v jsonb;
begin
 if (select count(*) from public.olli_team_chat_messages where audience='kasi_operator')<>4 then raise exception 'Incorrect operator message count';end if;
 if exists(select 1 from public.olli_team_chat_messages where audience='kasi_operator' and academy_id<>a) then raise exception 'Other academy received notice';end if;
 select min(id) into mid from public.olli_team_chat_messages where audience='kasi_operator';
 for m in select id,academy_id,account_id,role from public.academy_members where status='active' loop
  if private.olli_team_chat_message_visible_to_member(a,mid,'kasi_operator',m.id,m.role) is distinct from (m.id='10000000-0000-0000-0000-000000000001') then raise exception 'Incorrect visibility: %',m.role;end if;
  if m.id<>'10000000-0000-0000-0000-000000000001' and private.olli_team_chat_message_visible_to_member(a,mid,'kasi_operator',m.id,'owner') then raise exception 'Forged owner role';end if;
  if m.academy_id=a then
   v:=public.olli_team_chat_list(m.account_id::text,a,null,50);
   if exists(select 1 from jsonb_array_elements(v->'messages') x where (x->>'id')::bigint=mid) is distinct from (m.id='10000000-0000-0000-0000-000000000001') then raise exception 'List visibility';end if;
  end if;
 end loop;
 if not private.olli_team_chat_message_visible_to_member(a,99999,'owner','10000000-0000-0000-0000-000000000099','owner') then raise exception 'Ordinary owner audience changed';end if;
 if has_table_privilege('authenticated','private.olli_kasi_operator_recipient','SELECT') then raise exception 'Operator config exposed';end if;
end $$;
-- No fallback to other owners if the configured account is disabled.
update public.olli_accounts set status='inactive' where id='20000000-0000-0000-0000-000000000001';
set role service_role;
select private.olli_kasi_notify_owner('API_EXPIRED');
reset role;
do $$begin
 if (select count(*) from public.olli_team_chat_messages where audience='kasi_operator')<>4 then raise exception 'Disabled account fallback';end if;
 if (select count(*) from cron.jobs where name='olli-kasi-holiday-daily' and schedule='* 17-18 * * *')<>1 then raise exception 'Sync cron changed';end if;
 if (select count(*) from cron.jobs where name='olli-kasi-renewal-reminder' and schedule='0 0 * * *')<>1 then raise exception 'Reminder cron changed';end if;
end $$;
