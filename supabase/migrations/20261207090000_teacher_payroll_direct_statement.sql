-- Owner statement lookup without creating Team Chat messages or preview rows.
-- Preserve prior previews and actual teacher payday notifications.
create or replace function public.olli_teacher_payroll_statement_owner_get(
  p_session_token text,p_academy_id uuid,p_teacher_member_id uuid,p_month date default current_date
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_account_id uuid;
  v_owner_id uuid;
  v_month date := date_trunc('month',coalesce(p_month,current_date))::date;
  v_statement jsonb;
  v_finalized boolean := false;
  v_has_snapshot boolean := false;
begin
  v_account_id := public.olli_account_id_from_session(p_session_token);
  if v_account_id is null then raise exception '로그인 세션이 만료되었거나 올바르지 않습니다.'; end if;
  select m.id into v_owner_id
  from public.academy_members m join public.academies a on a.id=m.academy_id
  where m.academy_id=p_academy_id and m.account_id=v_account_id
    and m.status='active' and m.role='owner' and a.status='active' and a.deleted_at is null
  order by m.created_at limit 1;
  if v_owner_id is null then raise exception '급여명세서는 원장만 확인할 수 있습니다.'; end if;
  if not exists(select 1 from public.academy_members m where m.id=p_teacher_member_id
      and m.academy_id=p_academy_id and m.role in ('manager','teacher')) then
    raise exception '현재 학원의 선생님을 찾지 못했습니다.';
  end if;
  v_finalized := exists(select 1 from private.olli_teacher_payroll_periods p
    where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id
      and p.payroll_month=v_month and p.finalized_at is not null);
  if v_finalized then
    select n.statement_snapshot into v_statement from private.olli_teacher_payroll_notifications n
    where n.academy_id=p_academy_id and n.teacher_member_id=p_teacher_member_id
      and n.payroll_month=v_month and n.statement_snapshot is not null
      and n.statement_snapshot<>'{}'::jsonb limit 1;
    v_has_snapshot := v_statement is not null;
  end if;
  if v_statement is null then
    v_statement := private.olli_teacher_payroll_statement_payload(p_academy_id,p_teacher_member_id,v_month);
  end if;
  if v_statement is null or v_statement='{}'::jsonb then
    raise exception '급여명세서 내용을 계산하지 못했습니다.';
  end if;
  return jsonb_build_object('ok',true,'preview',not v_finalized or not v_has_snapshot,
    'is_finalized',v_finalized,'historical_details_unavailable',v_finalized and not v_has_snapshot,
    'statement',v_statement);
end;
$function$;
revoke all on function public.olli_teacher_payroll_statement_owner_get(text,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.olli_teacher_payroll_statement_owner_get(text,uuid,uuid,date) to anon,authenticated;

-- Stop old clients from creating preview chat messages. Keep the old signature for
-- stale assets, but make it read-only; historical preview_get remains available.
create or replace function public.olli_teacher_payroll_statement_preview_send(
  p_session_token text,p_academy_id uuid,p_teacher_member_id uuid,p_month date default current_date
) returns jsonb language sql security invoker set search_path to '' as $function$
  select public.olli_teacher_payroll_statement_owner_get(p_session_token,p_academy_id,p_teacher_member_id,p_month);
$function$;
