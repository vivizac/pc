'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ui=fs.readFileSync(path.join(__dirname,'../pc-timetable.js'),'utf8');
const service=fs.readFileSync(path.join(__dirname,'../pc-timetable-service.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../pc-timetable.css'),'utf8');
const dates=['2026-12-24','2026-12-25','2026-12-31'];
const student='one', item={id:'p1',student_id:student,class_time:4,student_name:'학생',pickup_label:'장소',pickup_time:'15:30',dropoff_label:'집'};
function harness({regular=[{id:'r1',student_id:student,time_slot:4}],move={},absence={},makeup=[],cancellations=[]}={}){
 const state={data:{pickup_day_cancellations:cancellations}};
 const ctx={state,clean:v=>String(v??'').trim(),dateKey:v=>typeof v==='string'?v:v.toISOString().slice(0,10),isToday:v=>(typeof v==='string'?v:v.toISOString().slice(0,10))===dates[0],
   slotRegulars:d=>d==='kinder'?regular:[],slotMakeups:d=>d==='kinder'?makeup:[],
   temporaryMoveSource:r=>move[r.id],oneTimeSessions:()=>[],classGroupOf:()=> 'A',
   timetableAttendanceSessionStatus:(id,date,time)=>absence[time]||'present',
   slotPickups:()=>[item],movedSourcePickups:()=>[],isHolidayDate:()=>false,
   isTimetableNewCard:()=>false,esc:String,pickupTimeLabel:String};
 vm.runInNewContext(ui.slice(ui.indexOf('  function isPickupCancelledOn('),ui.indexOf('  function pickupGridHtml('))+'\nthis.reason=pickupExclusionReason;this.html=pickupCellHtml;',ctx);
 return ctx;
}
test('date-only move excludes both directions with the existing absent card style',()=>{
 const h=harness({move:{r1:{session_date:dates[1]}}});
 assert.match(h.reason(item,dates[0],4),/일시변경/);
 assert.match(h.html(new Date(dates[0]+'T00:00:00Z'),4),/olliTtPickupAbsent/);
 assert.match(css,/\.olliTtPickupCard\.olliTtPickupAbsent::before/);
 assert.equal(h.reason(item,dates[2],4),'');
});
test('return from move, same-day move and a real class in the slot preserve transport',()=>{
 assert.equal(harness().reason(item,dates[0],4),'');
 assert.equal(harness({move:{r1:{session_date:dates[0]}}}).reason(item,dates[0],4),'');
 assert.equal(harness({move:{r1:{session_date:dates[1]}},makeup:[{student_id:student,status:'scheduled'}]}).reason(item,dates[0],4),'');
 assert.match(harness({move:{r1:{session_date:dates[1]}},makeup:[{student_id:student,status:'cancelled'}]}).reason(item,dates[0],4),/일시변경/);
 assert.equal(harness({regular:[{id:'r1',student_id:student,time_slot:4},{id:'r2',student_id:student,time_slot:4}],move:{r1:{session_date:dates[1]}}}).reason(item,dates[0],4),'');
});
test('ordinary absence unchanged; manual cancel is exact student/date/class time and independent of attendance',()=>{
 assert.match(harness({absence:{4:'absent'}}).reason(item,dates[0],4),/결석/);
 const h=harness({cancellations:[{student_id:student,pickup_date:dates[0],class_time:4}]});
 assert.equal(h.reason(item,dates[0],4),'당일 픽업 취소');
 assert.equal(h.reason(item,dates[2],4),'');
 assert.equal(h.reason({...item,class_time:5},dates[0],5),'');
 assert.equal(h.reason({...item,student_id:'two'},dates[0],4),'');
});
test('manual action uses exact clicked occurrence; date/session guards and server-first save',async()=>{
 const calls=[],state={dialog:{kind:'pickupManage',pickupId:'p1',pickupDate:dates[0],effectiveDate:dates[2]},data:{}};
 let session='session-a',academy='a';
 const ctx={state,pickups:()=>[item],clean:String,todayKey:()=>dates[0],
   pickupActiveOn:()=>true,parseDate:String,global:{confirm:()=>true},
   localStorage:{getItem:()=>session},service:{currentAcademyId:()=>academy,
    setPickupDayCancellation:async (...args)=>{calls.push(args);return {ok:true};}},
   withSaving:async fn=>fn(),notify:()=>{}};
 vm.runInNewContext(ui.slice(ui.indexOf('  async function setPickupDayCancellation('),ui.indexOf('  async function removePickup() {'))+'\nthis.run=setPickupDayCancellation;',ctx);
 await ctx.run(true);await ctx.run(false);
 assert.deepEqual(calls,[['p1',dates[0],true],['p1',dates[0],false]]);
 state.dialog.pickupDate=dates[2];await ctx.run(true);assert.equal(calls.length,2);
 state.dialog.pickupDate=dates[0];state.data.pickup_day_cancellations_unavailable=true;await ctx.run(true);assert.equal(calls.length,2);
 assert.match(service,/rpc\('olli_schedule_set_pickup_day_cancelled'/);
 assert.match(service,/if \(result\?\.ok !== true\) throw/);
 assert.match(ui,/dayPickupButton\.addEventListener\('click'/);
});
