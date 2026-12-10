'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {previewRegularMove}=require('../apps/mobile/api/_lib/olli-agent/tools/regular-move-review-preview.cjs');
const date='2027-01-04';
const context={academyId:'test-academy',sessionToken:'test-key'};
const base={requestContext:context,asOfDate:'2026-12-09',
  request:{division:'kinder',date,recurring:false,timeSlot:5,classGroup:'A'}};
const slot={division:'kinder',weekday:1,time_slot:5,class_group:'A',effective_from:date};
function fakeRpc(scenario,calls){
  return async (rpc,args)=>{
    calls.push(rpc);
    assert.equal(args.p_academy_id,context.academyId);
    if(rpc==='olli_schedule_availability_slots'){
      assert.equal(args.p_purpose,'regular');
      return {ok:true,closed_dates:[],slots:[{date,weekday:1,time_slot:5,class_group:'A',grouped:true,
        capacity:2,regular_count:1,remaining:1,available:true,class_full:false}]};
    }
    const dates={ok:true,start_date:args.p_start_date,end_date:args.p_end_date};
    assert.equal(args.p_end_date,'2028-01-04');
    if(rpc==='olli_schedule_calendar_range') return {...dates,days:scenario==='holiday'
      ? [{session_date:'2027-02-01',is_holiday:true}] : []};
    assert.equal(rpc,'olli_schedule_availability_horizon');
    const enrollments=[{...slot,student_name:'must not echo student'}];
    if(scenario==='regular')enrollments.push({...slot,effective_from:'2027-10-04'});
    const one_time_sessions=['one_time','holiday'].includes(scenario)?[{division:'kinder',session_date:'2027-02-01',
      time_slot:5,class_group:'A',session_type:'makeup'}]:[];
    return {...dates,kinder_capacity:2,enrollments,one_time_sessions,class_teachers:[{...slot}]};
  };
}

test('a seat on the starting date is not enough for a regular move when future seats are taken',async()=>{
  for(const [scenario,expected] of [['regular','2027-10-04'],['one_time','2027-02-01']]){
    const calls=[];
    const response=await previewRegularMove({...base,callRpc:fakeRpc(scenario,calls)});
    assert.deepEqual(calls,['olli_schedule_availability_slots',
      'olli_schedule_availability_horizon','olli_schedule_calendar_range']);
    assert.equal(response.status,'blocked');
    assert.equal(response.reason,'future_regular_conflict');
    assert.equal(response.firstConflictDate,expected);
    assert.equal(response.checkedThrough,'2028-01-04');
    assert.equal(response.booked,false);
    assert.doesNotMatch(JSON.stringify(response),/must not echo|test-key/);
  }
});

test('a fully checked available slot remains a draft and future read failure cannot become a candidate',async()=>{
  const calls=[];
  const rc=fakeRpc('free',calls);
  const response=await previewRegularMove({...base,callRpc:rc});
  assert.equal(response.status,'candidate');
  assert.equal(response.requiresStaffReview,true);
  assert.equal(response.sent,false);
  assert.equal(response.slots.length,1);
  const unknown=await previewRegularMove({...base,callRpc:(rpc,args)=>rpc==='olli_schedule_calendar_range'
    ? Promise.reject(Error('private')):rc(rpc,args)});
  assert.equal(unknown.reason,'availability_unverified');
  assert.doesNotMatch(JSON.stringify(unknown),/private/);
});

test('a one-time booking on a closed day does not block a regular move',async()=>{
  const response=await previewRegularMove({...base,callRpc:fakeRpc('holiday',[])});
  assert.equal(response.status,'candidate');
  assert.equal(response.slots.length,1);
});
