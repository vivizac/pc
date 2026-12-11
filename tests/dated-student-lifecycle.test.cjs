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
 new Function(...Object.keys(ctx),part('  async function openRegularCardSettings(','  function openAdd(')+';openRegularCardSettings("s","second","2026-12-10");')(...Object.values(ctx));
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

test('the lesson menu refreshes a newly registered student and keeps the selected date', async () => {
 const row={id:'new-enrollment',weekday:4};
 const state={};
 const events=[];
 let student=null;
 const ctx={
  state,studentByAnyId:()=>student,studentById:()=>null,
  currentStudentEnrollments:()=>[row],studentEnrollments:()=>[row],
  clean:x=>String(x??''),validLifecycleDate:x=>/^\d{4}-\d{2}-\d{2}$/.test(x),
  currentSyncAcademyId:()=> 'academy',localStorage:{getItem:()=> 'session'},
  openOverlay:()=>events.push(['open',state.dialog.loadingStudent]),
  async refreshStudentsFromServer(options){ events.push(['refresh',options]);student={id:'new-student'}; },
  syncRegularCardAbsenceState:draft=>events.push(['absence',draft.effectiveDate]),
  renderDialog:()=>events.push(['render',state.dialog.loadingStudent]),
  scheduledMoveRows:()=>[]
 };
 await new Function(...Object.keys(ctx),part('  async function openRegularCardSettings(','  function openAdd(')+';return openRegularCardSettings("new-student","new-enrollment","2027-01-07");')(...Object.values(ctx));
 assert.deepEqual(events,[['open',true],['refresh',{skipLifecycleSync:true}],['absence','2027-01-07'],['render',false]]);
 assert.equal(state.dialog.sourceEnrollmentId,'new-enrollment');
});

test('the lesson menu discards a late roster response after an academy switch', async () => {
 const state={};
 let academyId='first';
 const ctx={
  state,studentByAnyId:()=>null,studentById:()=>null,currentStudentEnrollments:()=>[],studentEnrollments:()=>[],
  clean:x=>String(x??''),validLifecycleDate:()=>true,currentSyncAcademyId:()=>academyId,
  localStorage:{getItem:()=> 'session'},openOverlay(){},
  async refreshStudentsFromServer(){academyId='second';},
  closeDialog(){state.dialog=null;},
  renderDialog(){assert.fail('stale student dialog should not render again');}
 };
 await new Function(...Object.keys(ctx),part('  async function openRegularCardSettings(','  function openAdd(')+';return openRegularCardSettings("s","e","2027-01-07");')(...Object.values(ctx));
 assert.equal(state.dialog,null);
});
