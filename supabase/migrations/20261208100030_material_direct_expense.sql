begin;
alter table public.olli_team_material_requests add column direct_expense boolean not null default false;
alter table public.olli_team_material_requests add constraint olli_direct_expense_valid check (not direct_expense or (status='arrived' and ordered_at is not null and arrived_at is not null and manually_archived_at is not null and purchase_quantity is not null and purchase_total_amount is not null));
create function public.olli_team_material_expense_register(
 p_session_token text,p_academy_id uuid,p_item_name text,p_expense_date date,p_purchase_quantity integer,p_purchase_total_amount bigint,p_memo text,p_client_mutation_id uuid
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
 v_account_id uuid;
 v_member public.academy_members%rowtype;
 v_row public.olli_team_material_requests%rowtype;
 v_name text:=btrim(coalesce(p_item_name,''));
 v_memo text:=nullif(btrim(coalesce(p_memo,'')),'');
 v_at timestamptz;
begin
 v_account_id:=public.olli_account_id_from_session(p_session_token);
 select m.* into v_member from public.academy_members m join public.academies a on a.id=m.academy_id
 where m.academy_id=p_academy_id and m.account_id=v_account_id and m.status='active' and m.role in ('owner','manager') and a.status='active' and a.deleted_at is null
 order by case m.role when 'owner' then 1 else 2 end,m.created_at limit 1;
 if v_member.id is null then raise exception '원장 또는 관리자만 지출을 등록할 수 있습니다.'; end if;
 if char_length(v_name) not between 1 and 120 or char_length(coalesce(v_memo,''))>1000 then raise exception '품목명 또는 메모를 확인해 주세요.'; end if;
 if p_expense_date is null or p_expense_date<'2000-01-01'::date or p_expense_date>(now() at time zone 'Asia/Seoul')::date then raise exception '지출일을 확인해 주세요.'; end if;
 if p_purchase_quantity is null or p_purchase_quantity not between 1 and 1000000 or p_purchase_total_amount is null or p_purchase_total_amount not between 1 and 1000000000 or p_client_mutation_id is null then raise exception '개수와 결제금액을 확인해 주세요.'; end if;
 v_at:=(p_expense_date::timestamp+interval '12 hours') at time zone 'Asia/Seoul';
 insert into public.olli_team_material_requests(academy_id,item_name,quantity_text,memo,status,requested_by_member_id,requested_by_name_snapshot,status_changed_by_member_id,ordered_at,ordered_by_member_id,arrived_at,arrived_by_member_id,manually_archived_at,manually_archived_by_member_id,purchase_quantity,purchase_total_amount,client_mutation_id,direct_expense)
 values(p_academy_id,v_name,p_purchase_quantity::text||'개',v_memo,'arrived',v_member.id,coalesce(v_member.display_name,'선생님'),v_member.id,v_at,v_member.id,v_at,v_member.id,now(),v_member.id,p_purchase_quantity,p_purchase_total_amount,p_client_mutation_id,true)
 on conflict(academy_id,client_mutation_id) do nothing returning * into v_row;
 if v_row.id is null then
   select r.* into v_row from public.olli_team_material_requests r where r.academy_id=p_academy_id and r.client_mutation_id=p_client_mutation_id;
   if not coalesce(v_row.direct_expense,false) or v_row.deleted_at is not null or v_row.item_name is distinct from v_name or v_row.memo is distinct from v_memo or v_row.ordered_at is distinct from v_at or v_row.purchase_quantity is distinct from p_purchase_quantity or v_row.purchase_total_amount is distinct from p_purchase_total_amount then raise exception '이미 다른 내용으로 처리된 지출입니다. 지난 주문내역을 확인해 주세요.'; end if;
 else
   insert into public.olli_team_material_request_events(academy_id,request_id,member_id,event_type,to_status,note) values(p_academy_id,v_row.id,v_member.id,'created','arrived','직접 지출 등록');
   perform private.olli_realtime_send_signal(p_academy_id,'chat',v_row.revision);
 end if;
 return jsonb_build_object('ok',true,'request_id',v_row.id,'revision',v_row.revision);
end;
$function$;
revoke all on function public.olli_team_material_expense_register(text,uuid,text,date,integer,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.olli_team_material_expense_register(text,uuid,text,date,integer,bigint,text,uuid) to anon,authenticated;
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
      extract(year from (case when r.direct_expense then (r.ordered_at at time zone 'Asia/Seoul')::date when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer as archive_year,
      count(*)::integer as archive_count
    from public.olli_team_material_requests r
    where r.academy_id = p_academy_id
      and r.deleted_at is null
      and (r.manually_archived_at is not null
      or (r.needed_on is not null and r.needed_on < (now() at time zone 'Asia/Seoul')::date))
    group by extract(year from (case when r.direct_expense then (r.ordered_at at time zone 'Asia/Seoul')::date when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer
  ) grouped;

  if v_year is not null then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', x.id,
          'direct_expense', x.direct_expense,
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
        (case when r.direct_expense then (r.ordered_at at time zone 'Asia/Seoul')::date when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end) as archive_date,
        changed.display_name as status_changed_by_name
      from public.olli_team_material_requests r
      left join public.academy_members changed
        on changed.id = r.status_changed_by_member_id
      where r.academy_id = p_academy_id
        and r.deleted_at is null
        and (r.manually_archived_at is not null
      or (r.needed_on is not null and r.needed_on < (now() at time zone 'Asia/Seoul')::date))
        and extract(year from (case when r.direct_expense then (r.ordered_at at time zone 'Asia/Seoul')::date when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end))::integer = v_year
      order by (case when r.direct_expense then (r.ordered_at at time zone 'Asia/Seoul')::date when r.manually_archived_at is not null then (r.manually_archived_at at time zone 'Asia/Seoul')::date else r.needed_on end) desc, r.created_at desc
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
commit;
