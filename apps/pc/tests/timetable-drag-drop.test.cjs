const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const ui = fs.readFileSync('pc-timetable.js', 'utf8');
const service = fs.readFileSync('pc-timetable-service.js', 'utf8');

test('all timetable card kinds expose a source id and date for native drag start', () => {
  for (const kind of ['regular', 'wait', 'makeup', 'trial', 'pickup']) {
    assert.match(ui, new RegExp('draggable="true" data-tt-drag-kind="' + kind + '" data-tt-drag-id='));
  }
  assert.match(ui, /root\.addEventListener\('dragstart', onTimetableDragStart\)/);
  assert.match(ui, /root\.addEventListener\('drop', onTimetableDrop\)/);
  assert.match(ui, /root\.addEventListener\('dragend', clearTimetableDrag\)/);
});

test('dropping onto a dated A or B lane uses the existing mutation paths without optimistic DOM movement', () => {
  assert.match(ui, /if \(split && !cell\.classList\.contains\('olliTtClassLane'\)\) return null/);
  assert.match(ui, /date < todayKey\(\)/);
  assert.match(ui, /source\.kind === 'regular'[\s\S]*?service\.changeSchedule\(/);
  assert.match(ui, /allowWait:false/);
  assert.match(ui, /service\.updateWaitlistTarget\(source\.id/);
  assert.match(ui, /service\.updateOneTimeSession\(source\.id/);
  assert.match(ui, /service\.movePickup\(source\.id/);
  assert.match(ui, /const result = await withSaving\(async \(\) =>/);
  assert.match(ui, /source\.academyId !== currentSyncAcademyId\(\)/);
});

test('pickup relocation is an atomic, authenticated RPC and preserves source history', () => {
  const migration = fs.readFileSync('../../supabase/migrations/20261119054400_pc_timetable_drag_pickup.sql', 'utf8');
  assert.match(service, /rpc\('olli_schedule_move_pickup_v1'/);
  assert.match(service, /p_source_date: sourceDate/);
  assert.match(migration, /private\.olli_schedule_can_access\(p_session_token, p_academy_id\)/);
  assert.match(migration, /for update/);
  assert.match(migration, /set effective_to = p_target_date - 1/);
  assert.match(migration, /set status = 'cancelled'/);
  assert.match(migration, /insert into public\.olli_schedule_pickups/);
  assert.match(migration, /v_pickup\.dropoff_time/);
  assert.match(migration, /v_pickup\.pickup_scope/);
  assert.match(migration, /v_pickup\.created_at/);
  assert.match(migration, /v_count >= 6/);
});

test('daily pickups can be moved by date without changing their class time', () => {
  const migration = fs.readFileSync('../../supabase/migrations/20261119054400_pc_timetable_drag_pickup.sql', 'utf8');
  assert.match(ui, /pickupScope\(source\.row\) === 'weekly'/);
  assert.match(migration, /v_pickup\.pickup_scope = 'weekly' or p_source_date = p_target_date/);
});

test('elementary wheel scrolls to the bottom before a later event switches to kinder', () => {
  const vm = require('node:vm');
  const state = {active:true, view:'schedule', pane:'schedule', scheduleDivision:'elementary'};
  let renders = 0;
  const scroll = {scrollTop:0, clientHeight:500, scrollHeight:900};
  const context = {state, renderTimetable:() => { renders++; }};
  const start = ui.indexOf('  function onTimetableWheel(');
  const end = ui.indexOf('  function ensureUi(', start);
  assert.ok(start >= 0 && end > start);
  const wheel = vm.runInNewContext(ui.slice(start,end) + '\n onTimetableWheel;', context);
  function dispatch(deltaY, overrides = {}) {
    let prevented = false;
    wheel({target:{closest:() => scroll}, deltaY, deltaX:0,
      preventDefault:() => { prevented = true; }, stopPropagation:() => {}, ...overrides});
    return prevented;
  }
  assert.equal(dispatch(120), false);
  assert.equal(state.scheduleDivision, 'elementary');
  scroll.scrollTop = 399;
  assert.equal(dispatch(-120), false);
  assert.equal(state.scheduleDivision, 'elementary');
  scroll.scrollTop = 400;
  assert.equal(dispatch(120), true);
  assert.equal(state.scheduleDivision, 'kinder');
  assert.equal(renders, 1);
  scroll.scrollTop = 0;
  assert.equal(dispatch(-120), true);
  assert.equal(state.scheduleDivision, 'elementary');
  scroll.scrollHeight = 500;
  assert.equal(dispatch(120, {ctrlKey:true}), false);
  assert.equal(dispatch(120, {deltaX:150}), false);
  assert.equal(dispatch(120), true);
  assert.equal(state.scheduleDivision, 'kinder');
  state.pane = 'attendance';
  assert.equal(dispatch(-120), false);
  assert.equal(renders, 3);
});

test('elementary grid and split lanes use content-sized tracks rather than clipping', () => {
  const css = fs.readFileSync('pc-timetable.css', 'utf8');
  assert.match(css, /\.olliTtSection\.elementary \.olliTtGrid \{[^}]*height: auto;[^}]*minmax\(min-content, auto\)/);
  assert.match(css, /\.olliTtGrid\.olliTtAdaptiveEdgeRows \{[^}]*minmax\(64px, max-content\)/);
  assert.match(css, /\.olliTtCell\.split \.olliTtClassLanes\.elementary \{[^}]*minmax\(min-content, 1fr\)/);
  assert.match(css, /\.olliTtCell\.split \.olliTtClassLane\.elementary \{[^}]*overflow: visible/);
  assert.doesNotMatch(ui, /elementaryAdaptiveEdgeRowHeight/);
  assert.match(ui, /root\.addEventListener\('wheel', onTimetableWheel, \{ passive: false \}\)/);
});
