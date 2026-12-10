'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {startFixture,USER}=require('./fixtures/olli-automation-review-fixture.cjs');
const {previewMakeupRequest,previewTrialRequest}=require('../apps/mobile/api/_lib/olli-agent/tools/makeup-automation-preview.cjs');

const date='2027-05-06';
const context={...USER,memberRole:'owner'};
const options={requestContext:context,asOfDate:'2026-12-09',request:{division:'kinder',date,timeSlot:5,classGroup:'A'}};
const slot={date,weekday:4,time_slot:5,class_group:'A',grouped:true,capacity:5,regular_count:5,
  effective_regular_count:5,occupancy:5,remaining:0,available:false,class_full:true};

test('trial does not reuse a makeup vacancy created by an absence',async()=>{
  for(const [purpose,preview] of [['makeup',previewMakeupRequest],['trial',previewTrialRequest]]){
    const result=await preview({...options,async callRpc(name,args){
      assert.equal(name,'olli_schedule_availability_slots');
      assert.equal(args.p_purpose,purpose);
      return {ok:true,closed_dates:[],slots:[purpose==='makeup'?{...slot,absent_count:1,remaining:1,available:true,class_full:false}:slot]};
    }});
    assert.equal(result.kind,purpose+'_preview');
    assert.equal(result.status,purpose==='makeup'?'candidate':'blocked');
    assert.equal(result.booked,false);
    assert.equal(result.sent,false);
  }
  const unknown=await previewTrialRequest({...options,async callRpc(){
    return {ok:true,closed_dates:[],slots:[{...slot,absent_count:1,remaining:1,available:true,class_full:false}]};
  }});
  assert.equal(unknown.status,'needs_review');
  assert.equal(unknown.slots.length,0);
});

test('same source key can produce independent makeup and trial reviews without creating reservations',async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-09T12:00:00Z'));
  const f=await startFixture();
  t.after(()=>f.close());
  const event={eventId:'typed-request-100',revision:1,request:{date:'2027-05-04',division:'kinder',childName:'do not store'}};
  const makeup=await f.request({...event,operation:'prepare'});
  const trial=await f.request({...event,operation:'prepare_trial'});
  assert.equal(makeup.body.item.draft.kind,'makeup_preview');
  assert.equal(trial.body.item.draft.kind,'trial_preview');
  assert.notEqual(makeup.body.item.event_key,trial.body.item.event_key);
  assert.doesNotMatch(JSON.stringify(trial.body),/do not store/);
  assert.equal((await f.request({...event,operation:'prepare_trial'})).body.item.event_key,trial.body.item.event_key);
  const move=await f.request({...event,operation:'prepare_move'});
  assert.equal(move.body.item.draft.kind,'regular_move_preview');
  assert.equal(move.body.item.draft.status,'candidate');
  assert.notEqual(move.body.item.event_key,trial.body.item.event_key);
  const listing=await f.request({operation:'list'});
  assert.equal(listing.body.items.length,3);
  assert.ok(listing.body.items.every(i=>!i.draft.booked&&!i.draft.sent));
  assert.equal((await f.db.query('select count(*)::int n from public.olli_booking_reservations')).rows[0].n,0);
});
