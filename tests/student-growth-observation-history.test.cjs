'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const names=[
  "apps/mobile/olli-record-student-picker-phone-adapter.js",
  "apps/pc/pc-attendance.js",
  "supabase/migrations/20261213035111_student_growth_observations.sql",
  "packages/common/olli-growth-observation-common.js",
  "apps/pc/index.html",
  "apps/mobile/index.html"
];
const src=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(root,name),'utf8')]));
const api=require(path.join(root,'packages/common/olli-growth-observation-common.js'));
async function runHistoryTests(src,api){
 const results=[],check=async(name,fn)=>{try{if(await fn()!==true)throw Error('assertion failed');results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e)});}};
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),throws=(fn,code)=>{try{fn();return false;}catch(e){return e.code===code;}};
 const rejects=async(fn,code)=>{try{await fn();return false;}catch(e){return e.code===code;}};
 const binding={academyId:'academy-A',studentId:'student-A',sessionToken:'fixture-session'};
 const student={id:binding.studentId,name:'가상 학생'};
 const full=api.questions.filter(q=>q.required).reduce((s,q)=>api.toggleOption(s,q.id,'not_observed'),api.createDraft());
 const q=api.questions[0],optional=api.questions.find(q=>!q.required);
 const completed=api.setSpecialNotes(api.toggleOption(full,q.id,q.options[0].id),'기존 특이사항');
 const row={...completed,id:'observation-id',academy_id:binding.academyId,student_id:binding.studentId,milestone_months:1,revision:2,status:'completed',due_date:'2027-01-26',enrolled_at_snapshot:'2027-01-05',division_at_observation:'kinder',feedback_reference_date:'2027-01-26',feedback_target_month:null,observer_member_id:'teacher-1',observer_name:'최초 선생님',observed_at:'2027-01-26T02:00:00Z',recorded_by_member_id:'teacher-1',recorded_by_name:'최초 선생님',recorded_at:'2027-01-26T02:00:00Z',revision_reason:'link_feedback',feedback_id:88};
 const feedback={id:'88',academy_id:binding.academyId,student_id:binding.studentId,feedback_type:'class',target_month:null,content:'정확히 연결된 과거 피드백',date:'2027-01-26'};
 const pending={milestone_months:6,due_date:'2027-07-05',window_end:'2027-07-11',status:'carryover_pending',has_draft:false};
 const response=(rows=[row],queue={pending:[pending],review_required:false},linked=[feedback])=>({ok:true,rows,observation_queue:queue,linked_feedbacks:linked,can_correct:true});
 const model=(...args)=>api.buildHistoryModel(response(...args),binding);
 await check('five exact periods in chronological order',()=>eq(model().periods.map(p=>p.milestone),[1,6,12,24,36]));
 await check('original labels from canonical catalog',()=>api.historyAnswer(model().periods[0],q)===q.options[0].label);
 await check('not observed and unanswered remain distinct',()=>api.historyAnswer(model().periods[0],api.questions[1])==='아직 관찰되지 않음'&&api.historyAnswer(model().periods[0],optional)==='미작성');
 await check('missing observation is not an unanswered questionnaire',()=>api.historyAnswer(model().periods[2],q)==='—'&&model().periods[2].status==='missing');
 await check('carryover and completed stay independent',()=>model().periods[1].status==='carryover_pending'&&model().periods[0].status==='completed');
 await check('carryover draft retains answer and pending metadata',()=>{const d={...api.createDraft(),academy_id:binding.academyId,student_id:binding.studentId,status:'draft',revision:1,milestone_months:6,due_date:'2027-07-05'};const p=model([row,d],{pending:[{...pending,has_draft:true}],review_required:false}).periods[1];return p.status==='carryover_pending'&&p.state!==null&&p.pending.hasDraft&&!p.canCorrect;});
 await check('incomplete pause review does not hide completed',()=>{const m=model([row],{pending:[],review_required:true,review_code:'PAUSE_HISTORY_INCOMPLETE'});return m.reviewRequired&&m.periods[0].status==='completed'&&m.periods[1].status==='review_required';});
 await check('redacted draft not editable and not exposed',()=>{const m=model([row,{milestone_months:6,status:'draft',revision:1,draft_owned_by_other:true}],{pending:[],review_required:false});const p=m.periods[1];return p.status==='draft_other'&&!p.canCorrect&&!p.state&&api.historyAnswer(p,q)==='작성자만 조회 가능';});
 await check('corrupt answer is explicit error with original object unmodified',()=>{const bad={...row,answers:{...row.answers,[q.id]:[]}};const prior=JSON.stringify(bad);const p=model([bad]).periods[0];return p.status==='restore_error'&&p.raw===bad&&!p.canCorrect&&JSON.stringify(bad)===prior&&api.historyAnswer(p,q)==='복원 오류';});
 await check('unknown questionnaire version is explicit restoration error',()=>model([{...row,questionnaire_version:9}]).periods[0].status==='restore_error');
 await check('completed required answer missing is not a valid completed record',()=>model([{...row,answers:{}}]).periods[0].status==='restore_error');
 await check('other student row rejected',()=>throws(()=>model([{...row,student_id:'other'}]),'OBSERVATION_SCOPE_CHANGED'));
 await check('other academy row rejected',()=>throws(()=>model([{...row,academy_id:'other'}]),'OBSERVATION_SCOPE_CHANGED'));
 await check('duplicate period rejected without selecting a row',()=>throws(()=>model([row,{...row,revision:1}]),'HISTORY_RESPONSE_INVALID'));
 await check('linked feedback is matched only by exact id',()=>{const p=model().periods[0];return p.feedback===feedback&&p.feedbackId==='88';});
 await check('missing or deleted linked feedback not silently replaced by another record',()=>{const p=model([row],{pending:[],review_required:false},[{...feedback,id:'89'}]).periods[0];return p.feedback===null&&p.feedbackId==='88';});
 await check('foreign linked feedback rejected',()=>throws(()=>model([row],{pending:[],review_required:false},[{...feedback,student_id:'other'}]),'HISTORY_FEEDBACK_INVALID'));
 await check('target month correction mismatch is shown without changing link',()=>{const r={...row,division_at_observation:'elementary',feedback_reference_date:null,feedback_target_month:'2027-01'};const p=model([r],{pending:[],review_required:false},[{...feedback,feedback_type:'growth',target_month:'2027-02'}]).periods[0];return p.feedbackMismatch&&p.feedbackId==='88';});
 await check('server permission flag honored',()=>!api.buildHistoryModel({...response(),can_correct:false},binding).periods[0].canCorrect);
 const next=api.setSpecialNotes(completed,'수정 특이사항');
 const returned=(p)=>({...row,questionnaire_version:p.p_questionnaire_version,answers:p.p_answers,special_notes:p.p_special_notes,revision:3,revision_reason:'correct',recorded_by_member_id:'teacher-2',recorded_by_name:'수정 선생님'});
 const scope=()=>binding;
 const deps={scope,uuid:()=> 'fixture-id'};
 await check('teacher correction sends only append-only revision payload, no AI or feedback write',async()=>{let calls=[];const save=api.createHistoryCorrection(binding,model().periods[0],{...deps,rpc:async(_,a,p)=>{calls.push(a);if(Object.keys(p).sort().join(',')!==['p_answers','p_expected_revision','p_milestone_months','p_questionnaire_version','p_request_id','p_special_notes'].sort().join(','))throw Error('unexpected payload');return {ok:true,row:returned(p)};}});const r=await save('correct',next);return r.revision===3&&r.observer_name===row.observer_name&&r.recorded_by_name==='수정 선생님'&&r.feedback_id===88&&eq(calls,['correct']);});
 await check('revision conflict stops correction, original remains intact',async()=>{const p=model().periods[0],prior=JSON.stringify(p.raw);const save=api.createHistoryCorrection(binding,p,{...deps,rpc:async()=>({ok:false,code:'REVISION_CONFLICT'})});return await rejects(()=>save('correct',next),'REVISION_CONFLICT')&&JSON.stringify(p.raw)===prior;});
 await check('malformed response cannot be accepted as saved',async()=>{const save=api.createHistoryCorrection(binding,model().periods[0],{...deps,rpc:async(_,a,p)=>({ok:true,row:{...returned(p),feedback_id:99}})});return rejects(()=>save('correct',next),'CORRECTION_UNVERIFIED');});
 await check('replayed superseded revision cannot be accepted',async()=>{const save=api.createHistoryCorrection(binding,model().periods[0],{...deps,rpc:async(_,a,p)=>({ok:true,row:returned(p),refresh_required:true})});return rejects(()=>save('correct',next),'REVISION_CONFLICT');});
 await check('lost correction response uses same request id',async()=>{let calls=[],n=0;const save=api.createHistoryCorrection(binding,model().periods[0],{scope,uuid:()=>String(++n),rpc:async(_,a,p)=>{calls.push(p.p_request_id);if(calls.length===1)throw Error('lost');return {ok:true,row:returned(p)};}});try{await save('correct',next);}catch(_){}await save('correct',next);return eq(calls,['1','1']);});
 await check('correction cannot be double submitted concurrently',async()=>{let finish,started=0;const save=api.createHistoryCorrection(binding,model().periods[0],{...deps,rpc:(_,a,p)=>{started++;return new Promise(r=>finish=()=>r({ok:true,row:returned(p)}));}});const first=save('correct',next);const blocked=await rejects(()=>save('correct',next),'CORRECTION_NOT_ALLOWED');finish();await first;return blocked&&started===1;});
 await check('correction disallowed for corrupt or incomplete record',()=>throws(()=>api.createHistoryCorrection(binding,model([{...row,answers:{}}]).periods[0],deps),'CORRECTION_NOT_ALLOWED')&&throws(()=>api.createHistoryCorrection(binding,model().periods[1],deps),'CORRECTION_NOT_ALLOWED'));
 await check('correction blocked on switched academy before RPC',async()=>{let count=0;const save=api.createHistoryCorrection(binding,model().periods[0],{...deps,scope:()=>({...binding,academyId:'other'}),rpc:async()=>{count++;}});return await rejects(()=>save('correct',next),'OBSERVATION_SCOPE_CHANGED')&&count===0;});
 // Real common DOM builder and real editor tested with a tiny synthetic DOM,
 // not a reimplementation of its rendering logic.
 class Node {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.attrs={};this.events={};this.textContent='';this.parent=null;this.disabled=false;}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,fn){this.events[k]=fn;}
  remove(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  focus(){}
  click(){if(!this.disabled)this.events.click?.();}
 }
 const find=(node,pred)=>pred(node)?node:node.children.map(n=>find(n,pred)).find(Boolean);
 const flatten=node=>[node.textContent,...node.children.map(flatten)].join('\n');
 const tick=()=>new Promise(r=>setTimeout(r,0));
 function fakeBrowser(){
   const doc={body:new Node('body'),createElement:tag=>new Node(tag)},cleaners=new Set();
   const root={document:doc,confirm:()=>true,OlliStorageCore:{AcademyContext:{registerRuntimeCleaner:fn=>{cleaners.add(fn);return ()=>cleaners.delete(fn);}}}};
   const mod={exports:{}};new Function('module','exports','globalThis',src['packages/common/olli-growth-observation-common.js'])(mod,mod.exports,root);
   return {doc,api:mod.exports,cleaners};
 }
 for(const platform of ['PC','mobile']){
   await check(platform+' actual shared history DOM renders all periods, existing linked feedback and pending',async()=>{
     const f=fakeBrowser();const handle=await f.api.openHistory(student,{document:f.doc,scope,rpc:async()=>response(),loadFeedback:async()=>[feedback],notice:()=>{}});
     const text=flatten(f.doc.body);
     const ok=!!handle&&[1,6,12,24,36].every(m=>text.includes(m+'개월'))&&text.includes('이월 대기')&&text.includes(feedback.content)&&text.includes('기존 수업·성장 피드백')&&text.includes('미작성')&&text.includes('아직 관찰되지 않음');
     handle?.close();return ok&&f.doc.body.children.length===0&&f.cleaners.size===0;
   });
   await check(platform+' actual correction popup has no AI/draft button and refreshes verified revision',async()=>{
     const f=fakeBrowser();let latest=row,calls=[];
     const handle=await f.api.openHistory(student,{document:f.doc,scope,uuid:()=> 'fixture-id',rpc:async(_,a,p)=>{calls.push(a);if(a==='list')return response([latest]);latest=returned(p);return {ok:true,row:latest};},notice:()=>{}});
     const edit=find(f.doc.body,n=>n.tag==='button'&&n.textContent==='완료 관찰지 수정');if(!edit)return false;edit.click();await tick();
     const overlay=f.doc.body.children.at(-1);const text=flatten(overlay);
     if(!text.includes('수정 저장')||text.includes('저장 후 피드백 생성')||text.includes('임시 저장'))return false;
     const notes=find(overlay,n=>n.tag==='textarea');notes.value='수정 특이사항';notes.events.input();
     const save=find(overlay,n=>n.tag==='button'&&n.textContent==='수정 저장');save.click();await tick();await tick();
     const ok=latest.revision===3&&latest.special_notes==='수정 특이사항'&&calls.filter(a=>a==='correct').length===1&&calls.every(a=>a==='list'||a==='correct')&&flatten(f.doc.body).includes('리비전 3');
     handle?.close();return ok&&f.doc.body.children.length===0;
   });
 }
 await check('actual UI corrupt row shows error and offers no edit for that row',async()=>{const f=fakeBrowser(),handle=await f.api.openHistory(student,{scope,document:f.doc,rpc:async()=>response([{...row,questionnaire_version:3}],{pending:[],review_required:false},[])});const ok=flatten(f.doc.body).includes('복원 오류')&&!find(f.doc.body,n=>n.tag==='button'&&n.textContent==='완료 관찰지 수정');handle.close();return ok;});
 await check('actual UI read error preserves server records and exposes retry',async()=>{const f=fakeBrowser(),calls=[];const handle=await f.api.openHistory(student,{scope,document:f.doc,rpc:async(_,a)=>{calls.push(a);throw Error('offline');}});const ok=flatten(f.doc.body).includes('조회 오류')&&!!find(f.doc.body,n=>n.tag==='button'&&n.textContent==='새로고침')&&eq(calls,['list']);handle.close();return ok;});
 await check('actual UI academy runtime cleanup removes both history and correction dialog',async()=>{const f=fakeBrowser(),handle=await f.api.openHistory(student,{scope,document:f.doc,rpc:async()=>response()});find(f.doc.body,n=>n.tag==='button'&&n.textContent==='완료 관찰지 수정').click();await tick();if(f.doc.body.children.length!==2)return false;for(const cleaner of [...f.cleaners])cleaner();await tick();return f.doc.body.children.length===0&&f.cleaners.size===0;});
 const pc=src['apps/pc/pc-attendance.js'],mobile=src['apps/mobile/olli-record-student-picker-phone-adapter.js'];
 await check('PC original archive title includes button with selected student handler',()=>pc.includes('onclick="pcOpenStudentGrowthHistory()"')&&pc.includes('state.selectedStudentId')&&pc.includes("loadFeedback:target=>loadAttendanceFeedbackRowsSecure('feedbacks',target,80)"));
 await check('mobile original archive header includes bound student and academy',()=>mobile.includes('onclick="event.stopPropagation(); openMemoStudentGrowthHistory();"')&&mobile.includes('menu.dataset.growthHistoryStudentId=String(student.id')&&mobile.includes('menu.dataset.growthHistoryAcademyId!==academyId'));
 await check('PC and mobile load single common source with new cache version',()=>['apps/pc/index.html','apps/mobile/index.html'].every(p=>(src[p].match(/src="olli-growth-observation-common\.js\?/g)||[]).length===1&&src[p].includes('olli-growth-observation-common.js?v=20261213-growth-observation-step7')));
 await check('SQL list returns exact same-student linked records only, no old table mutation',()=>{const s=src['supabase/migrations/20261213035111_student_growth_observations.sql'];return s.includes("and o.status='completed' and o.feedback_id=f.id")&&s.includes("where f.academy_id=p_academy_id and f.student_id=p_student_id")&&s.includes("and not coalesce(f.is_deleted,false)")&&s.includes("'can_correct',true,'linked_feedbacks'")&&!/(insert into|update|delete from)\s+public\.(students|feedbacks|summary_feedbacks)\b/i.test(s);});
 return results;
}
test('STEP 6 history, correction, original archive integration and synthetic DOM',async()=>{const results=await runHistoryTests(src,api);assert.deepEqual(results.filter(x=>!x.ok),[]);});
