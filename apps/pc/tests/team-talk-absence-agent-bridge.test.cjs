const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const talk=fs.readFileSync(path.join(__dirname,'../pc-team-talk.js'),'utf8');

test('PC absence candidate uses shared absence parser and requires a named student',()=>{
  const start=talk.indexOf('function parseAbsenceAgentCandidate');
  const end=talk.indexOf('function isClassOnceAgentCandidate',start);
  const block=talk.slice(start,end);
  assert.match(block,/parseAbsenceMutationIntent\(commandText\)/);
  assert.match(block,/=== 'mark_absent'/);
  assert.match(block,/parsed\?\.studentName/);
  assert.doesNotMatch(block,/prepareAction|parseMakeupMutationIntent/);
});

test('PC absence legacy reason compatibility stays outside the shared Agent switch', () => {
  const dispatch=talk.slice(talk.indexOf('async function resolveSharedAgentRouteTurn'),talk.indexOf('async function resolveAiTurn'));
  const ai=talk.slice(talk.indexOf('async function resolveAiTurn'),talk.indexOf('function updateComposerState'));
  assert.doesNotMatch(dispatch,/case 'absence'/);
  assert.match(ai,/__absenceAgent/);
  assert.match(ai,/resolveAbsenceAgentTurn/);
  const classify=ai.indexOf('const routeClassifier=');
  const legacy=ai.indexOf("if (router && typeof router.prepareAction === 'function')");
  assert.ok(classify>=0 && legacy>classify);
});
test('PC two-turn absence keeps existing reason prompt then uses Agent for the second message',()=>{
  const start=talk.indexOf('async function resolveAiTurn');
  const end=talk.indexOf('function updateComposerState',start);
  const block=talk.slice(start,end);
  assert.match(block,/pendingPayload\.__absenceAgent/);
  assert.match(block,/const pendingAbsence = state\.pendingActionReason\.__absenceAgent/);
  assert.match(block,/return resolveAbsenceAgentTurn\(\{/);
  assert.match(block,/reasonText:clean\(commandText\)/);
  assert.match(block,/reasonMessageId:Number\(replyToMessageId \|\| 0\)/);
});

test('PC absence resolver binds both messages and never stores a second action client-side',()=>{
  const start=talk.indexOf('async function resolveAbsenceAgentTurn');
  const end=talk.indexOf('async function resolveClassOnceAgentTurn',start);
  const block=talk.slice(start,end);
  assert.match(block,/mode:'absence_prepare'/);
  assert.match(block,/sourceMessageId:sourceId/);
  assert.match(block,/reasonMessageId:reasonId/);
  assert.match(block,/reasonMessageText:clean\(reasonMessageText\)/);
  assert.match(block,/reason:clean\(reasonText\)/);
  assert.match(block,/action_type\) !== 'mark_absent'/);
  assert.match(block,/assistantMessage:data\.message/);
  assert.doesNotMatch(block,/saveAssistantAction|olli_team_chat_send_action/);
});

test('PC Bot path remains independent from absence Agent routing',()=>{
  const start=talk.indexOf('async function resolveBotTurn');
  const end=talk.indexOf('function buildAiConversationMessages',start);
  const block=talk.slice(start,end);
  assert.doesNotMatch(block,/resolveAbsenceAgentTurn|parseAbsenceAgentCandidate|absence_prepare/);
});

test('absence separates class context from student names and resolves a mistyped next week',()=>{
  const router=require('../../../packages/common/olli-command-router-common.js');
  const base=new Date(2026,11,7,12);
  const commands=[
    ['김하늘 다음 주 수요일 수업 결석 등록해줘',0,''],
    ['김하늘 다은주 수요일 수업 결석 등록해줘',0,''],
    ['김하늘 다음 주 수요일에 수업을 결석 처리해줘',0,''],
    ['김하늘 다음 주 수요일 오후 5시 A반 정규수업 결석 등록해줘',5,'A'],
  ];
  for(const [text,timeSlot,classGroup] of commands){
    const parsed=router.parseWriteIntent(text);
    assert.equal(parsed.intent,'mark_absent');
    assert.equal(parsed.studentName,'김하늘');
    assert.equal(parsed.dateSpec.mode,'next_weekday');
    assert.equal(parsed.dateLabel,'다음 주 수요일');
    assert.equal(parsed.timeSlot,timeSlot);
    assert.equal(parsed.classGroup,classGroup);
    assert.equal(parsed.originalText,text);
    assert.deepEqual(router.resolveDateExpression(parsed.dateSpec,base),new Date(2026,11,16,12));
  }

  assert.equal(router.parseAbsenceMutationIntent('이수업 오늘 결석 등록해줘').studentName,'이수업');
  assert.equal(router.parseAbsenceMutationIntent('오늘 수업 결석 등록해줘').studentName,'');
  assert.equal(router.parseAbsenceMutationIntent('김하늘 수요일 결석 등록해줘').dateSpec.mode,'upcoming_weekday');
  assert.equal(router.normalizeAbsenceCommandText('학생A 다은 주 수요일 수업 결석'),'학생A 다음 주 수요일 수업 결석');
  assert.equal(router.normalizeAbsenceCommandText('다은주 학생 오늘 결석'),'다은주 학생 오늘 결석');
});
