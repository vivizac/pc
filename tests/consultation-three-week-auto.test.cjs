'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const shared=require('../packages/common/olli-consultation-task-core.js');
const h=require('../packages/common/api/_lib/consultation-summary-handler.cjs').__test;
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const firstStudent={type:'elementary',id:'11111111-1111-4111-8111-111111111111'};
const d=(monthDay)=>new Date(2026,9,Number(monthDay));
const rules=['after_1','after_3','every_12'];
const tasks=(day,now,firstLessonDate)=>shared.calculateOlliConsultationTasks(firstStudent,{
  now:new Date(now+'T12:00:00'),enrolled:d(day),firstLessonDate:firstLessonDate?new Date(firstLessonDate+'T00:00:00'):null,rules
});
test('first consultation: 2026-10-12 through 19 is November; 20 is December',()=>{
  for(const day of [12,15,19]){
    const row=tasks(day,'2026-11-01');
    assert.equal(row.length,1);
    assert.equal(row[0].ruleKey,'after_1');
    assert.equal(row[0].dueMonth,'2026-11');
  }
  assert.equal(tasks(20,'2026-11-01').length,0);
  const deferred=tasks(20,'2026-12-01');
  assert.equal(deferred.length,1);
  assert.equal(deferred[0].dueMonth,'2026-12');
  assert.equal(deferred[0].ruleKey,'after_1');
  assert.equal(tasks(12,'2026-12-01').length,0,'No second first-month report');
});
test('first scheduled lesson is the next weekday on or after enrollment/effective date',()=>{
  const enrolled=new Date(2026,9,15);
  const rows=[
    {effective_from:'2026-10-15',weekday:6},
    {effective_from:'2026-10-17',weekday:6}
  ];
  const date=shared.consultationFirstScheduledLessonDate(enrolled,rows);
  assert.equal(shared.consultationMonthKey(date),'2026-10');
  assert.equal(date.getDate(),17);
  const serverDate=h.firstScheduledLessonDate(enrolled,rows);
  assert.equal(serverDate.getDate(),17,'Server and UI must use same actual first lesson');
  const later=shared.consultationFirstEligibleMonth(d(19),new Date(2026,9,24));
  assert.equal(shared.consultationMonthKey(later),'2026-11',
    'Registration Oct 19 remains authoritative despite a later timetable date');
  assert.equal(tasks(19,'2026-11-01','2026-10-24').length,1);
});
test('different month starting weekdays and year boundary are calculated by the second Monday',()=>{
  const nov=new Date(2026,10,1);
  assert.equal(shared.consultationSecondMonday(2026,10).getDate(),9);
  assert.equal(shared.consultationSecondMonday(2026,11).getDate(),14);
  assert.equal(shared.consultationMonthKey(shared.consultationFirstEligibleMonth(nov,new Date(2026,10,1))),'2026-12');
  assert.equal(shared.consultationMonthKey(shared.consultationFirstEligibleMonth(new Date(2026,11,31),new Date(2027,0,7))),'2027-02');
});
test('existing 3-month and annual consultation periods remain unchanged',()=>{
  const result=tasks(20,'2027-01-10');
  assert.ok(result.some(x=>x.ruleKey==='after_3'&&x.dueMonth==='2027-01'));
  assert.equal(shared.consultationFirstEligibleMonth(d(20),d(20)).getFullYear(),2026);
});
test('first elementary summary uses all recorded source types in the deferred teaching period',()=>{
 const due=h.parseMonth('2026-12');
 const records=[
   {id:1,date:'2026-10-23',feedback_type:'growth',content:'First meaningful classroom observation'},
   {id:2,date:'2026-11-16',lesson_date:'2026-11-16',feedback_type:'class',content:'Quick Note lesson'},
   {id:3,date:'2026-12-03',lesson_date:'2026-12-03',feedback_type:'class',content:'December saved lesson'},
   {id:4,date:'2026-09-29',feedback_type:'growth',content:'Before registration'}
 ];
 const selection=h.relevantRows(records,[],'elementary','after_1',due,1,new Date(2026,9,20));
 assert.equal(selection.status,'ready');
 assert.equal(selection.mode,'elementary_first_month_summary');
 assert.deepEqual(Array.from(selection.rows.map(x=>x.id)),[1,2,3]);
 assert.equal(h.relevantRows([],[],'elementary','after_1',due,1,new Date(2026,9,20)).status,'ready');
});
test('elementary report prompt forbids invented event dates; one source can be summarized',()=>{
 const due=h.parseMonth('2026-11');
 const result=h.relevantRows([{id:1,date:'2026-10-29',feedback_type:'growth',content:'Observed confidence during drawing'}],
  [],'elementary','after_1',due,1,new Date(2026,9,12));
 assert.equal(result.status,'ready');
 assert.equal(result.rows.length,1);
 const prompt=h.userPrompt({name:'테스트',division:'elementary',enrolled_at:'2026-10-12'},1,result.rows,'2026-11');
 assert.match(prompt,/특정 날짜\(월\/일\)를 사례에 붙이지 마세요/);
 assert.match(prompt,/기록에 없는 수업, 행동, 변화, 성과를 만들어 쓰지 마세요/);
});
test('production migration changes only service-role cron discovery and preserves stored records',()=>{
 const sql=read('supabase/migrations/20261113091841_consultation_three_week_auto_summary.sql');
 assert.match(sql,/create or replace function public\.olli_consultation_summary_cron_candidates/);
 assert.match(sql,/first_lesson\+21/);
 assert.match(sql,/extract\(dow from t\.threshold_month\)/);
 assert.match(sql,/is_stat_only/);
 assert.match(sql,/current_setting\('request\.jwt\.claim\.role'/);
 assert.match(sql,/grant execute on function public\.olli_consultation_summary_cron_candidates\(integer\) to service_role/);
 assert.match(sql,/sc\.due_month=to_char\(now\(\) at time zone 'Asia\/Seoul','YYYY-MM'\)/);
 assert.doesNotMatch(sql,/delete\s+from\s+public\./i);
 assert.doesNotMatch(sql,/update\s+public\.(students|feedbacks|summary_feedbacks)/i);
});
test('automatic generation remains single server-owned Cron, not device double generation',()=>{
 const server=read('packages/common/api/_lib/consultation-summary-handler.cjs');
 const cron=read('packages/common/api/_lib/consultation-summary-cron.cjs');
 const policy=read('packages/common/olli-operations-consultation-policy.js');
 const pc=read('apps/pc/olli-consultation-runtime.js');
 const mobile=read('apps/mobile/olli-consultation-mobile-runtime.js');
 assert.match(server,/olli_consultation_summary_finish_with_sources/);
 assert.doesNotMatch(server,/if\(material\.mode==='elementary_one_month_records'\)/);
 assert.match(server,/action==='first_lessons'/);
 assert.match(server,/olli_consultation_progress_access/);
 assert.match(cron,/OLLI_CONSULTATION_CRON_ENABLED/);
 assert.match(cron,/CRON_SECRET/);
 assert.match(policy,/loadOlliConsultationFirstLessonsFromServer/);
 assert.match(pc,/loadOlliConsultationFirstLessonsFromServer\(\)/);
 assert.match(mobile,/loadOlliConsultationFirstLessonsFromServer\(\)/);
});


test('existing student with timetable migration in Aug 2026 must not get a new first consultation in Oct 2026',()=>{
 const enrolled=new Date(2024,9,10),firstLessonDate=new Date(2026,8,2),now=new Date(2026,9,1);
 const results=shared.calculateOlliConsultationTasks(firstStudent,{enrolled,firstLessonDate,now,rules});
 assert.deepEqual(results.map(t=>t.ruleKey),['every_12']);
 assert.throws(()=>h.verifyDue({enrolled_at:'2024-10-10'},'after_1',h.parseMonth('2026-10')),/상담 기준일/);
 assert.equal(h.verifyDue({enrolled_at:'2024-10-10'},'every_12',h.parseMonth('2026-10')),12);
});
test('server and shared client agree on enrollment based first consultation, including late registrations',()=>{
 for(const [registered,due] of [['2026-08-31','2026-10'],['2026-09-15','2026-10'],['2026-09-22','2026-11'],['2026-10-19','2026-11'],['2026-10-20','2026-12']]){
  const date=new Date(registered+'T00:00:00');
  assert.equal(shared.consultationMonthKey(shared.consultationFirstEligibleMonth(date,new Date(2027,0,1))),due);
  assert.equal(h.monthKey(h.firstEligibleMonth(date,new Date(2027,0,1))),due);
  assert.equal(h.verifyDue({enrolled_at:registered},'after_1',h.parseMonth(due)),1);
 }
});
test('six-month consultation is one occurrence, as in the existing PC and phone rule',()=>{
 assert.equal(h.verifyDue({enrolled_at:'2026-04-01'},'every_6',h.parseMonth('2026-10')),6);
 assert.throws(()=>h.verifyDue({enrolled_at:'2025-10-01'},'every_6',h.parseMonth('2026-10')),/등록일/);
});
test('latest registration authority migration excludes timetable dates and aligns with shared rules',()=>{
 const dir=path.join(root,'supabase/migrations');
 const file=fs.readdirSync(dir).find(n=>n.endsWith('_consultation_enrollment_date_authority.sql'));
 assert.ok(file);
 const sql=fs.readFileSync(path.join(dir,file),'utf8');
 assert.match(sql,/s\.enrolled_at\+21/);
 assert.doesNotMatch(sql,/olli_schedule_enrollments|effective_from/);
 assert.match(sql,/n=6 and rules \? 'every_6'/);
 assert.match(sql,/current_setting\('role',true\) is distinct from 'service_role'/);
 assert.doesNotMatch(sql,/(?:delete from|update)\s+public\.(?:students|summary_feedbacks|olli_consultation_summary_jobs)/i);
});


test('cutover uses server-selected start date for ALL consultation periods, not only first consultation',()=>{
 const start=new Date(2027,0,4),registration='2026-12-03';
 for(const [rule,month] of [['after_1','2027-02'],['after_3','2027-04'],['every_6','2027-07'],['every_12','2028-01']]){
  const list=shared.calculateOlliConsultationTasks(firstStudent,{enrolled:start,now:new Date(month+'-01T12:00:00'),rules:['after_1','after_3','every_6','every_12']});
  assert.ok(list.some(t=>t.ruleKey===rule));
 }
 assert.equal(shared.calculateOlliConsultationTasks(firstStudent,{enrolled:start,now:new Date(2027,0,1),rules}).length,0);
 assert.equal(shared.calculateOlliConsultationTasks(firstStudent,{enrolled:null,now:new Date(2027,0,1),rules}).length,0);
 assert.throws(()=>h.verifyDue({enrolled_at:registration},'after_1',h.parseMonth('2027-01'),start),/상담 기준일/);
});
test('the new DB calendar uses cutoff, non-cancelled historical schedule intervals, and the same resolver for cron',()=>{
 const dir=path.join(root,'supabase/migrations');
 const file=fs.readdirSync(dir).find(n=>n.endsWith('_consultation_schedule_cutover.sql'));
 const sql=fs.readFileSync(path.join(dir,file),'utf8');
 assert.match(sql,/s\.enrolled_at < date '2026-08-31'/);
 assert.match(sql,/e\.status='active'/);
 assert.match(sql,/x\.first_day<=e\.effective_to/);
 assert.match(sql,/min\(x\.first_day\)/);
 assert.match(sql,/public\.olli_consultation_basis_dates\(a\.id,null\)/);
 assert.match(sql,/FROM PUBLIC, anon, authenticated/);
 assert.doesNotMatch(sql,/olli_schedule_one_time_sessions|delete from|update public\./i);
});


test('shared consultation policy never falls back to profile registration for an unverified post-cutover student',async()=>{
 const vm=require('node:vm');
 const basisDates={'new-student':'2027-01-04'};
 const sandbox={Date,Map,Set,JSON,console,window:{OlliConsultationServer:{readFirstLessons:async()=>basisDates}},getOlliCurrentAcademyId:()=> 'academy-test',getStudentEnrollmentDateForStats:s=>new Date(s.enrolled_at+'T00:00:00'),getStudentStatus:()=> 'active'};
 vm.createContext(sandbox);
 const policy=read('packages/common/olli-operations-consultation-policy.js');
 vm.runInContext(policy+'\n;ensureOlliConsultationContext=()=>getOlliCurrentAcademyId();refreshOlliConsultationViews=()=>{};getOlliConsultationRules=()=>["after_1","after_3","every_6","every_12"];',sandbox);
 vm.runInContext(read('packages/common/olli-consultation-task-core.js'),sandbox);
 const old={id:'old-student',enrolled_at:'2024-10-10',type:'elementary'};
 const fresh={id:'new-student',enrolled_at:'2026-12-03',type:'elementary'};
 const missing={id:'missing',enrolled_at:'2026-08-31',type:'elementary'};
 assert.equal(sandbox.getOlliConsultationBasisDate(old).getFullYear(),2024);
 assert.equal(sandbox.getOlliConsultationBasisDate(fresh),null);
 assert.equal(await sandbox.loadOlliConsultationFirstLessonsFromServer(),true);
 assert.equal(sandbox.getOlliConsultationBasisDate(fresh).getMonth(),0);
 assert.equal(sandbox.getOlliConsultationBasisDate(missing),null);
 assert.equal(sandbox.getConsultationDueTasksForStudent(fresh,new Date(2027,0,1)).length,0);
 assert.equal(sandbox.getConsultationDueTasksForStudent(fresh,new Date(2027,1,1))[0].ruleKey,'after_1');
});
