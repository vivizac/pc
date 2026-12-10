'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const {PGlite}=createRequire(path.join(__dirname,'tuition/package.json'))('@electric-sql/pglite');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const migration=n=>read('supabase/migrations/'+n);
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',S='cccccccc-cccc-cccc-cccc-cccccccccccc';
const dates=['01-01','02-06','02-07','02-08','02-09','03-01','05-01','05-03','05-05','05-13','06-06','07-17','07-19','08-15','08-16','09-14','09-15','09-16','10-03','10-04','10-09','10-11','12-25','12-27'].map(x=>'2027-'+x);
const sunday=d=>new Date(d+'T12:00:00Z').getUTCDay()===0;
const slot=(weekday)=>({division:'kinder',weekday,time_slot:5,class_group:'A',effective_from:'2026-01-01',status:'active'});
let db,makeupId,trialId;
async function scalar(sql,params=[]){return (await db.query(sql,params)).rows[0].d;}
async function calendar(start,end,academy=A){return (await scalar('select public.olli_schedule_calendar_range($1,$2,$3,$4) d',['ok',academy,start,end])).days;}
function definition(source,name){const start=source.toLowerCase().indexOf('create or replace function '+name+'(');const end=source.indexOf('$function$;',start);assert.ok(start>=0&&end>start,name);return source.slice(start,end+11).replace(/\bcurrent_date\b/gi,"date '2026-12-11'");}
before(async()=>{
 db=new PGlite();
 await db.exec(`
 create schema private;create role anon;create role authenticated;create role service_role bypassrls;
 create table public.olli_schedule_calendar_days(id uuid primary key default gen_random_uuid(),academy_id uuid,session_date date not null,day_type text not null,name text not null,kind text not null,source text not null);
 create unique index global_date on public.olli_schedule_calendar_days(session_date) where academy_id is null;
 create unique index academy_date on public.olli_schedule_calendar_days(academy_id,session_date) where academy_id is not null;
 create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$select $1='ok'$$;
 create table public.students(id uuid primary key,academy_id uuid,division text,status text,is_deleted boolean);
 create table public.academy_members(academy_id uuid,account_id uuid,status text,role text);
 create table public.olli_schedule_enrollments(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,weekday int,time_slot int,class_group text,status text,effective_from date,effective_to date);
 create table public.olli_schedule_one_time_sessions(id uuid primary key default gen_random_uuid(),academy_id uuid,student_id uuid,session_date date,time_slot int,class_group text,session_type text default 'makeup',status text default 'scheduled',note text,guest_name text,guest_division text,updated_at timestamptz default now());
 create table public.olli_schedule_attendance(academy_id uuid,student_id uuid,session_date date,time_slot int,class_group text,session_kind text,marked_at timestamptz default now());
 create table private.olli_schedule_attendance_session_overrides(academy_id uuid,student_id uuid,session_date date,time_slot int,class_group text,session_kind text,status text);
 create function public.olli_account_id_from_session(text) returns uuid language sql as $$select case when $1='ok' then '${S}'::uuid else null end$$;
 create function private.olli_schedule_slot_is_valid(uuid,text,int,int) returns boolean language sql as $$select $3 between 1 and 6 and $4=5$$;
 create function private.olli_schedule_group_is_enabled(uuid,text,int,int,date) returns boolean language sql as $$select false$$;
 create function private.olli_schedule_has_temporary_move(uuid,uuid,uuid,date) returns boolean language sql as $$select false$$;
 create function private.olli_schedule_capacity(uuid,text) returns integer language sql as $$select 5$$;
 insert into public.students values('${S}','${A}','kinder','active',false);
 insert into public.academy_members values('${A}','${S}','active','owner');
 insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source) values(null,'2026-12-25','holiday','성탄절','holiday','2026');
 `);
 // Actual stage 3 calendar-range function, with an isolated adapter for the
 // existing closed-day helper; fixture never touches production.
 await db.exec(migration('20261211010000_olli_kasi_holiday_certainty.sql'));
 await db.exec(`create function private.olli_schedule_is_closed_day(uuid,date) returns boolean language sql as $$
 select extract(isodow from $2)=7 or coalesce((public.olli_schedule_calendar_range('ok',$1,$2,$2)#>>'{days,0,is_holiday}')::boolean,false)
 $$;`);
 const actual=migration('20261204060801_paused_retained_timetable_seats.sql');
 for(const n of ['olli_schedule_add_one_time','olli_schedule_add_guest_entry','olli_schedule_update_one_time_session'])await db.exec(definition(actual,'public.'+n));
 // Bookings already exist before the 2027 confirmation arrives.
 const m=await scalar('select public.olli_schedule_add_one_time($1,$2,$3,$4,5,$5,$6) d',['ok',A,S,'2027-02-08','fixture','A']);
 const t=await scalar('select public.olli_schedule_add_guest_entry($1,$2,$3,$4,$5,$6,5,$7) d',['ok',A,'체험학생','kinder','trial','2027-02-09','A']);
 assert.equal(m.ok,true,JSON.stringify(m));assert.equal(t.ok,true,JSON.stringify(t));makeupId=m.one_time_session_id;trialId=t.one_time_session_id;
 await db.query("insert into public.olli_schedule_attendance(academy_id,student_id,session_date,time_slot,class_group,session_kind) values($1,$2,'2027-02-08',5,'A','regular')",[A,S]);
 const before=await db.query('select * from public.olli_schedule_one_time_sessions order by id');
 const marks=await db.query('select * from public.olli_schedule_attendance');
 await db.exec(migration('20261211000000_olli_seed_2027_public_holidays.sql'));
 await db.exec(migration('20261211003100_olli_kasi_holiday_preview.sql'));
 assert.deepEqual((await db.query('select * from public.olli_schedule_one_time_sessions order by id')).rows,before.rows);
 assert.deepEqual((await db.query('select * from public.olli_schedule_attendance')).rows,marks.rows);
});
after(async()=>{if(db)await db.close();});
test('all 24 official dates resolve confirmed; academy override wins; estimate is not closure',async()=>{
 const rows=await calendar('2027-01-01','2027-12-31');
 assert.deepEqual(rows.filter(r=>r.holiday_certainty==='confirmed').map(r=>r.session_date),dates);
 assert.ok(rows.filter(r=>r.holiday_certainty==='confirmed').every(r=>r.is_holiday===true));
 await db.query("insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source) values($1,'2027-02-08','normal','정상수업','override','fixture')",[B]);
 const override=(await calendar('2027-02-08','2027-02-08',B))[0];
 assert.equal(override.holiday_certainty,'confirmed');assert.equal(override.is_holiday,false);assert.equal(override.normal_class_override,true);
 const forecast=(await calendar('2028-05-05','2028-05-05'))[0];
 assert.equal(forecast.holiday_certainty,'estimated');assert.equal(forecast.is_holiday,false);assert.equal(forecast.default_holiday,false);
 assert.deepEqual(await calendar('2028-02-10','2028-02-10'),[]);
});
test('real current makeup/trial RPCs reject each closed teaching date; existing reservations persist and can move out',async()=>{
 for(const d of dates.filter(d=>!sunday(d))){
  const m=await scalar('select public.olli_schedule_add_one_time($1,$2,$3,$4,5,$5,$6) d',['ok',A,S,d,'fixture','A']);
  const t=await scalar('select public.olli_schedule_add_guest_entry($1,$2,$3,$4,$5,$6,5,$7) d',['ok',A,'신규체험','kinder','trial',d,'A']);
  assert.equal(m.ok,false,d);assert.match(m.message,/공휴일/);assert.equal(t.ok,false,d);assert.match(t.message,/공휴일/);
  for(const id of [makeupId,trialId]){
   const moved=await scalar('select public.olli_schedule_update_one_time_session($1,$2,$3,$4,5,$5) d',['ok',A,id,d,'A']);
   assert.equal(moved.ok,false,d);assert.match(moved.message,/공휴일/);
  }
 }
 assert.equal((await scalar("select count(*)::int d from public.olli_schedule_one_time_sessions where status<>'cancelled'")),2);
 for(const id of [makeupId,trialId]){
  const moved=await scalar('select public.olli_schedule_update_one_time_session($1,$2,$3,$4,5,$5) d',['ok',A,id,'2027-02-10','A']);
  assert.equal(moved.ok,true,JSON.stringify(moved));
 }
 assert.equal(await scalar("select count(*)::int d from public.olli_schedule_attendance where session_date='2027-02-08'"),1);
});
function commandWindow(calendarDays,mobile=false,extra={}){
 const data={kinder_capacity:2,class_teachers:[1,2,3,4,5,6].map(slot),enrollments:[],one_time_sessions:[],calendar_days:calendarDays,...extra};
 const reads=[];const clone=()=>JSON.parse(JSON.stringify(data));
 const service={async loadWeek(){return clone();},async loadAvailabilityHorizon(start,end){reads.push([start,end]);return clone();},async loadCalendarRange(){return calendarDays;}};
 const window=mobile?{OlliPhoneStudentScheduleService:{loadWeek:service.loadWeek,request:async(name,args)=>name==='olli_schedule_calendar_range'?{days:calendarDays}:service.loadAvailabilityHorizon(args.p_start_date,args.p_end_date)}}:{OlliTimetableService:service};
 vm.runInNewContext(read('packages/common/olli-command-schedule-common.js'),{window,Date,console});
 return {schedule:window.OlliCommandSchedule,reads};
}
test('PC and mobile shared availability/preparation block public holidays and allow normal override/estimate',async()=>{
 const closed=await calendar('2027-01-01','2027-12-31');
 for(const mobile of [false,true]){
  const {schedule}=commandWindow(closed,mobile);
  for(const date of dates){
   const result=await schedule.findAvailableSlots({date,division:'kinder',purpose:'makeup',timeSlot:5});
   assert.equal(result.closedDay,true,date);assert.equal(result.slots.length,0,date);
   if(sunday(date))continue;
   const add=await schedule.prepareWriteCommand('add_trial',{guestName:'새학생',division:'kinder',date,timeSlot:5,classGroup:'A'});
   assert.equal(add.ok,false,date);assert.match(add.message,/정상 수업이 없어요/);
  }
  const estimate=(await calendar('2028-05-05','2028-05-05'))[0];
  const override=(await calendar('2027-02-08','2027-02-08',B))[0];
  for(const row of [estimate,override]){
   const {schedule:open}=commandWindow([row],mobile);
   assert.equal((await open.findAvailableSlots({date:row.session_date,division:'kinder',purpose:'trial'})).closedDay,false);
  }
 }
});
test('Existing availability horizon (PR #673 excluded), closed-date capacity conflicts ignored; active overrides restore normal capacity; cancellation preparation still finds closed booking',async()=>{
 const closed=await calendar('2027-01-01','2027-12-31');
 const regular={...slot(1),student_id:S};
 const fullOnlyClosed={...slot(1),student_id:'second',effective_from:'2027-02-08',effective_to:'2027-02-08'};
 const existing={...slot(1),id:'m',student_id:S,student_name:'학생',session_date:'2027-02-08',session_type:'makeup',status:'scheduled'};
 const {schedule,reads}=commandWindow(closed,false,{enrollments:[regular,fullOnlyClosed],one_time_sessions:[existing]});
 const result=await schedule.findRecurringAvailability({date:'2027-01-01',weekday:1,timeSlot:5,division:'kinder',classGroup:'A',purpose:'new_enrollment'});
 assert.deepEqual(reads,[['2027-01-01','2028-01-01']]); // Preserve main's existing horizon; #673 is excluded.
 assert.equal(result.allSlots.find(x=>x.classGroup==='A').safeRegularRemaining,1);
 assert.equal(result.oneTimeExceptions.length,0);
 const cancel=await schedule.prepareWriteCommand('cancel_makeup',{selectedStudent:{id:S,name:'학생',division:'kinder'},date:'2027-02-08',timeSlot:5,reason:'공휴일'});
 assert.equal(cancel.ok,true);assert.equal(cancel.command.oneTimeSessionId,'m');
 const override=(await calendar('2027-02-08','2027-02-08',B))[0];
 const {schedule:normal}=commandWindow(closed.map(r=>r.session_date===override.session_date?override:r),false,{enrollments:[regular,fullOnlyClosed],one_time_sessions:[existing]});
 const reopened=await normal.findRecurringAvailability({date:'2027-01-01',weekday:1,timeSlot:5,division:'kinder',classGroup:'A',purpose:'new_enrollment'});
 assert.equal(reopened.allSlots.find(x=>x.classGroup==='A').safeRegularRemaining,0);
});
test('actual PC attendance render excludes closed-day inferred absences, preserves raw marks and restores display with override',async()=>{
 const rows=[{student_id:S,session_date:'2027-02-08',time_slot:5,class_group:'A',session_kind:'regular',attended:true},{student_id:S,session_date:'2027-02-09',time_slot:5,class_group:'A',session_kind:'regular_expected',attended:false},{student_id:S,session_date:'2027-02-10',time_slot:5,class_group:'A',session_kind:'regular_expected',attended:false}];
 const before=JSON.stringify(rows),window={};
 vm.runInNewContext(read('apps/pc/pc-timetable-attendance-register.js'),{window,Date,console});
 const state={attendanceMonth:'2027-02',attendanceDivision:'kinder',attendanceSort:'name',attendanceRows:rows,attendanceCalendarDays:await calendar('2027-02-01','2027-02-28'),sidebarQuery:''};
 const clean=x=>String(x??'').trim();
 const api=window.OlliTimetableAttendanceRegisterModule.create({state,service:{activeStudents:()=>[{id:S,name:'학생',division:'kinder'}]},clean,pad:x=>String(x).padStart(2,'0'),divisionOf:s=>s.division,esc:clean,todayKey:()=> '2027-03-01',notify(){},divisionLabel:clean,ensureUi(){},renderAttendanceHeader(){}});
 let html=api.linkedAttendanceRegisterHtml();
 assert.match(html,/attendancePublicHolidayCell/);
 assert.equal((html.match(/aria-label="결석"/g)||[]).length,1);
 assert.equal((html.match(/aria-label="출석"/g)||[]).length,0);
 state.attendanceCalendarDays=await calendar('2027-02-01','2027-02-28',B);
 html=api.linkedAttendanceRegisterHtml();
 assert.equal((html.match(/aria-label="출석"/g)||[]).length,1);
 assert.equal((html.match(/aria-label="결석"/g)||[]).length,1);
 assert.equal(JSON.stringify(rows),before);
 // The shared mobile present-count map preserves actual recorded attendance.
 const mobile={};vm.runInNewContext(read('packages/common/olli-attendance-data.js'),{window:mobile,Date,console});
 assert.equal(mobile.OlliAttendanceData.presentStatusMap(rows).get(S+'|2027-02-08'),'attended');
});
