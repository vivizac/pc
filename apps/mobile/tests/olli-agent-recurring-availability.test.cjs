'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assessRecurringAvailability } = require('../api/_lib/olli-agent/tools/recurring-availability.cjs');

const DAY = 86400000;
const context = { academyId: 'test-academy', sessionToken: 'test-token' };
const defaults = {
  requestContext: context, division: 'kinder',
  startDate: '2026-12-09', weekday: 4, timeSlot: 5, classGroup: 'A',
};

function fixture({ fullOn, closeOn, omitOn, rejectOn, noRows = false } = {}) {
  const calls = [];
  async function callRpc(name, args) {
    assert.equal(name, 'olli_schedule_availability_slots');
    assert.equal(args.p_academy_id, context.academyId);
    assert.equal(args.p_session_token, context.sessionToken);
    assert.equal(args.p_purpose, 'regular');
    assert.equal(args.p_division, 'kinder');
    const from = Date.parse(args.p_start_date);
    const to = Date.parse(args.p_end_date);
    assert.ok(to - from < 14 * DAY);
    calls.push([from, to]);
    const slots = [], closed_dates = [];
    for (let time = from; time <= to; time += DAY) {
      const d = new Date(time);
      const date = d.toISOString().slice(0, 10);
      if (date === rejectOn) return { ok: false, code: 'READ_FAILED' };
      if (d.getUTCDay() !== 4) continue;
      if (date === closeOn) {
        closed_dates.push({ date, reason: '테스트 휴원' });
      } else if (!noRows && date !== omitOn) {
        const available = date !== fullOn;
        slots.push({
          date, weekday: 4, time_slot: 5, class_group: 'A', capacity: 5,
          regular_count: available ? 4 : 5, remaining: available ? 1 : 0,
          available, student_name: 'fixture-student-should-not-escape',
        });
        slots.push({
          date, weekday: 4, time_slot: 5, class_group: 'B', capacity: 5,
          regular_count: 2, remaining: 3, available: true,
        });
      }
    }
    return { ok: true, slots, closed_dates, capacity: 5 };
  }
  return { callRpc, calls };
}

test('rolls over the year, checks the complete six-month span, and returns counts only', async () => {
  const { callRpc, calls } = fixture();
  const result = await assessRecurringAvailability({ ...defaults, callRpc });
  assert.equal(result.status, 'available_as_of_check');
  assert.equal(result.advisory_only, true);
  assert.equal(result.end_date, '2027-06-08');
  assert.equal(result.checked_class_dates, 26);
  assert.equal(calls[0][0], Date.parse(result.start_date));
  assert.equal(calls.at(-1)[1], Date.parse(result.end_date));
  for (let i = 1; i < calls.length; i++) assert.equal(calls[i][0], calls[i - 1][1] + DAY);
  assert.doesNotMatch(JSON.stringify(result), /fixture-student|test-academy|test-token|time_slot/);
});

test('A반 future conflict is not hidden by B반 capacity or a holiday', async () => {
  const { callRpc } = fixture({ fullOn: '2027-05-20', closeOn: '2027-01-07' });
  const result = await assessRecurringAvailability({ ...defaults, callRpc });
  assert.equal(result.status, 'conflict');
  assert.equal(result.first_conflict_date, '2027-05-20');
  assert.equal(result.skipped_closed_dates, 1);
});

test('missing target or entirely empty data does not become a confirmed seat', async () => {
  const first = await assessRecurringAvailability({
    ...defaults, callRpc: fixture({ omitOn: '2027-02-04' }).callRpc,
  });
  assert.equal(first.status, 'unverified');
  assert.equal(first.first_unverified_date, '2027-02-04');
  const empty = await assessRecurringAvailability({ ...defaults, callRpc: fixture({ noRows: true }).callRpc });
  assert.equal(empty.status, 'unverified');
});

test('read errors fail without returning a partial positive and unspecified groups do not read', async () => {
  await assert.rejects(assessRecurringAvailability({
    ...defaults, callRpc: fixture({ rejectOn: '2027-02-04' }).callRpc,
  }), { code: 'READ_FAILED' });
  await assert.rejects(assessRecurringAvailability({
    ...defaults, callRpc: async () => assert.fail('must not read'), classGroup: 'ALL',
  }), { code: 'OLLI_AGENT_RECURRING_AVAILABILITY_TARGET_INVALID' });
});
