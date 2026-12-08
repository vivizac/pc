-- Actual purchase metadata; existing requests and manual expense values are preserved.
begin;
alter table public.olli_team_material_requests
  add column purchase_quantity integer check (purchase_quantity between 1 and 1000000),
  add column purchase_total_amount bigint check (purchase_total_amount between 0 and 1000000000);
create index if not exists olli_material_purchase_month_idx
  on public.olli_team_material_requests(academy_id,(coalesce(ordered_at,arrived_at)))
  where deleted_at is null and status in ('ordered','arrived');
create or replace function public.olli_team_material_request_save_purchase(
  p_session_token text,p_academy_id uuid,p_request_id uuid,p_expected_revision bigint,
  p_purchase_quantity integer,p_purchase_total_amount bigint
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_account_id uuid;
  v_member public.academy_members%rowtype;
  v_request public.olli_team_material_requests%rowtype;
begin
  v_account_id:=public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then raise exception '로그인 세션을 확인해 주세요.'; end if;
  select m.* into v_member from public.academy_members m
    join public.academies a on a.id=m.academy_id
    where m.academy_id=p_academy_id and m.account_id=v_account_id and m.status='active'
      and a.status='active' and a.deleted_at is null and m.role in ('owner','manager')
    order by case m.role when 'owner' then 1 else 2 end,m.created_at limit 1;
  if v_member.id is null then raise exception '원장 또는 관리자만 구매 내역을 수정할 수 있습니다.'; end if;
  if p_expected_revision is null or p_expected_revision<0 then raise exception '주문 수정 버전을 확인해 주세요.'; end if;
  if p_purchase_quantity is not null and (p_purchase_quantity<1 or p_purchase_quantity>1000000) then raise exception '구매 개수를 확인해 주세요.'; end if;
  if p_purchase_total_amount is not null and (p_purchase_total_amount<0 or p_purchase_total_amount>1000000000) then raise exception '결제금액을 확인해 주세요.'; end if;
  update public.olli_team_material_requests r
    set purchase_quantity=p_purchase_quantity,purchase_total_amount=p_purchase_total_amount,revision=r.revision+1,updated_at=now()
    where r.academy_id=p_academy_id and r.id=p_request_id and r.deleted_at is null and r.revision=p_expected_revision
    returning r.* into v_request;
  if v_request.id is null then raise exception '주문이 변경되었거나 존재하지 않습니다. 최신 내용을 다시 불러와 주세요.'; end if;
  perform private.olli_realtime_send_signal(p_academy_id,'chat',v_request.revision);
  return jsonb_build_object('ok',true,'request_id',v_request.id,'revision',v_request.revision,'purchase_quantity',v_request.purchase_quantity,'purchase_total_amount',v_request.purchase_total_amount);
end;
$function$;
revoke all on function public.olli_team_material_request_save_purchase(text,uuid,uuid,bigint,integer,bigint) from public;
grant execute on function public.olli_team_material_request_save_purchase(text,uuid,uuid,bigint,integer,bigint) to anon,authenticated;

CREATE OR REPLACE FUNCTION public.olli_team_material_requests_list(p_session_token text, p_academy_id uuid, p_limit integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_member public.academy_members%rowtype;
  v_limit integer := greatest(1, least(coalesce(p_limit, 300), 500));
  v_items jsonb;
  v_summary jsonb;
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
    raise exception '현재 계정은 이 학원의 재료주문을 사용할 수 없습니다.';
  end if;

  select jsonb_build_object(
    'requested', count(*) filter (where r.status = 'requested'),
    'on_hold', count(*) filter (where r.status = 'on_hold'),
    'ordered', count(*) filter (where r.status = 'ordered'),
    'arrived', count(*) filter (where r.status = 'arrived')
  )
    into v_summary
  from public.olli_team_material_requests r
  where r.academy_id = p_academy_id
    and r.deleted_at is null
    and r.manually_archived_at is null
    and (r.needed_on is null or r.needed_on >= (now() at time zone 'Asia/Seoul')::date);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'item_name', x.item_name,
        'quantity_text', x.quantity_text,
        'purchase_quantity', case when v_member.role in ('owner','manager') then x.purchase_quantity else null end,
        'purchase_total_amount', case when v_member.role in ('owner','manager') then x.purchase_total_amount else null end,
        'needed_on', x.needed_on,
        'use_context', x.use_context,
        'purchase_url', x.purchase_url,
        'memo', x.memo,
        'status', x.status,
        'hold_reason', x.hold_reason,
        'requested_by_member_id', x.requested_by_member_id,
        'requested_by_name', x.requested_by_name_snapshot,
        'status_changed_by_member_id', x.status_changed_by_member_id,
        'status_changed_by_name', x.status_changed_by_name,
        'status_changed_at', x.status_changed_at,
        'ordered_at', x.ordered_at,
        'arrived_at', x.arrived_at,
        'revision', x.revision,
        'created_at', x.created_at,
        'updated_at', x.updated_at
      )
      order by
        case x.status when 'requested' then 1 when 'on_hold' then 2 when 'ordered' then 3 when 'arrived' then 4 else 5 end,
        x.needed_on nulls last,
        x.created_at desc
    ),
    '[]'::jsonb
  )
    into v_items
  from (
    select
      r.*,
      changed.display_name as status_changed_by_name
    from public.olli_team_material_requests r
    left join public.academy_members changed on changed.id = r.status_changed_by_member_id
    where r.academy_id = p_academy_id
      and r.deleted_at is null
      and r.manually_archived_at is null
    and (r.needed_on is null or r.needed_on >= (now() at time zone 'Asia/Seoul')::date)
    order by
      case r.status when 'requested' then 1 when 'on_hold' then 2 when 'ordered' then 3 when 'arrived' then 4 else 5 end,
      r.needed_on nulls last,
      r.created_at desc
    limit v_limit
  ) x;

  return jsonb_build_object(
    'ok', true,
    'academy_id', p_academy_id,
    'current_member_id', v_member.id,
    'current_role', v_member.role,
    'can_process', v_member.role in ('owner','manager'),
    'summary', coalesce(v_summary, '{}'::jsonb),
    'items', coalesce(v_items, '[]'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.olli_team_material_requests_archive(p_session_token text, p_academy_id uuid, p_year integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account_id uuid;
  v_member public.academy_members%rowtype;
  v_year integer := p_year;
  v_years jsonb;
  v_items jsonb := '[]'::jsonb;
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
    raise exception '현재 계정은 이 학원의 재료주문 보관함을 사용할 수 없습니다.';
  end if;

  if v_year is not null and (v_year < 2000 or v_year > 2100) then
    raise exception '보관함 연도를 확인해 주세요.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'year', grouped.archive_year,
        'count', grouped.archive_count
      )
      order by grouped.archive_year desc
    ),
    '[]'::jsonb
  )
    into v_years
  from (
    select
      extract(year from (case when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer as archive_year,
      count(*)::integer as archive_count
    from public.olli_team_material_requests r
    where r.academy_id = p_academy_id
      and r.deleted_at is null
      and (r.manually_archived_at is not null
      or (r.needed_on is not null and r.needed_on < (now() at time zone 'Asia/Seoul')::date))
    group by extract(year from (case when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer
  ) grouped;

  if v_year is not null then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', x.id,
          'item_name', x.item_name,
          'quantity_text', x.quantity_text,
        'purchase_quantity', case when v_member.role in ('owner','manager') then x.purchase_quantity else null end,
        'purchase_total_amount', case when v_member.role in ('owner','manager') then x.purchase_total_amount else null end,
          'needed_on', x.needed_on,
          'archive_date', x.archive_date,
          'use_context', x.use_context,
          'purchase_url', x.purchase_url,
          'memo', x.memo,
          'status', x.status,
          'hold_reason', x.hold_reason,
          'requested_by_member_id', x.requested_by_member_id,
          'requested_by_name', x.requested_by_name_snapshot,
          'status_changed_by_member_id', x.status_changed_by_member_id,
          'status_changed_by_name', x.status_changed_by_name,
          'status_changed_at', x.status_changed_at,
          'ordered_at', x.ordered_at,
          'arrived_at', x.arrived_at,
          'revision', x.revision,
          'created_at', x.created_at,
          'updated_at', x.updated_at
        )
        order by x.archive_date desc, x.created_at desc
      ),
      '[]'::jsonb
    )
      into v_items
    from (
      select
        r.*,
        (case when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end) as archive_date,
        changed.display_name as status_changed_by_name
      from public.olli_team_material_requests r
      left join public.academy_members changed
        on changed.id = r.status_changed_by_member_id
      where r.academy_id = p_academy_id
        and r.deleted_at is null
        and (r.manually_archived_at is not null
      or (r.needed_on is not null and r.needed_on < (now() at time zone 'Asia/Seoul')::date))
        and extract(year from (case when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer = v_year
      order by (case when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end) desc, r.created_at desc
    ) x;
  end if;

  return jsonb_build_object(
    'ok', true,
    'academy_id', p_academy_id,
    'current_member_id', v_member.id,
    'can_process', v_member.role in ('owner','manager'),
    'archive_basis', 'needed_on_past_or_manual',
    'years', coalesce(v_years, '[]'::jsonb),
    'selected_year', v_year,
    'items', coalesce(v_items, '[]'::jsonb)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION private.olli_academy_expense_overview(p_academy_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_month date := date_trunc('month',coalesce(p_month,current_date))::date;
  v_items jsonb := '[]'::jsonb;
  v_total bigint := 0;
  v_missing_monthly integer := 0;
begin
  with material_totals as (
    select count(*)::integer as order_count,
      count(r.purchase_total_amount)::integer as priced_count,
      coalesce(sum(r.purchase_total_amount),0)::bigint as amount
    from public.olli_team_material_requests r
    where r.academy_id=p_academy_id and r.deleted_at is null
      and r.status in ('ordered','arrived')
      and coalesce(r.ordered_at,r.arrived_at) >= (v_month::timestamp at time zone 'Asia/Seoul')
      and coalesce(r.ordered_at,r.arrived_at) < ((v_month + interval '1 month')::timestamp at time zone 'Asia/Seoul')
  ), default_rows as (
    select
      d.system_key,
      i.id as item_id,
      d.item_name,
      d.category,
      d.recurrence_mode,
      d.sort_order,
      coalesce(i.revision,0)::bigint as revision,
      i.start_month,
      null::date as inactive_from_month,
      ev.id as value_id,
      ev.effective_month as value_month,
      ev.amount
    from private.olli_academy_expense_default_definitions() d
    left join private.olli_academy_expense_items i
      on i.academy_id=p_academy_id
     and i.system_key=d.system_key
    left join lateral (
      select v.id,v.effective_month,v.amount
      from private.olli_academy_expense_values v
      where v.academy_id=p_academy_id
        and v.expense_item_id=i.id
        and (
          (d.recurrence_mode='recurring' and v.effective_month<=v_month)
          or
          (d.recurrence_mode='monthly' and v.effective_month=v_month)
        )
      order by v.effective_month desc
      limit 1
    ) ev on true
  ),
  custom_rows as (
    select
      null::text as system_key,
      i.id as item_id,
      i.item_name,
      i.category,
      i.recurrence_mode,
      i.sort_order,
      i.revision,
      i.start_month,
      i.inactive_from_month,
      ev.id as value_id,
      ev.effective_month as value_month,
      ev.amount
    from private.olli_academy_expense_items i
    left join lateral (
      select v.id,v.effective_month,v.amount
      from private.olli_academy_expense_values v
      where v.academy_id=p_academy_id
        and v.expense_item_id=i.id
        and (
          (i.recurrence_mode='recurring' and v.effective_month<=v_month)
          or
          (i.recurrence_mode in ('monthly','one_time') and v.effective_month=v_month)
        )
      order by v.effective_month desc
      limit 1
    ) ev on true
    where i.academy_id=p_academy_id
      and i.system_key is null
      and i.start_month<=v_month
      and (i.inactive_from_month is null or v_month<i.inactive_from_month)
      and (i.recurrence_mode<>'one_time' or i.start_month=v_month)
  ),
  all_rows as (
    select * from default_rows
    union all
    select * from custom_rows
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'system_key',r.system_key,
          'item_id',r.item_id,
          'name',r.item_name,
          'category',r.category,
          'recurrence_mode',r.recurrence_mode,
          'sort_order',r.sort_order,
          'revision',r.revision,
          'start_month',case when r.start_month is null then null else to_char(r.start_month,'YYYY-MM') end,
          'inactive_from_month',case when r.inactive_from_month is null then null else to_char(r.inactive_from_month,'YYYY-MM') end,
          'is_entered',r.value_id is not null or (coalesce(r.system_key='materials',false) and mt.priced_count>0),
          'value_month',case when r.system_key='materials' and mt.priced_count>0 then to_char(v_month,'YYYY-MM') when r.value_month is null then null else to_char(r.value_month,'YYYY-MM') end,
          'amount',case when r.system_key='materials' and mt.priced_count>0 then mt.amount else coalesce(r.amount,0) end,
          'amount_source',case when r.system_key='materials' and mt.priced_count>0 then 'material_orders' else 'manual' end,
          'manual_amount',case when r.system_key='materials' and mt.priced_count>0 then r.amount else null end,
          'priced_order_count',case when r.system_key='materials' then mt.priced_count else 0 end,
          'unpriced_order_count',case when r.system_key='materials' then mt.order_count-mt.priced_count else 0 end
        )
        order by r.sort_order,r.item_name,r.item_id
      ),
      '[]'::jsonb
    ),
    coalesce(sum(case when r.system_key='materials' and mt.priced_count>0 then mt.amount else coalesce(r.amount,0) end),0)::bigint,
    coalesce(count(*) filter (
      where r.recurrence_mode='monthly' and r.value_id is null and not (coalesce(r.system_key='materials',false) and mt.priced_count>0)
    ),0)::integer
  into v_items,v_total,v_missing_monthly
  from all_rows r cross join material_totals mt;

  return jsonb_build_object(
    'month',to_char(v_month,'YYYY-MM'),
    'items',v_items,
    'total_amount',v_total,
    'missing_monthly_count',v_missing_monthly
  );
end;
$function$;
commit;
