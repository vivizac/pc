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
