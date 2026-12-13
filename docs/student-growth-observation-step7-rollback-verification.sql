-- Verification only. Never commit fixture transaction.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='60s';
DO $setup$
DECLARE
a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); carry uuid:=gen_random_uuid(); paused uuid:=gen_random_uuid();
today date:=(now() at time zone 'Asia/Seoul')::date;
acc uuid; mem uuid; tok text; i integer;
rr text[]:=array['owner','manager','teacher','teacher','teacher','teacher'];
names text[]:=array['owner','manager','teacher','teacher2','disabled','other'];
f jsonb; r jsonb; results jsonb:='[]'; answers jsonb:='{"art_interest":["not_observed"],"expression_style":["not_observed"],"work_process":["not_observed"],"participation":["not_observed"],"work_pace":["not_observed"],"concentration":["not_observed"],"new_task":["not_observed"],"idea_formation":["not_observed"],"difficulty_response":["not_observed"],"flexibility":["not_observed"],"choice_agency":["not_observed"],"mistake_response":["not_observed"],"work_attitude":["not_observed"]}'::jsonb; st public.students%rowtype;
BEGIN
IF EXISTS(SELECT 1 FROM public.olli_student_growth_observations) OR NOT EXISTS(SELECT 1 FROM private.olli_growth_observation_policy WHERE singleton AND activated_on IS NULL AND first_kinder_week_offset=3) OR EXISTS(SELECT 1 FROM public.feedbacks WHERE id IN(8000000000000000,8000000000000001,8000000000000002)) THEN RAISE EXCEPTION 'STEP7 precondition failed'; END IF;
INSERT INTO public.academies(id,academy_code,academy_name) VALUES (a,'QA'||replace(a::text,'-',''),'[검증] STEP7 academy'),(b,'QA'||replace(b::text,'-',''),'[검증] STEP7 other academy');
f:=jsonb_build_object('academy',a,'other_academy',b,'kinder',k,'elementary',e,'other_student',o,'carry',carry,'paused',paused);
FOR i IN 1..6 LOOP
 acc:=gen_random_uuid(); mem:=gen_random_uuid(); tok:=gen_random_uuid()::text||gen_random_uuid()::text;
 INSERT INTO public.olli_accounts(id,display_name) VALUES(acc,'[검증] STEP7 '||names[i]);
 INSERT INTO public.academy_members(id,academy_id,account_id,display_name,role,status) VALUES(mem,CASE WHEN i=6 THEN b ELSE a END,acc,'[검증] STEP7 '||names[i],rr[i],CASE WHEN i=5 THEN 'disabled' ELSE 'active' END);
 INSERT INTO public.olli_account_sessions(account_id,device_id,device_name,token_hash,expires_at) VALUES(acc,'qa-step7-'||i,'[검증] STEP7',encode(extensions.digest(tok,'sha256'),'hex'),now()+interval '1 hour');
 f:=f||jsonb_build_object(names[i]||'_token',tok,names[i]||'_account',acc,names[i]||'_member',mem);
 IF i=3 THEN
  tok:=gen_random_uuid()::text||gen_random_uuid()::text;
  INSERT INTO public.olli_account_sessions(account_id,device_id,device_name,token_hash,expires_at) VALUES(acc,'qa-expired','[검증] STEP7',encode(extensions.digest(tok,'sha256'),'hex'),now()-interval '1 hour');
  f:=f||jsonb_build_object('expired_token',tok);
  tok:=gen_random_uuid()::text||gen_random_uuid()::text;
  INSERT INTO public.olli_account_sessions(account_id,device_id,device_name,token_hash,expires_at,revoked_at) VALUES(acc,'qa-revoked','[검증] STEP7',encode(extensions.digest(tok,'sha256'),'hex'),now()+interval '1 hour',now());
  f:=f||jsonb_build_object('revoked_token',tok);
 END IF;
END LOOP;
INSERT INTO public.students(id,academy_id,name,division,enrolled_at,paused_at) VALUES
(k,a,'[검증] STEP7 kinder','kinder',today-21,null),(e,a,'[검증] STEP7 elementary','elementary',(today-interval '1 month')::date,null),(o,b,'[검증] STEP7 other','kinder',today-21,null),(carry,a,'[검증] STEP7 carry','kinder',today-40,null),(paused,a,'[검증] STEP7 pause','kinder',today-21,now()-interval '1 day');
PERFORM set_config('olli.step7_fixture',f::text,true);
SELECT * INTO STRICT st FROM public.students WHERE id=k AND academy_id=a;

IF (private.olli_growth_observation_eligibility_v1(st,today,today,null,'class','regular','create')->>'inactive'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 inactive policy disables eligibility'; END IF; results:=results||jsonb_build_array('DB03 inactive policy disables eligibility');


IF (private.olli_growth_observation_queue_v1(st,today,today)->'pending'='[]'::jsonb AND private.olli_growth_observation_queue_v1(st,today,today)->>'review_required'='false') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 inactive queue empty'; END IF; results:=results||jsonb_build_array('DB03 inactive queue empty');

UPDATE private.olli_growth_observation_policy SET activated_on=today+1 WHERE singleton;

IF (private.olli_growth_observation_eligibility_v1(st,today,today,null,'class','regular','create')->>'inactive'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 future policy inactive'; END IF; results:=results||jsonb_build_array('DB03 future policy inactive');

UPDATE private.olli_growth_observation_policy SET activated_on=today-30 WHERE singleton;

IF (private.olli_growth_observation_answers_v1_valid(answers,true)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 required complete'; END IF; results:=results||jsonb_build_array('DB02 required complete');


IF (private.olli_growth_observation_answers_v1_valid('{}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 empty draft'; END IF; results:=results||jsonb_build_array('DB02 empty draft');


IF (NOT private.olli_growth_observation_answers_v1_valid(answers-'art_interest',true)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 required missing'; END IF; results:=results||jsonb_build_array('DB02 required missing');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"art_interest":[]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 empty array'; END IF; results:=results||jsonb_build_array('DB02 empty array');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"art_interest":["not_observed","form"]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 mixed unknown'; END IF; results:=results||jsonb_build_array('DB02 mixed unknown');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"art_interest":["form","form"]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 duplicate'; END IF; results:=results||jsonb_build_array('DB02 duplicate');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"art_interest":["realistic"]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 wrong choice'; END IF; results:=results||jsonb_build_array('DB02 wrong choice');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"wrong":["not_observed"]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 wrong question'; END IF; results:=results||jsonb_build_array('DB02 wrong question');


IF (NOT private.olli_growth_observation_answers_v1_valid('{"expression_style":["realistic","mixed"]}',false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 single multiple'; END IF; results:=results||jsonb_build_array('DB02 single multiple');


IF (private.olli_growth_observation_answers_v1_valid(answers||'{"peer_relationship":["not_observed"]}',true)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 optional unknown'; END IF; results:=results||jsonb_build_array('DB02 optional unknown');


IF (private.olli_growth_observation_answers_v1_valid('{"art_interest":["form"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 art_interest form'; END IF; results:=results||jsonb_build_array('DB02 art_interest form');


IF (private.olli_growth_observation_answers_v1_valid('{"art_interest":["color"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 art_interest color'; END IF; results:=results||jsonb_build_array('DB02 art_interest color');


IF (private.olli_growth_observation_answers_v1_valid('{"art_interest":["story"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 art_interest story'; END IF; results:=results||jsonb_build_array('DB02 art_interest story');


IF (private.olli_growth_observation_answers_v1_valid('{"expression_style":["realistic"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 expression_style realistic'; END IF; results:=results||jsonb_build_array('DB02 expression_style realistic');


IF (private.olli_growth_observation_answers_v1_valid('{"expression_style":["imaginative"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 expression_style imaginative'; END IF; results:=results||jsonb_build_array('DB02 expression_style imaginative');


IF (private.olli_growth_observation_answers_v1_valid('{"expression_style":["mixed"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 expression_style mixed'; END IF; results:=results||jsonb_build_array('DB02 expression_style mixed');


IF (private.olli_growth_observation_answers_v1_valid('{"work_process":["whole_first"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_process whole_first'; END IF; results:=results||jsonb_build_array('DB02 work_process whole_first');


IF (private.olli_growth_observation_answers_v1_valid('{"work_process":["parts_first"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_process parts_first'; END IF; results:=results||jsonb_build_array('DB02 work_process parts_first');


IF (private.olli_growth_observation_answers_v1_valid('{"work_process":["plan_first"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_process plan_first'; END IF; results:=results||jsonb_build_array('DB02 work_process plan_first');


IF (private.olli_growth_observation_answers_v1_valid('{"work_process":["plan_while_working"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_process plan_while_working'; END IF; results:=results||jsonb_build_array('DB02 work_process plan_while_working');


IF (private.olli_growth_observation_answers_v1_valid('{"participation":["cautious"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 participation cautious'; END IF; results:=results||jsonb_build_array('DB02 participation cautious');


IF (private.olli_growth_observation_answers_v1_valid('{"participation":["calm"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 participation calm'; END IF; results:=results||jsonb_build_array('DB02 participation calm');


IF (private.olli_growth_observation_answers_v1_valid('{"participation":["active"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 participation active'; END IF; results:=results||jsonb_build_array('DB02 participation active');


IF (private.olli_growth_observation_answers_v1_valid('{"participation":["lively"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 participation lively'; END IF; results:=results||jsonb_build_array('DB02 participation lively');


IF (private.olli_growth_observation_answers_v1_valid('{"participation":["situational"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 participation situational'; END IF; results:=results||jsonb_build_array('DB02 participation situational');


IF (private.olli_growth_observation_answers_v1_valid('{"work_pace":["unhurried"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_pace unhurried'; END IF; results:=results||jsonb_build_array('DB02 work_pace unhurried');


IF (private.olli_growth_observation_answers_v1_valid('{"work_pace":["steady"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_pace steady'; END IF; results:=results||jsonb_build_array('DB02 work_pace steady');


IF (private.olli_growth_observation_answers_v1_valid('{"work_pace":["fast"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_pace fast'; END IF; results:=results||jsonb_build_array('DB02 work_pace fast');


IF (private.olli_growth_observation_answers_v1_valid('{"work_pace":["rushed"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_pace rushed'; END IF; results:=results||jsonb_build_array('DB02 work_pace rushed');


IF (private.olli_growth_observation_answers_v1_valid('{"concentration":["sustained"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 concentration sustained'; END IF; results:=results||jsonb_build_array('DB02 concentration sustained');


IF (private.olli_growth_observation_answers_v1_valid('{"concentration":["interest_dependent"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 concentration interest_dependent'; END IF; results:=results||jsonb_build_array('DB02 concentration interest_dependent');


IF (private.olli_growth_observation_answers_v1_valid('{"concentration":["distracted"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 concentration distracted'; END IF; results:=results||jsonb_build_array('DB02 concentration distracted');


IF (private.olli_growth_observation_answers_v1_valid('{"concentration":["repeated_guidance"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 concentration repeated_guidance'; END IF; results:=results||jsonb_build_array('DB02 concentration repeated_guidance');


IF (private.olli_growth_observation_answers_v1_valid('{"new_task":["eager"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 new_task eager'; END IF; results:=results||jsonb_build_array('DB02 new_task eager');


IF (private.olli_growth_observation_answers_v1_valid('{"new_task":["explore_first"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 new_task explore_first'; END IF; results:=results||jsonb_build_array('DB02 new_task explore_first');


IF (private.olli_growth_observation_answers_v1_valid('{"new_task":["after_encouragement"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 new_task after_encouragement'; END IF; results:=results||jsonb_build_array('DB02 new_task after_encouragement');


IF (private.olli_growth_observation_answers_v1_valid('{"new_task":["familiar_method"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 new_task familiar_method'; END IF; results:=results||jsonb_build_array('DB02 new_task familiar_method');


IF (private.olli_growth_observation_answers_v1_valid('{"idea_formation":["independent"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 idea_formation independent'; END IF; results:=results||jsonb_build_array('DB02 idea_formation independent');


IF (private.olli_growth_observation_answers_v1_valid('{"idea_formation":["question_expansion"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 idea_formation question_expansion'; END IF; results:=results||jsonb_build_array('DB02 idea_formation question_expansion');


IF (private.olli_growth_observation_answers_v1_valid('{"idea_formation":["example_development"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 idea_formation example_development'; END IF; results:=results||jsonb_build_array('DB02 idea_formation example_development');


IF (private.olli_growth_observation_answers_v1_valid('{"idea_formation":["specific_guidance"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 idea_formation specific_guidance'; END IF; results:=results||jsonb_build_array('DB02 idea_formation specific_guidance');


IF (private.olli_growth_observation_answers_v1_valid('{"difficulty_response":["try_independently"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 difficulty_response try_independently'; END IF; results:=results||jsonb_build_array('DB02 difficulty_response try_independently');


IF (private.olli_growth_observation_answers_v1_valid('{"difficulty_response":["explore_alternatives"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 difficulty_response explore_alternatives'; END IF; results:=results||jsonb_build_array('DB02 difficulty_response explore_alternatives');


IF (private.olli_growth_observation_answers_v1_valid('{"difficulty_response":["ask_help"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 difficulty_response ask_help'; END IF; results:=results||jsonb_build_array('DB02 difficulty_response ask_help');


IF (private.olli_growth_observation_answers_v1_valid('{"difficulty_response":["stop_activity"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 difficulty_response stop_activity'; END IF; results:=results||jsonb_build_array('DB02 difficulty_response stop_activity');


IF (private.olli_growth_observation_answers_v1_valid('{"flexibility":["try_various"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 flexibility try_various'; END IF; results:=results||jsonb_build_array('DB02 flexibility try_various');


IF (private.olli_growth_observation_answers_v1_valid('{"flexibility":["accept_suggestions"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 flexibility accept_suggestions'; END IF; results:=results||jsonb_build_array('DB02 flexibility accept_suggestions');


IF (private.olli_growth_observation_answers_v1_valid('{"flexibility":["keep_own_method"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 flexibility keep_own_method'; END IF; results:=results||jsonb_build_array('DB02 flexibility keep_own_method');


IF (private.olli_growth_observation_answers_v1_valid('{"flexibility":["change_discomfort"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 flexibility change_discomfort'; END IF; results:=results||jsonb_build_array('DB02 flexibility change_discomfort');


IF (private.olli_growth_observation_answers_v1_valid('{"choice_agency":["decide_independently"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 choice_agency decide_independently'; END IF; results:=results||jsonb_build_array('DB02 choice_agency decide_independently');


IF (private.olli_growth_observation_answers_v1_valid('{"choice_agency":["deliberate_then_decide"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 choice_agency deliberate_then_decide'; END IF; results:=results||jsonb_build_array('DB02 choice_agency deliberate_then_decide');


IF (private.olli_growth_observation_answers_v1_valid('{"choice_agency":["teacher_confirmation"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 choice_agency teacher_confirmation'; END IF; results:=results||jsonb_build_array('DB02 choice_agency teacher_confirmation');


IF (private.olli_growth_observation_answers_v1_valid('{"choice_agency":["follow_others"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 choice_agency follow_others'; END IF; results:=results||jsonb_build_array('DB02 choice_agency follow_others');


IF (private.olli_growth_observation_answers_v1_valid('{"mistake_response":["accept"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 mistake_response accept'; END IF; results:=results||jsonb_build_array('DB02 mistake_response accept');


IF (private.olli_growth_observation_answers_v1_valid('{"mistake_response":["revise"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 mistake_response revise'; END IF; results:=results||jsonb_build_array('DB02 mistake_response revise');


IF (private.olli_growth_observation_answers_v1_valid('{"mistake_response":["repeated_erase_restart"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 mistake_response repeated_erase_restart'; END IF; results:=results||jsonb_build_array('DB02 mistake_response repeated_erase_restart');


IF (private.olli_growth_observation_answers_v1_valid('{"mistake_response":["distress"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 mistake_response distress'; END IF; results:=results||jsonb_build_array('DB02 mistake_response distress');


IF (private.olli_growth_observation_answers_v1_valid('{"work_attitude":["satisfied"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_attitude satisfied'; END IF; results:=results||jsonb_build_array('DB02 work_attitude satisfied');


IF (private.olli_growth_observation_answers_v1_valid('{"work_attitude":["self_reflect"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_attitude self_reflect'; END IF; results:=results||jsonb_build_array('DB02 work_attitude self_reflect');


IF (private.olli_growth_observation_answers_v1_valid('{"work_attitude":["compare_peers"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_attitude compare_peers'; END IF; results:=results||jsonb_build_array('DB02 work_attitude compare_peers');


IF (private.olli_growth_observation_answers_v1_valid('{"work_attitude":["teacher_evaluation"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 work_attitude teacher_evaluation'; END IF; results:=results||jsonb_build_array('DB02 work_attitude teacher_evaluation');


IF (private.olli_growth_observation_answers_v1_valid('{"teacher_communication":["initiate"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 teacher_communication initiate'; END IF; results:=results||jsonb_build_array('DB02 teacher_communication initiate');


IF (private.olli_growth_observation_answers_v1_valid('{"teacher_communication":["comfortable"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 teacher_communication comfortable'; END IF; results:=results||jsonb_build_array('DB02 teacher_communication comfortable');


IF (private.olli_growth_observation_answers_v1_valid('{"teacher_communication":["respond"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 teacher_communication respond'; END IF; results:=results||jsonb_build_array('DB02 teacher_communication respond');


IF (private.olli_growth_observation_answers_v1_valid('{"teacher_communication":["building_relationship"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 teacher_communication building_relationship'; END IF; results:=results||jsonb_build_array('DB02 teacher_communication building_relationship');


IF (private.olli_growth_observation_answers_v1_valid('{"peer_relationship":["active_interaction"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 peer_relationship active_interaction'; END IF; results:=results||jsonb_build_array('DB02 peer_relationship active_interaction');


IF (private.olli_growth_observation_answers_v1_valid('{"peer_relationship":["natural_interaction"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 peer_relationship natural_interaction'; END IF; results:=results||jsonb_build_array('DB02 peer_relationship natural_interaction');


IF (private.olli_growth_observation_answers_v1_valid('{"peer_relationship":["independent_activity"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 peer_relationship independent_activity'; END IF; results:=results||jsonb_build_array('DB02 peer_relationship independent_activity');


IF (private.olli_growth_observation_answers_v1_valid('{"peer_relationship":["relationship_support"]}'::jsonb,false)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 peer_relationship relationship_support'; END IF; results:=results||jsonb_build_array('DB02 peer_relationship relationship_support');


IF ((SELECT array_agg(milestone_months ORDER BY milestone_months) FROM private.olli_growth_observation_schedule_v1('2024-01-31','elementary','{}'))=array[1,6,12,24,36]) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 five milestones'; END IF; results:=results||jsonb_build_array('DB03 five milestones');


IF ((SELECT due_date FROM private.olli_growth_observation_schedule_v1('2024-01-31','elementary','{}') WHERE milestone_months=1)=date '2024-02-29') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 leap month end'; END IF; results:=results||jsonb_build_array('DB03 leap month end');


IF ((SELECT window_start=st.enrolled_at+21 AND window_end=st.enrolled_at+27 FROM private.olli_growth_observation_schedule_v1(st.enrolled_at,'kinder','{}') WHERE milestone_months=1)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 kinder days 22 to 28'; END IF; results:=results||jsonb_build_array('DB03 kinder days 22 to 28');


IF ((SELECT due_date FROM private.olli_growth_observation_schedule_v1('2026-01-10','elementary',array[date '2026-03-01']) WHERE milestone_months=6)=date '2026-08-10') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 pause month shifts milestone'; END IF; results:=results||jsonb_build_array('DB03 pause month shifts milestone');

PERFORM set_config('olli.step7_results',results::text,true);
END
$setup$;
SET LOCAL ROLE anon;
DO $rpc1$
DECLARE
f jsonb:=current_setting('olli.step7_fixture')::jsonb;
a uuid:=(f->>'academy')::uuid; b uuid:=(f->>'other_academy')::uuid;
k uuid:=(f->>'kinder')::uuid; e uuid:=(f->>'elementary')::uuid; o uuid:=(f->>'other_student')::uuid; carry uuid:=(f->>'carry')::uuid; paused uuid:=(f->>'paused')::uuid;
owner_token text:=f->>'owner_token'; manager_token text:=f->>'manager_token'; teacher text:=f->>'teacher_token'; teacher2 text:=f->>'teacher2_token'; disabled text:=f->>'disabled_token'; outsider text:=f->>'other_token'; expired text:=f->>'expired_token'; revoked text:=f->>'revoked_token';
today date:=(now() at time zone 'Asia/Seoul')::date; month text:=to_char(today,'YYYY-MM');
answers jsonb:='{"art_interest":["not_observed"],"expression_style":["not_observed"],"work_process":["not_observed"],"participation":["not_observed"],"work_pace":["not_observed"],"concentration":["not_observed"],"new_task":["not_observed"],"idea_formation":["not_observed"],"difficulty_response":["not_observed"],"flexibility":["not_observed"],"choice_agency":["not_observed"],"mistake_response":["not_observed"],"work_attitude":["not_observed"]}'::jsonb; r jsonb; results jsonb:=current_setting('olli.step7_results')::jsonb;
draft_req uuid:=gen_random_uuid(); complete_req uuid:=gen_random_uuid(); correct_req uuid:=gen_random_uuid(); link_req uuid:=gen_random_uuid();
fid bigint:=8000000000000000; badfid bigint:=8000000000000001; wrongmonth bigint:=8000000000000002;
BEGIN


IF (NOT has_table_privilege(current_user,'public.olli_student_growth_observations','SELECT') AND NOT has_table_privilege(current_user,'public.olli_student_growth_observations','INSERT') AND NOT has_table_privilege(current_user,'public.olli_student_growth_observations','UPDATE') AND NOT has_table_privilege(current_user,'public.olli_student_growth_observations','DELETE')) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB05 anon direct privileges absent'; END IF; results:=results||jsonb_build_array('DB05 anon direct privileges absent');

BEGIN PERFORM 1 FROM public.olli_student_growth_observations LIMIT 1; RAISE EXCEPTION 'STEP7 FAIL: anon direct select succeeded'; EXCEPTION WHEN insufficient_privilege THEN results:=results||jsonb_build_array('DB05 direct anon select denied'); END;
r:=public.olli_student_growth_observation_access('',a,k,'list');
IF (r->>'code'='SESSION_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 invalid session'; END IF; results:=results||jsonb_build_array('DB04 invalid session');

r:=public.olli_student_growth_observation_access(expired,a,k,'list');
IF (r->>'code'='SESSION_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 expired'; END IF; results:=results||jsonb_build_array('DB04 expired');

r:=public.olli_student_growth_observation_access(revoked,a,k,'list');
IF (r->>'code'='SESSION_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 revoked'; END IF; results:=results||jsonb_build_array('DB04 revoked');

r:=public.olli_student_growth_observation_access(disabled,a,k,'list');
IF (r->>'code'='PERMISSION_DENIED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 inactive member'; END IF; results:=results||jsonb_build_array('DB04 inactive member');

r:=public.olli_student_growth_observation_access(outsider,a,k,'list');
IF (r->>'code'='PERMISSION_DENIED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 cross academy'; END IF; results:=results||jsonb_build_array('DB04 cross academy');

r:=public.olli_student_growth_observation_access(teacher,a,o,'list');
IF (r->>'code'='STUDENT_NOT_FOUND') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 cross student'; END IF; results:=results||jsonb_build_array('DB04 cross student');

r:=public.olli_student_growth_observation_access(owner_token,a,k,'list');
IF (r->>'ok'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 owner_token list'; END IF; results:=results||jsonb_build_array('DB04 owner_token list');

r:=public.olli_student_growth_observation_access(manager_token,a,k,'list');
IF (r->>'ok'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 manager_token list'; END IF; results:=results||jsonb_build_array('DB04 manager_token list');

r:=public.olli_student_growth_observation_access(teacher,a,k,'list');
IF (r->>'ok'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 teacher list'; END IF; results:=results||jsonb_build_array('DB04 teacher list');

r:=public.olli_student_growth_observation_access(teacher,a,k,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='DUE' AND r->>'milestone_months'='1') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 kinder DUE'; END IF; results:=results||jsonb_build_array('DB03 kinder DUE');

r:=public.olli_student_growth_observation_access(teacher,a,e,'eligibility',p_feedback_target_month=>month,p_feedback_type=>'growth',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='DUE' AND r->>'milestone_months'='1') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 elementary DUE'; END IF; results:=results||jsonb_build_array('DB03 elementary DUE');

r:=public.olli_student_growth_observation_access(teacher,a,carry,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'eligible'='false' AND r->>'code'='CARRYOVER_PENDING' AND jsonb_array_length(r->'pending')=1) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 carryover not due'; END IF; results:=results||jsonb_build_array('DB03 carryover not due');

r:=public.olli_student_growth_observation_access(teacher,a,paused,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='PAUSE_HISTORY_INCOMPLETE' AND r->>'allow_feedback'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 incomplete pause safe fallback'; END IF; results:=results||jsonb_build_array('DB03 incomplete pause safe fallback');

r:=public.olli_student_growth_observation_access(teacher,a,k,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'makeup',p_flow=>'create');
IF (r->>'code'='FLOW_EXCLUDED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 makeup excluded'; END IF; results:=results||jsonb_build_array('DB03 makeup excluded');

r:=public.olli_student_growth_observation_access(teacher,a,k,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'trial',p_flow=>'create');
IF (r->>'code'='FLOW_EXCLUDED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 trial excluded'; END IF; results:=results||jsonb_build_array('DB03 trial excluded');

r:=public.olli_student_growth_observation_access(teacher,a,k,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'regenerate');
IF (r->>'code'='FLOW_EXCLUDED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB03 regeneration excluded'; END IF; results:=results||jsonb_build_array('DB03 regeneration excluded');

r:=public.olli_student_growth_observation_access(teacher,a,k,'save_draft',p_milestone_months=>1,p_expected_revision=>0,p_request_id=>draft_req,p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>'{}'::jsonb,p_special_notes=>'[검증] draft',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'ok'='true' AND r->'row'->>'revision'='1') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 draft'; END IF; results:=results||jsonb_build_array('DB06 draft');

r:=public.olli_student_growth_observation_access(teacher,a,k,'save_draft',p_milestone_months=>1,p_expected_revision=>0,p_request_id=>draft_req,p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>'{}'::jsonb,p_special_notes=>'[검증] draft',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'ok'='true' AND r->>'replayed'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 replay'; END IF; results:=results||jsonb_build_array('DB06 replay');

r:=public.olli_student_growth_observation_access(teacher,a,k,'save_draft',p_milestone_months=>1,p_expected_revision=>0,p_request_id=>draft_req,p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>'{}'::jsonb,p_special_notes=>'[검증] changed',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='REQUEST_ID_CONFLICT') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 fingerprint conflict'; END IF; results:=results||jsonb_build_array('DB06 fingerprint conflict');

r:=public.olli_student_growth_observation_access(teacher2,a,k,'list');
IF (r->'rows'->0->>'draft_owned_by_other'='true' AND NOT (r->'rows'->0 ? 'answers')) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 other teacher draft redacted'; END IF; results:=results||jsonb_build_array('DB04 other teacher draft redacted');

r:=public.olli_student_growth_observation_access(teacher,a,k,'history',p_milestone_months=>1);
IF (r->>'code'='PERMISSION_DENIED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB04 teacher history denied'; END IF; results:=results||jsonb_build_array('DB04 teacher history denied');

r:=public.olli_student_growth_observation_access(teacher,a,k,'complete',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>gen_random_uuid(),p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>'{}'::jsonb,p_special_notes=>'',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='ANSWERS_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB02 invalid complete'; END IF; results:=results||jsonb_build_array('DB02 invalid complete');

r:=public.olli_student_growth_observation_access(teacher,a,k,'complete',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>complete_req,p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] complete',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'ok'='true' AND r->'row'->>'revision'='2' AND r->'row'->>'status'='completed') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 complete'; END IF; results:=results||jsonb_build_array('DB06 complete');

r:=public.olli_student_growth_observation_access(teacher,a,k,'complete',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>gen_random_uuid(),p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] another',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='REVISION_CONFLICT') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 stale complete'; END IF; results:=results||jsonb_build_array('DB06 stale complete');

r:=public.olli_student_growth_observation_access(teacher,a,k,'eligibility',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='ALREADY_COMPLETED') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB06 already completed'; END IF; results:=results||jsonb_build_array('DB06 already completed');

r:=public.olli_student_growth_observation_access(teacher2,a,k,'correct',p_milestone_months=>1,p_expected_revision=>2,p_request_id=>correct_req,p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] corrected');
IF (r->>'ok'='true' AND r->'row'->>'revision'='3' AND r->'row'->>'observer_name'='[검증] STEP7 teacher' AND r->'row'->>'recorded_by_name'='[검증] STEP7 teacher2') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 second teacher correction'; END IF; results:=results||jsonb_build_array('DB07 second teacher correction');

r:=public.olli_student_growth_observation_access(teacher,a,k,'correct',p_milestone_months=>1,p_expected_revision=>2,p_request_id=>gen_random_uuid(),p_questionnaire_version=>1,p_answers=>answers);
IF (r->>'code'='REVISION_CONFLICT') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 stale correction'; END IF; results:=results||jsonb_build_array('DB07 stale correction');

r:=public.olli_student_growth_observation_access(teacher,a,k,'complete',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>complete_req,p_due_date=>today,p_feedback_target_month=>null,p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] complete',p_feedback_date=>today,p_feedback_type=>'class',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'ok'='true' AND r->>'refresh_required'='true' AND r->>'current_revision'='3') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 old replay refresh'; END IF; results:=results||jsonb_build_array('DB07 old replay refresh');

r:=public.olli_student_growth_observation_access(owner_token,a,k,'history',p_milestone_months=>1);
IF (jsonb_array_length(r->'rows')=3 AND r->'rows'->1->>'special_notes'='[검증] complete') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 owner history'; END IF; results:=results||jsonb_build_array('DB07 owner history');

r:=public.olli_student_growth_observation_access(manager_token,a,k,'history',p_milestone_months=>1);
IF (jsonb_array_length(r->'rows')=3) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 manager history'; END IF; results:=results||jsonb_build_array('DB07 manager history');

r:=public.olli_student_growth_observation_access(teacher,a,e,'complete',p_milestone_months=>1,p_expected_revision=>0,p_request_id=>gen_random_uuid(),p_due_date=>((today-interval '1 month')::date+interval '1 month')::date,p_feedback_target_month=>month,p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] elementary',p_feedback_type=>'growth',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'ok'='true' AND r->'row'->>'feedback_target_month'=month) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 elementary complete target month'; END IF; results:=results||jsonb_build_array('DB08 elementary complete target month');

PERFORM set_config('olli.step7_results',results::text,true);
END
$rpc1$;
RESET ROLE;
DO $feedback$
DECLARE
f jsonb:=current_setting('olli.step7_fixture')::jsonb;
a uuid:=(f->>'academy')::uuid; b uuid:=(f->>'other_academy')::uuid;
k uuid:=(f->>'kinder')::uuid; e uuid:=(f->>'elementary')::uuid; o uuid:=(f->>'other_student')::uuid; carry uuid:=(f->>'carry')::uuid; paused uuid:=(f->>'paused')::uuid;
owner_token text:=f->>'owner_token'; manager_token text:=f->>'manager_token'; teacher text:=f->>'teacher_token'; teacher2 text:=f->>'teacher2_token'; disabled text:=f->>'disabled_token'; outsider text:=f->>'other_token'; expired text:=f->>'expired_token'; revoked text:=f->>'revoked_token';
today date:=(now() at time zone 'Asia/Seoul')::date; month text:=to_char(today,'YYYY-MM');
answers jsonb:='{"art_interest":["not_observed"],"expression_style":["not_observed"],"work_process":["not_observed"],"participation":["not_observed"],"work_pace":["not_observed"],"concentration":["not_observed"],"new_task":["not_observed"],"idea_formation":["not_observed"],"difficulty_response":["not_observed"],"flexibility":["not_observed"],"choice_agency":["not_observed"],"mistake_response":["not_observed"],"work_attitude":["not_observed"]}'::jsonb; r jsonb; results jsonb:=current_setting('olli.step7_results')::jsonb;
draft_req uuid:=gen_random_uuid(); complete_req uuid:=gen_random_uuid(); correct_req uuid:=gen_random_uuid(); link_req uuid:=gen_random_uuid();
fid bigint:=8000000000000000; badfid bigint:=8000000000000001; wrongmonth bigint:=8000000000000002;
BEGIN

INSERT INTO public.feedbacks(id,academy_id,student_id,student_name,content,feedback_type,target_month,client_mutation_id,created_at) OVERRIDING SYSTEM VALUE VALUES
(fid,a,e,'[검증] STEP7 elementary','[검증] STEP7 valid feedback','growth',month,'growthobs_'||e::text||'_1',clock_timestamp()),
(badfid,b,o,'[검증] STEP7 other','[검증] STEP7 wrong academy','growth',month,'growthobs_'||o::text||'_1',clock_timestamp()),
(wrongmonth,a,e,'[검증] STEP7 elementary','[검증] STEP7 wrong month','growth','2026-01','[검증]-wrong-'||e::text,clock_timestamp());
END
$feedback$;
SET LOCAL ROLE anon;
DO $rpc2$
DECLARE
f jsonb:=current_setting('olli.step7_fixture')::jsonb;
a uuid:=(f->>'academy')::uuid; b uuid:=(f->>'other_academy')::uuid;
k uuid:=(f->>'kinder')::uuid; e uuid:=(f->>'elementary')::uuid; o uuid:=(f->>'other_student')::uuid; carry uuid:=(f->>'carry')::uuid; paused uuid:=(f->>'paused')::uuid;
owner_token text:=f->>'owner_token'; manager_token text:=f->>'manager_token'; teacher text:=f->>'teacher_token'; teacher2 text:=f->>'teacher2_token'; disabled text:=f->>'disabled_token'; outsider text:=f->>'other_token'; expired text:=f->>'expired_token'; revoked text:=f->>'revoked_token';
today date:=(now() at time zone 'Asia/Seoul')::date; month text:=to_char(today,'YYYY-MM');
answers jsonb:='{"art_interest":["not_observed"],"expression_style":["not_observed"],"work_process":["not_observed"],"participation":["not_observed"],"work_pace":["not_observed"],"concentration":["not_observed"],"new_task":["not_observed"],"idea_formation":["not_observed"],"difficulty_response":["not_observed"],"flexibility":["not_observed"],"choice_agency":["not_observed"],"mistake_response":["not_observed"],"work_attitude":["not_observed"]}'::jsonb; r jsonb; results jsonb:=current_setting('olli.step7_results')::jsonb;
draft_req uuid:=gen_random_uuid(); complete_req uuid:=gen_random_uuid(); correct_req uuid:=gen_random_uuid(); link_req uuid:=gen_random_uuid();
fid bigint:=8000000000000000; badfid bigint:=8000000000000001; wrongmonth bigint:=8000000000000002;
BEGIN

r:=public.olli_student_growth_observation_access(teacher,a,e,'link_feedback',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>gen_random_uuid(),p_feedback_id=>badfid);
IF (r->>'code'='FEEDBACK_LINK_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 wrong link badfid'; END IF; results:=results||jsonb_build_array('DB08 wrong link badfid');

r:=public.olli_student_growth_observation_access(teacher,a,e,'link_feedback',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>gen_random_uuid(),p_feedback_id=>wrongmonth);
IF (r->>'code'='FEEDBACK_LINK_INVALID') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 wrong link wrongmonth'; END IF; results:=results||jsonb_build_array('DB08 wrong link wrongmonth');

r:=public.olli_student_growth_observation_access(teacher,a,e,'eligibility',p_feedback_target_month=>month,p_feedback_type=>'growth',p_session_kind=>'regular',p_flow=>'create');
IF (r->>'code'='ALREADY_COMPLETED' AND (r->>'recoverable_feedback_id')::bigint=fid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 recover exact saved feedback'; END IF; results:=results||jsonb_build_array('DB08 recover exact saved feedback');

r:=public.olli_student_growth_observation_access(teacher,a,e,'link_feedback',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>link_req,p_feedback_id=>fid);
IF (r->>'ok'='true' AND r->'row'->>'revision'='2' AND (r->'row'->>'feedback_id')::bigint=fid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 correct link'; END IF; results:=results||jsonb_build_array('DB08 correct link');

r:=public.olli_student_growth_observation_access(teacher,a,e,'link_feedback',p_milestone_months=>1,p_expected_revision=>1,p_request_id=>link_req,p_feedback_id=>fid);
IF (r->>'ok'='true' AND r->>'replayed'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 identical link retry'; END IF; results:=results||jsonb_build_array('DB08 identical link retry');

r:=public.olli_student_growth_observation_access(teacher,a,e,'link_feedback',p_milestone_months=>1,p_expected_revision=>2,p_request_id=>gen_random_uuid(),p_feedback_id=>fid);
IF (r->>'ok'='true' AND r->>'already_linked'='true' AND r->'row'->>'revision'='2') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB08 repeated link no revision'; END IF; results:=results||jsonb_build_array('DB08 repeated link no revision');

r:=public.olli_student_growth_observation_access(teacher,a,e,'list');
IF (jsonb_array_length(r->'linked_feedbacks')=1 AND (r->'linked_feedbacks'->0->>'id')::bigint=fid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB11 exact linked list'; END IF; results:=results||jsonb_build_array('DB11 exact linked list');

r:=public.olli_general_feedback_data_access(teacher,a,'read','',jsonb_build_object('student_id',e));
IF (r->>'ok'='true' AND jsonb_array_length(r->'rows')=2 AND (r->'rows'->0->>'student_id')::uuid=e) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB10 existing feedback read'; END IF; results:=results||jsonb_build_array('DB10 existing feedback read');

r:=public.olli_student_growth_observation_access(owner_token,a,e,'correct',p_milestone_months=>1,p_expected_revision=>2,p_request_id=>gen_random_uuid(),p_questionnaire_version=>1,p_answers=>answers,p_special_notes=>'[검증] owner correction');
IF (r->>'ok'='true' AND (r->'row'->>'feedback_id')::bigint=fid AND r->'row'->>'revision'='3') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB07 owner correction preserves link'; END IF; results:=results||jsonb_build_array('DB07 owner correction preserves link');

PERFORM set_config('olli.step7_results',results::text,true);
END
$rpc2$;
RESET ROLE;
DO $deletion$
DECLARE
f jsonb:=current_setting('olli.step7_fixture')::jsonb;
a uuid:=(f->>'academy')::uuid; b uuid:=(f->>'other_academy')::uuid;
k uuid:=(f->>'kinder')::uuid; e uuid:=(f->>'elementary')::uuid; o uuid:=(f->>'other_student')::uuid; carry uuid:=(f->>'carry')::uuid; paused uuid:=(f->>'paused')::uuid;
owner_token text:=f->>'owner_token'; manager_token text:=f->>'manager_token'; teacher text:=f->>'teacher_token'; teacher2 text:=f->>'teacher2_token'; disabled text:=f->>'disabled_token'; outsider text:=f->>'other_token'; expired text:=f->>'expired_token'; revoked text:=f->>'revoked_token';
today date:=(now() at time zone 'Asia/Seoul')::date; month text:=to_char(today,'YYYY-MM');
answers jsonb:='{"art_interest":["not_observed"],"expression_style":["not_observed"],"work_process":["not_observed"],"participation":["not_observed"],"work_pace":["not_observed"],"concentration":["not_observed"],"new_task":["not_observed"],"idea_formation":["not_observed"],"difficulty_response":["not_observed"],"flexibility":["not_observed"],"choice_agency":["not_observed"],"mistake_response":["not_observed"],"work_attitude":["not_observed"]}'::jsonb; r jsonb; results jsonb:=current_setting('olli.step7_results')::jsonb;
draft_req uuid:=gen_random_uuid(); complete_req uuid:=gen_random_uuid(); correct_req uuid:=gen_random_uuid(); link_req uuid:=gen_random_uuid();
fid bigint:=8000000000000000; badfid bigint:=8000000000000001; wrongmonth bigint:=8000000000000002;
BEGIN

UPDATE public.feedbacks SET is_deleted=true WHERE id=fid AND academy_id=a AND student_id=e AND student_name LIKE '[검증] STEP7%';
r:=public.olli_student_growth_observation_access(teacher,a,e,'list');
IF (jsonb_array_length(r->'linked_feedbacks')=0 AND (r->'rows'->0->>'feedback_id')::bigint=fid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB11 soft deleted feedback hidden'; END IF; results:=results||jsonb_build_array('DB11 soft deleted feedback hidden');

DELETE FROM public.feedbacks WHERE id=fid AND academy_id=a AND student_id=e AND student_name LIKE '[검증] STEP7%';

IF ((SELECT count(*)=3 AND count(feedback_id)=0 FROM public.olli_student_growth_observations WHERE academy_id=a AND student_id=e)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB11 hard feedback deletion preserves revisions'; END IF; results:=results||jsonb_build_array('DB11 hard feedback deletion preserves revisions');

BEGIN DELETE FROM public.students WHERE id=k AND academy_id=a AND name LIKE '[검증] STEP7%'; RAISE EXCEPTION 'STEP7 FAIL: physical student deletion allowed'; EXCEPTION WHEN foreign_key_violation THEN results:=results||jsonb_build_array('DB11 physical student FK protection'); END;
r:=public.olli_student_data_access(owner_token,a,'remove','soft_delete',jsonb_build_object('id',k),jsonb_build_object('is_deleted',true));
IF (r->>'ok'='true') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB10 existing soft delete'; END IF; results:=results||jsonb_build_array('DB10 existing soft delete');


IF ((SELECT is_deleted FROM public.students WHERE id=k AND academy_id=a) AND (SELECT count(*)=3 FROM public.olli_student_growth_observations WHERE academy_id=a AND student_id=k)) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB10 soft deleted student retained'; END IF; results:=results||jsonb_build_array('DB10 soft deleted student retained');

r:=public.olli_student_growth_observation_access(teacher,a,k,'list');
IF (r->>'code'='STUDENT_NOT_FOUND') IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'STEP7 FAIL: DB11 deleted student hidden'; END IF; results:=results||jsonb_build_array('DB11 deleted student hidden');

PERFORM set_config('olli.step7_results',results::text,true);
END
$deletion$;
SELECT jsonb_build_object('assertions',current_setting('olli.step7_results')::jsonb,'count',jsonb_array_length(current_setting('olli.step7_results')::jsonb),'fixture_academies',jsonb_build_array(current_setting('olli.step7_fixture')::jsonb->>'academy',current_setting('olli.step7_fixture')::jsonb->>'other_academy'),'fixture_students',jsonb_build_array(current_setting('olli.step7_fixture')::jsonb->>'kinder',current_setting('olli.step7_fixture')::jsonb->>'elementary',current_setting('olli.step7_fixture')::jsonb->>'other_student',current_setting('olli.step7_fixture')::jsonb->>'carry',current_setting('olli.step7_fixture')::jsonb->>'paused'),'fixture_feedback_ids',jsonb_build_array(8000000000000000,8000000000000001,8000000000000002),'fixture_accounts',(SELECT jsonb_agg(id) FROM public.olli_accounts WHERE display_name LIKE '[검증] STEP7%' AND id IN (SELECT value::uuid FROM jsonb_each_text(current_setting('olli.step7_fixture')::jsonb) WHERE key LIKE '%_account')),'fixture_members',(SELECT jsonb_agg(id) FROM public.academy_members WHERE academy_id IN ((current_setting('olli.step7_fixture')::jsonb->>'academy')::uuid,(current_setting('olli.step7_fixture')::jsonb->>'other_academy')::uuid)),'fixture_sessions',(SELECT jsonb_agg(id) FROM public.olli_account_sessions WHERE account_id IN (SELECT value::uuid FROM jsonb_each_text(current_setting('olli.step7_fixture')::jsonb) WHERE key LIKE '%_account')),'fixture_observations',(SELECT jsonb_agg(id) FROM public.olli_student_growth_observations WHERE academy_id=(current_setting('olli.step7_fixture')::jsonb->>'academy')::uuid)) AS qa_result;
ROLLBACK;