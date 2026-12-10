const { test } = require('node:test');
const assert = require('node:assert/strict');
const router = require('../packages/common/olli-command-router-common.js');
const today = '2026-12-10';

test('kindergarten enrollment parses the date, weekly class and optional fields', () => {
  const text = '김올리 별빛유치원 6살 2027년 1월 7일 목요일 오후 5시 (B반) 전화번호 010-0000-0000 신규등록해줘';
  const result = router.parseNewEnrollment(text, today);
  assert.equal(result.student.name, '김올리');
  assert.equal(result.student.division, 'kinder');
  assert.equal(result.student.kindergarten, '별빛유치원');
  assert.equal(result.student.age, 6);
  assert.equal(result.student.enrolled_at, '2027-01-07');
  assert.deepEqual(result.pairs, [{ weekday:4, hour:17, minute:0, period:'오후', group:'B' }]);
  assert.equal(result.phone, '01000000000');
  const masked = router.maskNewEnrollmentPhone(text);
  assert.doesNotMatch(masked, /010/);
  assert.equal(router.parseNewEnrollment(masked, today).student.phone_redacted, true);
});

test('elementary enrollment supports a grade or age and optional school/phone', () => {
  const result = router.parseNewEnrollment('이름: 이나무 2학년 1월 9일 토요일 오전 10시 신규등록해 주세요', today);
  assert.equal(result.student.division, 'elementary');
  assert.equal(result.student.grade, 2);
  assert.equal(result.student.enrolled_at, '2027-01-09');
  assert.equal(result.student.school, '');
  assert.equal(result.phone, '');
  assert.deepEqual(result.pairs, [{ weekday:6, hour:10, minute:0, period:'오전', group:'' }]);
  const byAge = router.parseNewEnrollment('이나무 초등부 9세 2027-01-08 금요일 16:30 신규 등록 부탁해요', today);
  assert.equal(byAge.student.age, 9);
  assert.equal(byAge.pairs[0].minute, 30);
});

test('new enrollment questions and other Team Chat commands never execute as enrollment', () => {
  for (const text of [
    '1월 7일 유치부 5시 신규 등록 가능해?',
    '유치부 목요일 5시 신규 등록할 자리 있어?',
    '김올리 6세 목요일 5시 신규등록 날짜 확인해줘',
    '신규등록 말고 상담 등록해줘',
    '김올리 6살 목요일 5시 체험수업 등록해줘',
    '김올리 보강 1월 7일 5시에 등록해줘',
    '김올리 수업 이동해줘'
  ]) assert.equal(router.parseNewEnrollment(text, today), null, text);
});

test('missing fields and dates invalid for the calendar return a prompt', () => {
  assert.match(router.parseNewEnrollment('김올리 6살 신규등록해줘', today).message, /날짜.*요일과 시간/);
  assert.match(router.parseNewEnrollment('김올리 6살 2027-02-30 목요일 5시 신규등록해줘', today).message, /날짜/);
  assert.match(router.parseNewEnrollment('김올리 6살 2026-12-09 목요일 5시 신규등록해줘', today).message, /오늘 이후/);
});

test('registration RPC receives the original message and academy context, and the reply omits phone details', async () => {
  const parsed = router.parseNewEnrollment('김올리 6살 1월 7일 목요일 오후 5시 A반 01000000000 신규등록해줘', today);
  const context = { sessionToken:'test-token', academyId:'test-academy' };
  const answer = await router.runNewEnrollment(parsed, context, 42, async (name, payload) => {
    assert.equal(name, 'olli_team_chat_register_student');
    assert.equal(payload.p_source_message_id, 42);
    assert.equal(payload.p_academy_id, 'test-academy');
    assert.equal(payload.p_phone, '01000000000');
    return { ok:true, first_class_date:'2027-01-07' };
  });
  assert.match(answer, /정규수업 등록을 완료.*2027-01-07/);
  assert.doesNotMatch(answer, /010/);
  assert.equal(await router.runNewEnrollment(parsed, context, 42, async () => ({ ok:false, message:'정원 마감' })), '정원 마감');
});

test('explicit enrollment date weekday must agree, but a separate recurring schedule can differ', () => {
  assert.match(router.parseNewEnrollment('김올리 6세 12월 17일 수요일 5시 A반 신규등록해줘', today).message, /목요일.*서로 맞지/);
  assert.match(router.parseNewEnrollment('김올리 6세 2027-01-07 수요일 5시 A반 신규등록해줘', today).message, /목요일.*서로 맞지/);
  assert.equal(router.parseNewEnrollment('김올리 6세 12월 17일 목요일 5시 A반 금요일 4시 A반 신규등록해줘', today).pairs.length, 2);
  assert.equal(router.parseNewEnrollment('김올리 6세 12월 17일 등록일, 수업은 금요일 5시 A반 신규등록해줘', today).pairs[0].weekday, 5);
});

test('missing enrollment fields use natural Korean particles', () => {
  assert.equal(router.parseNewEnrollment('김올리 유치부 12월 17일 목요일 5시 A반 신규등록해줘', today).message, '유치부 나이를 알려 주세요.');
  assert.equal(router.parseNewEnrollment('김올리 6세 12월 17일 신규등록해줘', today).message, '수업 요일과 시간을 알려 주세요.');
});

test('class roster accepts the roster keyword without the class keyword', () => {
  assert.equal(router.parseRosterQueryIntent('다음 주 목요일 5시 명단 알려줘').rosterKind, 'class_roster');
  assert.equal(router.parseRosterQueryIntent('오늘 4시 A반 명단').rosterKind, 'class_roster');
  assert.equal(router.parseRosterQueryIntent('다음 주 보강 명단').rosterKind, 'makeup');
  assert.equal(router.parseRosterQueryIntent('오늘 결석 명단').rosterKind, 'absence');
  assert.equal(router.parseRosterQueryIntent('대기 명단').rosterKind, 'waitlist');
  assert.equal(router.parseRosterQueryIntent('픽업 명단'), null);
});

test('recurring availability labels baseline and future minimum separately', () => {
  global.window = {};
  require('../packages/common/olli-command-schedule-common.js');
  const schedule = global.window.OlliCommandSchedule;
  const slot = {division:'kinder',weekday:3,timeSlot:5,classGroup:'A',grouped:true,regularCount:2,remaining:3,safeRegularRemaining:2,capacity:5};
  const result = schedule.describeRecurringAvailability({purpose:'new_enrollment',division:'kinder',startDate:'2026-12-10',endDate:'2027-12-09',allSlots:[slot],displaySlots:[slot],regularChanges:[{...slot,date:'2027-01-13',regularCount:3,remaining:2}]});
  assert.match(result, /확인 기간 중 최소 정규 잔여 자리 2자리/);
  assert.match(result, /조회 시작일 기준 3자리/);
  assert.match(result, /365일.*2027-12-09/);
});


function enrollmentConfirmationFixture() {
  const controller=router.createNewEnrollmentConfirmation();
  const context={academyId:'test-academy',memberId:'test-member',sessionToken:'test-token'};
  let active={...context};
  const calls=[], replies=[], results=[];
  let rpcImpl=async()=>({ok:true,first_class_date:'2027-01-07'});
  const document={createElement(){
    return {isConnected:true,children:[],events:{},append(...children){this.children.push(...children);},
      addEventListener(type,handler){this.events[type]=handler;},click(){return this.events.click();}};
  }};
  const saveReply=async(ctx,body,id)=>{
    replies.push({ctx,body,id});
    return {id:99+replies.length,message_type:'ai',body,reply_to_message_id:id};
  };
  const options={document,getContext:()=>active,saveReply,classPrefix:'test',rpc:async(name,payload)=>{
    calls.push({name,payload});return rpcImpl(name,payload);
  },onResult:async result=>results.push(result)};
  const parsed=router.parseNewEnrollment('김올리 6세 1월 7일 목요일 오후 5시 A반 01000000000 신규등록해줘',today);
  return {controller,context,calls,replies,results,options,parsed,saveReply,
    switchContext:next=>{active=next;},setRpc:fn=>{rpcImpl=fn;}};
}

test('local confirmation shows safe summary and writes once only after explicit confirmation',async()=>{
  const f=enrollmentConfirmationFixture();
  const turn=await f.controller.prepare(f.parsed,f.context,42,f.saveReply);
  assert.equal(f.calls.length,0);
  assert.match(turn.replyText,/김올리.*\n/);
  assert.match(turn.replyText,/2027-01-07/);
  assert.match(turn.replyText,/목요일 오후 5시 A반/);
  assert.match(turn.replyText,/이 내용으로 신규등록을 진행할까요/);
  assert.doesNotMatch(JSON.stringify(f.replies),/01000000000/);
  const card=f.controller.render(turn.assistantMessage,f.options);
  const [cancel,confirm]=card.children;
  assert.equal(cancel.textContent,'취소');
  assert.equal(confirm.textContent,'등록 확인');
  await Promise.all([confirm.click(),confirm.click()]);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].payload.p_source_message_id,42);
  assert.equal(f.calls[0].payload.p_phone,'01000000000');
  assert.equal(f.results[0].ok,true);
  assert.equal(confirm.disabled,true);
  assert.match(f.replies[1].body,/등록을 완료/);
});

test('cancel and changed context never call the registration RPC',async()=>{
  const f=enrollmentConfirmationFixture();
  const turn=await f.controller.prepare(f.parsed,f.context,42,f.saveReply);
  const card=f.controller.render(turn.assistantMessage,f.options);
  await card.children[0].click();
  await card.children[1].click();
  assert.equal(f.calls.length,0);
  assert.match(card.children[2].textContent,/취소/);
  const turn2=await f.controller.prepare(f.parsed,f.context,43,f.saveReply);
  const card2=f.controller.render(turn2.assistantMessage,f.options);
  f.switchContext({...f.context,academyId:'other-academy'});
  await card2.children[1].click();
  assert.equal(f.calls.length,0);
  assert.equal(f.controller.render(turn2.assistantMessage,f.options),null);
  assert.equal(router.createNewEnrollmentConfirmation().render(turn.assistantMessage,f.options),null);
});

test('uncertain transport result retries original source id; rejected server result is final',async()=>{
  const f=enrollmentConfirmationFixture();
  const turn=await f.controller.prepare(f.parsed,f.context,42,f.saveReply);
  const card=f.controller.render(turn.assistantMessage,f.options);
  f.setRpc(async()=>{throw Error('network');});
  await card.children[1].click();
  assert.equal(card.children[1].disabled,false);
  assert.match(card.children[2].textContent,/완료 여부를 확인하지 못/);
  f.setRpc(async()=>({ok:false,message:'정원 마감'}));
  await card.children[1].click();
  assert.deepEqual(f.calls.map(c=>c.payload.p_source_message_id),[42,42]);
  assert.equal(card.children[1].disabled,true);
  assert.equal(f.results[0].ok,false);
  assert.match(card.children[2].textContent,/정원 마감/);
});

test('invalid enrollment gets no confirmation card and no write',async()=>{
  const f=enrollmentConfirmationFixture();
  const turn=await f.controller.prepare({message:'날짜 오류'},f.context,42,f.saveReply);
  assert.equal(f.controller.render(turn.assistantMessage,f.options),null);
  assert.equal(f.calls.length,0);
});
