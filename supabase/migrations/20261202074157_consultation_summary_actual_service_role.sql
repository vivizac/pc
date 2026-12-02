-- Check the actual PostgREST SET ROLE (also used by modern secret keys).
-- Keep existing service-only grants, session/academy validation, source IDs and lease checks.
CREATE OR REPLACE FUNCTION public.olli_consultation_summary_cron_candidates(p_limit integer DEFAULT 6)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_candidates jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    return jsonb_build_object('ok',false,'code','ROLE_DENIED');
  end if;

  with active_students as (
    select s.id as student_id,s.academy_id,s.division,s.enrolled_at,
      case when jsonb_typeof(a.consultation_rules)='array' then a.consultation_rules
           else coalesce(a.consultation_rules->s.division,'[]'::jsonb) end as rules,
      coalesce((
        select min(greatest(e.effective_from,s.enrolled_at)
          + ((e.weekday-extract(dow from greatest(e.effective_from,s.enrolled_at))::integer+7)%7))
        from public.olli_schedule_enrollments e
        where e.student_id=s.id and e.academy_id=s.academy_id
          and e.effective_from is not null and e.weekday between 0 and 6
      ),s.enrolled_at) as first_lesson
    from public.students s
    join public.academies academy on academy.id=s.academy_id
      and academy.status='active' and academy.deleted_at is null
    join public.academy_settings a on a.academy_id=s.academy_id
    where s.status='active' and coalesce(s.is_deleted,false)=false
      and coalesce(s.is_stat_only,false)=false and s.enrolled_at is not null
  ),
  thresholds as (
    select s.*,s.first_lesson+21 as threshold_day,
      date_trunc('month',(s.first_lesson+21)::timestamp)::date as threshold_month
    from active_students s
  ),
  first_months as (
    select t.*,greatest(
      (date_trunc('month',t.enrolled_at::timestamp)+interval '1 month')::date,
      case when t.threshold_day <= t.threshold_month
        + ((1-extract(dow from t.threshold_month)::integer+7)%7)+7
        then t.threshold_month else (t.threshold_month+interval '1 month')::date end
    ) as first_due_date
    from thresholds t
  ),
  months as (
    select m.student_id,m.academy_id,m.division,m.rules,seq.n,
      case when seq.n=1 then to_char(m.first_due_date,'YYYY-MM')
           else to_char((date_trunc('month',m.enrolled_at::timestamp)+make_interval(months=>seq.n))::date,'YYYY-MM') end as due_month
    from first_months m cross join lateral generate_series(1,240) seq(n)
  ),
  scheduled as (
    select m.*,
      case
        when n=1 and rules ? 'after_1' then 'after_1'
        when n=3 and rules ? 'after_3' then 'after_3'
        when n%12=0 and (n>12 or rules ? 'every_12') then 'every_12'
        when n%6=0 and rules ? 'every_6' then 'every_6'
        else null
      end as rule_key
    from months m
  ),
  eligible as (
    select sc.academy_id,sc.student_id,sc.rule_key,sc.due_month,
      'id:'||sc.student_id::text||'|'||sc.rule_key||'|'||sc.due_month as task_key
    from scheduled sc
    left join public.olli_consultation_summary_jobs j
      on j.academy_id=sc.academy_id and j.student_id=sc.student_id
      and j.rule_key=sc.rule_key and j.due_month=sc.due_month
    where sc.rule_key is not null
      and sc.due_month=to_char(now() at time zone 'Asia/Seoul','YYYY-MM')
      and (j.status is null or j.status in ('pending','error')
           or (j.status='generating' and coalesce(j.leased_until,now()-interval '1 second')<now()))
  )

  select coalesce(jsonb_agg(jsonb_build_object(
      'academyId',c.academy_id,'studentId',c.student_id,'taskKey',c.task_key
    )), '[]'::jsonb)
    into v_candidates
  from (
    select academy_id,student_id,task_key from eligible
    order by md5(student_id::text||task_key||to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD'))
    limit least(greatest(coalesce(p_limit,6),1),16)
  ) c;
  return jsonb_build_object('ok',true,'candidates',v_candidates);
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_consultation_summary_finish_with_sources(p_session_token text, p_academy_id uuid, p_student_id uuid, p_rule_key text, p_due_month text, p_claim_token uuid, p_content text, p_source_general_feedback_ids bigint[], p_source_feedback_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member_id uuid;
  v_student_name text;
  v_job public.olli_consultation_summary_jobs%rowtype;
  v_general bigint[] := coalesce(p_source_general_feedback_ids, '{}'::bigint[]);
  v_retry uuid[] := coalesce(p_source_feedback_ids, '{}'::uuid[]);
  v_months integer;
  v_summary_id bigint;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    return jsonb_build_object('ok',false,'code','SERVICE_ROLE_REQUIRED');
  end if;
  if p_academy_id is null or p_student_id is null or p_claim_token is null
     or p_due_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
     or p_rule_key not in ('after_1','after_3','every_6','every_12',
                           'manual_1','manual_3','manual_6','manual_12') then
    return jsonb_build_object('ok',false,'code','INVALID_TASK');
  end if;
  if length(btrim(coalesce(p_content,'')))<40 then
    return jsonb_build_object('ok',false,'code','CONTENT_INVALID');
  end if;
  if p_session_token is distinct from '__olli_server_cron_internal__' then
    select m.id into v_member_id
      from public.academy_members m join public.academies a on a.id=m.academy_id
     where m.account_id=public.olli_account_id_from_session(p_session_token)
       and m.academy_id=p_academy_id and m.status='active'
       and m.role in ('owner','manager','super_admin')
       and a.status='active' and a.deleted_at is null
     limit 1;
    if v_member_id is null then
      return jsonb_build_object('ok',false,'code','PERMISSION_DENIED');
    end if;
  end if;
  select s.name into v_student_name
    from public.students s join public.academies a on a.id=s.academy_id
   where s.id=p_student_id and s.academy_id=p_academy_id
     and s.status='active' and not coalesce(s.is_deleted,false)
     and a.status='active' and a.deleted_at is null;
  if v_student_name is null then
    return jsonb_build_object('ok',false,'code','STUDENT_NOT_FOUND');
  end if;
  v_months := case p_rule_key
    when 'after_1' then 1 when 'manual_1' then 1
    when 'after_3' then 3 when 'manual_3' then 3
    when 'every_6' then 6 when 'manual_6' then 6 else 12 end;
  if cardinality(v_general)+cardinality(v_retry)<1
     or cardinality(v_general)+cardinality(v_retry)>300
     or exists(select 1 from unnest(v_general) as i(id) where id is null or id<=0)
     or exists(select 1 from unnest(v_retry) as i(id) where id is null)
     or (select count(distinct id) from unnest(v_general) as i(id))<>cardinality(v_general)
     or (select count(distinct id) from unnest(v_retry) as i(id))<>cardinality(v_retry) then
    return jsonb_build_object('ok',false,'code','INVALID_SOURCE_LIST');
  end if;
  if (select count(*) from public.feedbacks f
       where f.id=any(v_general) and f.academy_id=p_academy_id
         and f.student_id=p_student_id and not coalesce(f.is_deleted,false)
         and length(btrim(coalesce(f.content,'')))>0) <> cardinality(v_general)
     or (select count(*) from public.fail_feedbacks f
       where f.id=any(v_retry) and f.academy_id=p_academy_id
         and f.student_id=p_student_id and not coalesce(f.is_deleted,false)
         and length(btrim(coalesce(f.content,'')))>0) <> cardinality(v_retry) then
    return jsonb_build_object('ok',false,'code','SOURCE_MISMATCH');
  end if;
  select * into v_job from public.olli_consultation_summary_jobs j
   where j.academy_id=p_academy_id and j.student_id=p_student_id
     and j.rule_key=p_rule_key and j.due_month=p_due_month for update;
  if not found or v_job.status<>'generating'
     or v_job.claim_token is distinct from p_claim_token then
    return jsonb_build_object('ok',false,'code','CLAIM_MISMATCH');
  end if;
  insert into public.summary_feedbacks
    (academy_id,student_id,student_name,content,feedback_type,date,
     period_months,created_by,year,summary_months,client_mutation_id,
     source_general_feedback_ids,source_feedback_ids)
  values
    (p_academy_id,p_student_id,v_student_name,p_content,'summary',
     to_char(now() at time zone 'Asia/Seoul','YYYY. MM. DD.'),
     v_months,v_member_id,split_part(p_due_month,'-',1)::integer,v_months,
     'consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month,
     v_general,v_retry)
  on conflict (academy_id,client_mutation_id) do nothing returning id into v_summary_id;
  if v_summary_id is null then
    select id into v_summary_id from public.summary_feedbacks
     where academy_id=p_academy_id and student_id=p_student_id
       and client_mutation_id='consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month
       and not coalesce(is_deleted,false);
  end if;
  if v_summary_id is null then
    return jsonb_build_object('ok',false,'code','SUMMARY_INSERT_FAILED');
  end if;
  update public.olli_consultation_summary_jobs j
     set status='ready',feedback_id=v_summary_id,claim_token=null,
         leased_until=null,last_error=null,updated_at=now()
   where j.academy_id=p_academy_id and j.student_id=p_student_id
     and j.rule_key=p_rule_key and j.due_month=p_due_month;
  return jsonb_build_object('ok',true,'status','ready','feedback_id',v_summary_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.olli_consultation_summary_job_access(p_session_token text, p_academy_id uuid, p_student_id uuid, p_rule_key text, p_due_month text, p_action text DEFAULT 'claim'::text, p_claim_token uuid DEFAULT NULL::uuid, p_content text DEFAULT NULL::text, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_account uuid; v_role text; v_member_id uuid; v_job public.olli_consultation_summary_jobs%rowtype;
  v_summary_id bigint; v_summary_months integer; v_student_name text;
  v_token uuid; v_due_date date;
begin
  if p_session_token='__olli_server_cron_internal__' then
    -- Cron cannot use or retain a human owner's login credential.
    -- Only the service_role REST connection is eligible for this path.
    if current_setting('role',true) is distinct from 'service_role'
       then return jsonb_build_object('ok',false,'code','CRON_ROLE_DENIED'); end if;
    v_role:='service_scheduler'; v_member_id:=null;
  else
    v_account := public.olli_account_id_from_session(p_session_token);
    if v_account is null then return jsonb_build_object('ok',false,'code','SESSION_INVALID'); end if;
    select m.id,m.role into v_member_id,v_role
    from public.academy_members m join public.academies a on a.id=m.academy_id
    where m.account_id=v_account and m.academy_id=p_academy_id
      and m.status='active' and a.status='active' and a.deleted_at is null
      and m.role in ('owner','manager','super_admin') limit 1;
    if v_role is null then return jsonb_build_object('ok',false,'code','PERMISSION_DENIED'); end if;
  end if;
  if p_rule_key not in ('after_1','after_3','every_6','every_12','manual_1','manual_3','manual_6','manual_12')
    or p_due_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
    or p_action not in ('claim','finish','fail','read','revise') then
    return jsonb_build_object('ok',false,'code','PARAM_INVALID');
  end if;
  select s.name into v_student_name from public.students s
  where s.id=p_student_id and s.academy_id=p_academy_id
    and s.status='active' and not coalesce(s.is_deleted,false);
  if not found then return jsonb_build_object('ok',false,'code','STUDENT_NOT_FOUND'); end if;
  v_due_date := (p_due_month||'-01')::date;
  v_summary_months := case p_rule_key when 'after_1' then 1 when 'after_3' then 3
    when 'every_6' then 6 when 'manual_1' then 1 when 'manual_3' then 3 when 'manual_6' then 6 else 12 end;

  insert into public.olli_consultation_summary_jobs
    (academy_id,student_id,rule_key,due_month)
  values (p_academy_id,p_student_id,p_rule_key,p_due_month)
  on conflict do nothing;

  select * into v_job from public.olli_consultation_summary_jobs
  where academy_id=p_academy_id and student_id=p_student_id
    and rule_key=p_rule_key and due_month=p_due_month for update;

  if p_action='read' then
    return jsonb_build_object('ok',true,'status',v_job.status,'feedback_id',v_job.feedback_id);
  end if;
  if p_action='revise' then
    if v_job.status<>'ready' or v_job.feedback_id is null then
      return jsonb_build_object('ok',false,'code','NOT_READY');
    end if;
    if length(btrim(coalesce(p_content,'')))<10 then
      return jsonb_build_object('ok',false,'code','CONTENT_INVALID');
    end if;
    update public.summary_feedbacks sf
      set content=p_content,updated_at=now()
      where sf.id=v_job.feedback_id and sf.academy_id=p_academy_id
        and sf.student_id=p_student_id and not coalesce(sf.is_deleted,false)
      returning sf.id into v_summary_id;
    if v_summary_id is null then return jsonb_build_object('ok',false,'code','SUMMARY_NOT_FOUND'); end if;
    return jsonb_build_object('ok',true,'status','ready','feedback_id',v_summary_id,'content',p_content);
  end if;
  if p_action='claim' then
    if v_job.status='ready' and v_job.feedback_id is not null
      and exists(select 1 from public.summary_feedbacks sf where sf.id=v_job.feedback_id and not coalesce(sf.is_deleted,false))
    then return jsonb_build_object('ok',true,'status','ready','feedback_id',v_job.feedback_id); end if;

    -- 이전 저장본도 서버에서 먼저 확인한다. 기존 수동/자동 결과를 새로 생성하지 않는다.
    -- Only exact consultation task-key matches may be adopted automatically.
    select sf.id into v_summary_id from public.summary_feedbacks sf
    where sf.academy_id=p_academy_id and sf.student_id=p_student_id
      and coalesce(sf.is_deleted,false)=false
      and sf.client_mutation_id='consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month
    limit 1;
    if v_summary_id is not null then
      update public.olli_consultation_summary_jobs
      set status='ready',feedback_id=v_summary_id,claim_token=null,leased_until=null,updated_at=now()
      where academy_id=p_academy_id and student_id=p_student_id
        and rule_key=p_rule_key and due_month=p_due_month;
      return jsonb_build_object('ok',true,'status','ready','feedback_id',v_summary_id);
    end if;

    -- Ambiguous legacy summaries must not be linked to a new due-month/rule or duplicated.
    if p_rule_key not like 'manual_%' and exists (
      select 1 from public.summary_feedbacks sf
      where sf.academy_id=p_academy_id and sf.student_id=p_student_id
        and coalesce(sf.is_deleted,false)=false and sf.summary_months=v_summary_months
        and sf.year=extract(year from v_due_date)::integer
        and sf.created_at >= (v_due_date - interval '1 month')
        and sf.created_at < (v_due_date + interval '2 months')
        and sf.client_mutation_id is distinct from
          ('consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month)
    ) then
      update public.olli_consultation_summary_jobs
        set status='legacy_review_required',claim_token=null,leased_until=null,
            last_error='LEGACY_SUMMARY_REVIEW',updated_at=now()
      where academy_id=p_academy_id and student_id=p_student_id
        and rule_key=p_rule_key and due_month=p_due_month;
      return jsonb_build_object('ok',true,'status','legacy_review_required');
    end if;

    if v_job.status='generating' and v_job.leased_until>now() then
      return jsonb_build_object('ok',true,'status','generating');
    end if;
    v_token := gen_random_uuid();
    update public.olli_consultation_summary_jobs
    set status='generating',claim_token=v_token,leased_until=now()+interval '8 minutes',
      attempts=attempts+1,last_error=null,updated_at=now()
    where academy_id=p_academy_id and student_id=p_student_id
      and rule_key=p_rule_key and due_month=p_due_month;
    return jsonb_build_object('ok',true,'status','claimed','claim_token',v_token);
  end if;
  if p_claim_token is null or v_job.status<>'generating'
    or v_job.claim_token is distinct from p_claim_token then
    return jsonb_build_object('ok',false,'code','CLAIM_MISMATCH');
  end if;
  if p_action='fail' then
    update public.olli_consultation_summary_jobs
    set status='error',last_error=left(coalesce(p_error,'error'),500),
      claim_token=null,leased_until=null,updated_at=now()
    where academy_id=p_academy_id and student_id=p_student_id
      and rule_key=p_rule_key and due_month=p_due_month;
    return jsonb_build_object('ok',true,'status','error');
  end if;
  if p_action='finish' then
    if length(btrim(coalesce(p_content,'')))<40 then
      return jsonb_build_object('ok',false,'code','CONTENT_INVALID');
    end if;
    insert into public.summary_feedbacks
      (academy_id,student_id,student_name,content,feedback_type,date,
       period_months,created_by,year,summary_months,client_mutation_id)
    values
      (p_academy_id,p_student_id,v_student_name,p_content,'summary',
       to_char(now() at time zone 'Asia/Seoul','YYYY. MM. DD.'),
       v_summary_months,v_member_id,extract(year from v_due_date)::int,v_summary_months,
       'consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month)
    on conflict (academy_id,client_mutation_id) do nothing
    returning id into v_summary_id;
    if v_summary_id is null then
      select id into v_summary_id from public.summary_feedbacks
      where academy_id=p_academy_id
        and client_mutation_id='consultation:'||p_academy_id||':'||p_student_id||':'||p_rule_key||':'||p_due_month;
    end if;
    update public.olli_consultation_summary_jobs
    set status='ready',feedback_id=v_summary_id,claim_token=null,leased_until=null,updated_at=now()
    where academy_id=p_academy_id and student_id=p_student_id
      and rule_key=p_rule_key and due_month=p_due_month;
    return jsonb_build_object('ok',true,'status','ready','feedback_id',v_summary_id);
  end if;
  return jsonb_build_object('ok',false,'code','ACTION_INVALID');
end;
$function$;

