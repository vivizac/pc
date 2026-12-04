'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('apps/pc/pc-timetable.js','utf8');
const service=fs.readFileSync('apps/pc/pc-timetable-service.js','utf8');
const ops=fs.readFileSync('apps/pc/olli-data-student-operations.js','utf8');
const html=fs.readFileSync('apps/pc/index.html','utf8');
const part=(a,b)=>{const i=ui.indexOf(a),j=ui.indexOf(b,i+1);assert.ok(i>=0&&j>i);return ui.slice(i,j);};
test('card re-registration uses actual date and direct confirmation while record page keeps date field',()=>{
 const open=part('  async function openSidebarStudentActionMenu(','  async function refreshAfterDatedStatus(');
 const source=part('  function renderSidebarLifecycle(','  function closeSidebarStudentActionMenu(');
 assert.match(open,/fixedDate:options.fromTimetable===true&&validLifecycleDate\(options.date\)/);
 assert.match(open,/draft.fixedDate&&draft.action==='active'&&!data.pending/);
 assert.match(open,/await saveDatedStudentStatus\(false,\{closeOnCancel:true\}\)/);
 assert.match(source,/action==='active'&&draft.fixedDate\?/);
 assert.match(source,/data-tt-lifecycle-date/);
 assert.match(ui,/fromTimetable:validLifecycleDate\(requestedDate\)/);
 assert.match(ui,/date:draft.effectiveDate, action, fromTimetable:draft.fromTimetable/);
 assert.match(ui,/olliTtOpenDatedStudentAction = \(studentId, action, date\) => openSidebarStudentActionMenu\(studentId,null,\{action,date\}\)/);
});
test('undo is available for paused students even when mistaken future reenroll exists',()=>{
 assert.match(ui,/status==='paused'\)statusChoices.push\(\['undo_pause','휴원 취소'\]\)/);
 assert.match(ui,/draft.server.status==='paused'&&p.target_status==='active'/);
 assert.match(ops,/getStudentStatus\(student\)==='paused'\?'':'none'/);
 assert.match(html,/setSelectedStudentStatus\('undo_pause'\)/);
 const undo=part('  async function undoPausedStudent(','  async function cancelDatedStudentStatus(');
 assert.ok(undo.indexOf('await service.undoStudentPause')<undo.indexOf('await refreshAfterDatedStatus'));
 assert.match(service,/olli_student_lifecycle_undo_pause/);
});
test('date-confirm flow submits exact selected date with no forced reservation',()=>{
 const s=part('  async function saveDatedStudentStatus(','  async function undoPausedStudent(');
 assert.match(s,/effectiveDate:draft.date/);
 assert.match(s,/result.state==='pending'\?' 예약':' 처리'/);
 assert.match(s,/if\(options.closeOnCancel\)closeSidebarStudentActionMenu\(\)/);
});
