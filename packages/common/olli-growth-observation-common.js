/* Olli student growth observation V1 — shared PC/mobile source.
 * Contract: supabase/migrations/20261213013346_student_growth_observations.sql
 * STEP 3 only: no UI mounting, persistence, or AI calls. */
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
  // No DOM, network, cache, account/academy context, dates or side effects.
  // STEP 5 supplies request identity, revision and server I/O; STEP 4 owns eligibility.
  return Object.freeze({VERSION,NOT_OBSERVED,MAX_NOTES_LENGTH,groups:Object.freeze(groups),questions,
    createDraft,restore,validateAnswers,validateState,toggleOption,clearAnswer,setSpecialNotes,getProgress,getAnswerStatus,toRpcPayload,serialize,deserialize,MILESTONES,prepareEligibility,resolveEligibility});
});
