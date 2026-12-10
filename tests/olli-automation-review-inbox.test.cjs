'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {startFixture,USER,B}=require('./fixtures/olli-automation-review-fixture.cjs');

test('Olli review pilot checks availability, keeps revisions idempotent and restricts review to the academy',async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-09T12:00:00Z'));
  const fixture=await startFixture();
  t.after(()=>fixture.close());
  const request={division:'kinder',date:'2027-05-04',originalText:'never persist parent message'};
  const event={operation:'prepare',eventId:'test-inquiry-0001',revision:1,request};
  const first=await fixture.request(event);
  assert.equal(first.status,200);
  const item=first.body.item;
  assert.equal(item.draft.status,'candidate');
  assert.equal(item.draft.booked,false);
  assert.equal(item.draft.sent,false);
  assert.doesNotMatch(JSON.stringify(first.body),/originalText|parent message|test-fixture-person|synthetic-owner-token|fingerprint/);
  assert.equal((await fixture.request(event)).body.item.updated_at,item.updated_at);
  assert.equal((await fixture.request({...event,request:{...request,date:'2027-05-06'}})).status,409);
  assert.equal(fixture.reads.get('olli_schedule_availability_slots'),1);
  let list=await fixture.request({operation:'list'});
  assert.equal(list.body.items.length,1);
  const decision={operation:'review',eventKey:item.event_key,revision:1,decision:'reviewed'};
  assert.equal((await fixture.request(decision,{...USER,sessionToken:'synthetic-teacher-token'})).status,403);
  const outsider={academyId:B,sessionToken:'synthetic-other-token'};
  assert.equal((await fixture.request({operation:'list'},outsider)).body.items.length,0);
  assert.equal((await fixture.request(decision,outsider)).status,409);
  const next=await fixture.request({...event,revision:2,request:{...request,date:'2027-05-06'}});
  assert.equal(next.body.item.draft.status,'blocked');
  assert.equal((await fixture.request(decision)).body.code,'STALE_REVIEW');
  assert.equal((await fixture.request({...decision,revision:2})).body.item.review_state,'reviewed');
  assert.equal((await fixture.request({...decision,revision:2})).status,409);
  list=await fixture.request({operation:'list'});
  assert.equal(list.body.items[0].review_state,'reviewed');
  const audit=await fixture.db.query('select revision,event from private.olli_automation_review_audit order by id');
  assert.deepEqual(audit.rows,[
    {revision:1,event:'draft_created'},{revision:2,event:'draft_created'},{revision:2,event:'reviewed'},
  ]);
  const grants=await fixture.db.query(`select has_function_privilege('authenticated',
    'public.olli_automation_review_inbox(text,uuid,text,text,integer,text,jsonb,text)','EXECUTE') as browser,
    has_function_privilege('service_role',
    'public.olli_automation_review_inbox(text,uuid,text,text,integer,text,jsonb,text)','EXECUTE') as server`);
  assert.deepEqual(grants.rows,[{browser:false,server:true}]);
  const {runMakeupInboxBatch}=require('../apps/mobile/api/_lib/olli-agent/tools/makeup-inbox-batch.cjs');
  const backgroundContext={...USER,memberRole:'owner'};
  const readEvents=async ({academyId,limit})=>{
    assert.equal(academyId,USER.academyId);
    assert.equal(limit,25);
    return [
      {academyId,id:'test-inquiry-0001',revision:1,kind:'makeup',request},
      {academyId:B,id:'other-inquiry-0001',revision:1,kind:'makeup',request},
    ];
  };
  for(let run=0;run<2;run++){
    assert.deepEqual(await runMakeupInboxBatch({requestContext:backgroundContext,readEvents}),
      {status:'complete',handled:1,skipped:1,retryRequired:false});
  }
  const backgroundList=await fixture.request({operation:'list'});
  assert.equal(backgroundList.body.items.length,2);
  const staged=backgroundList.body.items.find(row=>row.draft.source==='inbox_readonly');
  assert.equal(staged.review_state,'pending');
  assert.equal(staged.draft.booked,false);
  assert.equal(staged.draft.sent,false);
  assert.equal((await runMakeupInboxBatch({requestContext:backgroundContext,
    readEvents:()=>assert.fail('paused poll must not read'),isPaused:()=>true})).status,'paused');
  assert.equal((await runMakeupInboxBatch({requestContext:backgroundContext,
    readEvents:()=>{throw new Error('private provider error');}})).status,'source_unavailable');
  const before=new Map(fixture.reads);
  process.env.OLLI_AUTOMATION_REVIEW_ACADEMY_IDS=USER.academyId;
  assert.equal((await fixture.request({operation:'list'},outsider)).status,404);
  assert.deepEqual(fixture.reads,before);
  delete process.env.OLLI_AUTOMATION_REVIEW_ENABLED;
  const off=await fixture.request({operation:'list'});
  assert.equal(off.status,404);
  assert.deepEqual(fixture.reads,before);
});

test('pending work stays visible and cursor returns older items exactly once', async t=>{
  const fixture=await startFixture();
  t.after(()=>fixture.close());
  await fixture.db.query(`insert into private.olli_automation_review_inbox
    (academy_id,event_key,revision,fingerprint,draft,review_state,updated_at)
    select $1::uuid,lpad(i::text,64,'0'),1,repeat('a',64),'{}'::jsonb,'reviewed',now()
      from generate_series(1,50) i
    union all select $1::uuid,repeat('0',64),1,repeat('a',64),'{}'::jsonb,'pending',now()-interval '1 day'`,
    [USER.academyId]);
  const first=await fixture.request({operation:'list'});
  assert.equal(first.status,200);
  assert.equal(first.body.pendingCount,1);
  assert.equal(first.body.items[0].review_state,'pending');
  assert.equal(first.body.items.length,50);
  assert.equal(first.body.canCheckConsultation,true);
  const manager={...USER,sessionToken:'synthetic-manager-token'};
  const managerList=await fixture.request({operation:'list'},manager);
  assert.equal(managerList.status,200);
  assert.equal(managerList.body.canCheckConsultation,false);
  assert.equal((await fixture.request({operation:'consultation_preview'},manager)).status,403);
  const next=await fixture.request({operation:'list',cursor:first.body.nextCursor});
  assert.equal(next.status,200);
  assert.equal(next.body.items.length,1);
  assert.equal(next.body.nextCursor,null);
  assert.equal(new Set([...first.body.items,...next.body.items].map(row=>row.event_key)).size,51);
  assert.equal((await fixture.request({operation:'list',cursor:{pending:true}})).status,400);
});

test('detail, external intake dedupe and preferred slots stay separate across academies', async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-09T12:00:00Z'));
  const fixture=await startFixture();
  t.after(()=>fixture.close());
  const secondAcademy={...USER,academyId:B};
  const intake={channel:'kakao',intent:'availability',reference:'synthetic-kakao-message-102'};
  const request={division:'kinder',date:'2027-05-20',requestedTimeLabel:'4시 30분',classGroup:'B'};
  const command={operation:'prepare',eventId:'intake-event-0102',revision:1,intake,request};
  const first=await fixture.request(command);
  assert.equal(first.status,200);
  const item=first.body.item;
  assert.deepEqual(item.draft.intake,{channel:'kakao',intent:'availability'});
  assert.deepEqual(item.draft.request,{division:'kinder',date:request.date,timeLabel:'4시 30분',classGroup:'B'});
  assert.deepEqual(item.draft.slots,[{date:request.date,timeLabel:'4시 30분',classGroup:'B',remaining:1}]);
  assert.doesNotMatch(JSON.stringify(item),/synthetic-kakao-message|test-fixture-person/);
  const repeat=await fixture.request({...command,eventId:'different-intake-event-0102'});
  assert.equal(repeat.body.item.event_key,item.event_key);
  assert.equal(fixture.reads.get('olli_schedule_availability_slots'),1);
  assert.equal((await fixture.request({...command,request:{...request,classGroup:'A'}})).status,409);

  const detail={operation:'get',eventKey:item.event_key};
  assert.equal((await fixture.request(detail)).body.item.event_key,item.event_key);
  assert.equal((await fixture.request(detail,secondAcademy)).status,404);
  const other=await fixture.request(command,secondAcademy);
  assert.equal(other.status,200);
  assert.notEqual(other.body.item.event_key,item.event_key);
  assert.equal((await fixture.request({operation:'get',eventKey:other.body.item.event_key})).status,404);
  assert.equal((await fixture.request({operation:'review',eventKey:item.event_key,revision:1,decision:'reviewed'},secondAcademy)).status,409);

  const [a,b]=await Promise.all([
    fixture.request({operation:'list'}),
    fixture.request({operation:'list'},secondAcademy),
  ]);
  assert.equal(a.body.academyId,USER.academyId);
  assert.equal(a.body.academyName,'가상 본점');
  assert.equal(b.body.academyId,B);
  assert.equal(b.body.academyName,'가상 2호점');
  assert.deepEqual(a.body.items.map(i=>i.event_key),[item.event_key]);
  assert.deepEqual(b.body.items.map(i=>i.event_key),[other.body.item.event_key]);
  assert.equal((await fixture.request(detail,{...USER,sessionToken:'synthetic-teacher-token'})).status,403);
});

test('PC review traffic reaches only the configured isolated preview endpoint', async t=>{
  const {default:handler}=await import('../apps/pc/api/olli-agent.js');
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push({url,...options});
    return {status:200,headers:new Headers(),text:async()=>'{}'};
  });
  const envKeys=['VERCEL_ENV','OLLI_AUTOMATION_REVIEW_AGENT_URL','OLLI_AUTOMATION_REVIEW_AGENT_PREVIEW_SECRET'];
  const original=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
  t.after(()=>{
    for(const [key,value] of Object.entries(original)){
      if(value==null) delete process.env[key];
      else process.env[key]=value;
    }
  });
  async function send(body) {
    const res={
      statusCode:200, once(){}, setHeader(){},
      status(code){this.statusCode=code;return this;},
      json(value){this.body=value;return this;},
      end(value){this.body=value;return this;},
    };
    await handler({method:'POST',body},res);
    return res;
  }
  const review={mode:'automation_review',operation:'list'};
  process.env.VERCEL_ENV='production';
  process.env.OLLI_AUTOMATION_REVIEW_AGENT_URL='https://olli-agent-preview.vercel.app/api/olli-agent';
  process.env.OLLI_AUTOMATION_REVIEW_AGENT_PREVIEW_SECRET='synthetic-preview-secret';
  assert.equal((await send(review)).statusCode,404);
  assert.equal(requests.length,0);

  process.env.VERCEL_ENV='preview';
  assert.equal((await send(review)).statusCode,200);
  assert.equal(requests[0].url,process.env.OLLI_AUTOMATION_REVIEW_AGENT_URL);
  assert.equal(requests[0].redirect,'error');
  assert.equal(requests[0].headers['x-vercel-protection-bypass'],'synthetic-preview-secret');
  assert.equal((await send({mode:'interpret'})).statusCode,200);
  assert.equal(requests[1].url,'https://vivizac-feedback.vercel.app/api/olli-agent');
  assert.equal(requests[1].headers['x-vercel-protection-bypass'],undefined);

  process.env.OLLI_AUTOMATION_REVIEW_AGENT_URL='https://vivizac-feedback.vercel.app/api/olli-agent';
  assert.equal((await send(review)).statusCode,404);
  assert.equal(requests.length,2);
});
