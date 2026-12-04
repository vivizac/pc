'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const pc=fs.readFileSync('apps/pc/pc-timetable.js','utf8');
const common=fs.readFileSync('packages/common/olli-command-schedule-common.js','utf8');
const phone=fs.readFileSync('apps/mobile/olli-attendance-phone-adapter.js','utf8');
const part=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j);};
test('retained pause metadata or existing roster status protects seat, legacy active still works',()=>{
 const f=new Function('clean','studentStatus','studentByAnyId',part(pc,'  function isReservedPausedEnrollment','  function divisionOf')+';return isReservedPausedEnrollment;')(x=>String(x??'').trim(),x=>x?.status||'active',id=>id==='p'?{status:'paused'}:null);
 assert.equal(f({student_id:'p'}),true);assert.equal(f({student_id:'unknown',student_status:'paused'}),true);assert.equal(f({student_id:'a',student_status:'active'}),false);assert.equal(f({student_id:'a'}),false);
 assert.match(pc,/!isReservedPausedEnrollment\(item\) && absenceRows\.some/);
 assert.match(pc,/const pausedStudent = isReservedPausedEnrollment\(item\)/);
 assert.match(pc,/pausedStudent \? ' disabled aria-disabled="true"' : ''/);
});
test('shared availability does not treat a paused reserved row as an absence vacancy',()=>{
 const source=part(common,'  function regularAbsenceCount','  function oneTimeBreakdown');
 const f=new Function('arrays','clean','classGroup','rowEffectiveOn',source+';return regularAbsenceCount;')((d,k)=>d[k]||[],x=>String(x??'').trim(),x=>x||'A',()=>true);
 const e={division:'kinder',weekday:3,time_slot:4,class_group:'A'};
 const data={enrollments:[{...e,student_id:'p',student_status:'paused'},{...e,student_id:'a',student_status:'active'},{...e,student_id:'legacy'}],attendance_overrides:['p','a','legacy'].map(student_id=>({student_id,session_date:'2026-12-09',time_slot:4,class_group:'A',session_kind:'regular',register_status:'absent'}))};
 assert.equal(f(data,'kinder','2026-12-09',3,4,'A'),2);
});
test('phone today attendance excludes retained paused rows without affecting active legacy rows',()=>{
 const src=part(phone,'  function setTodayScheduleFromWeek','  function currentTodayScheduleSignature');
 const state={},global={};
 const f=new Function('dateKey','getIsoWeekday','clean','isEnrollmentActiveOnDate','timeRank','todayScheduleState','global',src+';return setTodayScheduleFromWeek;')(()=> '2026-12-09',()=>3,x=>String(x??'').trim(),()=>true,x=>x,state,global);
 f({enrollments:[{student_id:'p',student_status:'paused',weekday:3,time_slot:4},{student_id:'a',weekday:3,time_slot:4}],one_time_sessions:[]},new Date());
 assert.equal(state.regular.has('p'),false);assert.equal(state.regular.has('a'),true);
});
