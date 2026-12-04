'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('apps/pc/pc-timetable.js','utf8');
const service=fs.readFileSync('apps/pc/pc-timetable-service.js','utf8');
const ops=fs.readFileSync('apps/pc/olli-data-student-operations.js','utf8');
const part=(a,b)=>{const i=ui.indexOf(a),j=ui.indexOf(b,i+1);assert.ok(i>=0&&j>i);return ui.slice(i,j);};
test('regular card defaults to clicked lesson date and keeps exact enrollment',()=>{
 const state={};const rows=[{id:'first',weekday:2},{id:'second',weekday:4}];
 const ctx={state,studentByAnyId:()=>({id:'s'}),studentById:()=>null,currentStudentEnrollments:()=>rows,studentEnrollments:()=>rows,clean:x=>String(x??''),validLifecycleDate:x=>/^\d{4}-\d{2}-\d{2}$/.test(x),syncRegularCardAbsenceState:()=>{},openOverlay:()=>{},scheduledMoveRows:()=>[],fetchCapacityWeek:()=>{}};
 new Function(...Object.keys(ctx),part('  function openRegularCardSettings(','  function openAdd(')+';openRegularCardSettings("s","second","2026-12-10");')(...Object.values(ctx));
 assert.equal(state.dialog.effectiveDate,'2026-12-10');assert.equal(state.dialog.sourceEnrollmentId,'second');
});
test('obsolete exclusive controls removed, shared registration and drag preserved',()=>{
 for(const x of ['data-tt-action-type','data-tt-target-day','data-tt-target-time','data-tt-kinder-time-class','data-tt-effective-date','function saveMove(','function moveDialogHtml('])assert.ok(!ui.includes(x),x);
 for(const x of ['function openAdd(','function saveAdd(','data-tt-drag-kind','data-tt-lifecycle-action','data-tt-session-order','data-tt-remove-enrollment','data-tt-absence-toggle'])assert.ok(ui.includes(x),x);
 assert.match(service,/olli_student_lifecycle_submit/);assert.match(ops,/Lifecycle|Dated/);
});
test('server saves before list and timetable refresh',()=>{
 const save=part('  async function saveDatedStudentStatus(','  async function cancelDatedStudentStatus(');
 assert.ok(save.indexOf('await service.submitStudentLifecycle')<save.indexOf('await refreshAfterDatedStatus'));
 assert.match(save,/result.state==='blocked'/);
});
