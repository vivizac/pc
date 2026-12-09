'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const core=read('apps/pc/olli-storage-core.js');
const operations=read('apps/pc/olli-data-student-operations.js');
const modal=read('apps/pc/olli-record-memo-storage.js');
const quota=()=>Object.assign(new Error('Failed to execute setItem: exceeded the quota'),{name:'QuotaExceededError'});
const identity={academyId:'academy-a',studentId:'student-a'};
const payload={id:'student-a',academy_id:'academy-a',name:'test',lesson_day:'',lesson_time:''};
function build({preFails=false,postFails=false,remoteFails=false,queueFails=false,cleanupFails=false,verificationFails=false,stale=false,feature='student_profile',optIn=true}={}) {
  const begin=core.indexOf('    async function save(feature, input) {');
  const end=core.indexOf('\n    function load(feature, input)',begin);
  assert.ok(begin>=0 && end>begin);
  const count={local:0,remote:0,queue:0};
  const spec={feature,local:{enabled:true},persistence:'server_source',server:{table:'students',operation:'upsert'},verification:{mode:'custom_returned_row'}};
  const save=new Function('FeatureRegistry','FeatureFlags','assertFeaturePermission','resolveIdentity','AcademyContext','createId','cloneValue','LocalStore','ServerAdapter','clearMatchingQueue','SyncQueue','Diagnostics','classifyError','nowIso',
    core.slice(begin,end)+'\nreturn save;')(
    {require:()=>spec},{get:()=> 'common'},()=>{},()=>identity,
    {captureToken:()=>({contextVersion:1}),isTokenCurrent:()=>!stale},()=> 'mutation',x=>x,
    {write(){count.local++;if((count.local===1&&preFails)||(count.local===2&&postFails))throw quota();return {local_updated_at:'now'};}},
    {write:async()=>{count.remote++;if(remoteFails)throw new Error('offline');return [payload];},verifyReturnedRow:()=>{if(verificationFails)throw new Error('mismatched row');return {verified:true,row:payload};}},
    ()=>{if(cleanupFails)throw quota();},{enqueue(){count.queue++;if(queueFails)throw quota();}},
    {record(){if(queueFails)throw quota();}},()=> 'NETWORK_OFFLINE',()=> 'now');
  return {count,run:()=>save(feature,{forceCommon:true,allowServerWithoutLocal:optIn,data:payload})};
}
test('student saves remotely even when both local writes exceed quota, with no retry queue',async()=>{
 const x=build({preFails:true,postFails:true});const r=await x.run();
 assert.equal(r.serverSaved,true);assert.equal(r.verified,true);assert.equal(r.localSaved,false);
 assert.equal(r.pending,false);assert.equal(r.serverRow.id,payload.id);assert.equal(x.count.remote,1);assert.equal(x.count.queue,0);
});
test('successful server save remains success when only post-write or queue cleanup fails',async()=>{
 for(const config of [{postFails:true},{cleanupFails:true}]){
  const x=build(config),r=await x.run();assert.equal(r.serverSaved,true);assert.equal(x.count.queue,0);
  assert.ok(r.localSaveError||r.queueCleanupError);
 }
});
test('network failure and full device queue are distinct from verified server success',async()=>{
 const x=build({preFails:true,remoteFails:true,queueFails:true}),r=await x.run();
 assert.equal(r.serverSaved,false);assert.equal(r.localSaved,false);assert.equal(r.queued,false);assert.equal(r.pending,false);assert.equal(r.verified,false);
});
test('server failure with successful device write remains queued, not verified',async()=>{
 const x=build({remoteFails:true}),r=await x.run();assert.equal(r.serverSaved,false);assert.equal(r.localSaved,true);assert.equal(r.queued,true);
});
test('wrong or stale server response is never shown as verified',async()=>{
 for(const config of [{verificationFails:true},{stale:true}]){
  const x=build(config),r=await x.run();assert.equal(r.serverSaved,false);assert.equal(r.verified,false);
 }
});
test('observation and non-opt-in student writes retain prewrite failure behavior',async()=>{
 for(const config of [{feature:'observation_note'},{optIn:false}]){
  const x=build({...config,preFails:true});await assert.rejects(x.run(),{name:'QuotaExceededError'});assert.equal(x.count.remote,0);
 }
});
test('server-confirmed registration survives student-list quota failure',async()=>{
 const begin=operations.indexOf('async function ensureStudentSavedToSupabase(');
 const end=operations.indexOf('\nasync function loadStudentRowsFromSecureServer(',begin);
 assert.ok(begin>=0 && end>begin);
 const ensure=new Function('requireOlliAcademyId','normalizeStudentObject','uid','postStudentWithColumnFallback','supabaseRowToStudent','mergeStudentInfoPreservingLocal','saveStudent',
 operations.slice(begin,end)+'\nreturn ensureStudentSavedToSupabase;')(
 ()=>identity.academyId,x=>x,()=>identity.studentId,async(s,o)=>{o.registrationSaveStatus.serverSaved=true;o.registrationSaveStatus.localSaved=true;return [s];},x=>x,(x,y)=>({...x,...y}),async()=>{throw quota();});
 const status={};const r=await ensure(payload,{registrationSaveStatus:status});
 assert.equal(r.id,payload.id);assert.equal(status.serverSaved,true);assert.equal(status.localSaved,false);
});
test('registration rejects unverified server rows even if legacy pending result is truthy',async()=>{
 const begin=operations.indexOf('async function postStudentWithColumnFallback(');
 const end=operations.indexOf('\nasync function saveStudentToSupabase(',begin);
 assert.ok(begin>=0 && end>begin);
 const post=new Function('studentToSupabasePayload','saveOlliData','isOlliPendingCommonSaveResult','makeOlliPendingRow','recordOlliStorageIssue',
 operations.slice(begin,end)+'\nreturn postStudentWithColumnFallback;')(
 x=>x,async(feature,input)=>{assert.equal(input.allowServerWithoutLocal,true);return {serverSaved:false,localSaved:true,pending:true,queued:true};},()=>true,()=>payload,()=>{});
 const status={};
 await assert.rejects(post(payload,{registrationSaveStatus:status}));
 assert.equal(status.serverSaved,false);assert.equal(status.localSaved,true);assert.equal(status.queued,true);
});
test('registration alerts separate server and device status and reuse student id',()=>{
 assert.ok(modal.includes('서버 저장 완료\\n기기 저장 실패'));
 assert.ok(modal.includes('서버 저장 미확인'));
 assert.match(modal,/previouslyRegistered\?\.id \|\| previousAttempt\?\.id \|\| uid\(\)/);
 assert.match(modal,/if \(pcStudentRegistrationInFlight\) return;/);
 assert.match(modal,/ensureStudentSavedToSupabase\(newStudent, \{ registrationSaveStatus \}\)/);
});
