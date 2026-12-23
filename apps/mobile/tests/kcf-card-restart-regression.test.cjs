'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const auto = read('kcf-auto-mode-runtime.js');
const student = read('olli-student-core.js');
const registration = read('../../packages/common/olli-feedback-registration-runtime.js');
const live = read('kinder-feedback.js');
const section = (source, start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
};

test('repeated tap on selected card leaves its draft, photos and selection untouched', () => {
  const input = {value:'original record'};
  const state = {selectedStudentId:'student-a'};
  const global = {__kcfSelectedStudentId:'student-a'};
  const fail = () => assert.fail('repeated tap must not change the composer');
  const ctx = {state,global,document:{getElementById:()=>input},clean:String,
    deselectAutoStudent:fail,saveCurrentAutoDraft:fail,renderAutoRoster:fail};
  vm.runInNewContext(section(auto,'  function selectAutoStudent(item)', '  function renderAutoRoster()') +
    '\nselectAutoStudent({studentId:"student-a"});',ctx);
  assert.equal(input.value,'original record');
  assert.equal(state.selectedStudentId,'student-a');
});

function studentHarness(remote, local = [], scope = ()=> 'academy-a') {
  let reads = [];
  const ctx = {getAllStudents:()=>local,currentMemoStudent:null,requireOlliAcademyId:scope,
    ensureStudentSavedToSupabase:()=>assert.fail('read-only must not write student profiles'),
    window:{OlliStorageCore:{FeatureRegistry:{require:x=>x},ServerAdapter:{read:async (feature,filter)=>{
      reads.push([feature,filter.academyId,filter.studentId]);return remote;
    }}}}};
  vm.runInNewContext(section(student,'async function getOrCreateStudentForSupabaseSave(', 'function closeFeedbackResultCardFromButton('),ctx);
  return {lookup:(id='student-a')=>ctx.getOrCreateStudentForSupabaseSave('동명이인','kinder',id,{readOnlyExisting:true}),reads};
}
const serverRow = {id:'student-a',academy_id:'academy-a',name:'동명이인',division:'kinder',status:'active'};
test('a schedule-only ID is checked on server, not substituted with a same-name student', async()=>{
  const h=studentHarness([serverRow],[{id:'student-b',name:'동명이인',type:'kinder'}]);
  const result=await h.lookup();
  assert.equal(result.id,'student-a');
  assert.equal(result.type,'kinder');
  assert.deepEqual(h.reads,[['student_profile','academy-a','student-a']]);
});
test('wrong ID, academy, missing or withdrawn student must fail read-only lookup', async()=>{
  for(const response of [[],[{...serverRow,id:'student-b'}],[{...serverRow,academy_id:'academy-b'}],
    [{...serverRow,status:'withdrawn'}],[{...serverRow,is_deleted:true}]]) {
    await assert.rejects(studentHarness(response).lookup());
  }
  let n=0;
  await assert.rejects(studentHarness([serverRow],[],()=>++n===1?'academy-a':'academy-b').lookup());
});
function submitHarness({remote,local=null,changeSelection=false,trial=false}={}){
  const input={value:'동명이인 수업기록'};
  const selected={studentId:'student-a',studentName:'동명이인',studentDivision:'kinder',...(trial?{trialSessionId:'trial-a'}:{})};
  let warnings=[],sent=[],reads=[];
  const window={__olliCommandsMovedToTalk:true,__olliPhoneInlineStudentFeedbackEnabled:true,
    getOlliCurrentAcademyId:()=> 'academy-a',
    KcfAutoMode:{captureSubmitContext:()=>({...selected}),getSelection:()=>selected}};
  const ctx={window,document:{getElementById:()=>input},findStudentById:()=>local,
    setKinderChatFeedbackWarning:x=>warnings.push(x),
    resolveKcfInlineFeedbackTarget:()=>assert.fail('must never guess another student by name'),
    getOrCreateStudentForSupabaseSave:async (name,type,id,opts)=>{
      reads.push([name,type,id,opts.readOnlyExisting]);
      if(changeSelection)selected.studentId='student-b';
      if(!remote)throw Error('not found');
      return remote;
    },
    continueKinderChatFeedbackSubmit:async (body,student,context)=>sent.push([body,student.id,context.studentId,student.__olliTrialSessionId]),
    console};
  vm.runInNewContext(section(registration,'  function getKcfSelectedStudent()', '  function setKcfSelectedStudent(')+
    section(registration,'  window.submitKinderChatFeedback = async function()', '  window.submitKinderChatFeedbackCommandChoice'),ctx);
  return {submit:window.submitKinderChatFeedback,input,warnings,sent,reads};
}
test('submit uses selected ID and fetches missing local student, preserving text on failed or stale lookup',async()=>{
  const success=submitHarness({remote:{id:'student-a',type:'kinder'}});
  await success.submit();
  assert.deepEqual(success.reads,[['동명이인','kinder','student-a',true]]);
  assert.equal(success.sent[0][1],'student-a');
  for(const args of [{},{remote:{id:'student-a'},changeSelection:true},{remote:{id:'student-b'}}]){
    const h=submitHarness(args); await h.submit();
    assert.equal(h.sent.length,0);assert.equal(h.input.value,'동명이인 수업기록');
    assert.ok(h.warnings.length);
  }
});
test('existing local card and trial card retain their original submit paths',async()=>{
  const h=submitHarness({local:{id:'student-a'}});
  await h.submit();assert.equal(h.sent[0][1],'student-a');assert.equal(h.reads.length,0);
  const trial=submitHarness({trial:true});
  await trial.submit();assert.equal(trial.sent[0][3],'trial-a');assert.equal(trial.reads.length,0);
});

function liveHarness(storage, inbox=[]){
  let scope='academy-a';
  const rows=new Map();
  const area={querySelector:()=>rows.size?{}:null,querySelectorAll:()=>[],scrollHeight:0};
  const ctx={window:{},document:{getElementById:id=>id==='kcfChatArea'?area:null},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    getOlliCurrentAcademyId:()=>scope,getTodayFeedbackDateKey:()=> '2026-12-23',
    getFeedbackJobQueueStorageKey:()=> 'olli_feedback_jobs_v2_'+scope,
    getKinderChatFeedbackTodayItems:()=>inbox,
    restoreKinderChatFeedbackLiveStudentAliases:x=>x,syncKinderChatFeedbackLiveItemToInbox:()=>{},
    renderKinderChatFeedbackRestoredUserMessage:()=>{},getKinderChatFeedbackLiveRow:id=>rows.get(id),
    createKinderChatFeedbackLiveMessage:item=>{const row={querySelector:()=>null,classList:{add(){}}};rows.set(item.id,row);return {row};},
    showKinderChatFeedbackLiveActions:()=>{},requestAnimationFrame:()=>{},navigator:{onLine:false},
    console,clearTimeout:()=>{}};
  const source=section(live,'const kcfLiveFeedbackItems = new Map();','function scheduleKinderChatFeedbackLiveSessionPersist()')+
    section(live,'function restoreKinderChatFeedbackLiveSession(){','function stripKinderChatFeedbackLivePrefix(');
  vm.runInNewContext(source+'\nwindow.api={persist:persistKinderChatFeedbackLiveSessionNow,restore:restoreKinderChatFeedbackLiveSession,items:kcfLiveFeedbackItems};',ctx);
  return {...ctx.window.api,rows,changeScope:x=>{scope=x;}};
}
const key='olli_kcf_live_session_v1_academy-a';
const today={id:'job-a',academyId:'academy-a',dateKey:'2026-12-23',status:'done',studentId:'student-a',resultText:'결과',createdAt:'2026-12-23T09:00:00Z'};
const envelope=items=>JSON.stringify({academyId:'academy-a',version:1,items,updatedAt:'2026-12-23T09:00:00Z'});
test('cold pagehide must not erase existing jobs before hydration; reopening restores and persists the same ID',()=>{
  const store=new Map([[key,envelope([today])]]);
  const cold=liveHarness(store);cold.persist();assert.equal(store.get(key),envelope([today]));
  cold.restore();assert.equal(cold.items.get('job-a').resultText,'결과');
  cold.persist();
  const reopened=liveHarness(store);reopened.restore();assert.equal(reopened.rows.size,1);
  assert.equal(reopened.items.get('job-a').studentId,'student-a');
});
test('missing LIVE storage recovers same-day scoped inbox once, never foreign-academy rows',()=>{
  const store=new Map();
  const h=liveHarness(store,[today,{...today,id:'foreign',savedAcademyId:'academy-b'}]);
  h.restore();h.persist();
  assert.equal(h.rows.size,1);assert.equal(JSON.parse(store.get(key)).items[0].id,'job-a');
  const reopened=liveHarness(store,[today]);reopened.restore();assert.equal(reopened.rows.size,1);
});
test('unknown or unreadable LIVE data is never overwritten on pagehide',()=>{
  for(const raw of ['{bad',JSON.stringify({version:99,items:[today]})]){
    const store=new Map([[key,raw]]);
    const h=liveHarness(store,[today]);h.restore();h.persist();assert.equal(store.get(key),raw);
  }
});
