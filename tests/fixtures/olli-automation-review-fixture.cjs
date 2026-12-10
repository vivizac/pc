'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createServer}=require('node:http');

const ROOT=path.resolve(__dirname,'../..');
const A='00000000-0000-4000-8000-000000000001';
const B='00000000-0000-4000-8000-000000000002';
const OWNER='00000000-0000-4000-8000-000000000010';
const OTHER='00000000-0000-4000-8000-000000000011';
const TEACHER='00000000-0000-4000-8000-000000000012';
const MANAGER='00000000-0000-4000-8000-000000000013';
const OWNER_AT_B='00000000-0000-4000-8000-000000000014';
const USER={academyId:A,sessionToken:'synthetic-owner-token'};
const TEST_DB_URL='https://isolatedollifake.supabase.co';
const catalog={
  [USER.sessionToken]:{role:'owner',academyId:A,id:OWNER},
  'synthetic-other-token':{role:'owner',academyId:B,id:OTHER},
  'synthetic-teacher-token':{role:'teacher',academyId:A,id:TEACHER},
  'synthetic-manager-token':{role:'manager',academyId:A,id:MANAGER},
};
const seed=`
create role anon; create role authenticated; create role service_role; create schema private;
create table public.academies(id uuid primary key,status text,deleted_at timestamptz,name text);
create table public.academy_members(id uuid primary key,academy_id uuid,account_id uuid,
  status text,role text,created_at timestamptz default now());
insert into public.academies values ('${A}','active',null,'가상 본점'),('${B}','active',null,'가상 2호점');
insert into public.academy_members(id,academy_id,account_id,status,role) values
('${OWNER}','${A}','${OWNER}','active','owner'),('${OTHER}','${B}','${OTHER}','active','owner'),
('${TEACHER}','${A}','${TEACHER}','active','teacher'),('${MANAGER}','${A}','${MANAGER}','active','manager'),
('${OWNER_AT_B}','${B}','${OWNER}','active','owner');
create function public.olli_account_id_from_session(token text) returns uuid language sql as $$
select (case token when 'synthetic-owner-token' then '${OWNER}' when 'synthetic-other-token' then '${OTHER}'
when 'synthetic-teacher-token' then '${TEACHER}' when 'synthetic-manager-token' then '${MANAGER}' else null end)::uuid $$;
`;

async function startFixture({port=0,host='127.0.0.1',dbDir='',initialize=true}={}){
  // Dedicated local test database, never connects to a real academy.
  const {PGlite}=require(require.resolve('@electric-sql/pglite',{
    paths:[process.env.OLLI_PGLITE_ROOT || path.join(ROOT,'/node_modules')],
  }));
  const db=dbDir?new PGlite(dbDir):new PGlite();
  if(initialize){
    await db.exec(seed);
    await db.exec(await fs.readFile(path.join(ROOT,'supabase/migrations/20261209081200_olli_automation_review_inbox.sql'),'utf8'));
    await db.exec(await fs.readFile(path.join(ROOT,'supabase/migrations/20261209085000_olli_gmail_notice_checkpoint.sql'),'utf8'));
    await db.exec(`
      create table public.students(id uuid primary key,academy_id uuid,name text,division text,status text,
        is_deleted boolean default false,is_stat_only boolean default false,paused_at timestamptz,
        withdrawn_at timestamptz,status_changed_at timestamptz);
      create table public.olli_schedule_enrollments(id uuid primary key,academy_id uuid,student_id uuid,
        weekday integer,time_slot integer,class_group text,status text,effective_from date,effective_to date);
      create table private.olli_student_lifecycle_requests(academy_id uuid,student_id uuid,
        state text,effective_date date,applied_at timestamptz,target_status text,
        expected_status text,expected_paused_at timestamptz);
      create function private.olli_schedule_timetable_mode(uuid) returns text language sql stable as
        \$\$select 'half_hour'::text\$\$;
      create schema olli_booking_private;
      create schema olli_consultation_private;
      create table public.olli_booking_settings(academy_id uuid primary key,timezone text,weeks int[],
        weekdays int[],start_time time,end_time time,slot_minutes integer);
      create table public.olli_booking_blocks(academy_id uuid,block_date date,start_time time,end_time time);
      create table public.olli_booking_reservations(id uuid primary key,academy_id uuid,status text,
        start_at timestamptz,end_at timestamptz);
      create function olli_consultation_private.require_record_access(p_token text,p_academy uuid) returns void
      language plpgsql as \$\$ begin
        if not exists(select 1 from public.academy_members m where m.academy_id=p_academy
          and m.account_id=public.olli_account_id_from_session(p_token) and m.role='owner')
        then raise exception 'forbidden'; end if;
      end; \$\$;
    `);
    const existing=await fs.readFile(path.join(ROOT,'supabase/migrations/20261027081500_olli_booking_sunday_first_week_numbering.sql'),'utf8');
    const start=existing.indexOf('CREATE OR REPLACE FUNCTION olli_booking_private.available_slots(');
    const end=existing.indexOf('$function$;',start)+'$function$;'.length;
    await db.exec(existing.slice(start,end));
    await db.exec(await fs.readFile(path.join(ROOT,'supabase/migrations/20261209095500_olli_consultation_review_preview.sql'),'utf8'));
    for(const [filename,functionName,endMark] of [
      ['20261001083000_team_chat_pickup_completion_label.sql','private.olli_schedule_time_slot_label','$$;'],
      ['20261204073246_dated_student_lifecycle.sql','private.olli_student_lifecycle_at_date','$$;'],
    ]){
      const input=await fs.readFile(path.join(ROOT,'supabase/migrations',filename),'utf8');
      const head=input.indexOf('function '+functionName+'(');
      const begin=input.lastIndexOf('create ',head);
      const finish=input.indexOf(endMark,head)+endMark.length;
      await db.exec(input.slice(begin,finish));
    }
    await db.exec(await fs.readFile(path.join(ROOT,'supabase/migrations/20261209113000_olli_automation_source_check.sql'),'utf8'));
  }
  const originalFetch=globalThis.fetch;
  const originalKey=process.env.SUPABASE_SECRET_KEY;
  const previousFlag=process.env.OLLI_AUTOMATION_REVIEW_ENABLED;
  const previousAcademies=process.env.OLLI_AUTOMATION_REVIEW_ACADEMY_IDS;
  const previousVercel=process.env.VERCEL_ENV;
  const previousPreviewUrl=process.env.OLLI_AUTOMATION_REVIEW_SUPABASE_URL;
  const previousPreviewKey=process.env.OLLI_AUTOMATION_REVIEW_SUPABASE_KEY;
  process.env.VERCEL_ENV='preview';
  process.env.OLLI_AUTOMATION_REVIEW_SUPABASE_URL=TEST_DB_URL;
  process.env.OLLI_AUTOMATION_REVIEW_SUPABASE_KEY='sb_secret_synthetic-preview-key';
  process.env.SUPABASE_SECRET_KEY='synthetic-local-key';
  process.env.OLLI_AUTOMATION_REVIEW_ENABLED='1';
  process.env.OLLI_AUTOMATION_REVIEW_ACADEMY_IDS=A+','+B;
  const reads=new Map();
  const origins=[];
  globalThis.fetch=async (url,opts)=>{
    if(!String(url).startsWith('https://fvkxipjwgeyosgnfhdnx.supabase.co/rest/v1/rpc/') &&
      !String(url).startsWith(TEST_DB_URL+'/rest/v1/rpc/')){
      throw new Error('Unexpected server request from test harness');
    }
    origins.push(new URL(url).origin);
    const rpc=String(url).split('/').at(-1);
    const args=JSON.parse(opts.body);
    reads.set(rpc,(reads.get(rpc)||0)+1);
    const multiAcademy=args.p_session_token===USER.sessionToken && args.p_academy_id===B;
    const actor=multiAcademy ? {role:'owner',academyId:B,id:OWNER_AT_B} : catalog[args.p_session_token];
    let data;
    if(rpc==='olli_team_talk_settings_get') data={ok:true,ai_enabled:true};
    else if(rpc==='olli_team_chat_members') data=actor?.academyId===args.p_academy_id
      ?{ok:true,current_member_id:actor.id,members:[{is_current_member:true,role:actor.role}]}
      :{ok:false};
    else if(rpc==='olli_schedule_availability_slots'){
      const date=args.p_start_date;
      const weekday=new Date(date).getUTCDay() || 7;
      const closed=weekday===7;
      const remaining=date.endsWith('-06')?0:1;
      const base={date,weekday,time_slot:5,class_group:'A',grouped:true,
        capacity:5,remaining,available:remaining>0,class_full:remaining===0,student_name:'test-fixture-person'};
      const separateSlots=date==='2027-05-20';
      data={ok:true,slots:closed?[]:separateSlots?[base,{...base,time_slot:8},{...base,time_slot:8,class_group:'B'}]:[base],
        timetable_mode:separateSlots?'half_hour':'hourly',closed_dates:closed?[{date,reason:'휴원'}]:[]};
    } else if(rpc==='olli_schedule_availability_horizon'||rpc==='olli_schedule_calendar_range'){
      const start=args.p_start_date;
      const dates={ok:true,start_date:start,end_date:args.p_end_date};
      const fixtureSlot={division:'kinder',weekday:new Date(start).getUTCDay()||7,time_slot:5,class_group:'A',
        effective_from:start};
      data=rpc==='olli_schedule_calendar_range'?{...dates,days:[]}
        :{...dates,kinder_capacity:5,enrollments:[fixtureSlot],one_time_sessions:[],class_teachers:[fixtureSlot]};
    } else if(rpc==='olli_automation_review_inbox'){
      const k=['p_session_token','p_academy_id','p_action','p_event_key','p_revision','p_fingerprint','p_draft','p_decision'];
      const values=k.map(k=>args[k]??null);
      if(values[6]!==null) values[6]=JSON.stringify(values[6]);
      data=(await db.query('select public.olli_automation_review_inbox($1,$2,$3,$4,$5,$6,$7,$8) as result',values)).rows[0].result;
    } else if(rpc==='olli_automation_source_check') {
      const values=['p_session_token','p_academy_id','p_event_key','p_revision','p_student_name','p_source_date',
        'p_enrollment_id'].map(k=>args[k]??null);
      data=(await db.query('select public.olli_automation_source_check($1,$2,$3,$4,$5,$6,$7) as result',
        values)).rows[0].result;
    } else if(rpc==='olli_consultation_review_preview') {
      const argsInOrder=['p_session_token','p_academy_id','p_event_key','p_revision','p_date','p_time','p_reservation_id'];
      data=(await db.query('select public.olli_consultation_review_preview($1,$2,$3,$4,$5,$6,$7) as result',
        argsInOrder.map(k=>args[k]??null))).rows[0].result;
    } else if(rpc==='olli_gmail_notice_checkpoint') {
      const values=['p_session_token','p_academy_id','p_source_key','p_action','p_lease_id','p_next_token','p_idle'].map(k=>args[k]??null);
      data=(await db.query('select public.olli_gmail_notice_checkpoint($1,$2,$3,$4,$5,$6,$7) as result',values)).rows[0].result;
    } else throw new Error('Unexpected RPC '+rpc);
    return {ok:true,text:async()=>JSON.stringify(data),json:async()=>data};
  };
  const {default:agent}=await import('../../apps/mobile/api/olli-agent.js');
  const server=createServer(async (req,res)=>{
    if(req.url==='/api/olli-agent'){
      const chunks=[]; for await (const chunk of req) chunks.push(chunk);
      req.body=JSON.parse(Buffer.concat(chunks).toString() || '{}');
      res.status=code=>{res.statusCode=code;return res;};
      res.json=obj=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(obj));};
      return agent(req,res);
    }
    const filename={
      '/':'olli-automation-review.html','/olli-automation-review.html':'olli-automation-review.html',
      '/olli-automation-review.js':'olli-automation-review.js',
    }[new URL(req.url,'http://localhost').pathname];
    if(filename){
      res.setHeader('Content-Type',filename.endsWith('.js')?'text/javascript':'text/html; charset=utf-8');
      return res.end(await fs.readFile(path.join(ROOT,'packages/common',filename)));
    }
    res.statusCode=404;res.end();
  });
  await new Promise(r=>server.listen(port,host,r));
  const url='http://localhost:'+server.address().port;
  function restore(key,value){
    if(value==null) delete process.env[key]; else process.env[key]=value;
  }
  return { url,db,reads,origins,async request(body, user=USER) {
    const res=await originalFetch(url+'/api/olli-agent',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'automation_review',...user,...body}),
    });
    return {status:res.status,body:await res.json()};
  },async close(){
    await new Promise(r=>server.close(r));
    globalThis.fetch=originalFetch;
    restore('SUPABASE_SECRET_KEY',originalKey);
    restore('OLLI_AUTOMATION_REVIEW_ENABLED',previousFlag);
    restore('OLLI_AUTOMATION_REVIEW_ACADEMY_IDS',previousAcademies);
    restore('VERCEL_ENV',previousVercel);
    restore('OLLI_AUTOMATION_REVIEW_SUPABASE_URL',previousPreviewUrl);
    restore('OLLI_AUTOMATION_REVIEW_SUPABASE_KEY',previousPreviewKey);
    await db.close();
  }};
}
module.exports={startFixture,USER,A,B,TEST_DB_URL};
if(require.main===module){
  startFixture({port:Number(process.env.PORT||0)}).then(({url})=>console.log(url));
}
