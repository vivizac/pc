'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../pc-timetable.js'),'utf8');
const remove=source.slice(source.indexOf('  async function removeSelectedEnrollment('),source.indexOf('  function studentInfoPanelHtml('));
const today='2026-12-11';
function fixture({date='2027-01-03',start='2026-09-01',end='',fromTimetable=true,changes=[],confirm=true}={}){
 const row={id:'e',student_id:'s',weekday:1,time_slot:5,class_group:'A',effective_from:start,effective_to:end};
 const calls=[],alerts=[],prompts=[],notifications=[],state={dialog:{kind:'regularSettings',studentId:'s',sourceEnrollmentId:'e',effectiveDate:date,fromTimetable},saving:false};
 let academy='a';let beforeSave=()=>{};
 const context={state,clean:v=>String(v??'').trim(),studentById:()=>({name:'테스트 학생'}),studentEnrollments:()=>[row],todayKey:()=>today,
 validLifecycleDate:x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x,
 weekdayLabel:()=> '월',scheduleSlotLabel:()=> '5시',divisionOf:()=> 'kinder',koreanDate:x=>x,changes:()=>changes,
 currentSyncAcademyId:()=>academy,alert:x=>alerts.push(x),notify:x=>notifications.push(x),global:{confirm:x=>{prompts.push(x);return confirm;}},
 withSaving:async fn=>{beforeSave();try{return await fn()}catch(e){alerts.push(e.message);return null}},
 service:{removeEnrollment:async(...a)=>{calls.push(['remove',...a]);return {ok:true}},cancelChange:async id=>{calls.push(['cancel',id]);return {ok:true}}}};
 vm.runInNewContext(remove+'\nthis.remove=removeSelectedEnrollment;',context);
 return {run:()=>context.remove('e'),calls,alerts,prompts,notifications,changes,setBeforeSave:f=>beforeSave=f,switchAcademy:()=>academy='b'};
}
test('future selected calendar date is transmitted unchanged instead of today',async()=>{
 const f=fixture();await f.run();assert.deepEqual(f.calls,[['remove','s','e','2027-01-03']]);assert.match(f.prompts[0],/2027-01-03/);assert.match(f.prompts[0],/이전 시간표/);assert.match(f.notifications[0],/삭제 예약/);
});
test('today deletion and sidebar behavior remain supported',async()=>{
 for(const opts of [{date:today},{fromTimetable:false}]){
  const f=fixture(opts);await f.run();assert.deepEqual(f.calls,[['remove','s','e',today]]);
 }
 const f=fixture({fromTimetable:false,start:'2027-01-05'});await f.run();assert.deepEqual(f.calls,[['remove','s','e','2027-01-05']]);
});
test('past, invalid or out-of-period selected dates cannot mutate any data',async()=>{
 for(const opts of [{date:'2026-11-30'},{date:'2027-02-30'},{date:'2027-01-03',start:'2027-01-04'},{date:'2027-01-03',end:'2027-01-02'}]){
  const f=fixture(opts);await f.run();assert.deepEqual(f.calls,[]);assert.equal(f.alerts.length,1);
 }
});
test('a pending source change is not implicitly canceled',async()=>{
 const f=fixture({changes:[{id:'move',status:'scheduled',source_enrollment_id:'e',effective_date:'2027-02-01'}]});await f.run();assert.deepEqual(f.calls,[]);assert.match(f.alerts[0],/기존 예약/);
});
test('pending target cancellation is only allowed on its own start date',async()=>{
 const c={id:'move',status:'scheduled',target_enrollment_id:'e',effective_date:'2027-01-03',change_type:'move'};
 const later=fixture({date:'2027-01-10',start:'2027-01-03',changes:[c]});await later.run();assert.deepEqual(later.calls,[]);
 const start=fixture({start:'2027-01-03',changes:[c]});await start.run();assert.deepEqual(start.calls,[['cancel','move']]);assert.match(start.prompts[0],/기존 수업으로/);
});
test('canceled confirmation and academy switch never write',async()=>{
 const f=fixture({confirm:false});await f.run();assert.deepEqual(f.calls,[]);
 const g=fixture();g.setBeforeSave(()=>g.switchAcademy());await g.run();assert.deepEqual(g.calls,[]);assert.match(g.alerts[0],/학원이 변경/);
});
test('newly linked reservation during save does not get canceled or overwritten',async()=>{
 const f=fixture();f.setBeforeSave(()=>f.changes.push({id:'new',status:'scheduled',source_enrollment_id:'e'}));await f.run();assert.deepEqual(f.calls,[]);
});
test('future deletion is presented with the existing cancellation action',()=>{assert.match(source,/삭제 예약<\/span>/);assert.match(source,/data-tt-cancel-change/);});
