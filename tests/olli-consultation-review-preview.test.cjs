'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {startFixture,USER,B}=require('./fixtures/olli-automation-review-fixture.cjs');
const {runGmailNaverIntakePage}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-naver-booking-intake.cjs');

const owner={...USER,memberRole:'owner'};
const mail={academyId:USER.academyId,labelId:'Label_708',sourceKey:'consultation_test',sender:'booking@sample.test'};
const RESERVATION='00000000-0000-4000-8000-000000000021';
const resp=(d)=>({ok:true,status:200,json:async()=>d});

test('manual consultation preview uses current slot rules without importing alerts as reservations',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  const date=(await f.db.query("select ((now() at time zone 'Asia/Seoul')::date+2)::text as day")).rows[0].day;
  const queue=await runGmailNaverIntakePage({requestContext:owner,config:mail,accessToken:'fake_token',
    fetchFn:async url=>{
      const name=url.pathname.split('/').at(-1);
      if(name==='messages')return resp({messages:[{id:'new_confirmation'},{id:'change_notice'},{id:'cancellation_notice'}]});
      const status={new_confirmation:'확정',change_notice:'변경',cancellation_notice:'취소'}[name];
      return resp({id:name,labelIds:[mail.labelId],internalDate:'1796807852000',
        payload:{headers:[{name:'From',value:mail.sender},{name:'Subject',value:'[네이버 예약] 예약 '+status}]}});
    }});
  assert.equal(queue.savedOrSeen,3);
  const start=await f.request({operation:'list'});
  const card=start.body.items.find(i=>i.draft.noticeKind==='confirmation');
  const change=start.body.items.find(i=>i.draft.noticeKind==='change');
  const cancel=start.body.items.find(i=>i.draft.noticeKind==='cancellation');
  const preview=(item,fields={},user=USER)=>f.request({operation:'consultation_preview',
    eventKey:item.event_key,revision:item.revision,...fields},user);
  assert.equal((await preview(card)).body.result.reason,'details_required');
  assert.equal((await preview(card,{date,time:'16:00'})).body.result.reason,'settings_unverified');
  assert.equal((await f.db.query('select count(*)::int n from public.olli_booking_settings')).rows[0].n,0);
  await f.db.query("insert into public.olli_booking_settings values ($1,'Asia/Seoul',array[1,2,3,4,5,6],array[1,2,3,4,5,6,7],'15:00','17:00',30)",[USER.academyId]);
  await f.db.query("insert into public.olli_booking_reservations values ($1,$2,'confirmed',($3::date+'15:00'::time) at time zone 'Asia/Seoul',($3::date+'15:30'::time) at time zone 'Asia/Seoul')",
    [RESERVATION,USER.academyId,date]);
  assert.equal((await preview(card,{date,time:'15:00'})).body.result.reason,'time_conflict');
  const free=(await preview(card,{date,time:'16:00',childName:'must not echo child'})).body.result;
  assert.deepEqual(free,{kind:'consultation_preview',status:'candidate',reason:'candidate',
    message:'현재 올리에서 비어 있는 시간이에요. 상담 예약이 확정된 것은 아니에요.',booked:false,sent:false,requiresStaffReview:true});
  assert.equal((await preview(card,{date,time:'20:00'})).body.result.reason,'slot_unavailable');
  assert.equal((await preview(card,{date:'2027-02-30',time:'16:00'})).status,400);
  assert.equal((await preview(change,{date,time:'16:00'})).body.result.reason,'reference_required');
  assert.equal((await preview(cancel,{date,time:'16:00'})).body.result.reason,'reference_required');
  assert.equal((await preview(change,{date,time:'16:00',reservationId:RESERVATION})).body.result.reason,'existing_reservation');
  assert.equal((await preview(card,{date,time:'16:00'},{academyId:B,sessionToken:'synthetic-other-token'})).status,409);
  assert.equal((await preview(card,{date,time:'16:00'},{...USER,sessionToken:'synthetic-teacher-token'})).status,403);
  await f.request({operation:'review',eventKey:card.event_key,revision:card.revision,decision:'reviewed'});
  assert.equal((await preview(card,{date,time:'16:00'})).status,409);
  const after=(await f.db.query('select status, count(*)::int n from public.olli_booking_reservations group by status')).rows;
  assert.deepEqual(after,[{status:'confirmed',n:1}]);
  const role=await f.db.query(`select has_function_privilege('authenticated',
  'public.olli_consultation_review_preview(text,uuid,text,integer,date,time,uuid)','execute') as exposed`);
  assert.deepEqual(role.rows,[{exposed:false}]);
});
