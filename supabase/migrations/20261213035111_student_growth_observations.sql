SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
-- STEP 2 only: additive student growth observation storage and session-scoped RPC.
-- REVIEW ONLY: do not apply to the production database before final approval.
-- No change to students, feedbacks, existing RPCs, prompts, jobs, or frontend code.
-- Each logical observation is (academy_id, student_id, milestone_months).
-- Revisions are append-only; latest revision is the current record.
-- Enrollment/weekly eligibility rules are finalized in STEP 4; this RPC is not
-- a replacement for the existing consultation schedule or feedback workflow.

-- Questionnaire V1 contract: STEP 3 common module must match these 15 IDs,
-- exact option IDs, required flags and selection modes. Missing key = unanswered;
-- ["not_observed"] = explicitly not observed; present keys cannot be empty.
create function private.olli_growth_observation_answers_v1_valid(
  p_answers jsonb, p_complete boolean
) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_key text;
  v_value jsonb;
  v_allowed text[];
  v_required constant text[] := array['art_interest','expression_style','work_process','participation','work_pace','concentration','new_task','idea_formation','difficulty_response','flexibility','choice_agency','mistake_response','work_attitude'];
  v_single constant text[] := array['expression_style','work_pace','new_task','choice_agency','teacher_communication'];
begin
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'object'
     or p_complete is null then return false; end if;
  if p_complete and not (p_answers ?& v_required) then return false; end if;
  for v_key, v_value in select key, value from jsonb_each(p_answers) loop
    v_allowed := case v_key
      when 'art_interest' then array['form','color','story']
      when 'expression_style' then array['realistic','imaginative','mixed']
      when 'work_process' then array['whole_first','parts_first','plan_first','plan_while_working']
      when 'participation' then array['cautious','calm','active','lively','situational']
      when 'work_pace' then array['unhurried','steady','fast','rushed']
      when 'concentration' then array['sustained','interest_dependent','distracted','repeated_guidance']
      when 'new_task' then array['eager','explore_first','after_encouragement','familiar_method']
      when 'idea_formation' then array['independent','question_expansion','example_development','specific_guidance']
      when 'difficulty_response' then array['try_independently','explore_alternatives','ask_help','stop_activity']
      when 'flexibility' then array['try_various','accept_suggestions','keep_own_method','change_discomfort']
      when 'choice_agency' then array['decide_independently','deliberate_then_decide','teacher_confirmation','follow_others']
      when 'mistake_response' then array['accept','revise','repeated_erase_restart','distress']
      when 'work_attitude' then array['satisfied','self_reflect','compare_peers','teacher_evaluation']
      when 'teacher_communication' then array['initiate','comfortable','respond','building_relationship']
      when 'peer_relationship' then array['active_interaction','natural_interaction','independent_activity','relationship_support']
      else null end;
    if v_allowed is null or jsonb_typeof(v_value) is distinct from 'array' then return false; end if;
    if jsonb_array_length(v_value) not between 1 and cardinality(v_allowed) then return false; end if;
    if exists (
      select 1 from jsonb_array_elements(v_value) as a(x)
      where jsonb_typeof(a.x) is distinct from 'string'
         or not ((a.x #>> '{}') = any(v_allowed || array['not_observed']))
    ) then return false; end if;
    if (select count(distinct a.x) from jsonb_array_elements(v_value) as a(x))
       <> jsonb_array_length(v_value) then return false; end if;
    if v_value ? 'not_observed' and jsonb_array_length(v_value) <> 1 then return false; end if;
    if v_key = any(v_single) and jsonb_array_length(v_value) <> 1 then return false; end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.olli_growth_observation_answers_v1_valid(jsonb,boolean)
  from public, anon, authenticated, service_role;

create table public.olli_student_growth_observations (
  id uuid primary key default gen_random_uuid(),
  academy_id uuid not null,
  student_id uuid not null,
  milestone_months integer not null check (milestone_months in (1,6,12,24,36)),
  revision integer not null check (revision > 0),
  status text not null check (status in ('draft','completed')),
  questionnaire_version integer not null check (questionnaire_version = 1),
  enrolled_at_snapshot date not null,
  due_date date not null check (isfinite(due_date) and isfinite(enrolled_at_snapshot) and due_date >= enrolled_at_snapshot),
  division_at_observation text not null check (division_at_observation in ('kinder','elementary')),
  feedback_target_month text,
  feedback_reference_date date,
  answers jsonb not null,
  special_notes text not null default '' check (char_length(special_notes) <= 2000),
  observer_member_id uuid not null,
  observer_name text not null,
  observed_at timestamptz,
  recorded_by_member_id uuid not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  revision_reason text not null check (revision_reason in ('draft','complete','correct','link_feedback')),
  feedback_id bigint references public.feedbacks(id) on delete set null,
  request_id uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint olli_growth_observation_student_academy_fk
    foreign key (student_id,academy_id) references public.students(id,academy_id),
  constraint olli_growth_observation_revision_unique
    unique (academy_id,student_id,milestone_months,revision),
  constraint olli_growth_observation_request_unique unique (academy_id,request_id),
  constraint olli_growth_observation_target_month_check check (
    (division_at_observation = 'kinder' and feedback_target_month is null and feedback_reference_date is not null and isfinite(feedback_reference_date))
    or (division_at_observation = 'elementary' and feedback_reference_date is null and feedback_target_month is not null
        and feedback_target_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
  ),
  constraint olli_growth_observation_completion_check check (
    (status = 'draft' and observed_at is null and feedback_id is null)
    or (status = 'completed' and observed_at is not null)
  ),
  constraint olli_growth_observation_revision_reason_check check (
    (status='draft' and revision_reason='draft')
    or (status='completed' and revision_reason in ('complete','correct','link_feedback'))
  ),
  constraint olli_growth_observation_answers_check check (
    private.olli_growth_observation_answers_v1_valid(answers,status = 'completed')
  )
);

-- Database-level safeguards independent of RPC locks.
create unique index olli_growth_observation_one_completion_idx
  on public.olli_student_growth_observations (academy_id,student_id,milestone_months)
  where revision_reason='complete';
create unique index olli_growth_observation_one_feedback_link_idx
  on public.olli_student_growth_observations (feedback_id)
  where revision_reason='link_feedback' and feedback_id is not null;

comment on table public.olli_student_growth_observations is
  'Append-only versions of independent 1/6/12/24/36 month observations, except FK clears feedback_id on physical feedback deletion. Current row = highest revision per academy/student/milestone. Do not treat historical revisions or drafts as additional completed observations.';
comment on column public.olli_student_growth_observations.feedback_id is
  'Optional link added only after the existing feedback save succeeds. RPC verifies matching student, academy and feedback type; hard deletion of feedback clears link, never observation. Soft deletion does not remove historical link.';
comment on column public.olli_student_growth_observations.observed_at is
  'Server time of first completion; preserved on correction/link. recorded_at and recorded_by_member_id identify each subsequent revision.';
comment on column public.olli_student_growth_observations.enrolled_at_snapshot is
  'Registration date captured from the student on first save, not editable by the browser. Original enrolled_at remains the basis across re-enrollment; recorded pause months shift due dates.';
comment on column public.olli_student_growth_observations.answers is
  'Object of stable question IDs to arrays of exact V1 option IDs. Missing key = unanswered; ["not_observed"] = explicitly not observed. Required keys cannot be missing on completion. No scores or AI analysis.';

alter table public.olli_student_growth_observations enable row level security;
revoke all on table public.olli_student_growth_observations
  from public, anon, authenticated, service_role;
-- Future server-side summary reads may use service_role, with explicit academy/
-- student scope and latest completed version selection. No service-role writes.
grant select on table public.olli_student_growth_observations to service_role;

-- STEP 4: canonical server calendar. First kindergarten window: enrollment
-- +21 through +27 days (registration day is day 1). Later kindergarten uses
-- Mon-Sun containing the adjusted anniversary. Elementary uses its target month.
-- Subtract each unique applied pause month from start through return's prior month.
-- Same-month pause/return subtracts zero; only recorded lifecycle data counts.
-- Private singleton policy: only this setting determines the initial week.
-- Inactive until STEP 9 explicitly sets the Korean feature launch date.
-- NULL (or a future date) suppresses all eligibility and carryover.
-- No client grants; policy edits require a reviewed database migration.
create table private.olli_growth_observation_policy (
  singleton boolean primary key default true check (singleton),
  first_kinder_week_offset integer not null default 3 check (first_kinder_week_offset between 2 and 4),
  activated_on date default null check (activated_on is null or isfinite(activated_on))
);
alter table private.olli_growth_observation_policy enable row level security;
revoke all on table private.olli_growth_observation_policy from public,anon,authenticated,service_role;
insert into private.olli_growth_observation_policy(singleton) values (true);
comment on table private.olli_growth_observation_policy is
  'Single server configuration: first_kinder_week_offset 3 means days 22-28 inclusive; 2 or 4 moves it by one week. activated_on NULL/future means inactive; set the actual launch day only after explicit STEP 9 approval.';

create function private.olli_growth_observation_schedule_v1(
  p_enrolled_at date,p_division text,p_pause_months date[]
) returns table(milestone_months integer,due_date date,window_start date,window_end date,pause_month_count integer)
language sql stable set search_path = ''
as $$
with milestones(m) as (values (1),(6),(12),(24),(36)),
candidates as (
  select m,g.n,case when p_division='kinder' and m=1
    then (p_enrolled_at+(7 * cfg.first_kinder_week_offset)+make_interval(months=>g.n))::date
    else (p_enrolled_at+make_interval(months=>m+g.n))::date end as d
  from milestones cross join private.olli_growth_observation_policy cfg cross join lateral generate_series(0,cardinality(coalesce(p_pause_months,array[]::date[]))) g(n)
),
resolved as (
  select distinct on (c.m) c.m,c.d,c.n from candidates c
  where c.n=(select count(distinct date_trunc('month',x.d::timestamp)::date)
    from unnest(coalesce(p_pause_months,array[]::date[])) x(d)
    where date_trunc('month',x.d::timestamp)::date between date_trunc('month',p_enrolled_at::timestamp)::date
      and date_trunc('month',c.d::timestamp)::date)
  order by c.m,c.n
)
select r.m as milestone_months,r.d as due_date,
  case when p_division='elementary' then date_trunc('month',r.d::timestamp)::date
    when r.m=1 then r.d else date_trunc('week',r.d::timestamp)::date end as window_start,
  case when p_division='elementary' then (date_trunc('month',r.d::timestamp)+interval '1 month - 1 day')::date
    when r.m=1 then r.d+6 else date_trunc('week',r.d::timestamp)::date+6 end as window_end,
  r.n as pause_month_count
from resolved r order by r.m
$$;
revoke all on function private.olli_growth_observation_schedule_v1(date,text,date[])
  from public,anon,authenticated,service_role;

create function private.olli_growth_observation_pause_months(
  p_academy uuid,p_student uuid,p_enrolled date,p_today date
) returns jsonb
language sql stable set search_path = ''
as $$
with events as (
  select r.* from private.olli_student_lifecycle_requests r
  where r.academy_id=p_academy and r.student_id=p_student
    and r.state='applied' and r.effective_date<=p_today
),
intervals as (
  select e.effective_date as starts,
    (select min(n.effective_date) from events n where n.target_status<>'paused'
      and (n.effective_date,n.applied_at,n.id)>(e.effective_date,e.applied_at,e.id)) as ends
  from events e where e.target_status='paused'
  union
  -- Recover an earlier pause from a later applied transition if its snapshot exists.
  select (e.expected_paused_at at time zone 'Asia/Seoul')::date,e.effective_date
  from events e where e.expected_status='paused' and e.target_status<>'paused'
    and e.expected_paused_at is not null
),
months as (
  select distinct g.d::date as d from intervals i
  cross join lateral generate_series(
    date_trunc('month',greatest(i.starts,p_enrolled)::timestamp),
    date_trunc('month',least(coalesce(i.ends,p_today),p_today)::timestamp)-interval '1 month',
    interval '1 month') g(d)
  where i.starts<=p_today and (i.ends is null or i.ends>=i.starts)
)
select jsonb_build_object('months',coalesce((select jsonb_agg(d order by d) from months),'[]'::jsonb),
  'unclosed',exists(select 1 from intervals where ends is null),
  'missing_start',exists(select 1 from events e where e.expected_status='paused' and e.target_status<>'paused' and e.expected_paused_at is null and not exists(select 1 from events p where p.target_status='paused' and (p.effective_date,p.applied_at,p.id)<(e.effective_date,e.applied_at,e.id) and not exists(select 1 from events n where n.target_status<>'paused' and (n.effective_date,n.applied_at,n.id)>(p.effective_date,p.applied_at,p.id) and (n.effective_date,n.applied_at,n.id)<(e.effective_date,e.applied_at,e.id)))),
  'history_basis','recorded_lifecycle_only')
$$;
revoke all on function private.olli_growth_observation_pause_months(uuid,uuid,date,date)
  from public,anon,authenticated,service_role;

-- Derived queue, not a fabricated observation or a write on read.
-- Only elapsed windows on/after rollout, missing completion; existing drafts
-- remain untouched. No overdue item is ever selected as an automatic popup.
create function private.olli_growth_observation_pending_v1(
  p_student public.students,p_ref date,p_pause_months date[]
) returns jsonb
language sql stable set search_path = ''
as $$
select coalesce(jsonb_agg(jsonb_build_object(
  'milestone_months',q.milestone_months,'due_date',q.due_date,
  'window_end',q.window_end,'status','carryover_pending',
  'has_draft',coalesce(o.status='draft',false))
  order by q.milestone_months),'[]'::jsonb)
from private.olli_growth_observation_schedule_v1(p_student.enrolled_at,p_student.division,p_pause_months) q
cross join private.olli_growth_observation_policy cfg
left join lateral (
  select r.status from public.olli_student_growth_observations r
  where r.academy_id=p_student.academy_id and r.student_id=p_student.id
    and r.milestone_months=q.milestone_months
  order by r.revision desc limit 1
) o on true
where cfg.activated_on is not null
  and cfg.activated_on<=(now() at time zone 'Asia/Seoul')::date
  and q.window_end>=cfg.activated_on and q.window_end<p_ref
  and o.status is distinct from 'completed'
$$;
revoke all on function private.olli_growth_observation_pending_v1(public.students,date,date[])
  from public,anon,authenticated,service_role;

-- Read-only per-student queue/status for list and eligibility. No inference
-- that an empty lifecycle history proves no pause occurred.
create function private.olli_growth_observation_queue_v1(
  p_student public.students,p_today date,p_ref date
) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_history jsonb;
  v_pauses date[];
begin
  if not exists (select 1 from private.olli_growth_observation_policy cfg
    where cfg.singleton and cfg.activated_on is not null and cfg.activated_on<=p_today) then
    return jsonb_build_object('pending','[]'::jsonb,'review_required',false,'inactive',true);
  end if;
  if p_student.status is distinct from 'active' or p_student.enrolled_at is null
     or not isfinite(p_student.enrolled_at) or p_student.enrolled_at>p_today
     or p_student.division not in ('kinder','elementary') then
    return jsonb_build_object('pending', '[]'::jsonb,'review_required',false);
  end if;
  v_history:=private.olli_growth_observation_pause_months(
    p_student.academy_id,p_student.id,p_student.enrolled_at,p_today);
  if coalesce((v_history->>'unclosed')::boolean,false)
     or coalesce((v_history->>'missing_start')::boolean,false)
     or p_student.paused_at is not null then
    return jsonb_build_object('pending','[]'::jsonb,'review_required',true,
      'review_code','PAUSE_HISTORY_INCOMPLETE','history_basis','recorded_lifecycle_only');
  end if;
  select coalesce(array_agg(x.value::date),array[]::date[]) into v_pauses
    from jsonb_array_elements_text(v_history->'months') x(value);
  return jsonb_build_object('pending',private.olli_growth_observation_pending_v1(p_student,p_ref,v_pauses),
    'review_required',false,'history_basis','recorded_lifecycle_only');
end;
$$;
revoke all on function private.olli_growth_observation_queue_v1(public.students,date,date)
  from public,anon,authenticated,service_role;

-- Invoked after the existing gateway's session and academy/student checks.
-- STEP 5 binds source flags to the actual feedback creation flow.
create function private.olli_growth_observation_eligibility_v1(
  p_student public.students,p_today date,p_feedback_date date,p_target_month text,
  p_feedback_type text,p_session_kind text,p_flow text
) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_history jsonb;
  v_pauses date[];
  v_ref date;
  v_match record;
  v_pending jsonb;
  v_activation date;
begin
  select activated_on into v_activation from private.olli_growth_observation_policy where singleton;
  if not found then
    return jsonb_build_object('ok',false,'code','OBSERVATION_POLICY_MISSING');
  end if;
  if v_activation is null or v_activation>p_today then
    return jsonb_build_object('ok',true,'eligible',false,'code','NOT_DUE',
      'inactive',true,'pending','[]'::jsonb,'allow_feedback',true);
  end if;
  if p_flow is distinct from 'create' or p_session_kind is distinct from 'regular'
     or p_feedback_type is null or p_feedback_type not in ('class','growth') then
    return jsonb_build_object('ok',true,'eligible',false,'code','FLOW_EXCLUDED');
  end if;
  if p_student.status is distinct from 'active' then
    return jsonb_build_object('ok',true,'eligible',false,'code','STUDENT_NOT_ACTIVE');
  end if;
  if p_student.enrolled_at is null or not isfinite(p_student.enrolled_at)
     or p_student.enrolled_at>p_today then
    return jsonb_build_object('ok',false,'code','ENROLLMENT_INVALID');
  end if;
  if p_student.division='kinder' and p_feedback_type='class' then
    if p_target_month is not null or p_feedback_date is null or not isfinite(p_feedback_date)
       or p_feedback_date>p_today or p_feedback_date<p_student.enrolled_at then
      return jsonb_build_object('ok',false,'code','FEEDBACK_DATE_INVALID');
    end if;
    v_ref:=p_feedback_date;
  elsif p_student.division='elementary' and p_feedback_type='growth' then
    if p_feedback_date is not null or p_target_month is null
       or p_target_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
       or p_target_month>to_char(p_today,'YYYY-MM') then
      return jsonb_build_object('ok',false,'code','TARGET_MONTH_INVALID');
    end if;
    v_ref:=(p_target_month||'-01')::date;
    if v_ref<date_trunc('month',p_student.enrolled_at::timestamp)::date then
      return jsonb_build_object('ok',false,'code','TARGET_MONTH_INVALID');
    end if;
  else
    return jsonb_build_object('ok',true,'eligible',false,'code','FLOW_EXCLUDED');
  end if;
  v_history:=private.olli_growth_observation_pause_months(
    p_student.academy_id,p_student.id,p_student.enrolled_at,p_today);
  if coalesce((v_history->>'unclosed')::boolean,false)
     or coalesce((v_history->>'missing_start')::boolean,false)
     or p_student.paused_at is not null then
    return jsonb_build_object('ok',true,'eligible',false,'code','PAUSE_HISTORY_INCOMPLETE',
      'review_required',true,'allow_feedback',true,'pending','[]'::jsonb,
      'history_basis','recorded_lifecycle_only');
  end if;
  select coalesce(array_agg(x.value::date),array[]::date[]) into v_pauses
    from jsonb_array_elements_text(v_history->'months') x(value);
  v_pending:=private.olli_growth_observation_pending_v1(p_student,v_ref,v_pauses);
  if date_trunc('month',v_ref::timestamp)::date=any(v_pauses) then
    return jsonb_build_object('ok',true,'eligible',false,'code','PAUSED_MONTH',
      'pending',v_pending,'history_basis','recorded_lifecycle_only');
  end if;
  select q.* into v_match from private.olli_growth_observation_schedule_v1(
    p_student.enrolled_at,p_student.division,v_pauses) q
  where v_ref between q.window_start and q.window_end and q.window_end>=v_activation
    and (p_student.division='elementary' or v_ref>=v_activation)
  order by q.milestone_months limit 1;
  if not found then return jsonb_build_object('ok',true,'eligible',false,
    'code',case when jsonb_array_length(v_pending)>0 then 'CARRYOVER_PENDING' else 'NOT_DUE' end,
    'pending',v_pending,'allow_feedback',true,'history_basis','recorded_lifecycle_only'); end if;
  return jsonb_build_object('ok',true,'eligible',true,'code','DUE',
    'milestone_months',v_match.milestone_months,'due_date',v_match.due_date,
    'window_start',v_match.window_start,'window_end',v_match.window_end,
    'pause_month_count',v_match.pause_month_count,'pending',v_pending,'history_basis','recorded_lifecycle_only');
end;
$$;
revoke all on function private.olli_growth_observation_eligibility_v1(public.students,date,date,text,text,text,text)
  from public,anon,authenticated,service_role;

create function public.olli_student_growth_observation_access(
  p_session_token text,
  p_academy_id uuid,
  p_student_id uuid,
  p_action text,
  p_milestone_months integer default null,
  p_expected_revision integer default null,
  p_request_id uuid default null,
  p_due_date date default null,
  p_feedback_target_month text default null,
  p_questionnaire_version integer default null,
  p_answers jsonb default null,
  p_special_notes text default null,
  p_feedback_id bigint default null,
  p_feedback_date date default null,
  p_feedback_type text default null,
  p_session_kind text default null,
  p_flow text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_account uuid;
  v_member uuid;
  v_role text;
  v_member_name text;
  v_admin boolean;
  v_student public.students%rowtype;
  v_current public.olli_student_growth_observations%rowtype;
  v_retry public.olli_student_growth_observations%rowtype;
  v_new public.olli_student_growth_observations%rowtype;
  v_fingerprint text;
  v_rows jsonb;
  v_linked_feedbacks jsonb;
  v_latest_revision integer;
  v_constraint text;
  v_eligibility jsonb;
  v_action text := lower(btrim(coalesce(p_action,'')));
  v_notes text := coalesce(p_special_notes,'');
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_academy_id is null or p_student_id is null then
    return jsonb_build_object('ok',false,'code','INPUT_REQUIRED');
  end if;
  if v_action not in ('list','history','eligibility','save_draft','complete','correct','link_feedback') then
    return jsonb_build_object('ok',false,'code','ACTION_NOT_ALLOWED');
  end if;
  if (v_action not in ('list','eligibility') or p_milestone_months is not null)
     and (p_milestone_months is null or p_milestone_months not in (1,6,12,24,36)) then
    return jsonb_build_object('ok',false,'code','MILESTONE_INVALID');
  end if;

  -- Existing Olli custom account session, not browser-supplied role/author.
  v_account := public.olli_account_id_from_session(p_session_token);
  if v_account is null then return jsonb_build_object('ok',false,'code','SESSION_INVALID'); end if;
  select m.id,m.role,m.display_name into v_member,v_role,v_member_name
  from public.academy_members m join public.academies a on a.id=m.academy_id
  where m.account_id=v_account and m.academy_id=p_academy_id and m.status='active'
    and a.status='active' and a.deleted_at is null
    and m.role in ('owner','manager','teacher')
  order by case m.role when 'owner' then 0 when 'manager' then 1 else 2 end,m.id
  limit 1;
  if v_member is null then return jsonb_build_object('ok',false,'code','PERMISSION_DENIED'); end if;
  v_admin := v_role in ('owner','manager');

  -- Explicit academy + student match on EVERY action, including list/history.
  select s.* into v_student from public.students s
  where s.id=p_student_id and s.academy_id=p_academy_id
    and not s.is_deleted and not s.is_stat_only;
  if not found then return jsonb_build_object('ok',false,'code','STUDENT_NOT_FOUND'); end if;

  if v_action = 'eligibility' then
    v_eligibility:=private.olli_growth_observation_eligibility_v1(
      v_student,v_today,p_feedback_date,p_feedback_target_month,p_feedback_type,p_session_kind,p_flow);
    if not coalesce((v_eligibility->>'eligible')::boolean,false) then return v_eligibility; end if;
    select o.* into v_current from public.olli_student_growth_observations o
    where o.academy_id=p_academy_id and o.student_id=p_student_id
      and o.milestone_months=(v_eligibility->>'milestone_months')::integer
    order by o.revision desc limit 1;
    if v_current.status='completed' then
      return v_eligibility||jsonb_build_object('eligible',false,'code','ALREADY_COMPLETED',
        'current_revision',v_current.revision,'observation_id',v_current.id,'feedback_id',v_current.feedback_id,
        'feedback_reference_date',v_current.feedback_reference_date,'feedback_target_month',v_current.feedback_target_month,
        'recoverable_feedback_id',(select f.id from public.feedbacks f
          where f.academy_id=p_academy_id and f.student_id=p_student_id and not coalesce(f.is_deleted,false)
            and f.client_mutation_id='growthobs_'||p_student_id::text||'_'||v_current.milestone_months::text
            and f.created_at>=v_current.observed_at
            and ((v_current.division_at_observation='kinder' and f.feedback_type='class')
              or (v_current.division_at_observation='elementary' and f.feedback_type='growth' and f.target_month=v_current.feedback_target_month))
          order by f.id limit 1));
    end if;
    if v_current.status='draft' and v_current.observer_member_id<>v_member and not v_admin then
      return v_eligibility||jsonb_build_object('ok',false,'eligible',false,'code','DRAFT_OWNED_BY_OTHER',
        'current_revision',v_current.revision);
    end if;
    if v_current.status='draft' and (v_current.enrolled_at_snapshot is distinct from v_student.enrolled_at
      or v_current.division_at_observation is distinct from v_student.division
      or v_current.due_date is distinct from (v_eligibility->>'due_date')::date
      or v_current.feedback_target_month is distinct from p_feedback_target_month) then
      return v_eligibility||jsonb_build_object('ok',false,'eligible',false,'code','OBSERVATION_CONTEXT_CHANGED',
        'current_revision',v_current.revision);
    end if;
    return v_eligibility||jsonb_build_object('current_revision',coalesce(v_current.revision,0),
      'code',case when v_current.status='draft' then 'RESUME_DRAFT' else 'DUE' end,
      'feedback_reference_date',case when v_current.status='draft' then v_current.feedback_reference_date else p_feedback_date end);
  end if;

  if v_action = 'list' then
    select coalesce(jsonb_agg(
      case when q.status='draft' and q.observer_member_id<>v_member and not v_admin
        then jsonb_build_object('milestone_months',q.milestone_months,'revision',q.revision,
          'status','draft','draft_owned_by_other',true)
        else to_jsonb(q)-'request_fingerprint'-'request_id' end
      order by q.milestone_months),'[]'::jsonb) into v_rows
    from (
      select distinct on (o.milestone_months) o.*
      from public.olli_student_growth_observations o
      where o.academy_id=p_academy_id and o.student_id=p_student_id
        and (p_milestone_months is null or o.milestone_months=p_milestone_months)
      order by o.milestone_months,o.revision desc
    ) q;
    -- STEP 6: only exact linked active feedback rows for this scoped student.
    -- Full comparison only; small single-milestone calls remain lightweight.
    if p_milestone_months is null then
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',f.id::text,'academy_id',f.academy_id,'student_id',f.student_id,
        'feedback_type',f.feedback_type,'target_month',f.target_month,
        'date',f.date,'created_at',f.created_at,'content',f.content
      ) order by f.id),'[]'::jsonb) into v_linked_feedbacks
      from public.feedbacks f
      where f.academy_id=p_academy_id and f.student_id=p_student_id
        and not coalesce(f.is_deleted,false)
        and exists (
          select 1 from public.olli_student_growth_observations o
          where o.academy_id=p_academy_id and o.student_id=p_student_id
            and o.status='completed' and o.feedback_id=f.id
        );
    end if;
    return jsonb_build_object('ok',true,'rows',v_rows,'observation_queue',
      private.olli_growth_observation_queue_v1(v_student,v_today,v_today),
      'can_correct',true,'linked_feedbacks',coalesce(v_linked_feedbacks,'[]'::jsonb));
  end if;

  if v_action = 'history' then
    if not v_admin then return jsonb_build_object('ok',false,'code','PERMISSION_DENIED'); end if;
    select coalesce(jsonb_agg(to_jsonb(o)-'request_fingerprint'-'request_id'
      order by o.revision desc),'[]'::jsonb) into v_rows
    from public.olli_student_growth_observations o
    where o.academy_id=p_academy_id and o.student_id=p_student_id
      and o.milestone_months=p_milestone_months;
    return jsonb_build_object('ok',true,'rows',v_rows);
  end if;

  if p_request_id is null or p_expected_revision is null or p_expected_revision<0 then
    return jsonb_build_object('ok',false,'code','REQUEST_REVISION_REQUIRED');
  end if;

  -- Serialize a request ID first, then the logical observation. Both locks
  -- are transaction-scoped; independent students remain independent.
  perform pg_advisory_xact_lock(hashtextextended('olli_growth_request:'||p_academy_id::text||':'||p_request_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('olli_growth_observation:'||p_academy_id::text||':'||p_student_id::text||':'||p_milestone_months::text,0));

  -- Lock the existing student briefly for mutations; no update to it.
  select s.* into v_student from public.students s
  where s.id=p_student_id and s.academy_id=p_academy_id
    and not s.is_deleted and not s.is_stat_only for share;
  if not found then return jsonb_build_object('ok',false,'code','STUDENT_NOT_FOUND'); end if;

  v_fingerprint := encode(extensions.digest(
    jsonb_build_object('student_id',p_student_id,'action',v_action,
      'milestone',p_milestone_months,'expected_revision',p_expected_revision,
      'due_date',p_due_date,'target_month',p_feedback_target_month,
      'questionnaire_version',p_questionnaire_version,'answers',p_answers,
      'notes',v_notes,'feedback_id',p_feedback_id,'feedback_date',p_feedback_date,'feedback_type',p_feedback_type,'session_kind',p_session_kind,'flow',p_flow)::text,'sha256'),'hex');

  select o.* into v_retry from public.olli_student_growth_observations o
  where o.academy_id=p_academy_id and o.request_id=p_request_id;
  if found then
    if v_retry.student_id<>p_student_id or v_retry.milestone_months<>p_milestone_months
       or v_retry.recorded_by_member_id<>v_member or v_retry.request_fingerprint<>v_fingerprint then
      return jsonb_build_object('ok',false,'code','REQUEST_ID_CONFLICT');
    end if;
    select max(o.revision) into v_latest_revision
    from public.olli_student_growth_observations o
    where o.academy_id=p_academy_id and o.student_id=p_student_id
      and o.milestone_months=p_milestone_months;
    -- A replay acknowledges the original write; refresh if a later revision exists.
    return jsonb_build_object('ok',true,'replayed',true,
      'current_revision',v_latest_revision,
      'refresh_required',v_latest_revision<>v_retry.revision,
      'row',to_jsonb(v_retry)-'request_fingerprint'-'request_id');
  end if;

  select o.* into v_current from public.olli_student_growth_observations o
  where o.academy_id=p_academy_id and o.student_id=p_student_id
    and o.milestone_months=p_milestone_months
  order by o.revision desc limit 1;

  if coalesce(v_current.revision,0)<>p_expected_revision then
    return jsonb_build_object('ok',false,'code','REVISION_CONFLICT',
      'current_revision',coalesce(v_current.revision,0));
  end if;
  if v_current.status='draft' and v_current.observer_member_id<>v_member and not v_admin then
    return jsonb_build_object('ok',false,'code','DRAFT_OWNED_BY_OTHER');
  end if;

  if v_action in ('save_draft','complete') then
    if v_student.status<>'active' then return jsonb_build_object('ok',false,'code','STUDENT_NOT_ACTIVE'); end if;
    if v_current.status='completed' then return jsonb_build_object('ok',false,'code','OBSERVATION_ALREADY_COMPLETED'); end if;
    if p_feedback_id is not null then return jsonb_build_object('ok',false,'code','LINK_AFTER_FEEDBACK_SAVE'); end if;
    if v_student.enrolled_at is null then return jsonb_build_object('ok',false,'code','ENROLLMENT_MISSING'); end if;
    if p_due_date is null or not isfinite(p_due_date) or not isfinite(v_student.enrolled_at)
       or p_due_date<coalesce(v_current.enrolled_at_snapshot,v_student.enrolled_at) then
      return jsonb_build_object('ok',false,'code','DUE_DATE_INVALID');
    end if;
    if p_questionnaire_version is distinct from 1 then return jsonb_build_object('ok',false,'code','QUESTIONNAIRE_VERSION_INVALID'); end if;
    if v_current.id is not null and
       (v_current.division_at_observation<>v_student.division or v_current.enrolled_at_snapshot<>v_student.enrolled_at) then
      return jsonb_build_object('ok',false,'code','STUDENT_CONTEXT_CHANGED');
    end if;
    if (v_student.division='kinder' and p_feedback_target_month is not null)
       or (v_student.division='elementary' and (p_feedback_target_month is null
            or p_feedback_target_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
            or p_feedback_target_month>to_char(v_today,'YYYY-MM'))) then
      return jsonb_build_object('ok',false,'code','TARGET_MONTH_INVALID');
    end if;
    -- A changed draft context requires explicit STEP 4 recovery, not reassignment.
    if v_current.id is not null and
       (p_due_date is distinct from v_current.due_date
        or p_feedback_target_month is distinct from v_current.feedback_target_month
        or p_feedback_date is distinct from v_current.feedback_reference_date) then
      return jsonb_build_object('ok',false,'code','OBSERVATION_CONTEXT_CHANGED');
    end if;
    if char_length(v_notes)>2000 or not private.olli_growth_observation_answers_v1_valid(p_answers,v_action='complete') then
      return jsonb_build_object('ok',false,'code','ANSWERS_INVALID');
    end if;
    v_eligibility:=private.olli_growth_observation_eligibility_v1(
      v_student,v_today,p_feedback_date,p_feedback_target_month,p_feedback_type,p_session_kind,p_flow);
    if not coalesce((v_eligibility->>'eligible')::boolean,false) then
      return jsonb_build_object('ok',false,'code',coalesce(v_eligibility->>'code','NOT_DUE'));
    end if;
    if (v_eligibility->>'milestone_months')::integer is distinct from p_milestone_months
       or (v_eligibility->>'due_date')::date is distinct from p_due_date then
      return jsonb_build_object('ok',false,'code','MILESTONE_CONTEXT_INVALID');
    end if;
    v_new.academy_id:=p_academy_id; v_new.student_id:=p_student_id;
    v_new.milestone_months:=p_milestone_months;
    v_new.status:=case when v_action='complete' then 'completed' else 'draft' end;
    v_new.questionnaire_version:=1;
    v_new.enrolled_at_snapshot:=coalesce(v_current.enrolled_at_snapshot,v_student.enrolled_at);
    v_new.due_date:=p_due_date; v_new.division_at_observation:=v_student.division;
    v_new.feedback_target_month:=p_feedback_target_month;
    v_new.feedback_reference_date:=p_feedback_date;
    v_new.answers:=p_answers; v_new.special_notes:=v_notes;
    v_new.observer_member_id:=v_member; v_new.observer_name:=v_member_name;
    v_new.observed_at:=case when v_action='complete' then clock_timestamp() else null end;
    v_new.feedback_id:=null;
    v_new.revision_reason:=case when v_action='complete' then 'complete' else 'draft' end;
  elsif v_action='correct' then
    if v_current.status is distinct from 'completed' then
      return jsonb_build_object('ok',false,'code','COMPLETED_OBSERVATION_REQUIRED');
    end if;
    if p_questionnaire_version is distinct from v_current.questionnaire_version
       or p_due_date is not null or p_feedback_target_month is not null or p_feedback_id is not null
       or p_feedback_date is not null or p_feedback_type is not null or p_session_kind is not null or p_flow is not null
       or char_length(v_notes)>2000
       or not private.olli_growth_observation_answers_v1_valid(p_answers,true) then
      return jsonb_build_object('ok',false,'code','CORRECTION_INVALID');
    end if;
    v_new:=v_current; v_new.answers:=p_answers; v_new.special_notes:=v_notes;
    v_new.revision_reason:='correct';
  else
    -- link_feedback: only once the existing feedback row is server-saved.
    if v_current.status is distinct from 'completed' then
      return jsonb_build_object('ok',false,'code','COMPLETED_OBSERVATION_REQUIRED');
    end if;
    -- Same-academy members may recover only the exact observation-bound feedback.
    if p_feedback_id is null or p_feedback_id<=0 or p_answers is not null
       or p_special_notes is not null or p_due_date is not null
       or p_feedback_target_month is not null or p_questionnaire_version is not null
       or p_feedback_date is not null or p_feedback_type is not null or p_session_kind is not null or p_flow is not null then
      return jsonb_build_object('ok',false,'code','LINK_INPUT_INVALID');
    end if;
    if v_current.feedback_id is not null and v_current.feedback_id<>p_feedback_id then
      return jsonb_build_object('ok',false,'code','FEEDBACK_ALREADY_LINKED');
    end if;
    perform 1 from public.feedbacks f
    where f.id=p_feedback_id and f.academy_id=p_academy_id and f.student_id=p_student_id
      and not coalesce(f.is_deleted,false)
      -- STEP 5 binds the exact subsequent feedback save result to this request.
      and f.created_at >= v_current.observed_at
      and f.client_mutation_id='growthobs_'||p_student_id::text||'_'||v_current.milestone_months::text
      and ((v_current.division_at_observation='kinder' and f.feedback_type='class')
        or (v_current.division_at_observation='elementary' and f.feedback_type='growth'
            and f.target_month=v_current.feedback_target_month))
    for share;
    if not found then return jsonb_build_object('ok',false,'code','FEEDBACK_LINK_INVALID'); end if;
    if v_current.feedback_id=p_feedback_id then
      return jsonb_build_object('ok',true,'already_linked',true,
        'row',to_jsonb(v_current)-'request_fingerprint'-'request_id');
    end if;
    if exists (
      select 1 from public.olli_student_growth_observations o
      where o.feedback_id=p_feedback_id and o.revision_reason='link_feedback'
    ) then return jsonb_build_object('ok',false,'code','FEEDBACK_ALREADY_LINKED'); end if;
    v_new:=v_current; v_new.feedback_id:=p_feedback_id; v_new.revision_reason:='link_feedback';
  end if;

  begin
  insert into public.olli_student_growth_observations (
    academy_id,student_id,milestone_months,revision,status,questionnaire_version,
    enrolled_at_snapshot,due_date,division_at_observation,feedback_target_month,feedback_reference_date,
    answers,special_notes,observer_member_id,observer_name,observed_at,
    recorded_by_member_id,recorded_by_name,revision_reason,feedback_id,request_id,request_fingerprint
  ) values (
    p_academy_id,p_student_id,p_milestone_months,coalesce(v_current.revision,0)+1,
    v_new.status,v_new.questionnaire_version,v_new.enrolled_at_snapshot,v_new.due_date,
    v_new.division_at_observation,v_new.feedback_target_month,v_new.feedback_reference_date,v_new.answers,v_new.special_notes,
    v_new.observer_member_id,v_new.observer_name,v_new.observed_at,
    v_member,v_member_name,v_new.revision_reason,v_new.feedback_id,p_request_id,v_fingerprint
  ) returning * into v_new;
  exception when unique_violation then
    get stacked diagnostics v_constraint = CONSTRAINT_NAME;
    if v_constraint='olli_growth_observation_one_feedback_link_idx' then
      return jsonb_build_object('ok',false,'code','FEEDBACK_ALREADY_LINKED');
    elsif v_constraint='olli_growth_observation_request_unique' then
      return jsonb_build_object('ok',false,'code','REQUEST_ID_CONFLICT');
    elsif v_constraint in ('olli_growth_observation_revision_unique','olli_growth_observation_one_completion_idx') then
      return jsonb_build_object('ok',false,'code','REVISION_CONFLICT');
    else raise;
    end if;
  end;
  return jsonb_build_object('ok',true,'replayed',false,
    'current_revision',v_new.revision,'refresh_required',false,
    'row',to_jsonb(v_new)-'request_fingerprint'-'request_id');
end;
$$;

revoke all on function public.olli_student_growth_observation_access(
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint,date,text,text,text
) from public,anon,authenticated,service_role;
grant execute on function public.olli_student_growth_observation_access(
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint,date,text,text,text
) to anon,authenticated,service_role;

comment on function public.olli_student_growth_observation_access(
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint,date,text,text,text
) is 'Session-scoped student growth observation gateway. list/history/eligibility/save_draft/complete/correct/link_feedback. Use expected_revision=0 to create, a stable request UUID for retry, refresh list after conflicts or replay. No delete RPC. Teacher owns draft; same-academy active owner/manager/teacher may correct completed records; audit history requires owner/manager. No AI call.';

-- Required before production release (isolated DB with synthetic fixtures only):
-- 1. Compile migration, compare existing table/function definitions unchanged.
-- 2. Owner/teacher correct scope; disabled/expired/missing session and cross-academy denied.
-- 3. Draft -> complete with 13 required keys; optional keys absent vs not_observed.
-- 4. Same request replay; conflicting request ID; stale revision; two concurrent completions.
-- 5. Optional feedback link after save; reject another academy/student/type/target month.
-- 6. Same-academy teacher can correct completed records but cannot inspect another teacher's draft/history; cross-academy denied.
-- 7. Teacher/admin correction preserves original answer revision, observer and observed_at; records editor.
-- 8. Student soft deletion does not delete observations; inactive writes rejected.
-- 9. Old PC/mobile continue to use unchanged feedback/student tables and RPCs.
-- 10. STEP 3 common UI must exactly match V1 IDs/required/single/multiple rules.
-- 11. STEP 4 eligibility; changed draft contexts retained and blocked for explicit recovery in STEP 5.
-- 12. Reject unknown option IDs, empty arrays, JSON nulls, wrong-question IDs.
-- 13. Reject two different milestones linking the same feedback; test index race.
-- 14. Replay after later revision must require refresh, never overwrite latest UI.

-- 15. STEP 4 review: activation date/offset, derived carryover queue, and incomplete
-- pause history allow ordinary feedback only; observation writes remain blocked.
-- Verify list/eligibility queue excludes completed/pre-launch windows, retains drafts,
-- never opens overdue automatically, and has no academy-wide failure side effects.
