'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { previewMakeupRequest } = require('../api/_lib/olli-agent/tools/makeup-automation-preview.cjs');

const today = '2027-01-04';
const requested = '2027-05-06';
const context = { academyId:'test-academy', sessionToken:'test-token' };
const base = { requestContext:context, asOfDate:today };
const direct = { division:'kinder', timeSlot:5, classGroup:'A', date:requested };
const recurring = { division:'kinder', timeSlot:5, classGroup:'A', weekday:1, recurring:true };
const dayRow = (date, remaining) => ({
  date, weekday:new Date(date).getUTCDay(), time_slot:5, class_group:'A', grouped:true,
  capacity:5, regular_count:5, absent_count:remaining, occupancy:5-remaining,
  remaining, available:remaining>0, class_full:remaining===0,
  student_name:'private-row-name',
});

function dayFixture(value, calls=[]) {
  return async (name, args) => {
    calls.push(name);
    assert.equal(name,'olli_schedule_availability_slots');
    assert.equal(args.p_start_date,requested);
    assert.equal(args.p_end_date,requested);
    assert.equal(args.p_purpose,'makeup');
    assert.equal(args.p_academy_id,context.academyId);
    return value;
  };
}

test('a date months away uses the exact-date makeup rule and returns a draft only', async () => {
  const calls = [];
  const output = await previewMakeupRequest({
    ...base, request:direct,
    callRpc:dayFixture({ ok:true, slots:[dayRow(requested,1)], closed_dates:[] },calls),
  });
  assert.deepEqual(calls,['olli_schedule_availability_slots']);
  assert.equal(output.status,'candidate');
  assert.deepEqual(output.slots,[{date:requested,timeLabel:'5시',classGroup:'A',remaining:1}]);
  assert.equal(output.requiresStaffReview,true);
  assert.equal(output.booked,false);
  assert.equal(output.sent,false);
  assert.doesNotMatch(JSON.stringify(output),/private-row-name|test-token|test-academy/);
});

test('full, closed, contradictory data and missing data stay distinct', async () => {
  const full = { ok:true, slots:[dayRow(requested,0)], closed_dates:[] };
  const closed = { ok:true, slots:[], closed_dates:[{date:requested,reason:'휴원일'}] };
  const contradictory = { ...closed, slots:[dayRow(requested,1)] };
  const nonexistent = { ok:true, slots:[], closed_dates:[] };
  const partial = { ok:true, slots:[dayRow(requested,1)] };
  for (const [payload,status,reason] of [
    [full,'blocked','slot_full'], [closed,'blocked','closed_date'],
    [contradictory,'needs_review','no_confirmed_slot'],
    [nonexistent,'needs_review','no_confirmed_slot'],
    [partial,'needs_review','availability_unverified'],
  ]) {
    const draft = await previewMakeupRequest({ ...base, request:direct, callRpc:dayFixture(payload) });
    assert.equal(draft.status,status);
    assert.equal(draft.reason,reason);
    assert.deepEqual(draft.slots,[]);
  }
});

test('ambiguous, missing and past dates never call a provider', async () => {
  for (const [request,reason] of [
    [{ ...direct, recurring:true },'request_unclear'],
    [{ ...direct, date:undefined },'request_unclear'],
    [{ ...direct, date:'2027-02-30' },'date_invalid'],
    [{ ...direct, date:'2026-12-12' },'past_date'],
  ]) {
    let calls=0;
    const output=await previewMakeupRequest({ ...base, request, async callRpc(){ calls++; } });
    assert.equal(output.reason,reason);
    assert.equal(calls,0);
  }
});

test('recurring suggestion uses one-year forecast and then checks each offered date', async () => {
  for (const remaining of [0,1]) {
    const calls = [];
    const output = await previewMakeupRequest({
      ...base, request:recurring,
      async callRpc(name,args) {
        calls.push(name);
        const dates = { ok:true, start_date:args.p_start_date, end_date:args.p_end_date };
        if (name==='olli_schedule_availability_horizon') {
          assert.equal(args.p_end_date,'2028-01-04');
          return { ...dates, kinder_capacity:5, enrollments:[], one_time_sessions:[],
            class_teachers:[{division:'kinder', weekday:1, time_slot:5, class_group:'A'}] };
        }
        if (name==='olli_schedule_calendar_range') return { ...dates,days:[{session_date:today,is_holiday:true}] };
        assert.equal(name,'olli_schedule_availability_slots');
        assert.equal(args.p_purpose,'makeup');
        assert.equal(args.p_start_date,'2027-01-11');
        assert.equal(args.p_end_date,'2027-01-11');
        return { ok:true, slots:[dayRow('2027-01-11',remaining)], closed_dates:[] };
      },
    });
    assert.deepEqual(calls,[
      'olli_schedule_availability_horizon','olli_schedule_calendar_range','olli_schedule_availability_slots',
    ]);
    assert.equal(output.status,remaining>0?'candidate':'needs_review');
    assert.equal(output.booked,false);
  }
});

test('backend errors become neutral review without provider details',async()=>{
  const output=await previewMakeupRequest({
    ...base, request:direct, async callRpc(){ throw new Error('private backend details'); },
  });
  assert.equal(output.reason,'availability_unverified');
  assert.doesNotMatch(JSON.stringify(output),/private backend details/);
});
