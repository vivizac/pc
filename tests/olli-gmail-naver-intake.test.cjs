'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {startFixture,USER,B}=require('./fixtures/olli-automation-review-fixture.cjs');
const {parseNaverBookingMetadata,runGmailNaverIntakePage}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-naver-booking-intake.cjs');

const label='Label_700';
const sender='booking@example.test';
const config={academyId:USER.academyId,labelId:label,sender,sourceKey:'sample_mailbox_a'};
const token='fake-gmail-access-token';
const received='2026-12-09T09:00:00.000Z';
const context={...USER,memberRole:'owner'};

function metadata(id,subject,from=sender,labelIds=[label]){
  return {id,internalDate:String(Date.parse(received)),labelIds,payload:{
    body:{data:'never read'},headers:[{name:'From',value:from},{name:'Subject',value:subject}],
  }};
}
function response(payload,status=200){return {ok:status>=200&&status<300,status,json:async()=>payload};}

test('mail types are narrow, do not retain names or IDs, and never assert actual booking',()=>{
  for(const [subject,kind] of [
    ['예약 신청: 가상 이름 1234','request'], ['예약 확정되었습니다','confirmation'],
    ['예약 일정 변경: 가상 신청자 12/22','change'], ['예약 취소: 연락처 010-0000-0000','cancellation'],
  ]){
    const result=parseNaverBookingMetadata(metadata('hidden_mail_id','[네이버 예약] '+subject),config);
    assert.equal(result.noticeKind,kind);
    assert.equal(result.noticeReceivedAt,received);
    assert.equal(result.detailsVerified,false);
    assert.equal(result.booked,false);
    assert.equal(result.sent,false);
    assert.doesNotMatch(JSON.stringify(result),/가상|1234|12\/22|010-|hidden_mail_id|example|never read/);
  }
  for(const input of [
    metadata('one','[네이버 예약] 중요 공지'),
    metadata('two','Re: [네이버 예약] 예약 신청'),
    metadata('three','[네이버 예약] 예약 변경 또는 예약 취소'),
    metadata('ambiguous','[네이버 예약] 예약 변경 안내: 가상 신청자가 예약을 취소했습니다.'),
    metadata('four','[네이버 예약] 예약 취소',sender+'.other.test'),
    metadata('five','[네이버 예약] 예약 신청',sender,['not_the_label']),
    {...metadata('six','[네이버 예약] 예약 취소'),internalDate:'9999999999999'},
  ]) assert.equal(parseNaverBookingMetadata(input,config),null);
});

test('reads only one selected label and minimal metadata; Gmail replay preserves staff review',async t=>{
  const fixture=await startFixture();
  t.after(()=>fixture.close());
  const data={
    m1:metadata('m1','[네이버 예약] 예약 신청: 가상 신청자 A'),
    m2:metadata('m2','[네이버 예약] 예약 변경: 가상 신청자 A'),
    m3:metadata('m3','[네이버 예약] 예약 취소: 가상 신청자 A'),
    m4:metadata('m4','[네이버 예약] 일반 안내'),
  };
  const fetchFn=async(url,req)=>{
    assert.equal(url.origin,'https://gmail.googleapis.com');
    assert.equal(req.method,'GET');
    assert.equal(req.redirect,'error');
    assert.equal(req.headers.Authorization,'Bearer '+token);
    assert.ok(!url.searchParams.has('q'));
    assert.equal(req.body,undefined);
    const id=url.pathname.split('/').at(-1);
    if(id==='messages'){
      assert.deepEqual(url.searchParams.getAll('labelIds'),[label]);
      assert.equal(url.searchParams.get('maxResults'),'25');
      assert.equal(url.searchParams.get('pageToken'),'cursor_in');
      return response({messages:['m1','m2','m3','m1','m4','gone'].map(id=>({id})),nextPageToken:'cursor_out'});
    }
    assert.equal(url.searchParams.get('format'),'metadata');
    assert.deepEqual(url.searchParams.getAll('metadataHeaders'),['From','Subject']);
    assert.equal(url.searchParams.get('fields'),'id,labelIds,internalDate,payload(headers)');
    return data[id]?response(data[id]):response({},404);
  };
  const input={requestContext:context,config,accessToken:token,fetchFn,pageToken:'cursor_in'};
  const expected={status:'complete',savedOrSeen:3,ignored:2,nextPageToken:'cursor_out'};
  assert.deepEqual(await runGmailNaverIntakePage(input),expected);
  const list=await fixture.request({operation:'list'});
  assert.equal(list.body.items.length,3);
  assert.deepEqual(list.body.items.map(i=>i.draft.noticeKind).sort(),['cancellation','change','request']);
  const first=list.body.items.find(i=>i.draft.noticeKind==='request');
  assert.equal((await fixture.request({operation:'review',eventKey:first.event_key,revision:1,decision:'reviewed'})).status,200);
  assert.deepEqual(await runGmailNaverIntakePage(input),expected);
  const latest=(await fixture.request({operation:'list'})).body.items;
  assert.equal(latest.length,3);
  assert.equal(latest.find(i=>i.draft.noticeKind==='request').review_state,'reviewed');
  assert.doesNotMatch(JSON.stringify(latest),/가상 신청자|fake-gmail-access-token|m1"/);
  assert.equal(fixture.reads.has('olli_schedule_availability_slots'),false);
});

test('wrong academy, paused polling, and provider failures do not advance a cursor',async()=>{
  const activate={requestContext:context,config,accessToken:token};
  for(const [extra,status] of [
    [{config:{...config,academyId:B},fetchFn:()=>assert.fail('wrong academy')},'blocked'],
    [{isPaused:()=>true,fetchFn:()=>assert.fail('paused')},'paused'],
    [{fetchFn:()=>response({},429)},'source_unavailable'],
    [{fetchFn:(url)=>url.pathname.endsWith('/messages')?
      response({messages:[{id:'m1'}],nextPageToken:'do_not_advance'}):response({},500)},'source_unavailable'],
  ]){
    const outcome=await runGmailNaverIntakePage({...activate,...extra});
    assert.equal(outcome.status,status);
    assert.equal(outcome.nextPageToken,null);
  }
});
