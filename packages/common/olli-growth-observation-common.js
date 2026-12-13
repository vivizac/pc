/* Olli student growth observation V1 — shared PC/mobile source.
 * Contract: supabase/migrations/20261213013346_student_growth_observations.sql
 * Shared questionnaire, feedback gate and history UI. No AI calls here. */
(function(root, factory) {
  'use strict';
  const api=factory([
  {
    "id": "art_interest",
    "group": "미술적 성향",
    "label": "주된 미술적 관심",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "form",
        "label": "형태 중심"
      },
      {
        "id": "color",
        "label": "색채 중심"
      },
      {
        "id": "story",
        "label": "이야기 중심"
      }
    ]
  },
  {
    "id": "expression_style",
    "group": "미술적 성향",
    "label": "그림 표현 방식",
    "required": true,
    "multiple": false,
    "options": [
      {
        "id": "realistic",
        "label": "사실적 표현"
      },
      {
        "id": "imaginative",
        "label": "상상적 표현"
      },
      {
        "id": "mixed",
        "label": "복합적 표현"
      }
    ]
  },
  {
    "id": "work_process",
    "group": "미술적 성향",
    "label": "작업 진행 방식",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "whole_first",
        "label": "전체부터 표현"
      },
      {
        "id": "parts_first",
        "label": "부분부터 표현"
      },
      {
        "id": "plan_first",
        "label": "구상 후 표현"
      },
      {
        "id": "plan_while_working",
        "label": "표현하면서 구상"
      }
    ]
  },
  {
    "id": "participation",
    "group": "행동 및 작업 성향",
    "label": "수업 참여 성향",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "cautious",
        "label": "조심스러움"
      },
      {
        "id": "calm",
        "label": "차분함"
      },
      {
        "id": "active",
        "label": "적극적"
      },
      {
        "id": "lively",
        "label": "활발함"
      },
      {
        "id": "situational",
        "label": "상황에 따라 달라짐"
      }
    ]
  },
  {
    "id": "work_pace",
    "group": "행동 및 작업 성향",
    "label": "작업 속도",
    "required": true,
    "multiple": false,
    "options": [
      {
        "id": "unhurried",
        "label": "충분한 시간을 가지고 진행"
      },
      {
        "id": "steady",
        "label": "일정한 속도"
      },
      {
        "id": "fast",
        "label": "빠르게 진행"
      },
      {
        "id": "rushed",
        "label": "과정을 서두름"
      }
    ]
  },
  {
    "id": "concentration",
    "group": "행동 및 작업 성향",
    "label": "집중 성향",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "sustained",
        "label": "지속적으로 몰입"
      },
      {
        "id": "interest_dependent",
        "label": "흥미에 따라 달라짐"
      },
      {
        "id": "distracted",
        "label": "주변 자극에 쉽게 반응"
      },
      {
        "id": "repeated_guidance",
        "label": "반복적인 안내 필요"
      }
    ]
  },
  {
    "id": "new_task",
    "group": "사고력 및 문제해결",
    "label": "새로운 과제에 대한 반응",
    "required": true,
    "multiple": false,
    "options": [
      {
        "id": "eager",
        "label": "적극적으로 도전"
      },
      {
        "id": "explore_first",
        "label": "탐색 후 시작"
      },
      {
        "id": "after_encouragement",
        "label": "격려 후 시작"
      },
      {
        "id": "familiar_method",
        "label": "익숙한 방법 선호"
      }
    ]
  },
  {
    "id": "idea_formation",
    "group": "사고력 및 문제해결",
    "label": "아이디어를 만드는 방식",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "independent",
        "label": "스스로 생각"
      },
      {
        "id": "question_expansion",
        "label": "질문을 통해 확장"
      },
      {
        "id": "example_development",
        "label": "예시를 참고하여 발전"
      },
      {
        "id": "specific_guidance",
        "label": "구체적인 안내 필요"
      }
    ]
  },
  {
    "id": "difficulty_response",
    "group": "사고력 및 문제해결",
    "label": "어려움에 대한 대처",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "try_independently",
        "label": "스스로 해결 시도"
      },
      {
        "id": "explore_alternatives",
        "label": "다른 방법 탐색"
      },
      {
        "id": "ask_help",
        "label": "도움 요청"
      },
      {
        "id": "stop_activity",
        "label": "활동 중단"
      }
    ]
  },
  {
    "id": "flexibility",
    "group": "사고력 및 문제해결",
    "label": "사고의 유연성",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "try_various",
        "label": "다양한 방법 시도"
      },
      {
        "id": "accept_suggestions",
        "label": "새로운 제안 수용"
      },
      {
        "id": "keep_own_method",
        "label": "자신의 방법 유지"
      },
      {
        "id": "change_discomfort",
        "label": "변화에 부담을 느낌"
      }
    ]
  },
  {
    "id": "choice_agency",
    "group": "자기 확신 및 주도성",
    "label": "선택의 주도성",
    "required": true,
    "multiple": false,
    "options": [
      {
        "id": "decide_independently",
        "label": "스스로 결정"
      },
      {
        "id": "deliberate_then_decide",
        "label": "고민 후 결정"
      },
      {
        "id": "teacher_confirmation",
        "label": "선생님 확인 후 결정"
      },
      {
        "id": "follow_others",
        "label": "다른 사람의 선택을 따름"
      }
    ]
  },
  {
    "id": "mistake_response",
    "group": "자기 확신 및 주도성",
    "label": "실수에 대한 반응",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "accept",
        "label": "자연스럽게 수용"
      },
      {
        "id": "revise",
        "label": "수정하며 해결"
      },
      {
        "id": "repeated_erase_restart",
        "label": "반복적으로 지우거나 다시 시작"
      },
      {
        "id": "distress",
        "label": "실수에 부담을 느낌"
      }
    ]
  },
  {
    "id": "work_attitude",
    "group": "자기 확신 및 주도성",
    "label": "자신의 작품에 대한 태도",
    "required": true,
    "multiple": true,
    "options": [
      {
        "id": "satisfied",
        "label": "자신의 표현에 만족"
      },
      {
        "id": "self_reflect",
        "label": "작품을 스스로 돌아봄"
      },
      {
        "id": "compare_peers",
        "label": "다른 친구와 비교"
      },
      {
        "id": "teacher_evaluation",
        "label": "선생님의 평가를 중요하게 생각"
      }
    ]
  },
  {
    "id": "teacher_communication",
    "group": "수업 적응 및 관계",
    "label": "선생님과의 소통",
    "required": false,
    "multiple": false,
    "options": [
      {
        "id": "initiate",
        "label": "먼저 소통"
      },
      {
        "id": "comfortable",
        "label": "편안하게 소통"
      },
      {
        "id": "respond",
        "label": "질문에 반응"
      },
      {
        "id": "building_relationship",
        "label": "관계 형성 중"
      }
    ]
  },
  {
    "id": "peer_relationship",
    "group": "수업 적응 및 관계",
    "label": "친구들과의 관계",
    "required": false,
    "multiple": true,
    "options": [
      {
        "id": "active_interaction",
        "label": "적극적으로 교류"
      },
      {
        "id": "natural_interaction",
        "label": "자연스럽게 어울림"
      },
      {
        "id": "independent_activity",
        "label": "독립적인 활동 선호"
      },
      {
        "id": "relationship_support",
        "label": "관계 형성에 지원 필요"
      }
    ]
  }
]);
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.OlliGrowthObservation=api;
})(typeof globalThis!=='undefined'?globalThis:this, function createGrowthObservationModule(catalog) {
  'use strict';
  const VERSION = 1;
  const NOT_OBSERVED = 'not_observed';
  const MAX_NOTES_LENGTH = 2000;
  const groups = [];
  const questions = Object.freeze(catalog.map(q => {
    if (!groups.includes(q.group)) groups.push(q.group);
    const options = Object.freeze([...q.options, {id:NOT_OBSERVED,label:'아직 관찰되지 않음'}].map(o=>Object.freeze({...o})));
    return Object.freeze({...q,options});
  }));
  const byId = new Map(questions.map(q=>[q.id,q]));
  const required = questions.filter(q=>q.required);
  const own = (o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  function fail(code, detail) {
    const e = new Error(code+(detail?': '+detail:''));
    e.code=code;
    throw e;
  }
  function isRecord(value) {
    return value!==null && typeof value==='object' && !Array.isArray(value) &&
      (Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null ||
       Object.prototype.toString.call(value)==='[object Object]' && Object.getPrototypeOf(Object.getPrototypeOf(value))===null);
  }
  function validNotes(text) {
    if(typeof text!=='string') return false;
    const chars=Array.from(text);
    return chars.length<=MAX_NOTES_LENGTH && chars.every(c=>{
      const cp=c.codePointAt(0);
      return cp!==0 && !(cp>=0xD800&&cp<=0xDFFF);
    });
  }
  function validateAnswers(answers, complete=false) {
    const errors=[];
    const missingRequiredIds=[];
    if(typeof complete!=='boolean') return {ok:false,errors:[{code:'MODE_INVALID'}],missingRequiredIds:required.map(q=>q.id)};
    if(!isRecord(answers)) return {ok:false,errors:[{code:'ANSWERS_INVALID'}],missingRequiredIds:required.map(q=>q.id)};
    // Reject properties JSON cannot faithfully round-trip (hidden/symbol/accessor).
    // Otherwise an unchecked hidden answer could become an invalid empty array.
    for(const id of Reflect.ownKeys(answers)) {
      const descriptor=Object.getOwnPropertyDescriptor(answers,id);
      if(typeof id!=='string'||!descriptor.enumerable||!own(descriptor,'value')) {
        errors.push({code:'ANSWER_PROPERTY_INVALID'});continue;
      }
      const q=byId.get(id), v=descriptor.value;
      if(!q) {errors.push({code:'QUESTION_UNKNOWN',questionId:id});continue;}
      if(!Array.isArray(v)||v.length<1||v.length>q.options.length-1) {
        errors.push({code:'SELECTION_COUNT_INVALID',questionId:id});continue;
      }
      // Arrays must contain only their normal indexed data properties and length.
      // Reject sparse arrays, getters and custom/symbol properties before reading.
      const keys=Reflect.ownKeys(v);
      if(keys.length!==v.length+1||!Array.from({length:v.length},(_,i)=>String(i)).every(i=>{
        const d=Object.getOwnPropertyDescriptor(v,i);
        return d&&d.enumerable&&own(d,'value');
      })) {errors.push({code:'SELECTION_PROPERTY_INVALID',questionId:id});continue;}
      const allowed=new Set(q.options.map(o=>o.id));
      if(!Array.from(v).every(x=>typeof x==='string'&&allowed.has(x))) errors.push({code:'OPTION_INVALID',questionId:id});
      if(new Set(v).size!==v.length) errors.push({code:'OPTION_DUPLICATE',questionId:id});
      if(v.includes(NOT_OBSERVED)&&v.length!==1) errors.push({code:'NOT_OBSERVED_EXCLUSIVE',questionId:id});
      if(!q.multiple&&v.length!==1) errors.push({code:'SINGLE_SELECTION_REQUIRED',questionId:id});
    }
    for(const q of required) {
      const descriptor=Object.getOwnPropertyDescriptor(answers,q.id);
      if(!descriptor||!descriptor.enumerable||!own(descriptor,'value')) missingRequiredIds.push(q.id);
    }
    if(complete) for(const id of missingRequiredIds) errors.push({code:'REQUIRED_UNANSWERED',questionId:id});
    return {ok:errors.length===0,errors,missingRequiredIds};
  }
  function validateState(state, complete=false) {
    if(!isRecord(state)) return {ok:false,errors:[{code:'STATE_INVALID'}],missingRequiredIds:required.map(q=>q.id)};
    // Server rows may carry additional metadata, but these three fields must
    // be ordinary own enumerable values, not inherited/hidden/accessor values.
    const fields=['answers','questionnaire_version','special_notes'];
    const descriptors=fields.map(k=>Object.getOwnPropertyDescriptor(state,k));
    if(!descriptors.every(d=>d&&d.enumerable&&own(d,'value'))) {
      return {ok:false,errors:[{code:'STATE_PROPERTY_INVALID'}],missingRequiredIds:required.map(q=>q.id)};
    }
    const result=validateAnswers(descriptors[0].value,complete);
    if(descriptors[1].value!==VERSION) result.errors.unshift({code:'QUESTIONNAIRE_VERSION_INVALID'});
    if(!validNotes(descriptors[2].value)) result.errors.push({code:'SPECIAL_NOTES_INVALID'});
    result.ok=result.errors.length===0;
    return result;
  }
  function assertState(state,complete=false) {
    const result=validateState(state,complete);
    if(!result.ok) fail(result.errors[0].code,result.errors[0].questionId);
  }
  function canonicalAnswers(answers) {
    const result={};
    for(const q of questions) if(own(answers,q.id)) {
      const selected=new Set(answers[q.id]);
      result[q.id]=q.options.filter(o=>selected.has(o.id)).map(o=>o.id);
    }
    return result;
  }
  function restore(record) {
    assertState(record);
    return {questionnaire_version:VERSION,answers:canonicalAnswers(record.answers),special_notes:record.special_notes};
  }
  function createDraft() {
    return {questionnaire_version:VERSION,answers:{},special_notes:''};
  }
  function toggleOption(state,questionId,optionId) {
    const next=restore(state), q=byId.get(questionId);
    if(!q) fail('QUESTION_UNKNOWN',questionId);
    if(!q.options.some(o=>o.id===optionId)) fail('OPTION_INVALID',questionId);
    const previous=next.answers[questionId]||[];
    let selected;
    if(previous.includes(optionId)) selected=previous.filter(id=>id!==optionId);
    else if(optionId===NOT_OBSERVED||!q.multiple) selected=[optionId];
    else selected=[...previous.filter(id=>id!==NOT_OBSERVED),optionId];
    if(selected.length) next.answers[questionId]=selected;
    else delete next.answers[questionId];
    return restore(next);
  }
  function clearAnswer(state,questionId) {
    const next=restore(state);
    if(!byId.has(questionId)) fail('QUESTION_UNKNOWN',questionId);
    delete next.answers[questionId];
    return next;
  }
  function setSpecialNotes(state,text) {
    const next=restore(state);
    if(!validNotes(text)) fail('SPECIAL_NOTES_INVALID');
    next.special_notes=text;
    return next;
  }
  function getProgress(state) {
    const current=restore(state);
    const requiredAnswered=required.filter(q=>own(current.answers,q.id)).length;
    return {requiredAnswered,requiredTotal:required.length,totalAnswered:Object.keys(current.answers).length,totalQuestions:questions.length,
      canComplete:requiredAnswered===required.length,missingRequiredIds:required.filter(q=>!own(current.answers,q.id)).map(q=>q.id)};
  }
  function getAnswerStatus(state,questionId) {
    const current=restore(state);
    if(!byId.has(questionId)) fail('QUESTION_UNKNOWN',questionId);
    if(!own(current.answers,questionId)) return 'unanswered';
    return current.answers[questionId][0]===NOT_OBSERVED?'not_observed':'observed';
  }
  function toRpcPayload(state,action) {
    if(!['save_draft','complete','correct'].includes(action)) fail('ACTION_NOT_ALLOWED');
    assertState(state,action!=='save_draft');
    const current=restore(state);
    return {p_questionnaire_version:current.questionnaire_version,p_answers:current.answers,p_special_notes:current.special_notes};
  }
  function serialize(state) { return JSON.stringify(restore(state)); }
  function deserialize(text) {
    if(typeof text!=='string') fail('STATE_INVALID');
    let value;
    try { value=JSON.parse(text); } catch (_) { fail('STATE_JSON_INVALID'); }
    return restore(value);
  }
  // STEP 4: server calendar is authoritative; no independent client calculator.
  const MILESTONES=Object.freeze([1,6,12,24,36]);
  function validDate(value) {
    if(typeof value!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
    const d=new Date(value+'T00:00:00.000Z');
    return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;
  }
  function prepareEligibility(context) {
    if(!isRecord(context)) fail('CONTEXT_INVALID');
    const {division,feedbackType,sessionKind,flow,feedbackDate,targetMonth}=context;
    if(flow!=='create'||sessionKind!=='regular'||
       !((division==='kinder'&&feedbackType==='class')||(division==='elementary'&&feedbackType==='growth')))
      return {shouldCheck:false,code:'FLOW_EXCLUDED'};
    if(division==='kinder') {
      if(!validDate(feedbackDate)||targetMonth!=null) fail('FEEDBACK_DATE_INVALID');
    } else if(feedbackDate!=null||typeof targetMonth!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(targetMonth)) fail('TARGET_MONTH_INVALID');
    return {shouldCheck:true,params:{p_feedback_date:feedbackDate??null,p_feedback_target_month:targetMonth??null,
      p_feedback_type:feedbackType,p_session_kind:sessionKind,p_flow:flow}};
  }
  // Pending is metadata only: never turn it into a popup/save payload.
  function readPending(response) {
    if(response.pending===undefined) return [];
    if(!Array.isArray(response.pending)) fail('ELIGIBILITY_RESPONSE_INVALID');
    const seen=new Set();
    return response.pending.map(row=>{
      if(!isRecord(row)||row.status!=='carryover_pending'||!MILESTONES.includes(row.milestone_months)||
        seen.has(row.milestone_months)||!validDate(row.due_date)||!validDate(row.window_end)||
        row.due_date>row.window_end||typeof row.has_draft!=='boolean') fail('ELIGIBILITY_RESPONSE_INVALID');
      seen.add(row.milestone_months);
      return {milestoneMonths:row.milestone_months,dueDate:row.due_date,windowEnd:row.window_end,
        status:'carryover_pending',hasDraft:row.has_draft};
    });
  }
  function resolveEligibility(context,response) {
    const prepared=prepareEligibility(context);
    if(!prepared.shouldCheck) return {shouldOpen:false,code:prepared.code};
    if(!isRecord(response)||response.ok!==true) fail(response?.code||'ELIGIBILITY_FAILED');
    const pending=readPending(response);
    if(response.eligible===false) {
      if(response.code==='PAUSE_HISTORY_INCOMPLETE') {
        if(response.review_required!==true||response.allow_feedback!==true||pending.length!==0) fail('ELIGIBILITY_RESPONSE_INVALID');
        return {shouldOpen:false,allowFeedback:true,reviewRequired:true,code:response.code,pending,historyBasis:response.history_basis};
      }
      if(response.code==='CARRYOVER_PENDING') {
        if(response.allow_feedback!==true||pending.length===0) fail('ELIGIBILITY_RESPONSE_INVALID');
        return {shouldOpen:false,allowFeedback:true,code:response.code,pending,historyBasis:response.history_basis};
      }
      if(!['FLOW_EXCLUDED','STUDENT_NOT_ACTIVE','PAUSED_MONTH','NOT_DUE','ALREADY_COMPLETED'].includes(response.code)) fail('ELIGIBILITY_RESPONSE_INVALID');
      if(response.code==='ALREADY_COMPLETED') {
        if(!MILESTONES.includes(response.milestone_months)||!Number.isInteger(response.current_revision)||response.current_revision<1||typeof response.observation_id!=='string') fail('ELIGIBILITY_RESPONSE_INVALID');
        return {shouldOpen:false,code:response.code,milestoneMonths:response.milestone_months,currentRevision:response.current_revision,observationId:response.observation_id,feedbackId:response.feedback_id??null,pending};
      }
      return {shouldOpen:false,code:response.code,historyBasis:response.history_basis,pending};
    }
    if(response.eligible!==true||!['DUE','RESUME_DRAFT'].includes(response.code)||
      !MILESTONES.includes(response.milestone_months)||!validDate(response.due_date)||
      !Number.isInteger(response.current_revision)||response.current_revision<0||
      (response.code==='DUE'&&response.current_revision!==0)||(response.code==='RESUME_DRAFT'&&response.current_revision===0)||
      (context.division==='kinder'&&!validDate(response.feedback_reference_date))||
      (context.division==='kinder'&&response.code==='DUE'&&response.feedback_reference_date!==context.feedbackDate)||
      (context.division==='elementary'&&(response.feedback_reference_date!==null||response.due_date.slice(0,7)!==context.targetMonth))) fail('ELIGIBILITY_RESPONSE_INVALID');
    return {shouldOpen:true,code:response.code,params:{...prepared.params,p_feedback_date:response.feedback_reference_date,
      p_milestone_months:response.milestone_months,p_due_date:response.due_date,p_expected_revision:response.current_revision},
      historyBasis:response.history_basis,pending};
  }
  // STEP 5. The existing feedback handlers invoke this adapter directly.
  // Observation answers are never included in the existing AI request.
  const activeChecks=new Set();
  const clean=v=>String(v??'').trim();
  function koreanDate(now=Date.now()) {return new Date(now+9*60*60*1000).toISOString().slice(0,10);}
  function notice(message) {
    try {if(typeof globalThis.showPushToast==='function')globalThis.showPushToast(message);else console.warn(message);}catch(_){}
  }
  function scope() {
    const g=globalThis;
    const academyId=clean(g.getOlliCurrentAcademyId?.());
    const sessionToken=clean(typeof g.getOlliPhoneWritableAccountSessionToken==='function'?g.getOlliPhoneWritableAccountSessionToken():g.localStorage?.getItem('olli_account_session_token_v1'));
    if(!academyId||!sessionToken||typeof g.supabase!=='function')fail('OBSERVATION_SESSION_MISSING');
    return {academyId,sessionToken};
  }
  async function scopedRpc(binding,action,params={}) {
    const assertScope=()=>{const c=scope();if(c.academyId!==binding.academyId||c.sessionToken!==binding.sessionToken)fail('OBSERVATION_SCOPE_CHANGED');};
    assertScope();
    const raw=await globalThis.supabase('POST','rpc/olli_student_growth_observation_access',{
      p_session_token:binding.sessionToken,p_academy_id:binding.academyId,p_student_id:binding.studentId,p_action:action,...params
    });
    assertScope();
    const value=Array.isArray(raw)&&raw.length===1?raw[0]:raw;
    if(!isRecord(value))fail('OBSERVATION_RESPONSE_INVALID');
    return value;
  }
  function newRequestId() {
    if(typeof globalThis.crypto?.randomUUID==='function')return globalThis.crypto.randomUUID();
    fail('OBSERVATION_REQUEST_ID_UNAVAILABLE');
  }
  function makeRef(binding,milestone,revision) {
    return {academyId:binding.academyId,studentId:binding.studentId,milestoneMonths:milestone,revision,
      clientRecordId:'growthobs_'+binding.studentId+'_'+milestone};
  }
  function validRef(ref) {
    return isRecord(ref)&&!!clean(ref.academyId)&&!!clean(ref.studentId)&&MILESTONES.includes(ref.milestoneMonths)&&
      Number.isInteger(ref.revision)&&ref.revision>0&&ref.clientRecordId==='growthobs_'+ref.studentId+'_'+ref.milestoneMonths;
  }
  function ensureFeedbackScope(ref,studentId) {
    if(ref&&(!validRef(ref)||clean(studentId)!==ref.studentId||clean(globalThis.getOlliCurrentAcademyId?.())!==ref.academyId))
      fail('OBSERVATION_SCOPE_CHANGED');
  }
  // A read-only eligibility/schedule timeout must never block the existing
  // feedback. Do not apply this deadline to writes: a late write may commit.
  const LOOKUP_TIMEOUT_MS=4000;
  function lookupDeadline(run,ms=LOOKUP_TIMEOUT_MS) {
    let timer;
    return Promise.race([Promise.resolve().then(run),new Promise((_,reject)=>{
      timer=setTimeout(()=>{const e=new Error('OBSERVATION_LOOKUP_TIMEOUT');e.code='OBSERVATION_LOOKUP_TIMEOUT';reject(e);},ms);
    })]).finally(()=>clearTimeout(timer));
  }
  async function weeklyContext(student,autoContext) {
    const id=clean(student?.id),date=koreanDate();
    if(!id||student?.__olliTrialSessionId)return {sessionKind:'trial',feedbackDate:date};
    if(clean(autoContext?.studentId)===id&&autoContext?.sourceKind)
      return {sessionKind:clean(autoContext.sourceKind),feedbackDate:date};
    try {
      // The existing timetable loadWeek() also runs bootstrap/apply_due writes.
      // For observation eligibility, use only the existing session-scoped read.
      const g=globalThis,binding=scope();
      const d=new Date(date+'T00:00:00Z'),weekday=d.getUTCDay();
      if(weekday===0)return {sessionKind:'unknown',feedbackDate:date};
      d.setUTCDate(d.getUTCDate()-(weekday-1));
      const raw=await lookupDeadline(()=>g.supabase('POST','rpc/olli_schedule_week',{
        p_session_token:binding.sessionToken,p_academy_id:binding.academyId,
        p_week_start:d.toISOString().slice(0,10)
      }));
      const after=scope();
      if(after.academyId!==binding.academyId||after.sessionToken!==binding.sessionToken)
        return {sessionKind:'unknown',feedbackDate:date};
      const week=Array.isArray(raw)&&raw.length===1?raw[0]:raw;
      if(!isRecord(week)||week.ok!==true||!Array.isArray(week.enrollments)||!Array.isArray(week.one_time_sessions))
        return {sessionKind:'unknown',feedbackDate:date};
      const same=r=>clean(r?.student_id)===id;
      const one=week.one_time_sessions.find(r=>same(r)&&clean(r.session_date)===date&&!/cancel/i.test(clean(r.status)));
      const regular=week.enrollments.some(r=>same(r)&&Number(r.weekday)===weekday&&
        (!clean(r.effective_from||r.start_date)||clean(r.effective_from||r.start_date)<=date)&&
        (!clean(r.effective_to||r.end_date)||clean(r.effective_to||r.end_date)>=date));
      return {sessionKind:one?(clean(one.session_type)==='trial'?'trial':'makeup'):regular?'regular':'unknown',feedbackDate:date};
    }catch(_){}
    // Unknown or ambiguous schedule is not evidence of a regular class.
    return {sessionKind:'unknown',feedbackDate:date};
  }
  function bindObservationRuntimeCleanup(close) {
    const root=globalThis;
    let unregister;
    try{unregister=root.OlliStorageCore?.AcademyContext?.registerRuntimeCleaner?.(close);}catch(_){}
    root.addEventListener?.('olli:account-session-invalidated',close);
    return ()=>{try{unregister?.();}catch(_){}root.removeEventListener?.('olli:account-session-invalidated',close);};
  }
  // Keep keyboard focus inside the topmost observation/history dialog. No
  // existing page handlers or global scroll/observation-memo state are changed.
  const observationDialogStack=[];
  function bindDialogKeyboard(panel,onClose) {
    const doc=panel.ownerDocument;
    if(!doc?.addEventListener)return ()=>{};
    const previous=doc.activeElement;
    panel.tabIndex=-1;
    const entry={panel};observationDialogStack.push(entry);
    const top=()=>observationDialogStack.at(-1)===entry;
    const focusable=()=>Array.from(panel.querySelectorAll('button,input,textarea,select,a[href],[tabindex]'))
      .filter(e=>!e.disabled&&e.tabIndex>=0&&e.getClientRects().length>0);
    const focusFirst=()=>{const nodes=focusable();(nodes[0]||panel).focus();};
    const onKey=e=>{
      if(!top())return;
      if(e.key==='Escape'){
        e.preventDefault();e.stopImmediatePropagation();onClose();return;
      }
      if(e.key!=='Tab')return;
      const nodes=focusable(),first=nodes[0],last=nodes.at(-1),active=doc.activeElement;
      if(!nodes.length){e.preventDefault();panel.focus();return;}
      if(!panel.contains(active)||(e.shiftKey&&active===first)||(!e.shiftKey&&active===last)){
        e.preventDefault();(e.shiftKey?last:first).focus();
      }
    };
    const onFocus=e=>{if(top()&&!panel.contains(e.target))focusFirst();};
    doc.addEventListener('keydown',onKey,true);doc.addEventListener('focusin',onFocus,true);
    return (restoreFocus=true)=>{
      const index=observationDialogStack.indexOf(entry);if(index>=0)observationDialogStack.splice(index,1);
      doc.removeEventListener('keydown',onKey,true);doc.removeEventListener('focusin',onFocus,true);
      if(restoreFocus&&previous?.isConnected)previous.focus();
    };
  }
  function openObservationDialog({studentName,milestone,state,save,mode='complete'}) {
    const doc=globalThis.document;
    if(!doc?.body)fail('OBSERVATION_UI_UNAVAILABLE');
    return new Promise(resolve=>{
      let draft=restore(state),busy=false,closed=false,dirty=false,unbind=()=>{},unbindKeyboard=()=>{};
      const overlay=doc.createElement('div'),panel=doc.createElement('section');
      overlay.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#0008;display:flex;align-items:center;justify-content:center;padding:12px;';
      panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','학생 성향 관찰지');
      panel.style.cssText='background:#fff;color:#222;width:min(640px,100%);max-height:90vh;max-height:90dvh;display:flex;flex-direction:column;border-radius:16px;overflow:hidden;box-shadow:0 12px 50px #0005;';
      const make=(tag,label,style='')=>{const el=doc.createElement(tag);el.textContent=label;el.style.cssText=style;return el;};
      const correcting=mode==='correct';
      const title=make('h2',studentName+' · '+milestone+'개월 성향 관찰지'+(correcting?' 수정':''),'font-size:18px;margin:16px 16px 4px;');
      const progress=make('p','','margin:0 16px 10px;font-size:13px;');
      const area=make('div','','overflow:auto;padding:0 16px;min-height:0;overscroll-behavior:contain;');
      const message=make('p','','margin:8px 16px;font-size:13px;color:#a34a28;');message.setAttribute('role','status');
      const actions=make('div','','display:flex;gap:8px;padding:12px 16px;justify-content:flex-end;flex-wrap:wrap;');
      const button=(label,handler)=>{const b=make('button',label,'border:1px solid #8a9299;border-radius:9px;padding:9px 13px;background:transparent;color:inherit;font:inherit;cursor:pointer;');b.type='button';b.addEventListener('click',handler);return b;};
      const cancel=button('닫기',()=>{if(busy)return;if(dirty&&!globalThis.confirm('아직 서버에 저장하지 않은 변경 내용이 있습니다. 닫으면 이 변경 내용만 저장되지 않습니다. 기존 서버 기록과 피드백 원문은 유지됩니다. 닫으시겠습니까?'))return;finish({cancelled:true});});
      const draftBtn=button('임시 저장',()=>submit('save_draft'));
      const completeBtn=button(correcting?'수정 저장':'저장 후 피드백 생성',()=>submit(correcting?'correct':'complete'));
      completeBtn.style.background='#356f60';completeBtn.style.color='#fff';
      if(correcting)actions.append(cancel,completeBtn);else actions.append(cancel,draftBtn,completeBtn);
      const buttons=[];let lastGroup='';
      for(const q of questions){
        if(q.group!==lastGroup){area.append(make('h3',q.group,'font-size:15px;margin:17px 0 8px;'));lastGroup=q.group;}
        area.append(make('div',q.label+(q.required?' · 필수':' · 선택')+' / '+(q.multiple?'복수':'단일'),'font-size:14px;font-weight:600;margin:9px 0 5px;'));
        const row=make('div','','display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px;');
        for(const o of q.options){const b=button(o.label,()=>{if(busy)return;draft=toggleOption(draft,q.id,o.id);dirty=true;render();});buttons.push({b,q,o});row.append(b);}
        area.append(row);
      }
      area.append(make('label','기타 특이사항 (선택)','display:block;margin:12px 0 4px;'));
      const notes=doc.createElement('textarea');notes.rows=3;notes.value=draft.special_notes;
      notes.style.cssText='box-sizing:border-box;width:100%;padding:8px;border:1px solid #aaa;border-radius:8px;background:transparent;color:inherit;font:inherit;';
      notes.addEventListener('input',()=>{dirty=true;try{draft=setSpecialNotes(draft,notes.value);message.textContent='';}catch(_){message.textContent='기타 특이사항은 2,000자까지 작성할 수 있습니다.';}render();});
      area.append(notes);panel.append(title,progress,area,message,actions);overlay.append(panel);doc.body.append(overlay);
      function render(){
        const p=getProgress(draft);progress.textContent='필수 '+p.requiredAnswered+'/'+p.requiredTotal+' · 미관찰도 응답으로 인정됩니다.';
        for(const {b,q,o} of buttons){const on=(draft.answers[q.id]||[]).includes(o.id);b.setAttribute('aria-pressed',String(on));b.style.background=on?'#d8eee6':'transparent';b.style.color=on?'#204b3e':'inherit';b.disabled=busy;}
        notes.disabled=busy;cancel.disabled=busy;draftBtn.disabled=busy||!validNotes(notes.value);completeBtn.disabled=busy||!p.canComplete||!validNotes(notes.value);
      }
      function finish(result){if(closed)return;closed=true;unbind();overlay.remove();unbindKeyboard(!result.scopeChanged);resolve(result);}
      unbind=bindObservationRuntimeCleanup(()=>finish({cancelled:true,scopeChanged:true}));
      unbindKeyboard=bindDialogKeyboard(panel,()=>cancel.click());
      async function submit(action){
        if(busy)return;busy=true;render();message.textContent='서버에 저장 중입니다.';
        try{const result=await save(action,draft);dirty=false;if(action==='complete'||action==='correct')finish({ref:result});else message.textContent='임시 저장했습니다.';}
        catch(error){message.textContent=error?.code==='REVISION_CONFLICT'?'다른 기기에서 먼저 수정했습니다. 현재 입력 내용과 서버 원본은 유지됩니다. 닫은 뒤 최신 기록을 다시 불러와 주세요.':'관찰지 저장을 확인하지 못했습니다. 내용은 그대로 유지됩니다. 다시 저장해 주세요. ('+clean(error?.code||error?.message)+')';}
        finally{busy=false;if(!closed)render();}
      }
      render();cancel.focus();
    });
  }
  async function beforeFeedback(context,deps={}) {
    const getScope=deps.scope||scope,rpc=deps.rpc||scopedRpc,dialog=deps.dialog||openObservationDialog,
      uuid=deps.uuid||newRequestId,warn=deps.notice||notice;
    let prepared,binding,decision,raw,key;
    try {
      prepared=prepareEligibility(context);
      if(!prepared.shouldCheck||!clean(context.studentId))return {proceed:true};
      binding={...getScope(),studentId:clean(context.studentId)};
      key=binding.academyId+':'+binding.studentId;
      if(activeChecks.has(key))return {proceed:false};
      activeChecks.add(key);
      try {raw=await lookupDeadline(()=>rpc(binding,'eligibility',prepared.params),deps.lookupTimeoutMs??LOOKUP_TIMEOUT_MS);decision=resolveEligibility(context,raw);}
      catch(error){activeChecks.delete(key);throw error;}
    }catch(error){
      let changed=error?.code==='OBSERVATION_SCOPE_CHANGED';
      if(binding){try{const now=getScope();changed=changed||now.academyId!==binding.academyId||now.sessionToken!==binding.sessionToken;}catch(_){}}
      if(changed){warn('학원 또는 계정이 변경되었습니다. 현재 학생을 다시 선택해 주세요.');return {proceed:false,error:'OBSERVATION_SCOPE_CHANGED'};}
      warn('성향 관찰 대상 확인이 어려워 일반 피드백을 진행합니다.');
      return {proceed:true,warning:clean(error?.code||error?.message)};
    }
    try {
      if(!decision.shouldOpen){
        if(decision.reviewRequired)warn('휴원 이력 확인이 필요합니다. 일반 피드백은 진행합니다.');
        if(decision.code==='ALREADY_COMPLETED'){
          const sameContext=(raw.feedback_reference_date??null)===(context.feedbackDate??null)&&
            (raw.feedback_target_month??null)===(context.targetMonth??null);
          const ref=makeRef(binding,decision.milestoneMonths,decision.currentRevision);
          if(decision.feedbackId||raw.recoverable_feedback_id){
            if(!decision.feedbackId)await linkSavedFeedback(ref,{id:raw.recoverable_feedback_id},binding.studentId,deps);
            if(sameContext){
              warn('이미 서버에 저장된 피드백이 있습니다. 새로 생성하지 않았습니다.');
              return {proceed:false,reused:true};
            }
            return {proceed:true};
          }
          // No saved feedback for this completed milestone: reuse it, never
          // ask the teacher to fill the observation again.
          return {proceed:true,ref};
        }
        return {proceed:true};
      }
      // From this point, a confirmed due observation must be server-saved.
      let state=createDraft(),revision=decision.params.p_expected_revision;
      if(revision>0){
        const result=await rpc(binding,'list',{p_milestone_months:decision.params.p_milestone_months});
        const row=result?.rows?.find(r=>r.milestone_months===decision.params.p_milestone_months);
        if(result.ok!==true||!row||row.status!=='draft'||row.revision!==revision)fail('OBSERVATION_DRAFT_CHANGED');
        state=restore(row);
      }
      let attempt=null;
      const result=await dialog({studentName:context.studentName||'학생',milestone:decision.params.p_milestone_months,state,
        save:async(action,next)=>{
          const payload={...decision.params,...toRpcPayload(next,action),p_expected_revision:revision};
          const fingerprint=JSON.stringify([action,payload]);
          if(!attempt||attempt.fingerprint!==fingerprint)attempt={fingerprint,id:uuid()};
          const saved=await rpc(binding,action,{...payload,p_request_id:attempt.id});
          const row=saved?.row;
          if(saved.ok!==true||saved.refresh_required===true||!row||row.academy_id!==binding.academyId||
             row.student_id!==binding.studentId||row.milestone_months!==payload.p_milestone_months||
             row.revision!==revision+1||row.status!==(action==='complete'?'completed':'draft')||
             row.due_date!==payload.p_due_date||serialize(restore(row))!==serialize(next))fail(saved?.code||'OBSERVATION_SAVE_UNVERIFIED');
          revision=row.revision;attempt=null;
          return makeRef(binding,row.milestone_months,revision);
        }});
      return result?.ref?{proceed:true,ref:result.ref}:{proceed:false};
    }catch(error){
      warn('성향 관찰지 저장을 완료하지 못했습니다. 작성한 피드백은 유지됩니다.');
      return {proceed:false,error:clean(error?.code||error?.message)};
    }finally{activeChecks.delete(key);}
  }
  async function linkSavedFeedback(ref,row,studentId,deps={}) {
    if(!ref)return true;
    const warn=deps.notice||notice,getScope=deps.scope||scope,rpc=deps.rpc||scopedRpc,uuid=deps.uuid||newRequestId;
    try{
      if(!validRef(ref)||clean(studentId)!==ref.studentId||row?.__pending_sync||!/^[1-9][0-9]*$/.test(clean(row?.id)))fail('FEEDBACK_LINK_UNVERIFIED');
      const binding={...getScope(),studentId:ref.studentId};
      if(binding.academyId!==ref.academyId||row.academy_id&&clean(row.academy_id)!==ref.academyId||row.student_id&&clean(row.student_id)!==ref.studentId)fail('OBSERVATION_SCOPE_CHANGED');
      for(let attempt=0;attempt<2;attempt++){
        const latest=await rpc(binding,'list',{p_milestone_months:ref.milestoneMonths});
        const record=latest?.rows?.find(r=>r.milestone_months===ref.milestoneMonths);
        if(latest.ok!==true||!record||record.status!=='completed'||!Number.isInteger(record.revision))fail('OBSERVATION_LINK_UNVERIFIED');
        if(record.feedback_id!=null){if(clean(record.feedback_id)===clean(row.id))return true;fail('FEEDBACK_ALREADY_LINKED');}
        const result=await rpc(binding,'link_feedback',{p_milestone_months:ref.milestoneMonths,p_expected_revision:record.revision,p_request_id:uuid(),p_feedback_id:row.id});
        if(result.ok===true&&clean(result.row?.feedback_id)===clean(row.id))return true;
        if(result.code==='REVISION_CONFLICT'&&attempt===0)continue;
        fail(result.code||'FEEDBACK_LINK_UNVERIFIED');
      }
      fail('FEEDBACK_LINK_UNVERIFIED');
    }catch(error){warn('피드백은 저장됐지만 성향 관찰지 연결 확인이 필요합니다. 기존 기록은 보존됩니다.');return false;}
  }
  // STEP 6: build a read-only comparison from the server response.
  // Never repair, normalize away, or write a malformed observation.
  function buildHistoryModel(response,binding) {
    if(!isRecord(response)||response.ok!==true||!Array.isArray(response.rows)||
       !isRecord(response.observation_queue)||!Array.isArray(response.observation_queue.pending)||
       typeof response.observation_queue.review_required!=='boolean'||
       typeof response.can_correct!=='boolean'||!Array.isArray(response.linked_feedbacks))fail(response?.code||'HISTORY_RESPONSE_INVALID');
    const pending=readPending(response.observation_queue);
    const queue=new Map(pending.map(p=>[p.milestoneMonths,p]));
    const rows=new Map(),linked=new Map();
    for(const row of response.rows){
      if(!isRecord(row)||!MILESTONES.includes(row.milestone_months)||rows.has(row.milestone_months))fail('HISTORY_RESPONSE_INVALID');
      const redacted=row.status==='draft'&&row.draft_owned_by_other===true;
      if(!redacted&&(row.academy_id!==binding.academyId||row.student_id!==binding.studentId))fail('OBSERVATION_SCOPE_CHANGED');
      rows.set(row.milestone_months,row);
    }
    for(const row of response.linked_feedbacks){
      if(!isRecord(row)||row.academy_id!==binding.academyId||row.student_id!==binding.studentId||
         !/^[1-9][0-9]*$/.test(clean(row.id))||linked.has(clean(row.id))||typeof row.content!=='string'||
         !['class','growth'].includes(row.feedback_type))fail('HISTORY_FEEDBACK_INVALID');
      linked.set(clean(row.id),row);
    }
    const periods=MILESTONES.map(milestone=>{
      const raw=rows.get(milestone),wait=queue.get(milestone);
      const base={milestone,raw:raw||null,pending:wait||null,canCorrect:false,state:null,feedback:null,feedbackId:null,feedbackMismatch:false,error:null};
      if(!raw)return {...base,status:wait?'carryover_pending':response.observation_queue.review_required?'review_required':'missing'};
      if(!Number.isInteger(raw.revision)||raw.revision<1||!['draft','completed'].includes(raw.status))
        return {...base,status:'restore_error',error:'OBSERVATION_METADATA_INVALID'};
      if(raw.draft_owned_by_other===true){
        if(raw.status!=='draft')return {...base,status:'restore_error',error:'OBSERVATION_METADATA_INVALID'};
        return {...base,status:wait?'carryover_pending':'draft_other',redacted:true};
      }
      try{
        assertState(raw,raw.status==='completed');
        if(!validDate(raw.due_date))fail('OBSERVATION_METADATA_INVALID');
        const state=restore(raw),feedbackId=raw.feedback_id==null?null:clean(raw.feedback_id);
        const feedback=feedbackId?linked.get(feedbackId)||null:null;
        const mismatch=!!feedback&&(raw.division_at_observation==='elementary'
          ? feedback.feedback_type!=='growth'||feedback.target_month!==raw.feedback_target_month
          : feedback.feedback_type!=='class');
        return {...base,state,status:raw.status==='completed'?'completed':wait?'carryover_pending':'draft',
          canCorrect:raw.status==='completed'&&response.can_correct,feedbackId,feedback,feedbackMismatch:mismatch};
      }catch(error){return {...base,status:'restore_error',error:clean(error?.code||error?.message)};}
    });
    return {periods,reviewRequired:response.observation_queue.review_required,reviewCode:response.observation_queue.review_code||null};
  }
  function historyDate(value) {
    if(!value)return '미확인';
    if(validDate(value))return value;
    const d=new Date(value);
    if(Number.isNaN(d.getTime()))return '미확인';
    return new Date(d.getTime()+9*60*60*1000).toISOString().slice(0,10);
  }
  const HISTORY_LABELS=Object.freeze({
    completed:'작성 완료',draft:'임시 저장',draft_other:'다른 선생님 작성 중',
    carryover_pending:'이월 대기',review_required:'확인 필요',missing:'기록 없음',restore_error:'복원 오류'
  });
  function historyAnswer(period,question) {
    if(period.status==='restore_error')return '복원 오류';
    if(period.redacted)return '작성자만 조회 가능';
    if(!period.state)return '—';
    const selected=period.state.answers[question.id];
    if(!selected)return '미작성';
    return question.options.filter(o=>selected.includes(o.id)).map(o=>o.label).join(' · ');
  }
  function assertHistoryScope(binding,getScope) {
    const now=getScope();
    if(now.academyId!==binding.academyId||now.sessionToken!==binding.sessionToken)fail('OBSERVATION_SCOPE_CHANGED');
  }
  // Correction is an append-only RPC operation. It does not invoke AI, write a
  // feedback, change the due date, or override somebody else's latest revision.
  function createHistoryCorrection(binding,period,deps={}) {
    const rpc=deps.rpc||scopedRpc,uuid=deps.uuid||newRequestId,getScope=deps.scope||scope;
    if(!period?.canCorrect||period.status!=='completed'||!period.state||
       period.raw?.academy_id!==binding.academyId||period.raw?.student_id!==binding.studentId)fail('CORRECTION_NOT_ALLOWED');
    const old=period.raw;let attempt=null,finished=false,busy=false;
    return async function saveCorrection(action,next){
      if(action!=='correct'||finished||busy)fail('CORRECTION_NOT_ALLOWED');
      assertHistoryScope(binding,getScope);
      const payload={p_milestone_months:period.milestone,p_expected_revision:old.revision,...toRpcPayload(next,'correct')};
      const fingerprint=JSON.stringify(payload);
      if(!attempt||attempt.fingerprint!==fingerprint)attempt={fingerprint,id:uuid()};
      busy=true;
      try{
        const result=await rpc(binding,'correct',{...payload,p_request_id:attempt.id});
        assertHistoryScope(binding,getScope);
        const row=result?.row;
        if(result?.ok!==true||result.refresh_required===true)fail(result?.refresh_required?'REVISION_CONFLICT':result?.code||'CORRECTION_UNVERIFIED');
        if(!row||row.academy_id!==binding.academyId||row.student_id!==binding.studentId||
          row.milestone_months!==period.milestone||row.revision!==old.revision+1||row.status!=='completed'||
          row.revision_reason!=='correct'||serialize(row)!==serialize(next))fail('CORRECTION_UNVERIFIED');
        for(const field of ['enrolled_at_snapshot','due_date','division_at_observation','feedback_target_month','feedback_reference_date','observer_member_id','observer_name','observed_at','feedback_id'])
          if((row[field]??null)!==(old[field]??null))fail('CORRECTION_UNVERIFIED',field);
        finished=true;return row;
      }finally{busy=false;}
    };
  }
  let historyOpen=null;
  async function openHistory(student,options={}) {
    const getScope=options.scope||scope,rpc=options.rpc||scopedRpc,doc=options.document||globalThis.document,
      dialog=options.dialog||openObservationDialog,warn=options.notice||notice;
    const studentId=clean(student?.id);
    if(!studentId||!doc?.body){warn('학생 성장 이력을 열 수 없습니다.');return null;}
    let binding;
    try{binding={...getScope(),studentId};}catch(_){warn('학원 및 로그인 상태를 확인해 주세요.');return null;}
    if(historyOpen){warn('이미 학생 성장 이력이 열려 있습니다.');return null;}
    const overlay=doc.createElement('div'),panel=doc.createElement('section');
    const el=(tag,label='',style='')=>{const node=doc.createElement(tag);node.textContent=label;node.style.cssText=style;return node;};
    const button=(label,handler)=>{const b=el('button',label,'border:1px solid #c4cbca;border-radius:8px;padding:8px 12px;background:#fff;color:#23483e;cursor:pointer;font:inherit;');b.type='button';b.addEventListener('click',handler);return b;};
    overlay.style.cssText='position:fixed;inset:0;z-index:2147482990;background:#0008;display:flex;align-items:center;justify-content:center;padding:10px;box-sizing:border-box;';
    panel.style.cssText='width:min(1100px,100%);max-height:92vh;max-height:92dvh;background:#fff;color:#222;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 12px 50px #0005;';
    panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','학생 성장 이력');
    const head=el('div','','display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid #eee;');
    const title=el('h2',clean(student.name||'학생')+' · 학생 성장 이력','font-size:18px;margin:0;flex:1;min-width:160px;');
    const status=el('p','','margin:8px 16px;font-size:13px;color:#76551d;');status.setAttribute('role','status');
    const body=el('div','','overflow:auto;padding:8px 16px 20px;overscroll-behavior:contain;min-height:0;');
    let closed=false,loading=false,editing=false,model=null,selected=null,feedbackRows=[],feedbackError=false,serial=0,unbind=()=>{},unbindKeyboard=()=>{};
    const current=()=>{if(closed)return false;try{assertHistoryScope(binding,getScope);return true;}catch(_){close(true);return false;}};
    const close=(force=false)=>{if(closed||editing&&!force)return;closed=true;serial++;unbind();overlay.remove();unbindKeyboard(!force);historyOpen=null;model=null;feedbackRows=[];};
    const reloadBtn=button('새로고침',()=>void load());
    const closeBtn=button('닫기',()=>close());
    head.append(title,reloadBtn,closeBtn);panel.append(head,status,body);overlay.append(panel);doc.body.append(overlay);historyOpen=overlay;
    unbind=bindObservationRuntimeCleanup(()=>close(true));
    unbindKeyboard=bindDialogKeyboard(panel,()=>closeBtn.click());
    const setStatus=text=>{status.textContent=text;};
    function draw(){
      if(!current()||!model)return;
      body.replaceChildren();
      if(model.reviewRequired)body.append(el('p','휴원 이력 확인 필요 · 관찰 시점을 확정할 수 없는 상태입니다. 기존에 작성한 기록은 그대로 확인할 수 있습니다.','background:#fff6e7;padding:10px;border-radius:8px;font-size:13px;'));
      const cards=el('div','','display:flex;gap:6px;overflow-x:auto;padding:4px 0 10px;');
      for(const p of model.periods){
        const b=button(p.milestone+'개월 · '+HISTORY_LABELS[p.status],()=>{selected=p.milestone;draw();});
        b.style.flex='0 0 auto';b.setAttribute('aria-pressed',String(selected===p.milestone));
        if(selected===p.milestone){b.style.background='#e2f1ec';b.style.fontWeight='700';}
        cards.append(b);
      }
      body.append(cards,el('p','회차별 선택 항목 비교 · 미관찰과 미작성은 별도로 표시됩니다. 좌우로 이동하여 비교하세요.','font-size:13px;margin:3px 0 8px;color:#555;'));
      const scroll=el('div','','overflow-x:auto;border:1px solid #d9e0df;border-radius:8px;');
      const table=el('table','','border-collapse:separate;border-spacing:0;width:100%;min-width:900px;font-size:13px;table-layout:fixed;');
      const cell=(tag,text,sticky=false)=>el(tag,text,'text-align:left;vertical-align:top;overflow-wrap:anywhere;padding:8px;border-bottom:1px solid #e4e8e7;border-right:1px solid #e4e8e7;'+(sticky?'position:sticky;left:0;background:#f7f9f8;width:155px;z-index:1;':''));
      const thead=el('thead'),tr=el('tr');tr.append(cell('th','관찰 항목',true));
      for(const p of model.periods){const th=cell('th',p.milestone+'개월\n'+HISTORY_LABELS[p.status]);th.style.whiteSpace='pre-line';tr.append(th);}
      thead.append(tr);table.append(thead);
      const tbody=el('tbody');let group='';
      for(const q of questions){
        if(q.group!==group){group=q.group;const row=el('tr'),th=cell('th',group,true);th.colSpan=6;th.style.background='#eaf0ee';row.append(th);tbody.append(row);}
        const row=el('tr');row.append(cell('th',q.label,true));
        for(const p of model.periods)row.append(cell('td',historyAnswer(p,q)));
        tbody.append(row);
      }
      const noteRow=el('tr');noteRow.append(cell('th','기타 특이사항',true));
      for(const p of model.periods)noteRow.append(cell('td',p.status==='restore_error'?'복원 오류':p.state?(p.state.special_notes||'없음'):'—'));
      tbody.append(noteRow);table.append(tbody);scroll.append(table);body.append(scroll);
      const p=model.periods.find(x=>x.milestone===selected);
      if(p){
        body.append(el('h3',p.milestone+'개월 기록 · '+HISTORY_LABELS[p.status],'font-size:16px;margin:18px 0 8px;'));
        if(p.status==='restore_error')body.append(el('p','저장된 관찰지를 복원하지 못했습니다. 원본은 변경되지 않았습니다. ('+p.error+')','color:#ad4228;'));
        else{
          if(p.raw&&!p.redacted){
            const r=p.raw;
            body.append(el('p','관찰 예정일: '+clean(r.due_date||'미확인')+' · 실제 관찰: '+(r.observed_at?historyDate(r.observed_at):'미완료')+
              ' · 최초 작성자: '+clean(r.observer_name||'미확인')+' · 최근 기록: '+clean(r.recorded_by_name||'미확인')+
              ' / '+historyDate(r.recorded_at)+' · 리비전 '+r.revision,'font-size:13px;color:#555;overflow-wrap:anywhere;'));
          }
          if(p.pending)body.append(el('p','이월 대기 · 예정일 '+p.pending.dueDate+' / 대상 기간 종료 '+p.pending.windowEnd+(p.pending.hasDraft?' · 임시저장 보존':''),'font-size:13px;color:#76551d;'));
          if(p.redacted)body.append(el('p','다른 선생님이 작성 중인 임시 관찰지입니다. 권한에 따라 답변은 표시하지 않습니다.','font-size:13px;'));
          if(p.canCorrect)body.append(button('완료 관찰지 수정',()=>void edit(p)));
          body.append(el('h4','연결된 기존 피드백','font-size:14px;margin:15px 0 7px;'));
          if(p.feedback){
            if(p.feedbackMismatch)body.append(el('p','연결된 피드백의 유형 또는 대상 월이 현재 관찰 기록과 다릅니다. 기존 연결은 변경하지 않습니다.','color:#ad4228;font-size:13px;'));
            body.append(el('p','피드백 ID '+p.feedbackId+' · '+clean(p.feedback.target_month||p.feedback.date||p.feedback.created_at||''),'font-size:12px;color:#555;'));
            body.append(el('div',p.feedback.content,'white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f7f6;padding:12px;border-radius:8px;font-size:14px;'));
          }else body.append(el('p',p.feedbackId?'연결된 피드백을 조회할 수 없습니다. 기존 연결은 유지됩니다.':p.status==='completed'?'아직 연결된 피드백이 없습니다.':'연결된 피드백 없음','font-size:13px;color:#666;'));
        }
      }
      if(options.loadFeedback){
        body.append(el('h3','기존 수업·성장 피드백','font-size:16px;margin:20px 0 8px;'));
        body.append(el('p','최근 기록 최대 20건 · 회차 연결과 별도로 조회합니다.','font-size:12px;color:#666;'));
        if(feedbackError)body.append(el('p','기존 피드백 일부 또는 전체 조회에 실패했습니다. 보관함의 원본 기록은 그대로 유지됩니다.','color:#ad4228;font-size:13px;'));
        if(!feedbackRows.length&&!feedbackError)body.append(el('p','조회된 최근 피드백이 없습니다.','font-size:13px;color:#666;'));
        for(const row of feedbackRows){
          const details=el('details','','border:1px solid #dce1df;border-radius:8px;margin:6px 0;padding:9px;');
          details.append(el('summary',(row.feedback_type==='growth'?'성장 피드백':'수업 피드백')+' · '+clean(row.target_month||row.date||row.created_at||'날짜 미확인'),'cursor:pointer;font-size:13px;'),
            el('div',row.content,'white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;margin-top:10px;'));
          body.append(details);
        }
      }
    }
    async function load(){
      if(loading||editing||!current())return false;
      loading=true;reloadBtn.disabled=true;const token=++serial;
      setStatus('서버에서 성장 이력을 불러오는 중입니다.');
      try{
        const [result,archive]=await Promise.allSettled([
          lookupDeadline(()=>rpc(binding,'list',{}),options.lookupTimeoutMs??LOOKUP_TIMEOUT_MS),
          options.loadFeedback?lookupDeadline(()=>options.loadFeedback(student),options.lookupTimeoutMs??LOOKUP_TIMEOUT_MS):Promise.resolve([])
        ]);
        if(token!==serial||!current())return false;
        if(result.status!=='fulfilled')throw result.reason;
        const next=buildHistoryModel(result.value,binding);
        // Recent archive is a separate protected read. Never guess links by date/name.
        feedbackError=archive.status!=='fulfilled';
        feedbackRows=[];
        if(!feedbackError&&options.loadFeedback){
          const rows=archive.value;
          if(!Array.isArray(rows))feedbackError=true;
          else{
            const safe=rows.filter(r=>isRecord(r)&&r.academy_id===binding.academyId&&r.student_id===binding.studentId&&!r.is_deleted&&
              ['class','growth'].includes(r.feedback_type)&&typeof r.content==='string'&&!!r.content.trim());
            // A foreign or malformed row is an error, not an empty response.
            if(safe.length!==rows.filter(r=>!r?.is_deleted).length)feedbackError=true;
            feedbackRows=safe.slice().sort((a,b)=>clean(b.created_at||b.date).localeCompare(clean(a.created_at||a.date))).slice(0,20);
          }
        }
        model=next;
        if(selected===null)selected=model.periods.filter(p=>p.status==='completed').at(-1)?.milestone||model.periods.find(p=>p.pending)?.milestone||MILESTONES[0];
        draw();setStatus('서버 조회 완료 · 수정은 완료된 관찰지에만 가능합니다.');return true;
      }catch(error){
        if(current()){
          // Keep any previous comparison on screen but disable its correction
          // buttons until the server can be rechecked.
          if(model){model={...model,periods:model.periods.map(p=>({...p,canCorrect:false}))};draw();}
          else body.replaceChildren(el('p','성장 이력을 불러오지 못했습니다. 원본 기록은 변경되지 않았습니다.','font-size:14px;'));
          setStatus('조회 오류 · '+clean(error?.code||error?.message));
        }
        return false;
      }finally{loading=false;if(!closed)reloadBtn.disabled=editing;}
    }
    async function edit(period){
      if(loading||editing||!current()||!period.canCorrect)return;
      editing=true;reloadBtn.disabled=true;closeBtn.disabled=true;
      let saved=null;
      try{
        const save=createHistoryCorrection(binding,period,{rpc,scope:getScope,uuid:options.uuid});
        const result=await dialog({studentName:clean(student.name||'학생'),milestone:period.milestone,state:period.state,mode:'correct',save});
        saved=result?.ref||null;
        if(saved&&current()){
          // The server-confirmed revision is shown before any optional refresh.
          model={...model,periods:model.periods.map(p=>p.milestone===period.milestone?{...p,raw:saved,state:restore(saved),canCorrect:false}:p)};
          draw();setStatus('수정 저장 완료 · 이전 리비전은 서버에 보존됩니다.');
        }
      }catch(error){if(current())setStatus('수정 확인 필요 · '+clean(error?.code||error?.message));}
      finally{editing=false;if(!closed){reloadBtn.disabled=false;closeBtn.disabled=false;}}
      // Even cancel may follow a revision conflict, so re-read the original.
      if(current())await load();
    }
    closeBtn.focus();await load();
    return {close:()=>close(),reload:load};
  }
  // STEP 3 state functions remain pure; UI and RPC are explicitly invoked.
  // STEP 5 supplies request identity, revision and server I/O; STEP 4 owns eligibility.
  return Object.freeze({VERSION,NOT_OBSERVED,MAX_NOTES_LENGTH,groups:Object.freeze(groups),questions,
    createDraft,restore,validateAnswers,validateState,toggleOption,clearAnswer,setSpecialNotes,getProgress,getAnswerStatus,toRpcPayload,serialize,deserialize,MILESTONES,prepareEligibility,resolveEligibility,beforeFeedback,weeklyContext,linkSavedFeedback,ensureFeedbackScope,buildHistoryModel,historyAnswer,createHistoryCorrection,openHistory});
});
