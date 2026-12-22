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

function secondSessionFor(rows, item, day) {
  const helpers = timetable.slice(
    timetable.indexOf('  function activeWeeklySessions('),
    timetable.indexOf('  async function setWeeklySessionOrder(')
  );
  assert.ok(helpers.includes('function isSecondWeeklySession'));
  return vm.runInNewContext(helpers + '\nisSecondWeeklySession(item, date)', {
    item, date: day,
    clean: value => String(value ?? '').trim(),
    enrollments: () => rows,
    enrollmentEffectiveOn: (row, date) => row.effective_from <= date &&
      (!row.effective_to || row.effective_to >= date),
    classGroupOf: row => row.class_group || 'A'
  });
}

test('explicit second lesson shows on its first day even before the companion lesson starts', () => {
  const tuesday = { id:'tue', student_id:'new-student', weekday:2, time_slot:5, effective_from:'2027-01-05', session_order:2 };
  const friday = { id:'fri', student_id:'new-student', weekday:5, time_slot:5, effective_from:'2027-01-08', session_order:1 };
  assert.equal(secondSessionFor([tuesday, friday], tuesday, '2027-01-05'), true);
  assert.equal(secondSessionFor([tuesday, friday], friday, '2027-01-08'), false);
});

test('explicit order is authoritative independently of other rows, dates, and legacy fallback', () => {
  const first = { id:'first', student_id:'student', weekday:5, time_slot:5, effective_from:'2026-12-01', session_order:1 };
  const otherFirst = { ...first, id:'other', weekday:2 };
  assert.equal(secondSessionFor([first, otherFirst], first, '2027-01-08'), false);
  assert.equal(secondSessionFor([], { ...first, session_order:'2' }, '2027-01-08'), true);
  assert.equal(secondSessionFor([], { ...first, session_order:'1' }, '2027-01-08'), false);
  assert.equal(secondSessionFor([], null, '2027-01-08'), false);
});

test('previous/next week display follows the server-resolved order, not baseline or weekday', () => {
  const tue = { id:'tue', student_id:'student', weekday:2, time_slot:5, effective_from:'2026-12-01', session_order:1 };
  const fri = { ...tue, id:'fri', weekday:5, session_order:2 };
  assert.equal(secondSessionFor([tue, fri], tue, '2026-12-29'), false);
  assert.equal(secondSessionFor([tue, fri], fri, '2027-01-01'), true);
  const changed = [{ ...tue, session_order:2 }, { ...fri, session_order:1 }];
  assert.equal(secondSessionFor(changed, changed[0], '2027-01-05'), true);
  assert.equal(secondSessionFor(changed, changed[1], '2027-01-08'), false);
});

test('unranked legacy rows preserve the existing two-row fallback and never outrank an explicit second', () => {
  const a = { id:'a', student_id:'legacy', weekday:2, time_slot:5, effective_from:'2026-12-01', session_order:null };
  const b = { ...a, id:'b', weekday:5 };
  assert.equal(secondSessionFor([a,b], a, '2027-01-05'), false);
  assert.equal(secondSessionFor([a,b], b, '2027-01-08'), true);
  assert.equal(secondSessionFor([a], a, '2027-01-05'), false);
  assert.equal(secondSessionFor([{ ...a, session_order:2 },b], b, '2027-01-08'), false);
});

test('card badge uses the same order helper and the asset version changes', () => {
  assert.match(timetable, /const secondSessionMark = isSecondWeeklySession\(item, date\) \? '<strong class="olliTtSecondSessionMark" aria-label="주 2회차">▲<\/strong>'/);
  const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(index, /pc-timetable\.js\?v=[^"]*session-order-card-20261222[^"]*"/);
});
