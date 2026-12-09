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
