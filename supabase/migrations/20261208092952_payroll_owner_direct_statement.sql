begin;
-- Read-only owner view. Historical notification/preview records and actual delivery remain intact.
create function public.olli_teacher_payroll_statement_owner_get(
  p_session_token text,p_academy_id uuid,p_teacher_member_id uuid,p_month date default current_date
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_month date:=date_trunc('month',coalesce(p_month,current_date))::date;
  v_owner uuid;
  v_period private.olli_teacher_payroll_periods%rowtype;
  v_statement jsonb;
  v_details_unavailable boolean:=false;
begin
  select m.id into v_owner
  from public.academy_members m join public.academies a on a.id=m.academy_id
  where m.academy_id=p_academy_id and m.account_id=public.olli_account_id_from_session(p_session_token)
    and m.status='active' and m.role='owner' and a.status='active' and a.deleted_at is null
  order by m.created_at limit 1;
  if v_owner is null then raise exception '급여명세서는 원장만 확인할 수 있습니다.'; end if;
  if not exists(select 1 from public.academy_members m where m.id=p_teacher_member_id and m.academy_id=p_academy_id and m.role in ('manager','teacher'))
     and not exists(select 1 from private.olli_teacher_payroll_periods p where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.payroll_month=v_month) then
    raise exception '현재 학원의 선생님을 찾지 못했습니다.';
  end if;
  select * into v_period from private.olli_teacher_payroll_periods p
  where p.academy_id=p_academy_id and p.teacher_member_id=p_teacher_member_id and p.payroll_month=v_month;
  if v_period.finalized_at is not null then
    select n.statement_snapshot into v_statement
    from private.olli_teacher_payroll_notifications n
    where n.academy_id=p_academy_id and n.teacher_member_id=p_teacher_member_id and n.payroll_month=v_month
      and n.statement_snapshot is not null and n.statement_snapshot<>'{}'::jsonb
    limit 1;
    if v_statement is null then
      v_details_unavailable:=true;
      v_statement:=v_period.snapshot || jsonb_build_object(
        'teacher_name',coalesce(v_period.snapshot->>'teacher_name',v_period.teacher_name_snapshot),
        'pay_date',v_period.pay_date,'period_start',v_period.period_start,'period_end',v_period.period_end,
        'gross_amount',coalesce((v_period.snapshot->>'gross_amount')::bigint,(v_period.snapshot->>'total_amount')::bigint,0),
        'deduction_amount',coalesce((v_period.snapshot->>'deduction_amount')::bigint,0),
        'net_amount',coalesce((v_period.snapshot->>'net_amount')::bigint,(v_period.snapshot->>'total_amount')::bigint,0),
        'regular_days','[]'::jsonb,'substitute_days','[]'::jsonb,'extra_days','[]'::jsonb);
    end if;
  else
    v_statement:=private.olli_teacher_payroll_statement_payload(p_academy_id,p_teacher_member_id,v_month);
  end if;
  if v_statement is null or v_statement='{}'::jsonb then raise exception '급여명세서를 찾지 못했습니다.'; end if;
  return jsonb_build_object('ok',true,'preview',v_period.finalized_at is null,'is_finalized',v_period.finalized_at is not null,'details_unavailable',v_details_unavailable,'statement',v_statement);
end;
$function$;
revoke all on function public.olli_teacher_payroll_statement_owner_get(text,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.olli_teacher_payroll_statement_owner_get(text,uuid,uuid,date) to anon,authenticated;
-- Retire creation of Team Chat previews, retaining historical preview retrieval.
revoke all on function public.olli_teacher_payroll_statement_preview_send(text,uuid,uuid,date) from public,anon,authenticated;
commit;
