'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {startFixture,USER,B,TEST_DB_URL}=require('./fixtures/olli-automation-review-fixture.cjs');
const {createAutomationPreviewRpc}=require('../apps/mobile/api/_lib/olli-agent/automation-preview-rpc.cjs');
const {runGmailHistoryTick,setGmailPollingPaused}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-notice-checkpoint.cjs');

const owner={...USER,memberRole:'owner'};
const config={academyId:USER.academyId,sourceKey:'rehearsal',labelId:'Label_50',sender:'booking@sample.test'};

test('release rehearsal never opens production storage, and only an isolated allowed academy can run the pilot',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  const ready={...process.env};
  const list=()=>f.request({operation:'list'});
  for(const vars of [
    {VERCEL_ENV:'production'},
    {VERCEL_ENV:'development'},
    {VERCEL_ENV:''},
    {OLLI_AUTOMATION_REVIEW_ENABLED:'0'},
    {OLLI_AUTOMATION_REVIEW_ACADEMY_IDS:B},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_URL:'https://fvkxipjwgeyosgnfhdnx.supabase.co/'},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_URL:TEST_DB_URL+'/rest/v1'},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_URL:'http://isolatedollifake.supabase.co/'},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_URL:''},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_KEY:ready.SUPABASE_SECRET_KEY},
    {OLLI_AUTOMATION_REVIEW_SUPABASE_KEY:''},
  ]){
    Object.assign(process.env,ready,vars);
    assert.equal((await list()).status,404,JSON.stringify(Object.keys(vars)));
    assert.deepEqual(f.origins,[]);
  }
  Object.assign(process.env,ready);
  const callRpc=createAutomationPreviewRpc({academyId:USER.academyId});
  assert.equal(typeof callRpc,'function');
  await assert.rejects(callRpc('olli_booking_staff_manage',{p_academy_id:USER.academyId}),/Unexpected/);
  await assert.rejects(callRpc('olli_automation_review_inbox',{p_academy_id:B}),/Unexpected/);
  assert.deepEqual(f.origins,[]);

  const runner={requestContext:owner,config,callRpc,accessToken:'no-real-token'};
  let calls=0;
  const sample=async url=>{
    calls++;
    const name=url.pathname.split('/').at(-1);
    const responses={
      profile:{historyId:'150'},messages:{messages:[{id:'seed_notice'}]},
      seed_notice:{id:'seed_notice',labelIds:[config.labelId],internalDate:'1796807852000',
        payload:{headers:[{name:'From',value:config.sender},{name:'Subject',value:'[네이버 예약] 예약이 확정 되었습니다.'}]}},
    };
    assert.ok(responses[name],'only mock mail headers and list must be read');
    return {ok:true,status:200,json:async()=>responses[name]};
  };
  assert.equal((await runGmailHistoryTick({...runner,fetchFn:sample})).status,'paused');
  assert.equal(calls,0);
  assert.equal((await setGmailPollingPaused({...runner,paused:false})).status,'ready');
  assert.equal((await runGmailHistoryTick({...runner,fetchFn:sample})).status,'complete');
  const [item]=(await list()).body.items;
  assert.equal(item.draft.detailsVerified,false);
  assert.equal(item.draft.noticeKind,'confirmation');
  const preview=await f.request({operation:'consultation_preview',eventKey:item.event_key,revision:item.revision});
  assert.equal(preview.body.result.reason,'details_required');
  await setGmailPollingPaused({...runner,paused:true});
  const before=calls;
  assert.equal((await runGmailHistoryTick({...runner,fetchFn:sample})).status,'paused');
  assert.equal(calls,before);
  const {items}=(await list()).body;
  assert.equal(items.length,1);
  assert.equal(items[0].review_state,'pending');
  assert.equal(items[0].draft.booked,false);
  assert.equal(items[0].draft.sent,false);
  assert.ok(f.origins.length>0 && f.origins.every(origin=>origin===TEST_DB_URL));
  assert.equal((await f.db.query('select count(*)::int n from public.olli_booking_reservations')).rows[0].n,0);
});
