-- Review-only pilot. No triggers, cron, scheduler mutations, or external replies.
create table private.olli_automation_review_inbox (
  academy_id uuid not null,
  event_key text not null check (event_key ~ '^[a-f0-9]{64}$'),
  revision integer not null check (revision > 0),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  draft jsonb not null check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 6000),
  review_state text not null default 'pending' check (review_state in ('pending','reviewed','dismissed')),
  updated_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  primary key (academy_id,event_key)
);
create index olli_automation_review_inbox_listing_idx on private.olli_automation_review_inbox
  (academy_id,(review_state='pending') desc,updated_at desc,event_key desc);
alter table private.olli_automation_review_inbox enable row level security;
revoke all on private.olli_automation_review_inbox from public, anon, authenticated;

create table private.olli_automation_review_audit (
  id bigint generated always as identity primary key,
  academy_id uuid not null,
  event_key text not null,
  revision integer not null,
  actor_member_id uuid not null,
  event text not null check (event in ('draft_created','reviewed','dismissed')),
  recorded_at timestamptz not null default now(),
  foreign key (academy_id,event_key) references private.olli_automation_review_inbox(academy_id,event_key)
);
alter table private.olli_automation_review_audit enable row level security;
revoke all on private.olli_automation_review_audit from public, anon, authenticated;

create function public.olli_automation_review_inbox(
  p_session_token text, p_academy_id uuid, p_action text,
  p_event_key text default null, p_revision integer default null,
  p_fingerprint text default null, p_draft jsonb default null, p_decision text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_member uuid;
  v_academy_name text;
  v_row private.olli_automation_review_inbox%rowtype;
  v_list jsonb;
  v_cursor_pending boolean;
  v_cursor_updated_at timestamptz;
  v_cursor_key text;
  v_pending_count bigint;
  v_next_cursor jsonb;
begin
  select m.id, coalesce(to_jsonb(a)->>'name',to_jsonb(a)->>'academy_name') into v_member, v_academy_name
    from public.academy_members m join public.academies a on a.id=m.academy_id
    where m.academy_id=p_academy_id and a.status='active' and a.deleted_at is null
      and m.account_id=public.olli_account_id_from_session(p_session_token)
      and m.status='active' and m.role in ('owner','manager')
    order by case m.role when 'owner' then 0 else 1 end, m.created_at
    limit 1;
  if v_member is null then return jsonb_build_object('ok',false,'code','FORBIDDEN'); end if;

  if p_action = 'list' then
    -- The same tuple is carried forward even if the cursor row is later reviewed.
    if p_draft is not null then
      v_cursor_pending := (p_draft->>'pending')::boolean;
      v_cursor_updated_at := (p_draft->>'updatedAt')::timestamptz;
      v_cursor_key := p_draft->>'eventKey';
    end if;
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.review_state='pending') desc,
      t.updated_at desc,t.event_key desc),'[]'::jsonb)
      into v_list from (
        select i.event_key,i.revision,i.draft,i.review_state,i.updated_at
          from private.olli_automation_review_inbox i
          where i.academy_id=p_academy_id
            and (p_draft is null or
              (i.review_state='pending',i.updated_at,i.event_key) <
              (v_cursor_pending,v_cursor_updated_at,v_cursor_key))
          order by (i.review_state='pending') desc,i.updated_at desc,i.event_key desc
          limit 51
      ) t;
    if jsonb_array_length(v_list)>50 then
      v_next_cursor := jsonb_build_object('pending',v_list->49->>'review_state'='pending',
        'updatedAt',v_list->49->>'updated_at','eventKey',v_list->49->>'event_key');
      v_list := v_list-50;
    end if;
    select count(*) into v_pending_count from private.olli_automation_review_inbox i
      where i.academy_id=p_academy_id and i.review_state='pending';
    return jsonb_build_object('ok',true,'items',v_list,'pendingCount',v_pending_count,
      'nextCursor',v_next_cursor,'academyName',v_academy_name);
  end if;

  if p_event_key is null or p_event_key !~ '^[a-f0-9]{64}$' or
    (p_action <> 'get' and (p_revision is null or p_revision < 1)) then
    return jsonb_build_object('ok',false,'code','INVALID_EVENT');
  end if;

  if p_action = 'get' then
    select i.* into v_row from private.olli_automation_review_inbox i
      where i.academy_id=p_academy_id and i.event_key=p_event_key;
    if not found then return jsonb_build_object('ok',false,'code','INBOX_ITEM_NOT_FOUND'); end if;
  elsif p_action = 'lookup' then
    select i.* into v_row from private.olli_automation_review_inbox i
      where i.academy_id=p_academy_id and i.event_key=p_event_key;
    if not found or v_row.revision < p_revision then
      return jsonb_build_object('ok',true,'item',null);
    end if;
    if v_row.revision <> p_revision or v_row.fingerprint is distinct from p_fingerprint then
      return jsonb_build_object('ok',false,'code','EVENT_CONFLICT');
    end if;
  elsif p_action = 'save' then
    if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or
      p_draft is null or jsonb_typeof(p_draft) <> 'object' or octet_length(p_draft::text)>6000 then
      return jsonb_build_object('ok',false,'code','INVALID_DRAFT');
    end if;
    insert into private.olli_automation_review_inbox as i
      (academy_id,event_key,revision,fingerprint,draft)
      values (p_academy_id,p_event_key,p_revision,p_fingerprint,p_draft)
      on conflict (academy_id,event_key) do update set
        revision=excluded.revision,fingerprint=excluded.fingerprint,draft=excluded.draft,
        review_state='pending',updated_at=now(),reviewed_by=null,reviewed_at=null
      where i.revision < excluded.revision
      returning * into v_row;
    if found then
      insert into private.olli_automation_review_audit(academy_id,event_key,revision,actor_member_id,event)
        values(p_academy_id,p_event_key,p_revision,v_member,'draft_created');
    else
      select i.* into v_row from private.olli_automation_review_inbox i
        where i.academy_id=p_academy_id and i.event_key=p_event_key;
      if v_row.revision <> p_revision or v_row.fingerprint <> p_fingerprint then
        return jsonb_build_object('ok',false,'code','EVENT_CONFLICT');
      end if;
    end if;
  elsif p_action = 'review' then
    if p_decision is null or p_decision not in ('reviewed','dismissed') then
      return jsonb_build_object('ok',false,'code','INVALID_DECISION');
    end if;
    update private.olli_automation_review_inbox i set
      review_state=p_decision,updated_at=now(),reviewed_at=now(),reviewed_by=v_member
      where i.academy_id=p_academy_id and i.event_key=p_event_key and
        i.revision=p_revision and i.review_state='pending'
      returning * into v_row;
    if not found then return jsonb_build_object('ok',false,'code','STALE_REVIEW'); end if;
    insert into private.olli_automation_review_audit(academy_id,event_key,revision,actor_member_id,event)
      values(p_academy_id,p_event_key,p_revision,v_member,p_decision);
  else
    return jsonb_build_object('ok',false,'code','INVALID_ACTION');
  end if;

  return jsonb_build_object('ok',true,'academyName',v_academy_name,'item',jsonb_build_object(
    'event_key',v_row.event_key,'revision',v_row.revision,'draft',v_row.draft,
    'review_state',v_row.review_state,'updated_at',v_row.updated_at
  ));
end;
$$;
revoke all on function public.olli_automation_review_inbox(text,uuid,text,text,integer,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.olli_automation_review_inbox(text,uuid,text,text,integer,text,jsonb,text)
  to service_role;
