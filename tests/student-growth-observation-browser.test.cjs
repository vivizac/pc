'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('./shared-chat/node_modules/playwright');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const common=read('packages/common/olli-growth-observation-common.js');
const api=require(path.join(root,'packages/common/olli-growth-observation-common.js'));
const pc=read('apps/pc/pc-attendance.js'),mobile=read('apps/mobile/olli-record-student-picker-phone-adapter.js');
const A='fixture-academy',S='fixture-student';
const complete=api.questions.filter(q=>q.required).reduce((s,q)=>api.toggleOption(s,q.id,'not_observed'),api.createDraft());
const row={...complete,id:'observation-id',academy_id:A,student_id:S,milestone_months:1,revision:2,status:'completed',due_date:'2027-01-26',enrolled_at_snapshot:'2027-01-05',division_at_observation:'kinder',feedback_reference_date:'2027-01-26',feedback_target_month:null,observer_member_id:'teacher-1',observer_name:'최초 선생님',observed_at:'2027-01-26T02:00:00Z',recorded_by_member_id:'teacher-1',recorded_by_name:'최초 선생님',recorded_at:'2027-01-26T02:00:00Z',revision_reason:'link_feedback',feedback_id:88};
const linked={id:'88',academy_id:A,student_id:S,feedback_type:'class',target_month:null,content:'정확히 연결된 피드백',date:'2027-01-26'};
const pending={milestone_months:6,due_date:'2027-07-05',window_end:'2027-07-11',status:'carryover_pending',has_draft:false};
const extract=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return s.slice(i,j);};
function fixtureServer(options={}){
 let latest=structuredClone(options.row||row);const history=[structuredClone(latest)],calls=[],replays=new Map();
 return {history,calls,get latest(){return latest;},async rpc(p){
  calls.push(structuredClone(p));
  if(p.p_academy_id!==A||p.p_student_id!==S||p.p_session_token==='expired')return {ok:false,code:'PERMISSION_DENIED'};
  if(p.p_action==='list')return {ok:true,rows:structuredClone([latest]),observation_queue:{pending:[pending],review_required:!!options.review},linked_feedbacks:[linked],can_correct:options.correct!==false};
  if(p.p_action!=='correct'||options.correct===false)return {ok:false,code:'PERMISSION_DENIED'};
  if(replays.has(p.p_request_id))return replays.get(p.p_request_id);
  if(p.p_expected_revision!==latest.revision)return {ok:false,code:'REVISION_CONFLICT'};
  latest={...latest,answers:structuredClone(p.p_answers),special_notes:p.p_special_notes,revision:latest.revision+1,revision_reason:'correct',recorded_by_member_id:'teacher-2',recorded_by_name:'수정 선생님'};
  history.push(structuredClone(latest));const reply={ok:true,row:structuredClone(latest)};replays.set(p.p_request_id,reply);return reply;
 }};
}
async function mount(browser,platform,server,width=platform==='pc'?1280:393){
 const context=await browser.newContext({viewport:{width,height:platform==='pc'?800:852},isMobile:platform==='mobile',hasTouch:platform==='mobile',locale:'ko-KR'});
 const page=await context.newPage(),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{if(route.request().url()==='https://olli-fixture.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><button id="outside">기존 기능</button><div id="host"></div><div id="elementaryRecordsDropup" class="memoRecordsDropup show"></div></body></html>'});external.push(route.request().url());return route.abort();});
 await page.exposeBinding('fixtureRpc',(_,p)=>server.rpc(p));
 await page.goto('https://olli-fixture.invalid/');
 await page.addStyleTag({content:':root{--olli-text-scale:1} *{box-sizing:border-box} body{margin:0;font:14px sans-serif;background:white} #host{width:100%;max-width:850px;margin:12px auto} '+read(platform==='pc'?'apps/pc/pc-attendance.css':'apps/mobile/olli-phone-base.css')});
 await page.addScriptTag({content:common});
 await page.evaluate(({A,S,linked})=>{
  window.global=window;window.fixtureAcademy=A;window.fixtureStudent={id:S,name:'가상 학생',type:'kinder'};
  window.getOlliCurrentAcademyId=()=>window.fixtureAcademy;
  localStorage.setItem('olli_account_session_token_v1','fixture-teacher');
  window.supabase=async(method,url,p)=>{if(method!=='POST'||url!=='rpc/olli_student_growth_observation_access')throw Error('unexpected RPC');return window.fixtureRpc(p);};
  window.findStudentById=id=>id===S?window.fixtureStudent:null;
  window.loadAttendanceFeedbackRowsSecure=async()=>[linked];
  window.showPushToast=()=>{};
  window.state={selectedStudentId:S};window.currentMemoStudent=window.fixtureStudent;
  window.closeElementaryRecordsMenu=()=>{};window.getMemoFeedbackArchiveMonthGroups=()=>[];window.renderMemoFeedbackArchiveMonthCapsules=()=>'';window.buildMemoFeedbackArchiveCards=()=>'<p>기존 피드백</p>';
  window.fixtureCleaners=new Set();
  window.OlliStorageCore={AcademyContext:{registerRuntimeCleaner:fn=>{window.fixtureCleaners.add(fn);return ()=>window.fixtureCleaners.delete(fn);}}};
 },{A,S,linked});
 if(platform==='mobile')await page.evaluate(()=>{window.getOlliPhoneWritableAccountSessionToken=()=>localStorage.getItem('olli_account_session_token_v1');});
 if(platform==='pc'){
  await page.addScriptTag({content:extract(pc,'function recordWorkspaceHtml(','function syncRecordModeTabs(')+extract(pc,'function openStudentGrowthHistory()','const api = { studentMatchesDay')});
  await page.evaluate(()=>{document.getElementById('elementaryRecordsDropup').remove();document.getElementById('host').innerHTML=recordWorkspaceHtml(window.fixtureStudent,'<p>기존 피드백</p>');});
 }else{
  await page.addScriptTag({content:extract(mobile,'function ensureMemoFeedbackArchiveSheet(','function renderMemoFeedbackArchiveLoadError(')});
  await page.evaluate(()=>renderMemoFeedbackArchiveSheet(document.getElementById('elementaryRecordsDropup'),window.fixtureStudent,[]));
 }
 return {page,context,errors,external,async open(){await page.getByRole('button',{name:'학생 성장 이력',exact:true}).click();await page.getByRole('dialog',{name:'학생 성장 이력',exact:true}).getByText('서버 조회 완료',{exact:false}).waitFor();return page.getByRole('dialog',{name:'학생 성장 이력',exact:true});}};
}
test('STEP 7 real Chromium: PC/mobile archive, comparison, edit, restoration and concurrent stale revision (mock RPC only)',async t=>{
 const browser=await chromium.launch({args:['--no-sandbox']});
 try{
 for(const [platform,width] of [['pc',1280],['mobile',393],['mobile',320]]){
  await t.test(platform+' '+width+' comparison and containment',async()=>{
   const server=fixtureServer(),f=await mount(browser,platform,server,width);
   try{
    const dialog=await f.open();
    assert.equal(await dialog.locator('thead th').count(),6);
    assert.equal(await dialog.locator('tbody tr').count(),21);
    assert.match(await dialog.innerText(),/이월 대기/);assert.match(await dialog.innerText(),/아직 관찰되지 않음/);assert.match(await dialog.innerText(),/미작성/);
    assert.match(await dialog.innerText(),/정확히 연결된 피드백/);
    const size=await dialog.evaluate(e=>{const r=e.getBoundingClientRect();const s=e.querySelector('table').parentElement;return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight,scroll:s.scrollWidth,client:s.clientWidth};});
    assert.ok(size.left>=-1&&size.right<=size.w+1&&size.top>=-1&&size.bottom<=size.h+1,JSON.stringify(size));
    if(platform==='mobile')assert.ok(size.scroll>size.client);
    assert.deepEqual(server.calls.map(p=>p.p_action),['list']);
    await dialog.getByRole('button',{name:'완료 관찰지 수정'}).click();
    const edit=f.page.getByRole('dialog',{name:'학생 성향 관찰지',exact:true});
    await edit.getByRole('textbox').fill('브라우저 수정 기록');
    await edit.getByRole('button',{name:'수정 저장',exact:true}).click();
    await edit.waitFor({state:'hidden'});
    await dialog.getByText('서버 조회 완료',{exact:false}).waitFor();
    assert.equal(server.latest.special_notes,'브라우저 수정 기록');assert.equal(server.latest.revision,3);assert.equal(server.history[0].special_notes,'');
    assert.equal(server.latest.feedback_id,88);assert.equal(server.calls.filter(p=>p.p_action==='correct').length,1);
    await dialog.getByRole('button',{name:'닫기',exact:true}).click();
    assert.equal(await dialog.count(),0);assert.equal(await f.page.locator('#outside').count(),1);
    assert.deepEqual(f.errors,[]);assert.deepEqual(f.external,[]);
   }finally{await f.context.close();}
  });
 }
 await t.test('corrupt observation and teacher without correction permission',async()=>{
  const s=fixtureServer({row:{...row,answers:{art_interest:[]}},correct:false}),f=await mount(browser,'mobile',s);
  try{const d=await f.open();assert.match(await d.innerText(),/복원 오류/);assert.equal(await d.getByRole('button',{name:'완료 관찰지 수정'}).count(),0);assert.deepEqual(s.calls.map(p=>p.p_action),['list']);assert.deepEqual(s.latest.answers,{art_interest:[]});}finally{await f.context.close();}
 });
 await t.test('keyboard cannot focus underlying archive and Escape returns focus',async()=>{
  const s=fixtureServer(),f=await mount(browser,'pc',s);
  try{const d=await f.open();await d.getByRole('button',{name:'새로고침'}).focus();await f.page.keyboard.press('Shift+Tab');assert.equal(await d.evaluate(e=>e.contains(document.activeElement)),true,'focus escaped the modal');await f.page.keyboard.press('Escape');await d.waitFor({state:'hidden'});assert.equal(await f.page.evaluate(()=>document.activeElement?.textContent),'학생 성장 이력');}finally{await f.context.close();}
 });
 await t.test('valid completed row with denied correction permission remains read-only',async()=>{
  const s=fixtureServer({correct:false}),f=await mount(browser,'pc',s);
  try{const d=await f.open();assert.match(await d.innerText(),/작성 완료/);assert.equal(await d.getByRole('button',{name:'완료 관찰지 수정'}).count(),0);assert.deepEqual(s.calls.map(p=>p.p_action),['list']);}finally{await f.context.close();}
 });
 await t.test('schedule eligibility uses scoped read-only RPC, never timetable bootstrap or apply-due',async()=>{
  const f=await mount(browser,'pc',fixtureServer());
  try{
   const result=await f.page.evaluate(async()=>{
    // Stable Monday in Korean time; no real clock / network / DB access.
    const OriginalDate=Date;class FixedDate extends OriginalDate{static now(){return OriginalDate.parse('2027-01-25T03:00:00Z');}}
    window.Date=FixedDate;
    const calls=[];let kind='regular';let legacyCalls=0;
    window.OlliTimetableService={loadWeek:async()=>{legacyCalls++;throw Error('mutating loader called');}};
    window.supabase=async(method,url,p)=>{calls.push([method,url,p]);if(kind==='failed')throw Error('offline');return {ok:true,enrollments:[{student_id:window.fixtureStudent.id,weekday:1,effective_from:'2027-01-01'}],one_time_sessions:kind==='makeup'?[{student_id:window.fixtureStudent.id,session_date:'2027-01-25',session_type:'makeup',status:'active'}]:[]};};
    try{
     const regular=await OlliGrowthObservation.weeklyContext(window.fixtureStudent,null);
     kind='makeup';const makeup=await OlliGrowthObservation.weeklyContext(window.fixtureStudent,null);
     kind='failed';const failed=await OlliGrowthObservation.weeklyContext(window.fixtureStudent,null);
     return {regular,makeup,failed,calls,legacyCalls};
    }finally{window.Date=OriginalDate;}
   });
   assert.equal(result.regular.sessionKind,'regular');assert.equal(result.makeup.sessionKind,'makeup');assert.equal(result.failed.sessionKind,'unknown');assert.equal(result.legacyCalls,0);
   assert.ok(result.calls.every(([method,url,p])=>method==='POST'&&url==='rpc/olli_schedule_week'&&p.p_academy_id===A&&p.p_week_start==='2027-01-25'));
  }finally{await f.context.close();}
 });
 await t.test('two independent browsers completing one due observation: only verified winner proceeds',async()=>{
  let latest=null,completions=0;const requests=[];
  const server={async rpc(p){
   requests.push(structuredClone(p));
   if(p.p_action==='eligibility')return {ok:true,eligible:true,code:'DUE',milestone_months:1,due_date:'2027-01-26',current_revision:0,feedback_reference_date:'2027-01-26'};
   if(p.p_action!=='complete')throw Error('unexpected action');
   if(latest)return {ok:false,code:'REVISION_CONFLICT'};
   assert.equal(p.p_expected_revision,0);assert.equal(Object.keys(p.p_answers).length,13);
   latest={...row,answers:p.p_answers,special_notes:p.p_special_notes,revision:1,revision_reason:'complete',feedback_id:null};
   completions++;return {ok:true,row:latest};
  }};
  const a=await mount(browser,'pc',server),b=await mount(browser,'mobile',server);
  try{
   for(const f of [a,b])await f.page.evaluate(()=>{window.fixtureGate=OlliGrowthObservation.beforeFeedback({division:'kinder',feedbackType:'class',sessionKind:'regular',flow:'create',feedbackDate:'2027-01-26',studentId:window.fixtureStudent.id,studentName:window.fixtureStudent.name});});
   const ea=a.page.getByRole('dialog',{name:'학생 성향 관찰지'}),eb=b.page.getByRole('dialog',{name:'학생 성향 관찰지'});
   for(const d of [ea,eb]){await d.waitFor();const buttons=d.getByRole('button',{name:'아직 관찰되지 않음',exact:true});assert.equal(await buttons.count(),15);for(let i=0;i<13;i++)await buttons.nth(i).click();}
   await ea.getByRole('textbox').fill('최초 PC 완료');await eb.getByRole('textbox').fill('모바일 입력 보존');
   await ea.getByRole('button',{name:'저장 후 피드백 생성'}).click();await ea.waitFor({state:'hidden'});
   const winner=await a.page.evaluate(()=>window.fixtureGate);assert.equal(winner.proceed,true);
   await eb.getByRole('button',{name:'저장 후 피드백 생성'}).click();await eb.getByText('다른 기기에서 먼저 수정했습니다.',{exact:false}).waitFor();
   assert.equal(await eb.getByRole('textbox').inputValue(),'모바일 입력 보존');assert.equal(latest.special_notes,'최초 PC 완료');assert.equal(completions,1);
   b.page.once('dialog',d=>d.accept());await eb.getByRole('button',{name:'닫기',exact:true}).click();
   const loser=await b.page.evaluate(()=>window.fixtureGate);assert.equal(loser.proceed,false);
   assert.equal(requests.filter(p=>p.p_action==='complete').length,2);
  }finally{await a.context.close();await b.context.close();}
 });
 await t.test('two independent browsers, stale correction rejected and server history retained',async()=>{
  const s=fixtureServer(),a=await mount(browser,'pc',s),b=await mount(browser,'mobile',s);
  try{const da=await a.open(),db=await b.open();await da.getByRole('button',{name:'완료 관찰지 수정'}).click();await db.getByRole('button',{name:'완료 관찰지 수정'}).click();
   const ea=a.page.getByRole('dialog',{name:'학생 성향 관찰지'}),eb=b.page.getByRole('dialog',{name:'학생 성향 관찰지'});
   await ea.getByRole('textbox').fill('PC 먼저 저장');await eb.getByRole('textbox').fill('모바일 동시 변경');
   await ea.getByRole('button',{name:'수정 저장',exact:true}).click();await ea.waitFor({state:'hidden'});
   await eb.getByRole('button',{name:'수정 저장',exact:true}).click();await eb.getByText('다른 기기에서 먼저 수정했습니다.',{exact:false}).waitFor();
   assert.equal(await eb.getByRole('textbox').inputValue(),'모바일 동시 변경');assert.equal(s.latest.special_notes,'PC 먼저 저장');assert.equal(s.history.length,2);
   await b.page.evaluate(()=>{window.fixtureAcademy='other';for(const c of [...window.fixtureCleaners])c();});
   assert.equal(await eb.count(),0);assert.equal(await db.count(),0);
  }finally{await a.context.close();await b.context.close();}
 });
 }finally{await browser.close();}
});

