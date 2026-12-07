const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const {PGlite}=createRequire(path.join(__dirname,'tuition/package.json'))('@electric-sql/pglite');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const A='00000000-0000-0000-0000-000000000001',B='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000010',T='00000000-0000-0000-0000-000000000011',S='00000000-0000-0000-0000-000000000012',X='00000000-0000-0000-0000-000000000013',ST='00000000-0000-0000-0000-000000000020';
let db;
before(async()=>{
  db=new PGlite();
  await db.exec(`
    create schema private; create role anon; create role authenticated;
    create table public.academies(id uuid primary key);
    create table public.academy_members(id uuid primary key,academy_id uuid,account_id uuid,status text,role text,display_name text,created_at timestamptz default now());
    create table public.students(id uuid primary key,academy_id uuid,division text,status text,is_deleted boolean);
    create table public.olli_schedule_enrollments(academy_id uuid,student_id uuid,weekday int,status text,effective_from date,effective_to date,time_slot int,class_group text);
    create table public.olli_schedule_one_time_sessions(academy_id uuid,student_id uuid,session_date date,status text,guest_division text,time_slot int,class_group text);
    create table public.olli_schedule_calendar_days(id uuid default gen_random_uuid(),academy_id uuid,session_date date,day_type text,updated_at timestamptz default now(),created_at timestamptz default now());
    create table public.olli_schedule_class_teachers(academy_id uuid,division text,weekday int,time_slot int,class_group text,teacher_member_id uuid,teacher_name text);
    create table public.olli_schedule_teacher_overrides(id uuid default gen_random_uuid(),academy_id uuid,session_date date,division text,time_slot int,class_group text,teacher_member_id uuid,teacher_name text,regular_teacher_member_id uuid,payroll_source_teacher_member_id uuid,payroll_source_weekday_hours numeric,payroll_source_slot_count int,payroll_hours numeric,payroll_snapshot_at timestamptz,updated_at timestamptz default now());
    create table private.olli_teacher_payroll_settings(academy_id uuid,teacher_member_id uuid,hourly_wage bigint,monthly_salary bigint,payday int,weekday_hours jsonb);
    create table private.olli_teacher_payroll_periods(academy_id uuid,teacher_member_id uuid,period_start date,period_end date,finalized_at timestamptz);
    create function public.olli_account_id_from_session(p_token text) returns uuid language sql as $$select case when p_token='owner' then '${O}'::uuid when p_token='teacher' then '${T}'::uuid else null end$$;
    insert into public.academies values ('${A}'),('${B}');
    insert into public.academy_members(id,academy_id,account_id,status,role,display_name) values
      ('${O}','${A}','${O}','active','owner','원장'),('${T}','${A}','${T}','active','teacher','수업선생님'),('${S}','${A}','${S}','active','teacher','관리선생님'),('${X}','${B}','${X}','active','teacher','다른 학원');
    insert into private.olli_teacher_payroll_settings values
      ('${A}','${T}',10000,0,15,'{"1":3,"2":2,"3":3}'),('${A}','${S}',10000,0,15,'{"1":3,"2":2,"3":3}');
    insert into public.students values ('${ST}','${A}','elementary','active',false);
    insert into public.olli_schedule_enrollments values ('${A}','${ST}',1,'active','2026-01-01',null,4,'A');
    insert into public.olli_schedule_class_teachers values ('${A}','elementary',1,4,'A','${T}','수업선생님');
  `);
  await db.exec(read('supabase/migrations/20261207080427_teacher_work_day_attendance.sql'));
  await db.exec(read('supabase/migrations/20261207083000_teacher_work_day_attendance_substitute.sql'));
  await db.exec(`create function private.olli_teacher_payroll_calculate_payout(a uuid,t uuid,m date) returns jsonb language sql as $$select private.olli_teacher_payroll_calculate(a,t,m)$$;`);
});
after(async()=>{if(db)await db.close()});
async function get(date,token='owner'){return (await db.query('select public.olli_teacher_work_day_get($1,$2,$3) as d',[token,A,date])).rows[0].d}
async function save(date,changes,revision){return (await db.query('select public.olli_teacher_work_day_save($1,$2,$3,$4,$5::jsonb) as d',['owner',A,date,revision??(await get(date)).revision,JSON.stringify(changes)])).rows[0].d}
async function calc(id,month='2026-12-01'){return (await db.query('select private.olli_teacher_payroll_calculate($1,$2,$3) as d',[A,id,month])).rows[0].d}
async function stmt(id,month='2026-12-01'){return (await db.query('select private.olli_teacher_payroll_statement_payload($1,$2,$3) as d',[A,id,month])).rows[0].d}
const change=(id,status,scope='once')=>({id,status,scope});
test('attendance UI, shared payroll and service sources parse; both platforms use matching payroll assets',()=>{
  for(const p of ['apps/pc/pc-timetable.js','apps/pc/pc-timetable-service.js','packages/common/olli-teacher-payroll-common.js'])new vm.Script(read(p),{filename:p});
  for(const p of ['apps/pc/index.html','apps/mobile/index.html']){
    const s=read(p);assert.equal(s.match(/olli-teacher-payroll-common\.js\?v=([^"]+)/)[1],s.match(/olli-teacher-payroll-common\.css\?v=([^"]+)/)[1]);
  }
  assert.match(read('apps/pc/pc-timetable.js'),/olliTtWorkLine[\s\S]*olliTtWorkStatusGroup/);
});
test('date-only and weekly management, absence, cancellation, duplicate prevention and statement totals',async()=>{
  const initial=await get('2026-12-07');
  assert.equal(initial.rows.find(r=>r.id===T).status,'teaching');
  assert.equal(initial.rows.find(r=>r.id===S).status,null);
  const baseline=await calc(T);assert.equal(baseline.total_hours,15);
  await save('2026-12-08',[change(S,'management','weekly')]);
  assert.equal((await get('2026-12-01')).rows.find(r=>r.id===S).status,null);
  assert.equal((await get('2026-12-15')).rows.find(r=>r.id===S).status,'management');
  assert.equal((await calc(S)).total_hours,4);
  await save('2026-12-09',[change(S,'management')]);
  assert.equal((await get('2026-12-16')).rows.find(r=>r.id===S).status,null);
  assert.equal((await calc(S)).total_hours,7);
  await save('2026-12-15',[change(S,'absent')]);
  assert.equal((await calc(S)).total_hours,5);
  let s=await stmt(S);assert.equal(s.regular_days.find(r=>r.date==='2026-12-15').status,'absent');
  assert.equal(s.regular_days.find(r=>r.date==='2026-12-08').status,'management');
  assert.equal(s.regular_days.reduce((sum,r)=>sum+Number(r.hours),0),5);
  await save('2026-12-15',[change(S,'auto')]);
  assert.equal((await calc(S)).total_hours,7);
  await save('2026-12-07',[change(T,'management')]);
  assert.equal((await calc(T)).total_hours,15);
  await save('2026-12-07',[change(T,'absent')]);
  assert.equal((await calc(T)).total_hours,12);
  assert.equal((await stmt(T)).regular_days.find(r=>r.date==='2026-12-07').status,'absent');
  await save('2026-12-07',[change(T,'auto')]);
  assert.equal((await calc(T)).total_hours,15);
  await save('2026-12-15',[change(S,'auto','weekly')]);
  assert.equal((await get('2026-12-22')).rows.find(r=>r.id===S).status,null);
  assert.equal((await get('2026-12-08')).rows.find(r=>r.id===S).status,'management');
});
test('owner guard, cross-academy guard, stale writes and finalized periods',async()=>{
  await assert.rejects(get('2026-12-07','teacher'));
  await assert.rejects(save('2026-12-07',[change(X,'management')]));
  const old=(await get('2026-12-07')).revision;
  await save('2026-12-10',[change(S,'management')]);
  await assert.rejects(save('2026-12-07',[change(T,'absent')],old));
  await db.query("insert into private.olli_teacher_payroll_periods values ($1,$2,'2026-11-16','2026-12-15',now())",[A,T]);
  await assert.rejects(save('2026-12-07',[change(T,'absent')]));
  await save('2026-12-21',[change(T,'management','weekly')]);
});
test('existing substitute slot hours transfer without duplication',async()=>{
  await db.query("insert into public.olli_schedule_teacher_overrides(academy_id,session_date,division,time_slot,class_group,teacher_member_id,regular_teacher_member_id,payroll_source_teacher_member_id,payroll_source_weekday_hours,payroll_source_slot_count,payroll_hours) values ($1,'2026-12-28','elementary',4,'A',$2,$3,$3,3,1,3)",[A,S,T]);
  const info=await get('2026-12-28');assert.equal(info.rows.find(r=>r.id===S).status,'teaching');
  const before=(await calc(S,'2027-01-01')).total_hours;assert.equal(before,3);
  await save('2026-12-28',[change(S,'management')]);
  assert.equal((await calc(S,'2027-01-01')).total_hours,6);
  assert.equal((await get('2026-12-28')).rows.find(r=>r.id===S).management,true);
  assert.equal((await stmt(S,'2027-01-01')).regular_days.find(r=>r.date==='2026-12-28').hours,3);
  await save('2026-12-28',[change(S,'absent')]);
  assert.equal((await calc(S,'2027-01-01')).total_hours,0);
  assert.equal((await stmt(S,'2027-01-01')).substitute_days.length,0);
});

test('weekly management yields to substitute teaching, one-day cancellation does not end recurring work',async()=>{
  await save('2027-01-04',[change(S,'management','weekly')]);
  await db.query("insert into public.olli_schedule_teacher_overrides(academy_id,session_date,division,time_slot,class_group,teacher_member_id,regular_teacher_member_id,payroll_source_teacher_member_id,payroll_source_weekday_hours,payroll_source_slot_count,payroll_hours) values ($1,'2027-01-11','elementary',4,'A',$2,$3,$3,3,1,3)",[A,S,T]);
  let r=(await get('2027-01-11')).rows.find(r=>r.id===S);
  assert.equal(r.status,'teaching');assert.equal(r.substitute,true);assert.equal(r.weekly_active,true);
  assert.equal(r.teaching,true);assert.equal(r.management,true);assert.equal(r.weekly_status,'management');
  assert.equal((await get('2027-01-18')).rows.find(r=>r.id===S).status,'management');
  const before=await calc(S,'2027-01-01');
  await save('2027-01-11',[change(S,'skip')]);
  r=(await get('2027-01-11')).rows.find(r=>r.id===S);
  assert.equal(r.status,'teaching');assert.equal(r.rule_status,'auto');assert.equal(r.scope,'once');
  assert.equal(r.teaching,true);assert.equal(r.management,false);
  assert.equal((await calc(S,'2027-01-01')).total_hours,before.total_hours-3);
  assert.equal((await calc(S,'2027-01-01')).workday_count,before.workday_count);
  const statement=await stmt(S,'2027-01-01');
  assert.equal(statement.regular_days.some(x=>x.date==='2027-01-11'),false);
  assert.equal(statement.substitute_days.find(x=>x.date==='2027-01-11').hours,3);
  await save('2027-01-11',[change(S,'auto')]);
  r=(await get('2027-01-11')).rows.find(r=>r.id===S);
  assert.equal(r.teaching,true);assert.equal(r.management,true);
  const both=await stmt(S,'2027-01-01');
  assert.equal(both.regular_days.find(x=>x.date==='2027-01-11').hours,3);
  assert.equal(both.substitute_days.find(x=>x.date==='2027-01-11').hours,3);
  assert.equal((await calc(S,'2027-01-01')).total_hours,before.total_hours);
  assert.equal((await get('2027-01-18')).rows.find(r=>r.id===S).status,'management');
  await save('2027-01-18',[change(S,'skip')]);
  assert.equal((await get('2027-01-18')).rows.find(r=>r.id===S).status,null);
  assert.equal((await get('2027-01-25')).rows.find(r=>r.id===S).status,'management');
  await save('2027-01-18',[change(S,'auto')]);
  assert.equal((await get('2027-01-18')).rows.find(r=>r.id===S).status,'management');
  await save('2027-01-11',[change(S,'absent')]);
  r=(await get('2027-01-11')).rows.find(r=>r.id===S);
  assert.equal(r.status,'absent');assert.equal(r.teaching,false);assert.equal(r.management,false);
});

test('UI selects teaching and management independently and previews one-day cancellation',()=>{
  const s=read('apps/pc/pc-timetable.js');
  const start=s.indexOf('  function teacherWorkDaySelection('),end=s.indexOf('  function teacherWorkDayHtml(',start);
  const select=vm.runInNewContext(s.slice(start,end)+';teacherWorkDaySelection');
  const row={automatic:true,substitute:true,rule_status:'management',weekly_status:'management'};
  assert.equal(select(row).teaching,true);assert.equal(select(row).management,true);
  assert.equal(select(row,{status:'skip',scope:'once'}).teaching,true);
  assert.equal(select(row,{status:'skip',scope:'once'}).management,false);
  assert.equal(select(row,{status:'auto',scope:'once'}).management,true);
  assert.equal(select(row,{status:'absent',scope:'once'}).teaching,false);
});
