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

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const router = require('../../../packages/common/olli-command-router-common.js');
const { runRecurringAvailabilityRead } = require('../api/_lib/olli-agent/runtime.cjs');
const example = '6개월 조회: 2026-12-09 유치부 목요일 5시 A반';

test('only the explicit six-month command enters the new read path', () => {
  assert.deepEqual(router.parseRecurringAvailabilityQuery(example), {
    intent: 'recurring_availability', startDate: '2026-12-09', division: 'kinder',
    weekday: 4, targetTimeLabel: '5시', classGroup: 'A',
  });
  assert.equal(router.parseRecurringAvailabilityQuery('유치부 목요일 5시 자리 있어?'), null);
  assert.equal(router.parseRecurringAvailabilityQuery(example + ' 등록해줘'), null);
  assert.equal(router.parseRecurringAvailabilityQuery(example + ' B반'), null);
  assert.equal(router.parseRecurringAvailabilityQuery(example.replace('5시', '5시 반')).targetTimeLabel, '5시 30분');
  assert.equal(router.parseAvailableSlotsIntent('유치부 목요일 5시 자리 있어?').scope, 'recurring');
});

test('server parses the source again and rejects a mismatched division without any RPC', async () => {
  const readIntent = router.parseRecurringAvailabilityQuery(example);
  await assert.rejects(runRecurringAvailabilityRead({
    requestContext: context, sourceMessageText: example,
    readIntent: { ...readIntent, division: 'elementary' },
    callRpc: async () => assert.fail('mismatch must not call the database'),
  }), { code: 'OLLI_AGENT_TIMETABLE_READ_INTENT_MISMATCH' });
});

for (const app of ['pc', 'mobile']) {
  test(app + ' Team Chat routes the stored source through the read bridge and replies with a future conflict', async () => {
    const pc = app === 'pc';
    const source = fs.readFileSync(path.join(__dirname, pc ? '../../pc/pc-team-talk.js' : '../olli-talk-beta.js'), 'utf8');
    const turn = pc ? 'resolveAiTurn' : 'resolveOlliTalkAiTurn';
    const bridge = pc ? 'resolveSourceBoundReadAgentTurn' : 'resolveOlliTalkSourceBoundReadAgentTurn';
    const bridgeEnd = pc ? 'resolveBatchAgentTurn' : 'resolveOlliTalkBatchAgentTurn';
    const turnBlock = source.slice(source.indexOf('async function '+turn+'('), source.indexOf('    const pendingStructuredMakeupCancel=',source.indexOf('async function '+turn+'(')));
    const bridgeBlock = source.slice(source.indexOf('async function '+bridge+'('), source.indexOf('async function '+bridgeEnd+'('));
    const { callRpc } = fixture({ fullOn: '2027-05-20' });
    let saved = 0;
    const save = async (actualContext, reply, id) => {
      assert.equal(actualContext, context);
      assert.equal(id, 42);
      assert.match(reply, /2027-05-20/);
      saved++;
      return { id:43 };
    };
    const fn = vm.runInNewContext(bridgeBlock + turnBlock + '\nthrow new Error("Expected read route");\n}\n' + turn, {
      global: { OlliCommandRouter:router }, window: { OlliCommandRouter:router },
      clean: (value) => String(value || '').trim(),
      saveAssistantReply: save, saveOlliTalkOlliReply: save,
      async fetch(url, req) {
        const body = JSON.parse(req.body);
        assert.equal(url, '/api/olli-agent');
        assert.equal(body.mode, 'timetable_read');
        assert.equal(body.sourceMessageId, 42);
        assert.equal(body.message, example);
        const output = await runRecurringAvailabilityRead({
          requestContext:context, sourceMessageText:body.message, readIntent:body.readIntent, callRpc,
        });
        return { ok:true, json:async () => ({ ok:true, output }) };
      },
    });
    const reply = await fn(example, context, 42);
    assert.equal(reply.recordAi, false);
    assert.equal(saved, 1);
  });
}

test('the endpoint checks saved source before read and bypasses AI privacy/model setup for this command', () => {
  const source = fs.readFileSync(path.join(__dirname, '../api/olli-agent.js'), 'utf8');
  const readBlock = source.slice(source.indexOf("if (mode === 'context_read' || mode === 'timetable_read'"));
  assert.match(readBlock, /validatePickupSourceMessage\([\s\S]+?readIntent\?\.intent==='recurring_availability'[\s\S]+?runRecurringAvailabilityRead\([\s\S]+?return res\.status\(200\)[\s\S]+?let prepared;/);
});

test('real HTTP handler validates member and saved message before loading anonymous capacity', async (t) => {
  const { default: handler } = await import('../api/olli-agent.js');
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_SECRET_KEY = 'synthetic-test-key';
  t.after(() => {
    if (oldKey == null) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = oldKey;
  });
  const capacity = fixture({ fullOn:'2027-05-20' });
  const calls = [];
  let sender = 'synthetic-member';
  t.mock.method(globalThis,'fetch',async (url, req) => {
    const rpc = url.split('/').at(-1);
    const args = JSON.parse(req.body);
    assert.equal(args.p_academy_id, context.academyId);
    assert.equal(args.p_session_token, context.sessionToken);
    calls.push(rpc);
    let result;
    if (rpc === 'olli_team_talk_settings_get') result = { ok:true, ai_enabled:true };
    else if (rpc === 'olli_team_chat_members') result = { ok:true, current_member_id:'synthetic-member' };
    else if (rpc === 'olli_team_chat_list') {
      assert.equal(args.p_before_message_id, 43);
      result = { ok:true, current_member_id:'synthetic-member', messages:[
        { id:42, sender_member_id:sender, message_type:'text', body:example },
      ] };
    } else if (rpc === 'olli_schedule_availability_slots') result = await capacity.callRpc(rpc,args);
    else assert.fail('unexpected model, student, or write request: '+rpc);
    return { ok:true, text:async () => JSON.stringify(result) };
  });
  const req = {
    method:'POST',
    body:{
      mode:'timetable_read', ...context, message:example, sourceMessageId:42,
      readIntent:router.parseRecurringAvailabilityQuery(example),
    },
  };
  async function run() {
    const res = {
      once() {}, setHeader() {},
      status(code) { this.code=code; return this; },
      json(payload) { this.payload=payload; return this; },
    };
    await handler(req,res);
    return res;
  }
  const ok = await run();
  assert.equal(ok.code, 200);
  assert.match(ok.payload.output, /2027-05-20/);
  assert.doesNotMatch(JSON.stringify(ok.payload), /fixture-student|synthetic-member|test-token|test-academy/);
  assert.equal(calls[2], 'olli_team_chat_list');
  const completed = capacity.calls.length;
  sender = 'other-member';
  const denied = await run();
  assert.equal(denied.code, 403);
  assert.equal(denied.payload.code, 'OLLI_AGENT_PICKUP_SOURCE_MESSAGE_OWNER_MISMATCH');
  assert.equal(capacity.calls.length, completed);
});
