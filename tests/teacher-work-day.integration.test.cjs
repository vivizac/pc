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
    create table public.olli_schedule_calendar_days(id uuid default gen_random_uuid(),academy_id uuid,session_date date,day_type text,created_by_account_id uuid,updated_at timestamptz default now(),created_at timestamptz default now());
    create unique index academy_calendar_unique on public.olli_schedule_calendar_days(academy_id,session_date) where academy_id is not null;
    create table private.olli_kasi_holiday_estimates(session_date date,name text);
    create function private.olli_schedule_can_access(text,uuid) returns boolean language sql as $$select $1 in ('owner','teacher') and $2='${A}'::uuid$$;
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
  await db.exec(`create function private.olli_teacher_payroll_calculate_payout(a uuid,t uuid,m date) returns jsonb language sql as $$select private.olli_teacher_payroll_calculate(a,t,m)$$;`);
  await db.exec(read('supabase/migrations/20261208075259_teacher_extra_work_hours.sql'));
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
  assert.equal((await calc(S,'2027-01-01')).total_hours,3);
  await save('2026-12-28',[change(S,'absent')]);
  assert.equal((await calc(S,'2027-01-01')).total_hours,0);
  assert.equal((await stmt(S,'2027-01-01')).substitute_days.length,0);
});

test('extra work: 30-minute steps, independent of regular and substitute work, safe cancellation',async()=>{
 const extra=(id,minutes)=>({id,scope:'extra',minutes});
 const date='2026-12-22';
 const old=await calc(S,'2027-01-01');
 const revision=(await get(date)).revision;
 await save(date,[extra(S,90)],revision);
 let result=await calc(S,'2027-01-01');
 assert.equal(result.extra_hours,1.5);
 assert.equal(result.total_hours,old.total_hours+1.5);
 assert.equal(result.amount,old.amount+15000);
 assert.equal(result.workday_count,old.workday_count+1);
 assert.equal((await get(date)).rows.find(r=>r.id===S).extra_minutes,90);
 assert.equal((await get('2026-12-29')).rows.find(r=>r.id===S).extra_minutes,0);
 let statement=await stmt(S,'2027-01-01');
 assert.deepEqual(statement.extra_days,[{date,weekday:2,status:'extra',hours:1.5}]);
 assert.equal(statement.total_hours,result.total_hours);
 await assert.rejects(save(date,[extra(S,30)],revision));
 await assert.rejects(save(date,[extra(S,15)]));
 await assert.rejects(save(date,[extra(S,-30)]));
 await assert.rejects(save(date,[extra(X,60)]));
 await assert.rejects(save(date,[change(S,'absent')]));
 await assert.rejects(save('2026-12-07',[extra(T,30)]));
 await save(date,[extra(S,0),change(S,'absent')]);
 assert.equal((await calc(S,'2027-01-01')).extra_hours,0);
 await save(date,[change(S,'auto')]);
 await save('2026-12-28',[change(S,'auto'),extra(S,60)]);
 result=await calc(S,'2027-01-01');
 assert.equal(result.substitute_hours,3);
 assert.equal(result.extra_hours,1);
 assert.equal(result.total_hours,result.regular_hours+result.substitute_hours+result.extra_hours);
 await db.query('update private.olli_teacher_payroll_settings set monthly_salary=1000000,hourly_wage=0 where academy_id=$1 and teacher_member_id=$2',[A,S]);
 result=await calc(S,'2027-01-01');assert.equal(result.amount,1000000);assert.equal(result.has_unpriced_extra_work,true);
 await db.query('update private.olli_teacher_payroll_settings set hourly_wage=20000 where academy_id=$1 and teacher_member_id=$2',[A,S]);
 result=await calc(S,'2027-01-01');assert.equal(result.amount,1020000);assert.equal(result.has_unpriced_extra_work,false);
 await save('2026-12-28',[extra(S,0)]);
 assert.equal((await calc(S,'2027-01-01')).amount,1000000);
});
test('inline control follows absence, 30-minute increments and no separate summary',()=>{
 const ui=read('apps/pc/pc-timetable.js'),common=read('packages/common/olli-teacher-payroll-common.js');
 assert.match(ui,/step="0\.5"[^>]*data-work-extra/);
 assert.match(ui,/buttons\+extraBox/);
 assert.match(ui,/scope:'extra',minutes/);
 assert.match(common,/statement\.substitute_days,'substitute'[\s\S]*<h3>추가근무<\/h3>[\s\S]*statement\.extra_days,'extra'/);
});

test('owner direct statement is read-only, academy scoped and preserves finalized amounts',async()=>{
  await db.exec("alter table public.academies add column status text default 'active', add column deleted_at timestamptz; alter table private.olli_teacher_payroll_periods add column payroll_month date, add column pay_date date, add column snapshot jsonb, add column teacher_name_snapshot text;");
  await db.exec("create table private.olli_teacher_payroll_notifications(academy_id uuid,teacher_member_id uuid,payroll_month date,statement_snapshot jsonb); create function public.olli_teacher_payroll_statement_preview_send(text,uuid,uuid,date) returns jsonb language sql as 'select null::jsonb'; grant execute on function public.olli_teacher_payroll_statement_preview_send(text,uuid,uuid,date) to anon,authenticated;");
  await db.exec(read('supabase/migrations/20261208092952_payroll_owner_direct_statement.sql'));
  const getDirect=async(token,academy,teacher,month)=>(await db.query('select public.olli_teacher_payroll_statement_owner_get($1,$2,$3,$4) as d',[token,academy,teacher,month])).rows[0].d;
  const live=await getDirect('owner',A,S,'2027-01-01');
  assert.equal(live.ok,true);assert.equal(live.preview,true);assert.equal(live.statement.teacher_member_id,S);
  await assert.rejects(getDirect('teacher',A,S,'2027-01-01'));
  await assert.rejects(getDirect('owner',B,X,'2027-01-01'));
  await assert.rejects(getDirect('owner',A,X,'2027-01-01'));
  await db.query("update private.olli_teacher_payroll_periods set payroll_month='2026-12-01',pay_date='2026-12-15',teacher_name_snapshot='수업선생님',snapshot=$1::jsonb where academy_id=$2 and teacher_member_id=$3",[JSON.stringify({teacher_name:'수업선생님',total_amount:123456,total_hours:12,hourly_wage:10000,pay_type:'hourly'}),A,T]);
  const historical=await getDirect('owner',A,T,'2026-12-01');
  assert.equal(historical.is_finalized,true);assert.equal(historical.preview,false);
  assert.equal(historical.details_unavailable,true);assert.equal(historical.statement.net_amount,123456);
  assert.deepEqual(historical.statement.regular_days,[]);
  const frozen={teacher_name:'수업선생님',gross_amount:234000,net_amount:234000,regular_days:[{date:'2026-12-01',hours:3}]};
  await db.query('insert into private.olli_teacher_payroll_notifications values ($1,$2,$3,$4::jsonb)',[A,T,'2026-12-01',JSON.stringify(frozen)]);
  const exact=await getDirect('owner',A,T,'2026-12-01');
  assert.deepEqual(exact.statement,frozen);assert.equal(exact.details_unavailable,false);
  const counts=(await db.query("select (select count(*) from private.olli_teacher_payroll_notifications)::int as notices,has_function_privilege('anon','public.olli_teacher_payroll_statement_preview_send(text,uuid,uuid,date)','EXECUTE') as old_send")).rows[0];
  assert.equal(counts.notices,1);assert.equal(counts.old_send,false);
});

test('next payroll settings preserve finalized snapshots and previous pay date boundary',async()=>{
  await db.exec("alter table private.olli_teacher_payroll_periods add column id uuid default gen_random_uuid(), add column updated_at timestamptz default now(), add unique(academy_id,teacher_member_id,payroll_month); alter table private.olli_teacher_payroll_settings add column is_enabled boolean default true, add column updated_by_member_id uuid, add column updated_at timestamptz default now(), add column deduction_mode text default 'none', add unique(academy_id,teacher_member_id);");
  await db.exec("alter table private.olli_teacher_payroll_notifications add column id uuid default gen_random_uuid(), add column pay_date date, add column amount bigint, add column workday_count int, add column total_hours numeric, add column breakdown jsonb, add column gross_amount bigint, add column deduction_mode text, add column deduction_amount bigint, add column net_amount bigint, add unique(academy_id,teacher_member_id,payroll_month);");
  const extract=(file,name)=>{
    const text=read(file),start=text.toLowerCase().indexOf('create or replace function '+name+'('),end=text.indexOf('$function$;',start);
    assert.ok(start>=0&&end>start);return text.slice(start,end+11);
  };
  const freelancer='supabase/migrations/20261007230500_teacher_payroll_freelancer_statements.sql';
  const finalized='supabase/migrations/20261007172000_teacher_payroll_finalized_periods.sql';
  await db.exec('drop function private.olli_teacher_payroll_calculate_payout(uuid,uuid,date);');
  await db.exec(extract(freelancer,'private.olli_teacher_payroll_calculate_payout'));
  await db.exec(extract(finalized,'private.olli_teacher_payroll_period_capture'));
  await db.exec(extract(freelancer,'public.olli_teacher_payroll_setting_upsert_v3'));
  await db.exec(read('supabase/migrations/20261208102005_payroll_next_period_card_history.sql'));
  const dates=(await db.query("select to_char(date_trunc('month',timezone('Asia/Seoul',now())),'YYYY-MM-DD') as current_month,to_char(date_trunc('month',timezone('Asia/Seoul',now()))+interval '1 month','YYYY-MM-DD') as next_month,to_char(date_trunc('month',timezone('Asia/Seoul',now()))-interval '1 month'+interval '1 day','YYYY-MM-DD') as period_start,to_char(date_trunc('month',timezone('Asia/Seoul',now()))+interval '1 day','YYYY-MM-DD') as next_start")).rows[0];
  const {current_month:current,next_month:next,period_start:start,next_start:nextStart}=dates;
  const frozen={teacher_member_id:S,teacher_name:'관리선생님',hourly_wage:10000,monthly_salary:0,payday:1,total_amount:123000,total_hours:12.3,pay_date:current,period_start:start,period_end:current};
  await db.query("update private.olli_teacher_payroll_settings set hourly_wage=10000,monthly_salary=0,payday=1 where academy_id=$1 and teacher_member_id=$2",[A,S]);
  await db.query("insert into private.olli_teacher_payroll_periods(academy_id,teacher_member_id,payroll_month,pay_date,period_start,period_end,snapshot,teacher_name_snapshot,finalized_at) values($1,$2,$3,$3,$4,$3,$5::jsonb,'관리선생님',now())",[A,S,current,start,JSON.stringify(frozen)]);
  await db.query("insert into private.olli_teacher_payroll_notifications(academy_id,teacher_member_id,payroll_month,pay_date,amount,statement_snapshot) values($1,$2,$3,$3,123000,$4::jsonb)",[A,S,current,JSON.stringify(frozen)]);
  const queryCard=async(token,academy,teacher,month)=>(await db.query('select public.olli_teacher_payroll_card_get($1,$2,$3,$4) as d',[token,academy,teacher,month])).rows[0].d;
  const historic=await queryCard('owner',A,S,current);
  assert.equal(historic.teacher.is_finalized,true);assert.equal(historic.teacher.total_amount,123000);
  assert.equal(historic.next_edit_month,next.slice(0,7));
  const target=await queryCard('owner',A,S,null);
  assert.equal(target.month,next.slice(0,7));assert.equal(target.teacher.is_finalized,false);
  assert.equal(target.teacher.hourly_wage,10000);
  const saveSettings=async(month,wage,day)=>(await db.query("select public.olli_teacher_payroll_setting_upsert_v3($1,$2,$3,0,$4,$5,$6::jsonb,'none',$7) as d",['owner',A,S,wage,day,'{"1":3,"2":2,"3":3}',month])).rows[0].d;
  await assert.rejects(saveSettings(current,20000,15));
  const saved=await saveSettings(next,20000,15);assert.equal(saved.ok,true);
  const upcoming=await queryCard('owner',A,S,null);
  assert.equal(upcoming.teacher.hourly_wage,20000);assert.equal(upcoming.teacher.payday,15);
  assert.equal(upcoming.teacher.period_start,nextStart);
  const unchanged=await queryCard('owner',A,S,current);
  assert.equal(unchanged.teacher.hourly_wage,10000);assert.equal(unchanged.teacher.total_amount,123000);
  await db.query('select private.olli_teacher_payroll_notification_refresh($1,$2,$3)',[A,S,current]);
  const notice=(await db.query('select amount,statement_snapshot from private.olli_teacher_payroll_notifications where academy_id=$1 and teacher_member_id=$2 and payroll_month=$3',[A,S,current])).rows[0];
  assert.equal(Number(notice.amount),123000);assert.deepEqual(notice.statement_snapshot,frozen);
  await assert.rejects(queryCard('teacher',A,S,null));
  await assert.rejects(queryCard('owner',B,X,null));
  await assert.rejects(queryCard('owner',A,X,null));
  const missing=await queryCard('owner',A,S,'2000-01-01');assert.equal(missing.teacher.record_unavailable,true);
});

test('payroll card DOM: historical month navigation, next-month edit and save stay independent of finance month',async()=>{
  const {JSDOM}=createRequire(path.join(__dirname,'tuition/package.json'))('jsdom');
  const dom=new JSDOM('<div id="settingsDetailScreen"><div id="settingsDetailTitlePill"></div><div id="settingsDetailBody"></div></div><div id="settingsPageScreen"></div>',{url:'https://example.test',runScripts:'outside-only'});
  const win=dom.window;
  try{
    win.getOlliCurrentRole=()=> 'owner';
    win.settingsGetAcademyId=()=> A;
    win.getOlliSettingsSessionToken=()=> 'owner';
    win.confirm=()=>true;
    const errors=[];win.alert=msg=>errors.push(msg);
    const current='2026-11',next='2026-12';let wage=10000;
    const teacher=(id,month)=>({teacher_member_id:id,teacher_name:id===T?'수업선생님':'관리선생님',payday:15,monthly_salary:0,hourly_wage:month===next?wage:10000,weekday_hours:{1:3},workday_count:4,total_hours:12,total_amount:month===next?wage*12:120000,gross_amount:month===next?wage*12:120000,is_finalized:month!==next,next_edit_month:next,can_edit:true,pay_date:month+'-15',period_start:month+'-01',period_end:month+'-15'});
    const calls=[];
    win.callOlliRpc=async(name,args)=>{
      calls.push({name,args});
      if(name==='olli_academy_finance_overview')return {ok:true,month:current,payroll:{teachers:[teacher(T,current),teacher(S,current)]},payroll_gross_total_amount:240000};
      if(name==='olli_teacher_payroll_card_get'){const month=args.p_month?args.p_month.slice(0,7):next;return {ok:true,month,next_edit_month:next,teacher:teacher(args.p_teacher_member_id,month)};}
      if(name==='olli_teacher_payroll_setting_upsert_v3'){wage=args.p_hourly_wage;return {ok:true};}
      if(name==='olli_teacher_payroll_due_sync')return {ok:true};
      throw Error(name);
    };
    win.eval(read('packages/common/olli-teacher-payroll-common.js'));
    const card=id=>win.document.querySelector('[data-teacher-id="'+id+'"]');
    const click=(id,selector)=>card(id).querySelector(selector).click();
    const settle=async(predicate)=>{for(let i=0;i<50;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}throw Error('DOM state did not settle');};
    assert.equal(await win.OlliTeacherPayroll.open(),true);
    assert.equal(card(T).dataset.payrollMonth,current);
    click(T,'[data-payroll-card-step="-1"]');
    await settle(()=>card(T).dataset.payrollMonth==='2026-10');
    assert.equal(card(S).dataset.payrollMonth,current);
    assert.equal(win.document.querySelector('[data-payroll-month]').value,current);
    click(T,'[data-payroll-edit]');
    await settle(()=>card(T).classList.contains('is-editing'));
    assert.equal(card(T).dataset.payrollMonth,next);
    const wageInput=card(T).querySelector('[data-payroll-hourly-wage]');
    assert.equal(wageInput.disabled,false);
    wageInput.value='14000';
    click(T,'[data-payroll-save]');
    await settle(()=>card(T)?.dataset.payrollMonth===next&&!card(T).classList.contains('is-editing')&&card(T).querySelector('[data-payroll-hourly-wage]').value==='14000'&&!card(T).querySelector('[data-payroll-save]').disabled);
    const writes=calls.filter(c=>c.name==='olli_teacher_payroll_setting_upsert_v3');
    assert.equal(writes.length,1);assert.equal(writes[0].args.p_month,next+'-01');assert.equal(writes[0].args.p_hourly_wage,14000);
    assert.equal(card(S).dataset.payrollMonth,current);
    assert.equal(win.document.querySelector('[data-payroll-month]').value,current);
    click(T,'[data-payroll-card-step="-1"]');
    await settle(()=>card(T).dataset.payrollMonth===current);
    assert.equal(card(T).querySelector('[data-payroll-hourly-wage]').value,'10000');
    assert.equal(card(T).querySelector('[data-payroll-hourly-wage]').disabled,true);
    assert.deepEqual(errors,[]);
  }finally{win.close();}
});

test('2027 official holidays reduce only unfinalized hourly work and preserve frozen payroll',async()=>{
 const ownerMember='00000000-0000-0000-0000-000000000099',student='00000000-0000-0000-0000-000000000098';
 await db.query("insert into public.academy_members(id,academy_id,account_id,status,role,display_name) values($1,$2,$3,'active','owner','테스트 원장')",[ownerMember,B,O]);
 await db.query("insert into public.students values($1,$2,'elementary','active',false)",[student,B]);
 await db.query("insert into private.olli_teacher_payroll_settings(academy_id,teacher_member_id,hourly_wage,monthly_salary,payday,weekday_hours) values($1,$2,10000,0,15,$3::jsonb)",[B,X,JSON.stringify({1:3,2:2,6:4})]);
 for(const wd of [1,2,6]){
   await db.query("insert into public.olli_schedule_enrollments values($1,$2,$3,'active','2026-01-01',null,4,'A')",[B,student,wd]);
   await db.query("insert into public.olli_schedule_class_teachers values($1,'elementary',$2,4,'A',$3,'테스트 선생님')",[B,wd,X]);
 }
 const calculate=async(month)=>(await db.query('select private.olli_teacher_payroll_calculate($1,$2,$3) d',[B,X,month])).rows[0].d;
 const card=async(month)=>(await db.query('select public.olli_teacher_payroll_card_get($1,$2,$3,$4) d',['owner',B,X,month])).rows[0].d;
 const feb=await calculate('2027-02-01'),sep=await calculate('2027-09-01');
 assert.ok(feb.total_hours>9);
 const frozen={...feb,teacher_member_id:X,teacher_name:'테스트 선생님',hourly_wage:10000,payday:15,total_amount:feb.amount};
 await db.query("insert into private.olli_teacher_payroll_periods(academy_id,teacher_member_id,payroll_month,pay_date,period_start,period_end,snapshot,teacher_name_snapshot,finalized_at) values($1,$2,'2027-02-01','2027-02-15','2027-01-16','2027-02-15',$3::jsonb,'테스트 선생님',now())",[B,X,JSON.stringify(frozen)]);
 const old=(await card('2027-02-01')).teacher;
 assert.equal(old.is_finalized,true);
 await db.exec("alter table public.olli_schedule_calendar_days add column name text not null default '',add column kind text not null default 'holiday',add column source text not null default 'system';create unique index holiday_global_fixture on public.olli_schedule_calendar_days(session_date) where academy_id is null;");
 await db.exec(read('supabase/migrations/20261211000000_olli_seed_2027_public_holidays.sql'));
 const afterFeb=await calculate('2027-02-01'),afterSep=await calculate('2027-09-01');
 // February pay period 1/16–2/15: Sat 2/6, Mon 2/8 and Tue 2/9.
 assert.equal(Number(feb.total_hours)-Number(afterFeb.total_hours),9);
 assert.equal(Number(feb.amount)-Number(afterFeb.amount),90000);
 // September pay period 8/16–9/15: Mon 8/16 and Tue 9/14 (Wednesday not assigned).
 assert.equal(Number(sep.total_hours)-Number(afterSep.total_hours),5);
 assert.equal(Number(sep.amount)-Number(afterSep.amount),50000);
 assert.equal((await card('2027-02-01')).teacher.total_amount,old.total_amount);
 assert.equal((await card('2027-02-01')).teacher.total_hours,old.total_hours);
 await db.query("insert into public.olli_schedule_calendar_days(academy_id,session_date,day_type,name,kind,source) values($1,'2027-02-08','normal','정상수업','override','fixture')",[B]);
 assert.equal(Number((await calculate('2027-02-01')).total_hours)-Number(afterFeb.total_hours),3);
 assert.equal((await card('2027-02-01')).teacher.total_amount,old.total_amount);
});

test('academy closure reuses holiday payroll logic, preserves work rules and supports cancellation',async()=>{
  await db.exec(read('supabase/migrations/20261216041726_olli_academy_closure.sql'));
  const d=(await db.query("select gs::date::text as d from generate_series((now() at time zone 'Asia/Seoul')::date+35,(now() at time zone 'Asia/Seoul')::date+90,interval '1 day') gs where extract(isodow from gs)=1 and not exists(select 1 from public.olli_schedule_calendar_days c where c.session_date=gs::date) order by gs limit 1")).rows[0].d;
  const month=(await db.query("select (date_trunc('month',$1::date)+case when extract(day from $1::date)>15 then interval '1 month' else interval '0 month' end)::date::text as m",[d])).rows[0].m;
  // Use a future Monday, matching the fixture's existing teaching assignment.
  const before=await calc(T,month);
  const revision=(await get(d)).revision;
  const set=(kind,expected='',token='owner',academy=A)=>db.query('select public.olli_schedule_set_academy_closure($1,$2,$3,$4,$5)',[token,academy,d,kind,expected]);
  await assert.rejects(set('vacation','','teacher'));
  await assert.rejects(set('vacation','','owner','00000000-0000-0000-0000-000000000099'));
  const otherBefore=await db.query('select count(*)::int as n from public.olli_schedule_calendar_days where academy_id=$1',[B]);
  await set('vacation');
  assert.equal((await get(d)).holiday,true);
  assert.equal((await db.query('select count(*)::int as n from public.olli_schedule_calendar_days where academy_id=$1',[B])).rows[0].n,otherBefore.rows[0].n);
  assert.equal((await get(d)).revision,revision);
  const range=(await db.query('select public.olli_schedule_calendar_range($1,$2,$3,$3) d',['owner',A,d])).rows[0].d.days[0];
  assert.equal(range.closure_kind,'vacation');assert.equal(range.is_holiday,true);
  const after=await calc(T,month);
  assert.equal(Number(before.total_hours)-Number(after.total_hours),3);
  assert.equal((await stmt(T,month)).regular_days.find(x=>x.date===d).status,'holiday');
  await assert.rejects(set('temporary_closure',''));
  await set('temporary_closure','vacation');
  const renamed=(await db.query('select public.olli_schedule_calendar_range($1,$2,$3,$3) d',['owner',A,d])).rows[0].d.days[0];
  assert.equal(renamed.closure_kind,'temporary_closure');
  await assert.rejects(save(d,[change(T,'management')]));
  await set('','temporary_closure');
  assert.equal((await get(d)).holiday,false);
  assert.equal((await calc(T,month)).total_hours,before.total_hours);
});
