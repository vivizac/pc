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

test('recurring makeup continues past a full window and finds later absence vacancies', async () => {
  const calls = [];
  const output = await previewMakeupRequest({
    ...base, request:recurring,
    async callRpc(name,args) {
      assert.equal(name,'olli_schedule_availability_slots');
      assert.equal(args.p_purpose,'makeup');
      calls.push([args.p_start_date,args.p_end_date]);
      const secondWindow = args.p_start_date === '2027-01-18';
      const slots = secondWindow
        ? [dayRow('2027-01-18',1),dayRow('2027-01-19',1),dayRow('2027-01-25',1)]
        : args.p_start_date === today ? [dayRow('2027-01-11',0)] : [];
      return {ok:true,slots,closed_dates:[]};
    },
  });
  assert.deepEqual(calls.slice(0,2),[[today,'2027-01-17'],['2027-01-18','2027-01-31']]);
  assert.equal(calls.length,27);
  assert.equal(calls.at(-1)[1],'2028-01-04');
  assert.deepEqual(output.slots.map(slot=>slot.date),['2027-01-18','2027-01-25']);
  assert.equal(output.status,'candidate');
  assert.equal(output.booked,false);
});

test('backend errors become neutral review without provider details',async()=>{
  const output=await previewMakeupRequest({
    ...base, request:direct, async callRpc(){ throw new Error('private backend details'); },
  });
  assert.equal(output.reason,'availability_unverified');
  assert.doesNotMatch(JSON.stringify(output),/private backend details/);
});
