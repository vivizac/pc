const assert=require('node:assert/strict');
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../packages/common/olli-auth-account-session.js'),'utf8');
const fn=source.slice(source.indexOf('function listOlliAttendanceReadCaches('),source.indexOf('function isOlliAcademyIdentityConsistent('));
function storage(values,limit,failKey){
 const map=new Map(Object.entries(values));
 return {map,get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k),setItem(k,v){const next=new Map(map);next.set(k,String(v));if((failKey&&k===failKey&&v==='new')||[...next].reduce((n,[a,b])=>n+a.length+b.length,0)>limit){const e=new Error('quota');e.name='QuotaExceededError';throw e}map.set(k,String(v))}};
}
function run(store,values){new Function('localStorage',fn+'\nwriteOlliAcademyContextKeys('+JSON.stringify(values)+');')(store)}
const key='olli_current_academy_name',id='olli_current_academy_id',pending='olli:v1:academy:old:sync_queue';
let s=storage({[id]:'old',[key]:'short',[pending]:'do not delete'},10000);
run(s,{[id]:'new',[key]:'long name'});assert.equal(s.getItem(id),'new');assert.equal(s.getItem(pending),'do not delete');
s=storage({[id]:'old',[key]:'short',[pending]:'do not delete'},10000,key);
assert.throws(()=>run(s,{[id]:'new',[key]:'new'}));assert.equal(s.getItem(id),'old');assert.equal(s.getItem(key),'short');assert.equal(s.getItem(pending),'do not delete');
const diagnostic='olli:v1:academy:old:storage_diagnostics';
const logs=JSON.stringify(Array.from({length:30},(_,i)=>({issue_id:String(i),error_code:'TEST',error_message:'x'.repeat(30)})));
const original={[id]:'old',[key]:'short',[pending]:'do not delete',[diagnostic]:logs};
const limit=Object.entries(original).reduce((n,[a,b])=>n+a.length+b.length,0);
s=storage(original,limit);run(s,{[id]:'new',[key]:'longer name'});assert.equal(s.getItem(key),'longer name');assert.equal(JSON.parse(s.getItem(diagnostic)).length,20);assert.equal(s.getItem(pending),'do not delete');

const academy='11111111-1111-1111-1111-111111111111';
const weekKey='olli_attendance_week_cache_v1_'+academy+'_2026-11-30';
const monthKey='olli_attendance_month_cache_v1_'+academy+'_2026-12';
const snapshots={[id]:'old',[key]:'short',[pending]:'do not delete',[weekKey]:JSON.stringify({academy_id:academy,week_start:'2026-11-30',cached_at:'2026-11-30T00:00:00Z',week:{items:['x'.repeat(200)]}}),[monthKey]:JSON.stringify({academy_id:academy,year_month:'2026-12',cached_at:'2026-12-08T00:00:00Z',attendance:[]})};
const snapshotLimit=Object.entries(snapshots).reduce((n,[a,b])=>n+a.length+b.length,0);
s=storage(snapshots,snapshotLimit);run(s,{[id]:'new',[key]:'longer name'});assert.equal(s.getItem(weekKey),null);assert.equal(s.getItem(monthKey),snapshots[monthKey]);assert.equal(s.getItem(pending),'do not delete');

console.log('academy context transaction tests passed');
