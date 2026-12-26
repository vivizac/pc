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
const dateKey=v=>typeof v==='string'?v:v.toISOString().slice(0,10);
const student='one', item={id:'p1',student_id:student,class_time:4,student_name:'학생',pickup_label:'장소',pickup_time:'15:30',dropoff_label:'집'};
function harness({regular=[{id:'r1',student_id:student,time_slot:4}],move={},absence={},makeup=[],cancellations=[],pickupRows=[item]}={}){
 const state={data:{pickup_day_cancellations:cancellations}};
 const ctx={state,clean:v=>String(v??'').trim(),dateKey,isToday:v=>dateKey(v)===dates[0],
   slotRegulars:d=>d==='kinder'?regular:[],slotMakeups:d=>d==='kinder'?makeup:[],
   temporaryMoveSource:(r,date)=>move[dateKey(date)+'|'+r.id]||(dateKey(date)===dates[0]?move[r.id]:null),oneTimeSessions:()=>[],classGroupOf:()=> 'A',
   timetableAttendanceSessionStatus:(id,date,time)=>absence[dateKey(date)+'|'+id+'|'+time]||(dateKey(date)===dates[0]?absence[time]:'')||'present',
   slotPickups:()=>pickupRows,movedSourcePickups:()=>[],isHolidayDate:()=>false,
   isTimetableNewCard:()=>false,esc:String,pickupTimeLabel:String};
 vm.runInNewContext(ui.slice(ui.indexOf('  function isPickupCancelledOn('),ui.indexOf('  function pickupGridHtml('))+'\nthis.reason=pickupExclusionReason;this.html=pickupCellHtml;this.memo=pickupCancellationMemoHtml;this.direction=pickupDirectionStatus;',ctx);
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
   pickupActiveOn:()=>true,parseDate:String,pickupDirectionStatus:()=>({hasArrival:true,hasDropoff:true}),global:{confirm:()=>true},
   localStorage:{getItem:()=>session},service:{currentAcademyId:()=>academy,
    setPickupDayCancellation:async (...args)=>{calls.push(args);return {ok:true};}},
   withSaving:async fn=>fn(),notify:()=>{}};
 vm.runInNewContext(ui.slice(ui.indexOf('  async function setPickupDayCancellation('),ui.indexOf('  async function removePickup() {'))+'\nthis.run=setPickupDayCancellation;',ctx);
 await ctx.run('arrival',true);await ctx.run('dropoff',false);
 assert.deepEqual(calls,[['p1',dates[0],'arrival',true],['p1',dates[0],'dropoff',false]]);
 state.dialog.pickupDate=dates[2];await ctx.run('arrival',true);assert.equal(calls.length,2);
 state.dialog.pickupDate=dates[0];state.data.pickup_day_cancellations_unavailable=true;await ctx.run('arrival',true);assert.equal(calls.length,2);
 assert.match(service,/rpc\('olli_schedule_set_pickup_day_cancelled_v2'/);
 assert.match(service,/if \(result\?\.ok !== true\) throw/);
 assert.match(ui,/button\.addEventListener\('click', \(\) => setPickupDayCancellation\(button.dataset.ttPickupDayDirection/);
});

const cancellation=(arrival,dropoff)=>({student_id:student,pickup_date:dates[0],class_time:4,arrival_cancelled:arrival,dropoff_cancelled:dropoff});
const lesson={student_id:student,student_name:'테스트 학생',time_slot:4};
test('arrival and dropoff independently cancel, only fully excluded pickup strikes',()=>{
 const a=harness({cancellations:[cancellation(true,false)]});
 assert.equal(a.reason(item,dates[0],4),'');
 assert.doesNotMatch(a.html(new Date(dates[0]+'T00:00:00Z'),4),/olliTtPickupAbsent/);
 assert.match(a.memo(dates[0],[lesson],[]),/테스트 학생 등원만 픽업 취소/);
 assert.equal(a.memo(dates[2],[lesson],[]),'');
 assert.equal(a.memo(dates[0],[{...lesson,student_id:'another'}],[]),'');
 assert.equal(a.memo(dates[0],[{...lesson,time_slot:5}],[]),'');
 assert.equal(a.memo(dates[0],[],[]),'');
 assert.equal(a.memo(dates[0],[lesson,lesson],[lesson]).match(/등원만 픽업 취소/g).length,1);
 assert.equal(a.reason({...item,dropoff_label:''},dates[0],4),'당일 픽업 취소');
 const d=harness({cancellations:[cancellation(false,true)]});
 assert.equal(d.reason(item,dates[0],4),'');
 assert.match(d.memo(dates[0],[lesson],[]),/하원만 픽업 취소/);
 assert.equal(d.reason({...item,is_dropoff:true},dates[0],4),'당일 픽업 취소');
 const both=harness({cancellations:[cancellation(true,true)]});
 assert.equal(both.reason(item,dates[0],4),'당일 픽업 취소');
 assert.match(both.html(new Date(dates[0]+'T00:00:00Z'),4),/olliTtPickupAbsent/);
 assert.equal(both.memo(dates[0],[lesson],[]),'');
 assert.equal(harness().memo(dates[0],[lesson],[]),'');
 assert.match(ui,/\$\{memoHtml\}\$\{pickupMemoHtml\}/);
 assert.doesNotMatch(a.memo(dates[0],[lesson],[]),/data-tt-memo-card=/);
});
test('absence and dated moves still exclude all transport and suppress partial memo',()=>{
 const a=harness({cancellations:[cancellation(true,false)],absence:{4:'absent'}});
 assert.match(a.reason(item,dates[0],4),/결석/);
 assert.equal(a.memo(dates[0],[lesson],[]),'');
 const m=harness({cancellations:[cancellation(false,true)],move:{r1:{session_date:dates[1]}}});
 assert.match(m.reason(item,dates[0],4),/일시변경/);
 assert.equal(m.memo(dates[0],[{...lesson,id:'r1'}],[]),'');
});

test('historical, today and future dated absences strike exactly that occurrence',()=>{
 const past='2026-12-17', future='2026-12-28', other='2027-01-04';
 for(const day of [past,dates[0],future]){
   const h=harness({absence:{[day+'|'+student+'|4']:'absent'}});
   assert.equal(h.reason(item,day,4),(day===dates[0]?'오늘 ':'')+'결석 · 픽업 제외');
   const html=h.html(new Date(day+'T00:00:00Z'),4);
   assert.match(html,/olliTtPickupAbsent/);
   assert.match(html,/장소 15:30/);
   assert.match(html,/data-tt-pickup-manage="p1"/);
   assert.equal(h.reason(item,other,4),'');
   assert.equal(h.reason({...item,student_id:'two'},day,4),'');
   assert.doesNotMatch(h.html(new Date(other+'T00:00:00Z'),4),/olliTtPickupAbsent/);
 }
});
test('dated moves strike source only, even after or before today, not on a different date',()=>{
 for(const [origin,destination] of [['2026-12-17','2026-12-18'],['2026-12-28','2026-12-29']]){
   const h=harness({move:{[origin+'|r1']:{session_date:destination}}});
   assert.equal(h.reason(item,origin,4),'수업 일시변경 · 픽업 제외');
   assert.equal(h.reason(item,destination,4),'');
   assert.equal(h.reason(item,'2027-01-04',4),'');
   assert.equal(harness({move:{[origin+'|r1']:{session_date:destination}},makeup:[{student_id:student,status:'scheduled'}]}).reason(item,origin,4),'');
 }
});
test('past and future saved directional cancellations stay visible on pickup cards and class memo',()=>{
 for(const day of ['2026-12-17','2026-12-28']){
   const dated=(arrival,dropoff)=>({...cancellation(arrival,dropoff),pickup_date:day});
   const a=harness({cancellations:[dated(true,false)]});
   const aHtml=a.html(new Date(day+'T00:00:00Z'),4);
   assert.match(aHtml,/olliTtPickupDirectionCancelled">등원 취소/);
   assert.match(aHtml,/aria-label="하원">하/);
   assert.doesNotMatch(aHtml,/olliTtPickupAbsent/);
   assert.match(a.memo(day,[lesson],[]),/등원만 픽업 취소/);
   const d=harness({cancellations:[dated(false,true)]});
   const dHtml=d.html(new Date(day+'T00:00:00Z'),4);
   assert.match(dHtml,/aria-label="하원 취소"[^>]*>하×/);
   assert.match(dHtml,/장소 15:30/);
   assert.doesNotMatch(dHtml,/olliTtPickupAbsent/);
   assert.match(d.memo(day,[lesson],[]),/하원만 픽업 취소/);
   const both=harness({cancellations:[dated(true,true)]});
   assert.match(both.html(new Date(day+'T00:00:00Z'),4),/olliTtPickupAbsent/);
   for(const h of [a,d,both]){
     assert.doesNotMatch(h.html(new Date('2027-01-04T00:00:00Z'),4),/olliTtPickupAbsent|olliTtPickupDirectionCancelled/);
     assert.equal(h.memo('2027-01-04',[lesson],[]),'');
   }
   const absent=harness({cancellations:[dated(true,false)],absence:{[day+'|'+student+'|4']:'absent'}});
   const absentHtml=absent.html(new Date(day+'T00:00:00Z'),4);
   assert.match(absentHtml,/olliTtPickupAbsent/);
   assert.doesNotMatch(absentHtml,/olliTtPickupDirectionCancelled/);
   assert.equal(absent.memo(day,[lesson],[]),'');
   const unknown=harness({cancellations:[dated(true,false)],pickupRows:[{...item,pickup_direction_unknown:true}]});
   assert.doesNotMatch(unknown.html(new Date(day+'T00:00:00Z'),4),/olliTtPickupDirectionCancelled|olliTtPickupAbsent/);
 }
});

test('today-only controls share the existing pickup row and inline button style',()=>{
 const ctx=harness({cancellations:[cancellation(true,false)]});
 Object.assign(ctx,{pickups:()=>[item],scheduleSlotLabel:()=> '4시',todayKey:()=>dates[0],
   pickupActiveOn:()=>true,parseDate:String,pickupManageDirtyState:()=>({}),weekdayLabel:()=> '목',pickupScope:()=> 'weekly'});
 vm.runInNewContext(ui.slice(ui.indexOf('  function pickupManageDialogHtml('),ui.indexOf('  let timetableHistoryRuntime'))+'\nthis.dialog=pickupManageDialogHtml;',ctx);
 const form={pickupId:'p1',pickupDate:dates[0],pickupLabel:item.pickup_label,pickupTime:item.pickup_time,dropoffLabel:item.dropoff_label,dropoffTime:'17:00',effectiveDate:dates[0]};
 const markup=ctx.dialog(form);
 assert.match(markup,/olliTtPickupManageArrivalGrid[^>]*>[\s\S]*?data-tt-save-arrival[\s\S]*?data-tt-pickup-day-direction="arrival" data-tt-pickup-day-cancel="restore"[\s\S]*?오늘 등원 다시 이용/);
 assert.match(markup,/olliTtPickupManageDropoffGrid[^>]*>[\s\S]*?data-tt-register-dropoff[\s\S]*?data-tt-pickup-day-direction="dropoff" data-tt-pickup-day-cancel="cancel"[\s\S]*?오늘만 하원 취소/);
 assert.doesNotMatch(markup,/<strong>오늘만 픽업<\/strong>/);
 assert.doesNotMatch(ctx.dialog({...form,pickupDate:dates[2]}),/data-tt-pickup-day-cancel/);
 ctx.pickups=()=>[{...item,dropoff_label:''}];
 assert.doesNotMatch(ctx.dialog(form),/data-tt-pickup-day-direction="dropoff"/);
 ctx.pickups=()=>[{...item,is_dropoff:true}];
 assert.doesNotMatch(ctx.dialog(form),/data-tt-pickup-day-direction="arrival"/);
 assert.match(css,/olliTtPickupManageDialog \{ width: min\(650px/);
 assert.match(markup,/class="olliTtDialogPrimary danger olliTtPickupInlineAction" data-tt-pickup-day-direction="dropoff"/);
});
test('pickup edit and delete order and scoped outline styles follow the requested button states',()=>{
 const ctx=harness();
 Object.assign(ctx,{pickups:()=>[item],scheduleSlotLabel:()=> '4시',todayKey:()=>dates[0],
   pickupActiveOn:()=>true,parseDate:String,pickupManageDirtyState:()=>({}),weekdayLabel:()=> '목',pickupScope:()=> 'weekly'});
 vm.runInNewContext(ui.slice(ui.indexOf('  function pickupManageDialogHtml('),ui.indexOf('  let timetableHistoryRuntime'))+'\nthis.dialog=pickupManageDialogHtml;',ctx);
 const form={pickupId:'p1',pickupDate:dates[0],pickupLabel:item.pickup_label,pickupTime:item.pickup_time,dropoffLabel:item.dropoff_label,dropoffTime:'17:00',effectiveDate:dates[0]};
 const markup=ctx.dialog(form);
 assert.match(markup,/olliTtPickupManageArrivalGrid hasArrival hasDayAction[^>]*>[\s\S]*?data-tt-save-arrival disabled[\s\S]*?data-tt-remove-arrival[\s\S]*?data-tt-pickup-day-direction="arrival" data-tt-pickup-day-cancel="cancel"/);
 assert.match(markup,/olliTtPickupManageDropoffGrid hasDropoff hasDayAction[^>]*>[\s\S]*?data-tt-register-dropoff disabled[\s\S]*?data-tt-remove-dropoff[\s\S]*?data-tt-pickup-day-direction="dropoff" data-tt-pickup-day-cancel="cancel"/);
 ctx.pickupManageDirtyState=()=>({arrivalChanged:true,dropoffChanged:true});
 assert.doesNotMatch(ctx.dialog(form),/data-tt-(?:save-arrival|register-dropoff) disabled/);
 ctx.pickups=()=>[{...item,dropoff_label:''}];
 assert.doesNotMatch(ctx.dialog(form),/olliTtPickupManageDropoffGrid hasDropoff/);
 ctx.pickups=()=>[{...item,is_dropoff:true}];
 assert.doesNotMatch(ctx.dialog(form),/olliTtPickupManageArrivalGrid hasArrival/);
 assert.equal((css.match(/\.olliTtPickupManageArrivalGrid > \[data-tt-save-arrival\],\s*\.olliTtPickupManageDropoffGrid > \[data-tt-register-dropoff\] \{ grid-column:3;/g)||[]).length,2);
 assert.equal((css.match(/\.olliTtPickupManageArrivalGrid > \[data-tt-remove-arrival\],\s*\.olliTtPickupManageDropoffGrid > \[data-tt-remove-dropoff\] \{ grid-column:4;/g)||[]).length,2);
 assert.match(css,/\.hasDayAction > :is\(\[data-tt-save-arrival\],\[data-tt-register-dropoff\]\) \{ grid-column:1 \/ span 2;/);
 assert.match(css,/\.hasDayAction > :is\(\[data-tt-remove-arrival\],\[data-tt-remove-dropoff\]\) \{ grid-column:3 \/ span 2;/);
 assert.match(css,/\.olliTtPickupManageBody :is\(\[data-tt-remove-arrival\],\[data-tt-remove-dropoff\],\[data-tt-pickup-day-cancel="cancel"\]\)\.olliTtPickupInlineAction \{ border:1px solid #d83c46; background:#fff; color:#d83c46; box-shadow:none;/);
 assert.match(css,/\.olliTtPickupManageArrivalGrid\.hasArrival > \[data-tt-save-arrival\]:disabled,\s*\.olliTtPickupManageDropoffGrid\.hasDropoff > \[data-tt-register-dropoff\]:disabled \{ border:1px solid #0877df; background:#fff; color:#0877df; box-shadow:none; opacity:1; cursor:default;/);
 assert.match(css,/\[data-tt-register-dropoff\]:not\(:disabled\) \{ color:#fff; background:#0A84FF;/);
});
