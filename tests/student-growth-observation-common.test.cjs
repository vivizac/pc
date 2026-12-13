'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const ROOT=path.resolve(__dirname,'..');
const NAME='olli-growth-observation-common.js';
const COMMON=path.join(ROOT,'packages','common');
const source=fs.readFileSync(path.join(COMMON,NAME),'utf8');
const sql=fs.readFileSync(path.join(ROOT,'supabase/migrations/20261213035111_student_growth_observations.sql'),'utf8');
function extractContract(sql){
  const ids=t=>Array.from(t.matchAll(/'([a-z][a-z0-9_]*)'/g),m=>m[1]);
  const required=ids(sql.match(/v_required constant text\[\] := array\[([^\]]+)\]/)[1]);
  const single=ids(sql.match(/v_single constant text\[\] := array\[([^\]]+)\]/)[1]);
  const options=Object.fromEntries(Array.from(sql.matchAll(/when '([a-z_]+)' then array\[([^\]]+)\]/g),m=>[m[1],ids(m[2])]));
  return {required,single,options};
}
function runTests(api,contract) {
  const results=[];
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const check=(name,fn)=>{try{if(fn()!==true)throw Error("assertion returned false");results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e)});}};
  const throws=(fn,code)=>{try{fn();return false;}catch(e){return e.code===code;}};
  const required=api.questions.filter(q=>q.required), single=api.questions.filter(q=>!q.multiple);
  const blank=api.createDraft();
  const full=required.reduce((s,q)=>api.toggleOption(s,q.id,q.options[0].id),blank);
  check("V1 version/counts/groups",()=>api.VERSION===1&&api.questions.length===15&&required.length===13&&single.length===5&&api.groups.length===5&&api.questions.reduce((n,q)=>n+q.options.length-1,0)===59);
  check("SQL question and option parity",()=>eq(api.questions.map(q=>q.id),Object.keys(contract.options))&&eq(required.map(q=>q.id),contract.required)&&eq(single.map(q=>q.id),contract.single)&&api.questions.every(q=>eq(q.options.map(o=>o.id),[...contract.options[q.id],"not_observed"])));
  check("immutable catalog",()=>Object.isFrozen(api)&&Object.isFrozen(api.questions)&&api.questions.every(q=>Object.isFrozen(q)&&Object.isFrozen(q.options)&&q.options.every(Object.isFrozen)));
  check("new draft has no automatic answers",()=>eq(blank.answers,{})&&!api.getProgress(blank).canComplete);
  check("required complete optional absent",()=>api.getProgress(full).canComplete&&api.validateState(full,true).ok&&Object.keys(full.answers).length===13);
  check("completion rejected with missing required",()=>throws(()=>api.toRpcPayload(blank,'complete'),'REQUIRED_UNANSWERED'));
  check("correction rejected with missing required",()=>throws(()=>api.toRpcPayload(blank,'correct'),'REQUIRED_UNANSWERED'));
  check("draft accepted with missing required",()=>eq(api.toRpcPayload(blank,'save_draft'),{p_questionnaire_version:1,p_answers:{},p_special_notes:''}));
  check("unanswered optional vs not observed",()=>api.getAnswerStatus(full,'teacher_communication')==='unanswered'&&api.getAnswerStatus(api.toggleOption(full,'teacher_communication','not_observed'),'teacher_communication')==='not_observed');
  check("not observed completes a required item",()=>api.getProgress(api.toggleOption(api.clearAnswer(full,'art_interest'),'art_interest','not_observed')).canComplete);
  check("deselect last option removes key",()=>!Object.hasOwn(api.toggleOption(full,'art_interest','form').answers,'art_interest'));
  check("clear optional removes key",()=>!Object.hasOwn(api.clearAnswer(api.toggleOption(full,'teacher_communication','respond'),'teacher_communication').answers,'teacher_communication'));
  check("no mutation of previous state",()=>eq(blank.answers,{})&&eq(full.answers.art_interest,['form']));
  check("canonical ordering and reuse",()=>eq(api.toggleOption(api.toggleOption(blank,'art_interest','story'),'art_interest','form').answers.art_interest,['form','story']));
  check("notes optional",()=>api.toRpcPayload(full,'complete').p_special_notes==='');
  check("notes preserved exactly",()=>api.deserialize(api.serialize(api.setSpecialNotes(full,'  아이 관찰\n🎨 '))).special_notes==='  아이 관찰\n🎨 ');
  check("notes unicode length",()=>api.setSpecialNotes(blank,'🎨'.repeat(2000)).special_notes.length===4000&&throws(()=>api.setSpecialNotes(blank,'🎨'.repeat(2001)),'SPECIAL_NOTES_INVALID'));
  check("invalid notes blocked",()=>[null,1,'\u0000','\ud800','\udc00'].every(v=>throws(()=>api.setSpecialNotes(blank,v),'SPECIAL_NOTES_INVALID')));
  check("wrong version rejected",()=>throws(()=>api.restore({...full,questionnaire_version:2}),'QUESTIONNAIRE_VERSION_INVALID'));
  check("corrupt JSON rejected",()=>throws(()=>api.deserialize('{oops'),'STATE_JSON_INVALID'));
  check("unknown question and option rejected",()=>throws(()=>api.toggleOption(blank,'other','form'),'QUESTION_UNKNOWN')&&throws(()=>api.toggleOption(blank,'art_interest','realistic'),'OPTION_INVALID'));
  check("no unexpected action",()=>throws(()=>api.toRpcPayload(full,'link_feedback'),'ACTION_NOT_ALLOWED'));
  check("save/read round trip matches RPC payload",()=>{const p=api.toRpcPayload(api.setSpecialNotes(full,'관찰 기록'),'complete');const row=JSON.parse(JSON.stringify({id:'fixture',revision:2,questionnaire_version:p.p_questionnaire_version,answers:p.p_answers,special_notes:p.p_special_notes}));return eq(api.toRpcPayload(api.restore(row),'complete'),p);});
  check("copy isolation",()=>{const p=api.toRpcPayload(full,'complete');p.p_answers.art_interest.push('story');return eq(full.answers.art_interest,['form']);});
  for(const q of api.questions){
    for(const o of q.options) check(q.id+" accepts "+o.id,()=>{const s=api.toggleOption(blank,q.id,o.id);return api.validateState(s).ok&&eq(s.answers[q.id],[o.id]);});
    check(q.id+" exclusive not_observed both directions",()=>{const id=q.options[0].id;const a=api.toggleOption(api.toggleOption(blank,q.id,id),q.id,'not_observed');return eq(a.answers[q.id],['not_observed'])&&eq(api.toggleOption(a,q.id,id).answers[q.id],[id]);});
    check(q.id+" selection mode",()=>{const a=q.options[0].id,b=q.options[1].id;const s=api.toggleOption(api.toggleOption(blank,q.id,a),q.id,b);return eq(s.answers[q.id],q.multiple?[a,b]:[b]);});
    for(const v of [[],null,['not_observed',q.options[0].id],[q.options[0].id,q.options[0].id],['invalid_option'],[1]]) check(q.id+" rejects "+JSON.stringify(v),()=>!api.validateAnswers({[q.id]:v}).ok);
  }
  // Direct round-trip of every question, including optional omission and
  // explicitly unobserved, plus malformed input at each public boundary.
  const roundTrip=s=>api.deserialize(api.serialize(s));
  for(const q of api.questions) {
    check(q.id+" unanswered/observed/not_observed round trip",()=>{
      const omitted=api.clearAnswer(full,q.id);
      const none=roundTrip(omitted);
      const observed=roundTrip(api.toggleOption(none,q.id,q.options[0].id));
      const unobserved=roundTrip(api.toggleOption(observed,q.id,'not_observed'));
      return api.getAnswerStatus(none,q.id)==='unanswered'
        && !Object.hasOwn(api.toRpcPayload(none,'save_draft').p_answers,q.id)
        && eq(api.toRpcPayload(observed,'save_draft').p_answers[q.id],[q.options[0].id])
        && api.getAnswerStatus(unobserved,q.id)==='not_observed'
        && eq(api.toRpcPayload(unobserved,'save_draft').p_answers[q.id],['not_observed'])
        && api.getAnswerStatus(roundTrip(api.clearAnswer(unobserved,q.id)),q.id)==='unanswered'
        && api.getProgress(none).canComplete===!q.required
        && api.getProgress(unobserved).canComplete;
    });
    for(const v of [[],null,['not_observed',q.options[0].id],['invalid_option']]) {
      check(q.id+" invalid round trip blocked "+JSON.stringify(v),()=>{
        const bad={...blank,answers:{[q.id]:v}};
        return !api.validateState(bad).ok
          && throws(()=>api.serialize(bad),api.validateState(bad).errors[0].code)
          && throws(()=>api.deserialize(JSON.stringify(bad)),api.validateState(bad).errors[0].code)
          && throws(()=>api.toRpcPayload(bad,'save_draft'),api.validateState(bad).errors[0].code);
      });
    }
  }
  check("hidden/symbol/accessor answer properties rejected",()=>{
    let reads=0;
    const hidden=Object.defineProperty({},'art_interest',{value:['invalid_option'],enumerable:false});
    const symbol={[Symbol('hidden')]:['form']};
    const accessor=Object.defineProperty({},'art_interest',{enumerable:true,get(){reads++;return ['form'];}});
    return [hidden,symbol,accessor].every(answers=>{
      const bad={...blank,answers};
      return !api.validateState(bad).ok&&throws(()=>api.serialize(bad),'ANSWER_PROPERTY_INVALID');
    })&&reads===0;
  });
  check("sparse/custom/accessor selection arrays rejected",()=>{
    let reads=0;
    const sparse=new Array(1);
    const custom=['form'];custom.extra='hidden';
    const accessor=['form'];Object.defineProperty(accessor,0,{enumerable:true,get(){reads++;return 'form';}});
    const symbol=['form'];symbol[Symbol('hidden')]=true;
    return [sparse,custom,accessor,symbol].every(v=>!api.validateAnswers({art_interest:v}).ok)&&reads===0;
  });
  check("hidden/inherited/accessor state fields rejected",()=>{
    let reads=0;
    const hidden={...blank};Object.defineProperty(hidden,'answers',{enumerable:false});
    const accessor={...blank};Object.defineProperty(accessor,'answers',{enumerable:true,get(){reads++;return {};}});
    const missing={questionnaire_version:1,special_notes:''};
    return [hidden,accessor,missing].every(s=>!api.validateState(s).ok&&throws(()=>api.serialize(s),'STATE_PROPERTY_INVALID'))&&reads===0;
  });
  check("unknown question, null, arrays rejected",()=>!api.validateAnswers({unknown:['form']}).ok&&!api.validateAnswers(null).ok&&!api.validateAnswers([]).ok);
  check("invalid state object rejected",()=>!api.validateState(null).ok&&!api.validateState([]).ok);
  const k={division:'kinder',feedbackType:'class',sessionKind:'regular',flow:'create',feedbackDate:'2027-01-26'};
  const e={division:'elementary',feedbackType:'growth',sessionKind:'regular',flow:'create',targetMonth:'2027-07'};
  const due={ok:true,eligible:true,code:'DUE',milestone_months:1,due_date:'2027-01-26',current_revision:0,feedback_reference_date:'2027-01-26',history_basis:'recorded_lifecycle_only'};
  check("milestones exact",()=>eq(api.MILESTONES,[1,6,12,24,36]));
  check("kinder context",()=>api.prepareEligibility(k).params.p_feedback_date==='2027-01-26');
  check("elementary context",()=>api.prepareEligibility(e).params.p_feedback_target_month==='2027-07');
  for(const sessionKind of ['makeup','trial','unknown',null]) check("excluded session "+sessionKind,()=>!api.prepareEligibility({...k,sessionKind}).shouldCheck);
  for(const flow of ['regenerate','edit','retry','summary','unknown',null]) check("excluded flow "+flow,()=>!api.prepareEligibility({...e,flow}).shouldCheck);
  check("fail excluded",()=>!api.prepareEligibility({...e,feedbackType:'fail'}).shouldCheck);
  check("wrong division excluded",()=>!api.prepareEligibility({...k,feedbackType:'growth'}).shouldCheck);
  check("invalid date blocked",()=>throws(()=>api.prepareEligibility({...k,feedbackDate:'2027-02-30'}),'FEEDBACK_DATE_INVALID'));
  check("invalid month blocked",()=>throws(()=>api.prepareEligibility({...e,targetMonth:'2027-13'}),'TARGET_MONTH_INVALID'));
  check("missing month blocked",()=>throws(()=>api.prepareEligibility({...e,targetMonth:null}),'TARGET_MONTH_INVALID'));
  check("due opens",()=>{const r=api.resolveEligibility(k,due);return r.shouldOpen&&r.params.p_expected_revision===0&&r.params.p_due_date==='2027-01-26'&&r.params.p_milestone_months===1;});
  check("draft resumes original date",()=>{const r=api.resolveEligibility({...k,feedbackDate:'2027-01-27'},{...due,code:'RESUME_DRAFT',current_revision:2});return r.shouldOpen&&r.params.p_expected_revision===2&&r.params.p_feedback_date==='2027-01-26';});
  for(const code of ['NOT_DUE','PAUSED_MONTH','STUDENT_NOT_ACTIVE']) check("no popup "+code,()=>!api.resolveEligibility(k,{ok:true,eligible:false,code}).shouldOpen);
  check("completed returns link context but no popup",()=>{const r=api.resolveEligibility(k,{...due,eligible:false,code:'ALREADY_COMPLETED',current_revision:2,observation_id:'fixture',feedback_id:null});return !r.shouldOpen&&r.currentRevision===2&&r.observationId==='fixture'&&r.feedbackId===null;});
  for(const code of ['DRAFT_OWNED_BY_OTHER','OBSERVATION_CONTEXT_CHANGED']) check("blocked "+code+" not normal skip",()=>throws(()=>api.resolveEligibility(k,{ok:false,code}),code));
  check("malformed response rejected",()=>throws(()=>api.resolveEligibility(k,{...due,milestone_months:3}),'ELIGIBILITY_RESPONSE_INVALID'));
  check("elementary target month preserved",()=>{const r=api.resolveEligibility(e,{...due,milestone_months:6,due_date:'2027-07-15',feedback_reference_date:null});return r.shouldOpen&&r.params.p_feedback_target_month==='2027-07'&&r.params.p_feedback_date===null;});
  check("wrong returned target month rejected",()=>throws(()=>api.resolveEligibility(e,{...due,milestone_months:6,due_date:'2027-08-15',feedback_reference_date:null}),'ELIGIBILITY_RESPONSE_INVALID'));
  const pending=[{milestone_months:1,due_date:'2027-01-26',window_end:'2027-02-01',status:'carryover_pending',has_draft:false}];
  const carry={ok:true,eligible:false,code:'CARRYOVER_PENDING',allow_feedback:true,pending};
  const later={...k,feedbackDate:'2027-02-03'};
  check("missed window does not open past popup",()=>{const r=api.resolveEligibility(later,carry);return !r.shouldOpen&&r.allowFeedback&&r.pending.length===1&&r.pending[0].status==='carryover_pending'&&!r.params;});
  check("multiple overdue never auto open",()=>!api.resolveEligibility(later,{...carry,pending:[...pending,{...pending[0],milestone_months:6,has_draft:true}]}).shouldOpen);
  check("current due remains single with old pending",()=>{const r=api.resolveEligibility({...k,feedbackDate:'2027-07-05'},{...due,milestone_months:6,due_date:'2027-07-05',feedback_reference_date:'2027-07-05',pending});return r.shouldOpen&&r.params.p_milestone_months===6&&r.pending[0].milestoneMonths===1;});
  check("draft in carryover preserved",()=>api.resolveEligibility(later,{...carry,pending:[{...pending[0],has_draft:true}]}).pending[0].hasDraft);
  check("carryover missing data rejected",()=>throws(()=>api.resolveEligibility(later,{...carry,pending:[]}),'ELIGIBILITY_RESPONSE_INVALID'));
  check("duplicate carryover rejected",()=>throws(()=>api.resolveEligibility(later,{...carry,pending:[...pending,...pending]}),'ELIGIBILITY_RESPONSE_INVALID'));
  check("invalid carryover date rejected",()=>throws(()=>api.resolveEligibility(later,{...carry,pending:[{...pending[0],due_date:'2027-02-30'}]}),'ELIGIBILITY_RESPONSE_INVALID'));
  const review={ok:true,eligible:false,code:'PAUSE_HISTORY_INCOMPLETE',review_required:true,allow_feedback:true,pending:[]};
  check("pause history review lets normal feedback proceed",()=>{const r=api.resolveEligibility(k,review);return !r.shouldOpen&&r.allowFeedback&&r.reviewRequired&&!r.params;});
  check("pause review requires explicit server allowance",()=>throws(()=>api.resolveEligibility(k,{...review,allow_feedback:false}),'ELIGIBILITY_RESPONSE_INVALID'));
  check("pause review does not affect next student",()=>!api.resolveEligibility(k,review).shouldOpen&&api.resolveEligibility(k,due).shouldOpen);
  check("pause error without safe response still blocked",()=>throws(()=>api.resolveEligibility(k,{ok:false,code:'PAUSE_HISTORY_INCOMPLETE'}),'PAUSE_HISTORY_INCOMPLETE'));
  return results;
}
const api=require(path.join(COMMON,NAME));
const contract=extractContract(sql);
for(const result of runTests(api,contract)) test(result.name,()=>assert.equal(result.ok,true,result.error));
test('PC/mobile manifests stage the exact same shared source and load in independent browser contexts',()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'olli-growth-v1-'));
  try {
    const paths=['pc','mobile'].map(platform=>{
      const manifest=JSON.parse(fs.readFileSync(path.join(COMMON,platform+'-runtime-manifest.json'),'utf8'));
      assert.equal(manifest.files.filter(x=>x===NAME).length,1);
      const dest=path.join(temp,platform);
      // Exercise the existing staging script with the REAL complete manifest,
      // not a single-file stand-in, in isolated output directories.
      const manifestPath=path.join(COMMON,platform+'-runtime-manifest.json');
      const stage=require(path.join(ROOT,'apps',platform,'scripts','stage-common.cjs')).stageCommon;
      const opts={commonDir:COMMON,manifestPath};
      opts[platform+'Dir']=dest;
      assert.deepEqual(stage(opts).files,manifest.files);
      for(const file of manifest.files) assert.ok(fs.readFileSync(path.join(dest,file)).equals(fs.readFileSync(path.join(COMMON,file))),file);
      assert.deepEqual(stage(opts).files,manifest.files,'same bytes may be staged again');
      const staged=fs.readFileSync(path.join(dest,NAME),'utf8');
      assert.equal(staged,source);
      const context=vm.createContext({});
      new vm.Script(staged).runInContext(context);
      assert.ok(context.OlliGrowthObservation);
      const all=runTests(context.OlliGrowthObservation,contract);
      assert.deepEqual(all.filter(x=>!x.ok),[]);
      return context.OlliGrowthObservation;
    });
    const pc=paths[0], mobile=paths[1];
    const draft=pc.toggleOption(pc.toggleOption(pc.createDraft(),'art_interest','form'),'concentration','not_observed');
    const restored=mobile.deserialize(pc.serialize(draft));
    assert.equal(mobile.serialize(restored),pc.serialize(draft));
    assert.equal(JSON.stringify(mobile.toRpcPayload(restored,'save_draft')),JSON.stringify(pc.toRpcPayload(draft,'save_draft')));
    assert.equal(mobile.getAnswerStatus(restored,'concentration'),'not_observed');
    assert.equal(mobile.getAnswerStatus(restored,'teacher_communication'),'unanswered');
    assert.throws(()=>mobile.deserialize(JSON.stringify({...draft,answers:{art_interest:[]}})),e=>e.code==='SELECTION_COUNT_INVALID');
    assert.equal(JSON.stringify(pc.questions),JSON.stringify(mobile.questions));
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
test('inventory includes one common source, no application source copies are tracked in a clean checkout',()=>{
  const inventory=JSON.parse(fs.readFileSync(path.join(COMMON,'source-manifest.json'),'utf8'));
  assert.equal(inventory.files.filter(x=>x===NAME).length,1);
  for(const platform of ['pc','mobile']){
    const candidate=path.join(ROOT,'apps',platform,NAME);
    if(fs.existsSync(candidate)) assert.equal(fs.readFileSync(candidate,'utf8'),source,'staged file must match canonical source');
  }
});

test('STEP 4 SQL permissions and eligibility contract',()=>{
  assert.ok(sql.includes("m.role in ('owner','manager','teacher')"));
  assert.ok(!sql.includes("v_action='correct' and not v_admin"));
  assert.ok(sql.includes("v_new:=v_current; v_new.answers:=p_answers; v_new.special_notes:=v_notes;"));
  assert.ok(sql.includes("v_member,v_member_name,v_new.revision_reason"));
  assert.ok(sql.includes("if v_action = 'history' then\n    if not v_admin"));
  assert.ok(sql.includes("r.state='applied' and r.effective_date<=p_today"));
  assert.ok(sql.includes("7 * cfg.first_kinder_week_offset"));
  assert.ok(sql.includes("first_kinder_week_offset integer not null default 3"));
  assert.ok(sql.includes("q.window_end>=cfg.activated_on and q.window_end<p_ref"));
  assert.ok(sql.includes("o.status is distinct from 'completed'"));
  assert.ok(sql.includes("'review_required',true,'allow_feedback',true"));
  assert.ok(sql.includes("'observation_queue'"));
  assert.ok(sql.includes("'MILESTONE_CONTEXT_INVALID'"));
  assert.ok(sql.includes("'ALREADY_COMPLETED'"));
  assert.ok(sql.includes("'OBSERVATION_ALREADY_COMPLETED'"));
  assert.ok(sql.includes("where revision_reason='complete'"));
  assert.ok(!/(insert into|update|delete from)\s+public\.(students|feedbacks|summary_feedbacks)\b/i.test(sql));
});

test('STEP 7 prelaunch policy stays inactive without changing the existing client NOT_DUE contract',()=>{
  assert.ok(sql.includes('activated_on date default null check (activated_on is null or isfinite(activated_on))'));
  assert.ok(sql.includes('insert into private.olli_growth_observation_policy(singleton) values (true)'));
  assert.ok(sql.includes('if v_activation is null or v_activation>p_today then'));
  assert.ok(sql.includes("'inactive',true,'pending','[]'::jsonb,'allow_feedback',true"));
  assert.ok(sql.includes("'pending','[]'::jsonb,'review_required',false,'inactive',true"));
  assert.ok(sql.indexOf('if v_activation is null or v_activation>p_today then')<sql.indexOf("if p_flow is distinct from 'create'"));
  assert.ok(sql.includes('and cfg.activated_on<=(now() at time zone'));
  assert.ok(!sql.includes('activated_on date not null'));
});
