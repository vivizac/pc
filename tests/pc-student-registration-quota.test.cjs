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
function build({preFails=false,postFails=false,remoteFails=false,queueFails=false,cleanupFails=false,recoverLocalQuota,verificationFails=false,stale=false,feature='student_profile',optIn=true}={}) {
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
  return {count,run:()=>save(feature,{forceCommon:true,allowServerWithoutLocal:optIn,recoverLocalQuota,data:payload})};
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
 const ensure=new Function('requireOlliAcademyId','normalizeStudentObject','uid','postStudentWithColumnFallback','supabaseRowToStudent','mergeStudentInfoPreservingLocal','saveStudent','window','getOlliCurrentAcademyId','isStudentRosterQuotaError',
 operations.slice(begin,end)+'\nreturn ensureStudentSavedToSupabase;')(
 ()=>identity.academyId,x=>x,()=>identity.studentId,async(s,o)=>{o.registrationSaveStatus.serverSaved=true;o.registrationSaveStatus.localSaved=true;return [s];},x=>x,(x,y)=>({...x,...y}),async()=>{throw quota();},{},()=>identity.academyId,e=>e.name==='QuotaExceededError');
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

test('verified profile cache retries after verified cleanup without redoing the server write',async()=>{
 let attempts=0;
 const x=build({preFails:true,postFails:true,recoverLocalQuota:async()=>{attempts++;return 1;}});
 const r=await x.run();
 assert.equal(attempts,1);
 assert.equal(r.localSaved,true);
 assert.equal(r.localSaveError,null);
 assert.equal(x.count.local,3);
 assert.equal(x.count.remote,1);
 assert.equal(x.count.queue,0);
});

test('verified roster survives quota in the current academy and is repaired by a later write',()=>{
 const source=read('packages/common/olli-data-students.js');
 const begin=source.indexOf('function getStudentsStorageKey(');
 const end=source.indexOf('function getStudentStatus(',begin);
 assert.ok(begin>=0&&end>begin);
 let academyId='academy-a',version=1,full=true;
 const disk=new Map([['students_academy-a',JSON.stringify([{id:'previous',academy_id:'academy-a',type:'kinder'}])]]);
 const localStorage={getItem:key=>disk.get(key)??null,setItem(key,value){if(full)throw quota();disk.set(key,value);}};
 const context={captureToken:()=>({academyId,contextVersion:version}),
  isTokenCurrent:t=>t.academyId===academyId&&t.contextVersion===version};
 const roster=new Function('STUDENTS_KEY','window','localStorage','getOlliCurrentAcademyId','normalizeStudentObject','isOlliSoftDeletedRow','unmarkDeletedStudentId',
  source.slice(begin,end)+';return {getAllStudents,setAllStudents,saveStudent,findStudentById,getVerifiedStudentRosterInMemory};'
 )('students',{OlliStorageCore:{AcademyContext:context}},localStorage,()=>academyId,x=>x,()=>false,()=>{});
 const registered={...payload,type:'kinder'};
 assert.throws(()=>roster.saveStudent(registered,{skipRemote:true,keepVerifiedRosterInMemory:true}),{name:'QuotaExceededError'});
 assert.equal(roster.findStudentById(payload.id).id,payload.id);
 assert.equal(JSON.parse(disk.get('students_academy-a')).length,1);
 assert.throws(()=>roster.setAllStudents([{...registered,id:'unverified'}]),{name:'QuotaExceededError'});
 assert.equal(roster.findStudentById('unverified'),null);
 full=false;
 roster.setAllStudents(roster.getAllStudents(),{keepVerifiedRosterInMemory:true});
 assert.equal(roster.getVerifiedStudentRosterInMemory(),null);
 assert.equal(JSON.parse(disk.get('students_academy-a')).length,2);
 full=true;
 assert.throws(()=>roster.setAllStudents([{...registered,id:'later'}],{keepVerifiedRosterInMemory:true}),{name:'QuotaExceededError'});
 academyId='academy-b';version++;
 assert.deepEqual(roster.getAllStudents(),[]);
 academyId='academy-a';version++;
 assert.equal(roster.findStudentById('later'),null);
});

test('refresh returns the server roster to the UI when only the disk write fails',async()=>{
 const begin=operations.indexOf('async function loadStudentsFromSupabase(');
 const end=operations.indexOf('let olliStudentSyncInFlight',begin);
 const ctx={
  isSupabaseConfigured:()=>true,getOlliCurrentAcademyId:()=>identity.academyId,
  getAllStudents:()=>memory||[],window:{},flushPendingStudentStatuses:async()=>{},
  loadStudentRowsFromSecureServer:async()=>[{...payload,type:'kinder'}],
  getPendingStudentStatusMap:()=>({}),isOlliSoftDeletedRow:()=>false,supabaseRowToStudent:x=>x,
  getStudentStatus:()=> 'active',unmarkDeletedStudentId:()=>{},mergeStudentInfoPreservingLocal:(_l,r)=>r,
  getVerifiedStudentRosterInMemory:()=>memory,
  setAllStudents:(list,opts)=>{assert.equal(opts.keepVerifiedRosterInMemory,true);memory=list;throw quota();},
  isStudentRosterQuotaError:e=>e.name==='QuotaExceededError'
 };
 let memory=null;
 const run=new Function(...Object.keys(ctx),operations.slice(begin,end)+';return loadStudentsFromSupabase;')(...Object.values(ctx));
 const out=await run({skipLifecycleSync:true});
 assert.deepEqual(out,{changed:true,localSaved:false});
 assert.equal(memory[0].id,payload.id);
});

test('student soft delete opts into the same verified server path when local storage is full',async()=>{
 const x=build({feature:'student_soft_delete',preFails:true,postFails:true});
 const r=await x.run();
 assert.equal(r.serverSaved,true);
 assert.equal(r.verified,true);
 assert.equal(r.localSaved,false);
 assert.equal(x.count.remote,1);
 assert.equal(x.count.queue,0);
 const defaultPath=build({feature:'student_soft_delete',preFails:true,optIn:false});
 await assert.rejects(defaultPath.run(), {name:'QuotaExceededError'});
 assert.equal(defaultPath.count.remote,0);
});

test('an unverified server deletion keeps the open roster and does not write a local backup',async()=>{
 const begin=operations.indexOf('async function deleteStudentById(');
 const end=operations.indexOf('\nasync function confirmDeleteSelectedStudent(',begin);
 const events=[];
 let verified=false;
 const student={id:'test-student'};
 const ctx={
  findStudentById:()=>student,capturePcStudentDeletionContext:()=>()=>true,
  async deactivateStudentInSupabase(){events.push('server');if(!verified)throw Error('rejected');},
  applyConfirmedPcStudentDeletion:ids=>events.push(['roster',ids]),
  alert:()=>events.push('failed'),closeStudentActionMenu(){},
  currentMemoStudent:null,selectedStudentIds:new Set(),updateRecordHeaderUI(){},
  async loadRecords(){events.push('refresh');},document:{getElementById:()=>null}
 };
 const run=new Function(...Object.keys(ctx),operations.slice(begin,end)+';return deleteStudentById;')(...Object.values(ctx));
 await run(student.id);
 assert.deepEqual(events,['server','failed']);
 events.length=0;
 verified=true;
 await run(student.id);
 assert.deepEqual(events,['server',['roster',[student.id]],'refresh']);
});

test('a failed local backup preserves original student notes',()=>{
 const foundation=read('apps/pc/olli-data-foundation.js');
 const begin=foundation.indexOf('function backupAndRemoveStudentLocalData(');
 const end=foundation.indexOf('\nconst RISK_NOTIFICATIONS_KEY',begin);
 const removed=[];
 const run=new Function('ELEMENTARY_MEMO_PREFIX','ELEMENTARY_ANALYSIS_PREFIX','KINDER_MEMO_PREFIX','getOlliCurrentAcademyId',
  'readRawLocalValue','getDeletedStudentBackupKey','localStorage','console',foundation.slice(begin,end)+';return backupAndRemoveStudentLocalData;'
 )('memo:','analysis:','kinder:',()=> 'academy',()=> 'unsynced-note',()=> 'backup',
   {setItem(){throw quota();},removeItem:k=>removed.push(k)},{warn(){}});
 assert.equal(run('student'),null);
 assert.deepEqual(removed,[]);
});
