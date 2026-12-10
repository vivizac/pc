'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { readAutomationAvailability } = require('../api/_lib/olli-agent/tools/automation-availability.cjs');

const date = '2027-01-04';
const requestContext = { academyId:'synthetic-academy', sessionToken:'synthetic-token' };
const query = { date, division:'kinder', weekday:1, timeSlot:5, classGroup:'A' };
const slot = { division:'kinder', weekday:1, time_slot:5, class_group:'A', effective_from:date };
const days = [{ session_date:date, is_holiday:true }];
const horizon = {
  ok:true, start_date:date, end_date:'2028-01-04', kinder_capacity:2,
  enrollments:[
    { ...slot, student_name:'fixture-child', student_id:'fixture-student-id' },
    { ...slot, effective_from:'2027-10-04', student_name:'future-child' },
  ],
  one_time_sessions:[
    { division:'kinder', session_date:'2027-01-11', time_slot:5, class_group:'A', session_type:'trial', guest_name:'fixture-guest' },
  ],
  class_teachers:[{ ...slot, teacher_name:'fixture-teacher', teacher_member_id:'fixture-teacher-id' }],
};

function fakeRpc(events, overrides = {}) {
  return async (name, args) => {
    events.push(name);
    assert.deepEqual(args, {
      p_session_token:'synthetic-token', p_academy_id:'synthetic-academy',
      p_start_date:date, p_end_date:'2028-01-04',
    });
    if (name === 'olli_schedule_availability_horizon') return overrides.horizon ?? horizon;
    if (name === 'olli_schedule_calendar_range') return overrides.calendar ?? { ok:true, start_date:date, end_date:'2028-01-04', days };
    assert.fail('unexpected RPC '+name);
  };
}

test('automation reuses the Team Chat result and excludes names and IDs', async () => {
  const window = {
    OlliTimetableService: {
      loadAvailabilityHorizon: async () => structuredClone(horizon),
      loadCalendarRange: async () => days,
    },
  };
  const source = fs.readFileSync(path.resolve(__dirname,'../../../packages/common/olli-command-schedule-common.js'),'utf8');
  vm.runInNewContext(source,{ window, Date });
  const events = [];
  for (const purpose of ['new_enrollment','schedule_move','makeup','trial']) {
    const teamChat = await window.OlliCommandSchedule.findRecurringAvailability({ ...query, purpose });
    const automation = await readAutomationAvailability({ requestContext, ...query, purpose, callRpc:fakeRpc(events) });
    const [slot] = automation.candidates;
    assert.equal(automation.startDate, teamChat.startDate);
    assert.equal(automation.endDate, teamChat.endDate);
    assert.equal(automation.advisoryOnly, true);
    assert.equal(automation.requiresFreshValidation, true);
    assert.equal(slot.bookingAvailable, teamChat.allSlots[0].bookingAvailable);
    assert.equal(slot.regularAdmissionAvailable, teamChat.allSlots[0].regularAdmissionAvailable);
    assert.equal(slot.regularAdmissionAvailable, false);
    assert.equal(slot.firstRegularConflictDate, '2027-10-04');
    assert.equal(slot.firstBookingDate, '2027-01-18');
    assert.doesNotMatch(JSON.stringify(automation), /fixture-|synthetic-|future-child/);
  }
  assert.equal(events.length, 8);
});

test('availability is not asserted when the calendar fails or the horizon is incomplete', async () => {
  const input = { ...query, requestContext, purpose:'makeup' };
  for (const overrides of [
    { calendar: { ok:false, days:[] } },
    { horizon: { ...horizon, end_date:'2027-01-09' } },
    { horizon: { ...horizon, one_time_sessions:null } },
  ]) {
    await assert.rejects(readAutomationAvailability({ ...input, callRpc:fakeRpc([],overrides) }),
      { code:'OLLI_AUTOMATION_AVAILABILITY_UNVERIFIED' });
  }
  await assert.rejects(readAutomationAvailability({
    ...input, purpose:'cancel', callRpc:async () => assert.fail('invalid request should not query'),
  }), { code:'OLLI_AUTOMATION_AVAILABILITY_QUERY_INVALID' });
});

test('a valid calendar with no matching class is not an affirmative result', async () => {
  const result = await readAutomationAvailability({
    ...query, requestContext, purpose:'new_enrollment',
    callRpc:fakeRpc([], { horizon:{ ...horizon, enrollments:[], one_time_sessions:[], class_teachers:[] } }),
  });
  assert.deepEqual(result.candidates,[]);
});
