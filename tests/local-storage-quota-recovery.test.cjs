const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.resolve(__dirname,'../packages/common',name),'utf8');
const academy = '11111111-1111-1111-1111-111111111111';
const weekKey = date => 'olli_attendance_week_cache_v1_'+academy+'_'+date;
const monthKey = date => 'olli_attendance_month_cache_v1_'+academy+'_'+date;
const week = (date,at,padding='') => JSON.stringify({academy_id:academy,week_start:date,cached_at:at,week:{items:[padding]}});
const month = (date,at) => JSON.stringify({academy_id:academy,year_month:date,cached_at:at,attendance:[]});
const pending = 'olli:v1:academy:'+academy+':sync_queue';
const draft = 'observation:student-1';
const protectedValues = {[pending]:'pending changes',[draft]:'unverified note','quick-note-draft':'unsaved feedback'};
const size = entries => [...entries].reduce((n,[k,v])=>n+k.length+v.length,0);

function sandbox(initial,limit=1e6) {
  const map = new Map(Object.entries(initial));
  const notices = [];
  const store = {
    get length(){return map.size}, key:i=>[...map.keys()][i]??null,
    getItem:k=>map.get(k)??null, removeItem:k=>map.delete(k),
    setItem(k,v) { const next=new Map(map);next.set(k,String(v)); if(size(next)>limit) {const e=new Error('exceeded the quota');e.name='QuotaExceededError';throw e;}map.set(k,String(v));}
  };
  const ctx = {window:null,localStorage:store,navigator:{onLine:true},console,
    setMemoSaveStatus:s=>notices.push(s),alert:s=>notices.push(s),
    isOlliAcademyAccessBlockedInfo:()=>false /* fixture: authorized active academy */};
  ctx.window=ctx;
  vm.createContext(ctx);
  vm.runInContext(read('olli-auth-account-session.js'),ctx);
  vm.runInContext(read('observation-memo-storage-common.js'),ctx);
  return {ctx,store,map,notices};
}

test('reported academy list login quota recovers without modifying any unsynced data',()=>{
  const key=weekKey('2026-11-30');
  const newer=monthKey('2026-12');
  const initial={...protectedValues,[key]:week('2026-11-30','2026-11-30T00:00:00Z','x'.repeat(3000)),[newer]:month('2026-12','2026-12-23T00:00:00Z')};
  const {ctx,store}=sandbox(initial,size(Object.entries(initial)));
  const result=ctx.saveOlliAccountLoginState({session_token:'test-session',account_id:'a',account_name:'Test',device_id:'device',academies:[{academy_id:academy,academy_code:'A',academy_name:'Test Academy',member_id:'m',role:'teacher'}]},'A');
  assert.equal(result.academy_id,academy);
  assert.equal(ctx.hasOlliAuthoritativeAccountSession(),true);
  assert.equal(store.getItem(key),null);
  assert.equal(store.getItem(newer),initial[newer]);
  for(const [k,v] of Object.entries(protectedValues)) assert.equal(store.getItem(k),v);
});
test('periodic retention removes aged confirmed cache and bounds recent keys only',()=>{
  const now=Date.parse('2026-12-24T00:00:00Z');
  const older=weekKey('2026-11-30');
  const monthOld=monthKey('2026-10');
  const invalid=weekKey('2026-12-01');
  const initial={...protectedValues,[older]:week('2026-11-30','2026-12-01T00:00:00Z'),[monthOld]:month('2026-10','2026-11-01T00:00:00Z'),[invalid]:'not validated'};
  for(let i=1;i<=7;i++){const date='2026-12-0'+i;initial[weekKey(date)]=week(date,'2026-12-2'+(i%4)+'T00:00:00Z');}
  // Restore a malformed snapshot at a valid-looking key.
  initial[invalid]='not validated';
  const extra=weekKey('2026-12-08');initial[extra]=week('2026-12-08','2026-12-23T00:00:00Z');
  const {ctx,store}=sandbox(initial);
  assert.equal(ctx.pruneOlliAttendanceReadCaches(now),3);
  assert.equal(store.getItem(older),null);assert.equal(store.getItem(monthOld),null);
  assert.equal(store.getItem(invalid),'not validated');
  for(const [k,v] of Object.entries(protectedValues)) assert.equal(store.getItem(k),v);
  assert.equal(ctx.getOlliLocalStorageUsageSummary().attendanceCacheCount,6);
});
test('offline age cleanup retains cached attendance',()=>{
  const key=weekKey('2026-11-30');
  const initial={[key]:week('2026-11-30','2026-11-30T00:00:00Z')};
  const {ctx,store}=sandbox(initial);ctx.navigator.onLine=false;
  assert.equal(ctx.pruneOlliAttendanceReadCaches(Date.parse('2026-12-24')),0);
  assert.equal(store.getItem(key),initial[key]);
});
test('memo local save retries the exact original serialized content and revision',()=>{
  const key=weekKey('2026-11-30');
  const initial={...protectedValues,[key]:week('2026-11-30','2026-11-30T00:00:00Z','x'.repeat(2000))};
  const {ctx,store}=sandbox(initial,size(Object.entries(initial)));
  const memo=ctx.createObservationMemoStorage({getMemoKey:()=>draft});
  memo.setMemoByStudent({id:'student-1'},'새 수업 기록',{syncStatus:'pending',revision:9,mutationId:'mutation-1'});
  const entry=JSON.parse(store.getItem(draft));
  assert.equal(entry.content,'새 수업 기록');assert.equal(entry.revision,9);assert.equal(entry.mutationId,'mutation-1');assert.equal(entry.syncStatus,'pending');
  assert.equal(store.getItem(pending),protectedValues[pending]);
});
test('when protected data alone fills storage, fail visibly and never delete it',()=>{
  const initial={...protectedValues};
  const {ctx,store,notices}=sandbox(initial,size(Object.entries(initial)));
  const memo=ctx.createObservationMemoStorage({getMemoKey:()=>draft});
  assert.throws(()=>memo.setMemoByStudent({id:'student-1'},'x'.repeat(1000)),/quota/);
  for(const [k,v] of Object.entries(initial)) assert.equal(store.getItem(k),v);
  assert.ok(notices.some(s=>s.includes('저장공간 부족')));
  assert.throws(()=>ctx.writeOlliLocalStorageWithQuotaRecovery('new-key','x'),/quota/);
  assert.equal(store.getItem('new-key'),null);
});
test('non-quota failures are never used as a reason to evict snapshots',()=>{
  const key=weekKey('2026-11-30');const raw=week('2026-11-30','2026-11-30T00:00:00Z');
  const {ctx,store}=sandbox({[key]:raw});
  assert.throws(()=>ctx.runOlliLocalStorageWithQuotaRecovery(()=>{throw new Error('SecurityError');}),/SecurityError/);
  assert.equal(store.getItem(key),raw);
});

test('independent schedule, booking and consultation caches expire by last server fetch',()=>{
  const now=Date.parse('2026-12-24T00:00:00Z');
  const old='2026-11-01T00:00:00Z', fresh='2026-12-23T00:00:00Z';
  const student='22222222-2222-2222-2222-222222222222';
  const schedule='olli_schedule_week_cache_v1_'+academy+'_2026-10-05';
  const monthly='olli_schedule_attendance_month_cache_v1_'+academy+'_2026-10';
  const calendar='olli_schedule_attendance_calendar_cache_v1_'+academy+'_2026-10';
  const booking='olli_booking_owner_month_snapshot_v1:'+academy+':2026-10';
  const status='olli_consultation_verified_status_v2_'+academy+'|id:'+student+'|2026-10';
  const rows='olli_consultation_rows_cache_v1_'+academy;
  const studentSchedule='olli_pc_student_info_schedule_v1:'+academy+':account:'+student;
  const phone='olli_phone_student_info_local_v1:'+academy+':kinder:'+student;
  const chat='olli_team_chat_cache_v1:'+academy;
  const material='olli_team_material_requests_cache_v1:'+academy;
  const oldRows={
    [schedule]:{academy_id:academy,week_start:'2026-10-05',cached_at:old,data:{}},
    [monthly]:{cached_at:old,attendance:[]},
    [calendar]:{academy_id:academy,year_month:'2026-10',cached_at:old,days:[]},
    [booking]:{version:1,academyId:academy,month:'2026-10',savedAt:Date.parse(old),settings:{},rows:[]},
    [status]:{status:'ready',feedbackId:1,checkedAt:old},
    [rows]:{academy_id:academy,cached_at:old,rows:[]},
    [studentSchedule]:{student_id:student,cached_at:old,enrollments:[],pickups:[]},
    [phone]:{academyId:academy,division:'kinder',studentId:student,loaded:true,cachedAt:old,enrollments:[],pickups:[],assignments:[],teachers:[]},
    [chat]:{academy_id:academy,account_id:'account',schema_version:1,cached_at:old,messages:[{id:1}]},
    [material]:{academy_id:academy,account_id:'account',cached_at:old,items:[],summary:{}}
  };
  const fetchedPast='olli_schedule_week_cache_v1_'+academy+'_2026-09-07';
  const protectedChat='olli_team_chat_archive_cache_v1:'+academy;
  const freshValue={academy_id:academy,week_start:'2026-09-07',cached_at:fresh,data:{}};
  const unsafeChat={academy_id:academy,account_id:'account',cached_at:old,messages:[{id:1,pending:true}]};
  const initial={...protectedValues,...Object.fromEntries(Object.entries(oldRows).map(([k,v])=>[k,JSON.stringify(v)])),
    [fetchedPast]:JSON.stringify(freshValue),[protectedChat]:JSON.stringify(unsafeChat)};
  const {ctx,store}=sandbox(initial);
  assert.equal(ctx.pruneOlliAttendanceReadCaches(now),Object.keys(oldRows).length);
  for(const key of Object.keys(oldRows)) assert.equal(store.getItem(key),null,key);
  assert.equal(store.getItem(fetchedPast),initial[fetchedPast]);
  assert.equal(store.getItem(protectedChat),initial[protectedChat]);
  assert.equal(ctx.pruneOlliAttendanceReadCaches(Date.parse(fresh)+14*86400000),1);
  assert.equal(store.getItem(fetchedPast),null);
});

test('only expired server-verified feedback envelopes without a queue are eligible',()=>{
  const now=Date.parse('2026-12-24T00:00:00Z');
  const student='22222222-2222-2222-2222-222222222222';
  const key=(id,feature)=>'olli:v1:record:'+academy+':'+student+':'+id+':'+feature;
  const row=(id,feature,days,status='synced')=>{
    const at=new Date(now-days*86400000).toISOString();
    return {schema_version:1,feature,academy_id:academy,student_id:student,record_id:id,
      sync_status:status,retry_count:0,last_synced_at:at,local_updated_at:at,
      data:{id:123,academy_id:academy,student_id:student,client_record_id:id,content:'saved feedback',feedback_type:'class'}};
  };
  const expired=key('expired','general_feedback'),fresh=key('fresh','general_feedback');
  const growth=key('growth','growth_feedback'),unsynced=key('unsynced','general_feedback');
  const summary=key('summary','summary_feedback'),invalid=key('invalid','general_feedback');
  const initial={
    [expired]:JSON.stringify(row('expired','general_feedback',14)),
    [fresh]:JSON.stringify(row('fresh','general_feedback',13)),
    [growth]:JSON.stringify(row('growth','growth_feedback',59)),
    [summary]:JSON.stringify(row('summary','summary_feedback',31)),
    [unsynced]:JSON.stringify(row('unsynced','general_feedback',100,'pending')),
    [invalid]:JSON.stringify({...row('invalid','general_feedback',100),retry_count:1}),
    [pending]:JSON.stringify([{status:'blocked'}])
  };
  const {ctx,store}=sandbox(initial);
  assert.equal(ctx.pruneOlliAttendanceReadCaches(now),0);
  store.setItem(pending,'invalid');
  assert.equal(ctx.pruneOlliAttendanceReadCaches(now),0);
  store.setItem(pending,'[]');
  assert.equal(ctx.pruneOlliAttendanceReadCaches(now),2);
  for(const k of [expired,summary]) assert.equal(store.getItem(k),null);
  for(const k of [fresh,growth,unsynced,invalid]) assert.equal(store.getItem(k),initial[k]);
});

test('midnight and restart never delete old or malformed LIVE sessions',()=>{
  const root=path.resolve(__dirname,'../apps/mobile');
  const manifest=fs.readFileSync(path.join(root,'olli-pwa-manifest.js'),'utf8');
  assert.doesNotMatch(manifest,/pruneStalePhoneKcfLiveSessions|localStorage\.removeItem/);
  const source=fs.readFileSync(path.join(root,'olli-kcf-daily-chat-reset.js'),'utf8');
  const key='olli_kcf_live_session_v1_'+academy;
  const oldSession=JSON.stringify({dateKey:'2026-12-23',items:[{id:'draft',saved:false,resultText:'retain'}]});
  const {ctx,store}=sandbox({[key]:oldSession,[key+'-malformed']:'malformed'});
  let day='2026-12-23',checks=0;
  ctx.getTodayFeedbackDateKey=()=>day;
  ctx.cleanupKinderChatFeedbackPhoneLocalRetention=()=>checks++;
  ctx.setTimeout=()=>1;ctx.clearTimeout=()=>{};
  ctx.document={addEventListener:()=>{},hidden:false};ctx.addEventListener=()=>{};
  vm.runInContext(source,ctx);
  assert.equal(store.getItem(key),oldSession);
  day='2026-12-24';
  assert.equal(ctx.OlliKcfDailyChatReset.check(),true);
  assert.equal(checks,1);
  assert.equal(store.getItem(key),oldSession);
  assert.equal(store.getItem(key+'-malformed'),'malformed');
});
