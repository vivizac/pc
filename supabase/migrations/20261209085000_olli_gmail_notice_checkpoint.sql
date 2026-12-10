-- Durable, account-scoped cursor for the read-only pilot. No jobs are installed.
create table private.olli_gmail_notice_checkpoint (
  academy_id uuid not null,
  source_key text not null check (source_key ~ '^[a-f0-9]{64}$'),
  page_token text check (char_length(page_token) <= 1024),
  paused boolean not null default true,
  lease_id uuid,
  lease_until timestamptz,
  retry_count smallint not null default 0 check (retry_count between 0 and 5),
  due_at timestamptz not null default now(),
  primary key(academy_id,source_key)
);
alter table private.olli_gmail_notice_checkpoint enable row level security;
revoke all on private.olli_gmail_notice_checkpoint from public, anon, authenticated;

create function public.olli_gmail_notice_checkpoint(
  p_session_token text,p_academy_id uuid,p_source_key text,p_action text,
  p_lease_id uuid default null,p_next_token text default null,p_idle boolean default false
)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_row private.olli_gmail_notice_checkpoint%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if not exists (
    select 1 from public.academy_members m join public.academies a on a.id=m.academy_id
    where m.academy_id=p_academy_id and m.account_id=public.olli_account_id_from_session(p_session_token)
      and m.status='active' and m.role in ('owner','manager') and a.status='active' and a.deleted_at is null
  ) then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;
  if p_source_key is null or p_source_key !~ '^[a-f0-9]{64}$'
      or p_action is null or p_action not in ('resume','pause','acquire','continue','finish','retry','restart')
      or char_length(p_next_token)>1024 then
    return jsonb_build_object('ok',false,'code','INVALID_CHECKPOINT');
  end if;

  if p_action='continue' then
    return jsonb_build_object('ok',true,'allowed',exists (
      select 1 from private.olli_gmail_notice_checkpoint c
      where c.academy_id=p_academy_id and c.source_key=p_source_key and not c.paused
        and c.lease_id=p_lease_id and c.lease_until>v_now
    ));
  end if;

  insert into private.olli_gmail_notice_checkpoint(academy_id,source_key)
    values(p_academy_id,p_source_key) on conflict do nothing;
  select c.* into strict v_row from private.olli_gmail_notice_checkpoint c
    where c.academy_id=p_academy_id and c.source_key=p_source_key for update;
  -- Recheck time after lock acquisition.
  v_now:=clock_timestamp();

  if p_action='resume' then
    if v_row.paused then
      update private.olli_gmail_notice_checkpoint c
        set paused=false,lease_id=null,lease_until=null,retry_count=0,due_at=v_now
        where c.academy_id=p_academy_id and c.source_key=p_source_key;
    end if;
    return jsonb_build_object('ok',true,'status','ready');
  elsif p_action='pause' then
    update private.olli_gmail_notice_checkpoint c
      set paused=true,lease_id=null,lease_until=null
      where c.academy_id=p_academy_id and c.source_key=p_source_key;
    return jsonb_build_object('ok',true,'status','paused');
  elsif v_row.paused then
    return jsonb_build_object('ok',true,'status','paused');
  elsif p_action='acquire' then
    if p_lease_id is null then return jsonb_build_object('ok',false,'code','INVALID_LEASE'); end if;
    if v_row.lease_until>v_now then return jsonb_build_object('ok',true,'status','busy'); end if;
    if v_row.due_at>v_now then return jsonb_build_object('ok',true,'status','waiting'); end if;
    update private.olli_gmail_notice_checkpoint c
      set lease_id=p_lease_id,lease_until=v_now+interval '10 minutes'
      where c.academy_id=p_academy_id and c.source_key=p_source_key;
    return jsonb_build_object('ok',true,'status','acquired','page_token',v_row.page_token);
  elsif p_lease_id is null or v_row.lease_id is distinct from p_lease_id
      or v_row.lease_until is null or v_row.lease_until<=v_now then
    return jsonb_build_object('ok',true,'status','lease_lost');
  elsif p_action='finish' then
    update private.olli_gmail_notice_checkpoint c
      set page_token=p_next_token,lease_id=null,lease_until=null,retry_count=0,
        due_at=case when p_next_token is null or p_idle is true then v_now+interval '5 minutes' else v_now end
      where c.academy_id=p_academy_id and c.source_key=p_source_key;
    return jsonb_build_object('ok',true,'status','complete');
  elsif p_action='restart' and v_row.page_token is not null then
    update private.olli_gmail_notice_checkpoint c
      set page_token=null,lease_id=null,lease_until=null,due_at=v_now+interval '30 seconds'
      where c.academy_id=p_academy_id and c.source_key=p_source_key;
    return jsonb_build_object('ok',true,'status','restart_scheduled');
  end if;

  update private.olli_gmail_notice_checkpoint c
    set retry_count=least(v_row.retry_count+1,5),paused=(v_row.retry_count>=4),
      lease_id=null,lease_until=null,
      due_at=v_now+make_interval(secs=>30*power(2,least(v_row.retry_count,4)))
    where c.academy_id=p_academy_id and c.source_key=p_source_key;
  return jsonb_build_object('ok',true,'status',
    case when v_row.retry_count>=4 then 'paused_after_failures' else 'retry_scheduled' end);
end;
$$;
revoke all on function public.olli_gmail_notice_checkpoint(text,uuid,text,text,uuid,text,boolean)
  from public, anon, authenticated;
grant execute on function public.olli_gmail_notice_checkpoint(text,uuid,text,text,uuid,text,boolean)
  to service_role;
