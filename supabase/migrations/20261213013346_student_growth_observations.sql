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
    (division_at_observation = 'kinder' and feedback_target_month is null)
    or (division_at_observation = 'elementary' and feedback_target_month is not null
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
  'Registration date captured from the student on first save, not editable by the browser. Re-enrollment policy is a STEP 4 decision.';
comment on column public.olli_student_growth_observations.answers is
  'Object of stable question IDs to arrays of exact V1 option IDs. Missing key = unanswered; ["not_observed"] = explicitly not observed. Required keys cannot be missing on completion. No scores or AI analysis.';

alter table public.olli_student_growth_observations enable row level security;
revoke all on table public.olli_student_growth_observations
  from public, anon, authenticated, service_role;
-- Future server-side summary reads may use service_role, with explicit academy/
-- student scope and latest completed version selection. No service-role writes.
grant select on table public.olli_student_growth_observations to service_role;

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
  p_feedback_id bigint default null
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
  v_latest_revision integer;
  v_constraint text;
  v_action text := lower(btrim(coalesce(p_action,'')));
  v_notes text := coalesce(p_special_notes,'');
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_academy_id is null or p_student_id is null then
    return jsonb_build_object('ok',false,'code','INPUT_REQUIRED');
  end if;
  if v_action not in ('list','history','save_draft','complete','correct','link_feedback') then
    return jsonb_build_object('ok',false,'code','ACTION_NOT_ALLOWED');
  end if;
  if (v_action <> 'list' or p_milestone_months is not null)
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
    return jsonb_build_object('ok',true,'rows',v_rows);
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

  if v_action='correct' and not v_admin then
    return jsonb_build_object('ok',false,'code','PERMISSION_DENIED');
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
      'notes',v_notes,'feedback_id',p_feedback_id)::text,'sha256'),'hex');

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
        or p_feedback_target_month is distinct from v_current.feedback_target_month) then
      return jsonb_build_object('ok',false,'code','OBSERVATION_CONTEXT_CHANGED');
    end if;
    if char_length(v_notes)>2000 or not private.olli_growth_observation_answers_v1_valid(p_answers,v_action='complete') then
      return jsonb_build_object('ok',false,'code','ANSWERS_INVALID');
    end if;
    -- STEP 4 must validate the final registration/week/milestone eligibility
    -- contract before production release; no arbitrary historical backfill.
    v_new.academy_id:=p_academy_id; v_new.student_id:=p_student_id;
    v_new.milestone_months:=p_milestone_months;
    v_new.status:=case when v_action='complete' then 'completed' else 'draft' end;
    v_new.questionnaire_version:=1;
    v_new.enrolled_at_snapshot:=coalesce(v_current.enrolled_at_snapshot,v_student.enrolled_at);
    v_new.due_date:=p_due_date; v_new.division_at_observation:=v_student.division;
    v_new.feedback_target_month:=p_feedback_target_month;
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
    if not v_admin and v_current.observer_member_id<>v_member then
      return jsonb_build_object('ok',false,'code','PERMISSION_DENIED');
    end if;
    if p_feedback_id is null or p_feedback_id<=0 or p_answers is not null
       or p_special_notes is not null or p_due_date is not null
       or p_feedback_target_month is not null or p_questionnaire_version is not null then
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
    enrolled_at_snapshot,due_date,division_at_observation,feedback_target_month,
    answers,special_notes,observer_member_id,observer_name,observed_at,
    recorded_by_member_id,recorded_by_name,revision_reason,feedback_id,request_id,request_fingerprint
  ) values (
    p_academy_id,p_student_id,p_milestone_months,coalesce(v_current.revision,0)+1,
    v_new.status,v_new.questionnaire_version,v_new.enrolled_at_snapshot,v_new.due_date,
    v_new.division_at_observation,v_new.feedback_target_month,v_new.answers,v_new.special_notes,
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
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint
) from public,anon,authenticated,service_role;
grant execute on function public.olli_student_growth_observation_access(
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint
) to anon,authenticated,service_role;

comment on function public.olli_student_growth_observation_access(
  text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint
) is 'Session-scoped student growth observation gateway. list/history/save_draft/complete/correct/link_feedback. Use expected_revision=0 to create, a stable request UUID for retry, refresh list after conflicts or replay. No delete RPC. Teacher owns draft; completed correction and audit history require owner/manager. No AI call.';

-- Required before production release (isolated DB with synthetic fixtures only):
-- 1. Compile migration, compare existing table/function definitions unchanged.
-- 2. Owner/teacher correct scope; disabled/expired/missing session and cross-academy denied.
-- 3. Draft -> complete with 13 required keys; optional keys absent vs not_observed.
-- 4. Same request replay; conflicting request ID; stale revision; two concurrent completions.
-- 5. Optional feedback link after save; reject another academy/student/type/target month.
-- 6. Teacher cannot correct completed record or inspect another teacher's draft/history.
-- 7. Admin correction preserves original answer revision and observed_at.
-- 8. Student soft deletion does not delete observations; inactive writes rejected.
-- 9. Old PC/mobile continue to use unchanged feedback/student tables and RPCs.
-- 10. STEP 3 common UI must exactly match V1 IDs/required/single/multiple rules.
-- 11. STEP 4 milestone/date/re-enrollment eligibility and draft context recovery.
-- 12. Reject unknown option IDs, empty arrays, JSON nulls, wrong-question IDs.
-- 13. Reject two different milestones linking the same feedback; test index race.
-- 14. Replay after later revision must require refresh, never overwrite latest UI.
