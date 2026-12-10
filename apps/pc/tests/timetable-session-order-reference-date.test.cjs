'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const timetable = fs.readFileSync(path.join(__dirname, '..', 'pc-timetable.js'), 'utf8');
const service = fs.readFileSync(path.join(__dirname, '..', 'pc-timetable-service.js'), 'utf8');

function referenceFor(visibleMonday, clickedDate) {
  const context = {
    Date,
    state: { weekStart: new Date(visibleMonday + 'T00:00:00') },
    dialog: { fromTimetable: Boolean(clickedDate), effectiveDate: clickedDate },
    clean: value => String(value || '')
  };
  const dateHelpers = timetable.slice(timetable.indexOf('  function pad('), timetable.indexOf('  function koreanDate('));
  const reference = timetable.match(/  function sessionOrderReferenceDate\(dialog\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(reference, 'shared session-order reference date helper must exist');
  return vm.runInNewContext(dateHelpers + reference + '\ndateKey(sessionOrderReferenceDate(dialog))', context);
}

test('the January 6 card uses the January 4 week and includes a new Thursday registration', () => {
  assert.equal(referenceFor('2027-01-04', '2027-01-06'), '2027-01-09');
  assert.equal(referenceFor('2026-12-28', '2027-01-07'), '2027-01-09');
});

test('earlier cards and the sidebar use their displayed week', () => {
  assert.equal(referenceFor('2026-12-28', '2026-12-30'), '2027-01-02');
  assert.equal(referenceFor('2026-12-28'), '2027-01-02');
});

test('save sends Monday while validating the same Saturday roster as the popup', async () => {
  const code = timetable.slice(timetable.indexOf('  async function setWeeklySessionOrder('), timetable.indexOf('  function cellMemoInfo('));
  const dateHelpers = timetable.slice(timetable.indexOf('  function pad('), timetable.indexOf('  function koreanDate('));
  const events = [];
  const context = {
    Date,
    state: {},
    dialog: { studentId: 'student' },
    clean: value => String(value || ''),
    sessionOrderReferenceDate: () => new Date('2027-01-09T00:00:00'),
    activeWeeklySessions(student, date) {
      events.push(['validate', student, date.getDate()]);
      return [{ id: 'wed' }, { id: 'thu' }];
    },
    service: { async setSessionOrder(...args) { events.push(['save', ...args]); } },
    async refreshStudentsFromServer() { events.push(['refresh']); },
    async loadWeek() { events.push(['reload']); }
  };
  await vm.runInNewContext(dateHelpers + code + "\nsetWeeklySessionOrder(dialog, 'wed', 2)", context);
  assert.deepEqual(events, [
    ['validate', 'student', 9],
    ['save', 'student', 'wed', 2, '2027-01-04'],
    ['refresh'], ['reload']
  ]);
  assert.match(timetable, /const weekReferenceDate = sessionOrderReferenceDate\(dialog\)/);
  assert.match(timetable, /const currentRows = activeWeeklySessions\(dialog.studentId, weekReferenceDate\)/);
});

test('stale or invalid session selection reports a failure instead of silently doing nothing', () => {
  const setter = timetable.slice(timetable.indexOf('  async function setWeeklySessionOrder('), timetable.indexOf('  function cellMemoInfo('));
  assert.match(setter, /weeklySessions\.length !== 2\) throw new Error/);
  assert.match(setter, /if \(!selected\) throw new Error/);
  assert.match(service, /if \(data && data\.ok === false\) throw new Error/);
  assert.match(timetable, /alert\(error && \(error\.message \|\| error\) \|\| '수업 회차 저장에 실패했습니다\.'/);
});
