'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.join(__dirname,'..');
const src=fs.readFileSync(path.join(root,'packages/common/olli-consultation-messages.js'),'utf8');
const a=src.indexOf('  async function manualNoticeAcademyBookingUrl(ctx, studentId = null, compact = true) {');
const b=src.indexOf('  function manualConsultationCopyIconSvg() {',a);
assert.ok(a>=0&&b>a,'manual copy functions must remain together');
const segment=src.slice(a,b);
const identityStart=src.indexOf('  function manualNoticeStudent(card, requireExactId = false) {');
const identityEnd=src.indexOf('  async function manualNoticeConfig()',identityStart);
assert.ok(identityStart>=0&&identityEnd>identityStart);
const identitySegment=src.slice(identityStart,identityEnd);
const academy='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const slug='0123456789abcdef0123456789abcdef0123';
const bookingUrl='https://booking.example.org/consultation-booking.html?academy='+slug;
const studentId='11111111-1111-4111-8111-111111111111';
const dedicatedUrl='https://booking.example.org/a7K9m2Q4x8P';
const old='https://booking.naver.com/booking/13/bizes/987';
function prepare(body,options={}){
 let copied=null,requests=[],account=academy;
 const context=()=>({academyId:account,sessionToken:'owner-session'});
 const button={dataset:{consultationCopyIcon:options.mobile?'true':'false'},textContent:'',isConnected:false};
 const secondId='22222222-2222-4222-8222-222222222222';
 const students=options.students||[{id:options.studentId??studentId,name:'김하늘',type:'kinder'},{id:secondId,name:'김하늘',type:'kinder'}];
 const card={dataset:{pcConsultationMonth:options.month||'',pcStudentRef:options.ref??('id:'+(options.studentId??studentId)),...(options.cardId?{studentId:options.cardId}:{})},querySelector:()=>({textContent:'김하늘'})};
 const fakeWindow={getAllStudents:()=>students,OlliPcStudentManagement:{resolveStudent:options.resolveStudent||((ref)=>students.find(s=>ref==='id:'+s.id||ref==='name:'+s.name)||null)},fetch:async(url,init)=>{
   requests.push({url,payload:JSON.parse(init.body)});
   if(typeof options.beforeReturn==='function')options.beforeReturn(()=>{account='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';});
   return {ok:options.httpOk!==false,json:async()=>({ok:options.apiOk!==false,url:options.link||(options.mobile?bookingUrl:dedicatedUrl)})};
 }};
 const sandbox={
   global:fakeWindow, context, sameContext:ctx=>ctx.academyId===account&&ctx.sessionToken==='owner-session',
   manualNoticeStage:()=>'after_1',
   manualNoticeConfig:async()=>({academy_name:'비비작',booking_url:old}),
   loadManualNotices:async()=>({'kinder:after_1':body}),
   manualNoticeDefaults:()=>'', manualGivenName:n=>n,
   manualNameValue:(n)=>n,
   navigator:{clipboard:{writeText:async value=>{copied=value;}}},
   setTimeout:()=>{}, URL, document:{}, console
 };
 async function copy(){
   await vm.runInNewContext('(async function(card,button){\n'+identitySegment+'\n'+segment+'\nreturn copyManualConsultationNotice(card,button)\n})',
     sandbox)(card,button);
   return {copied,requests,button};
 }
 return {copy,read:()=>copied,requests};
}
test('manual notice appends student-specific booking URL, not old Naver link',async()=>{
 const x=prepare('안녕하세요 #{학생명} 학부모님.\n상담예약은 #{예약링크}\n'+old);
 const r=await x.copy();
 assert.ok(r.copied.includes('김하늘'));
 assert.ok(r.copied.includes('\n\n상담 예약 링크\n'+dedicatedUrl));
 assert.ok(!r.copied.includes(old));
 assert.ok(!r.copied.includes('#{예약링크}'));
 assert.equal(r.copied.split(dedicatedUrl).length-1,1);
 assert.equal(r.requests.length,1);
 assert.equal(r.requests[0].url,'/api/olli-booking-public');
 assert.deepEqual(Object.keys(r.requests[0].payload).sort(),
   ['action','academy_id','session_token','student_id'].sort());
 assert.equal(r.requests[0].payload.action,'student-compact-link');
 assert.equal(r.requests[0].payload.academy_id,academy);
 assert.equal(r.requests[0].payload.student_id,studentId);
 assert.equal(r.button.textContent,'복사 완료');
});
test('saved manual copy body without link gets the same academy URL at the end',async()=>{
 const text='안녕하세요 어머님. 이번 달 정기상담을 신청해 주세요.';
 const r=await prepare(text).copy();
 assert.equal(r.copied,text+'\n\n상담 예약 링크\n'+dedicatedUrl);
});
test('previously embedded academy URL is never duplicated',async()=>{
 const r=await prepare('신청: '+bookingUrl).copy();
 assert.equal(r.copied.split(dedicatedUrl).length-1,1);
});
test('public-link failure prevents clipboard copy; no fallback to old Naver URL',async()=>{
 const r=prepare('안내문',{httpOk:false});
 await assert.rejects(r.copy(),/학생 전용 예약 링크/);
 assert.equal(r.read(),null);
});
test('changing logged-in academy before link arrives prevents clipboard copy',async()=>{
 const r=prepare('안내문',{beforeReturn:change=>change()});
 await assert.rejects(r.copy(),/로그인 학원이 변경/);
 assert.equal(r.read(),null);
});
test('bad URL from backend is rejected before copying',async()=>{
 for(const bad of ['https://booking.naver.com/another',
  'http://booking.example.org/consultation-booking.html?academy='+slug,
  'https://booking.example.org/consultation-booking.html?academy=student-identifier']){
  const r=prepare('안내문',{link:bad});
  await assert.rejects(r.copy(),/학원 예약 링크 형식/);
  assert.equal(r.read(),null);
 }
});
test('mobile manual copy retains academy-only link and existing request',async()=>{
 const r=await prepare('안내문',{mobile:true}).copy();
 assert.equal(r.requests[0].payload.action,'public-link');
 assert.equal('student_id' in r.requests[0].payload,false);
 assert.ok(r.copied.endsWith(bookingUrl));
 assert.ok(!r.copied.includes('#token='));
 assert.ok(!r.copied.includes('/c#'));
});
test('PC must have a valid student ID and must never accept a generic link',async()=>{
 const bad=prepare('안내문',{studentId:'bad'});
 await assert.rejects(bad.copy(),/학생 식별 정보/);
 const shared=prepare('안내문',{link:bookingUrl});
 await assert.rejects(shared.copy(),/학원 예약 링크 형식/);
});
test('previous dedicated URL is replaced rather than copied twice',async()=>{
 const prior=bookingUrl+'#token='+'B'.repeat(43);
 const shortPrior='https://booking.example.org/c#'+'B'.repeat(21)+'Q';
 const compactPrior='https://booking.example.org/Q7K9m2Q4x8P';
 const r=await prepare('신청: '+prior+' '+shortPrior+' '+compactPrior).copy();
 assert.ok(!r.copied.includes(compactPrior));
 assert.ok(!r.copied.includes(prior));
 assert.ok(!r.copied.includes(shortPrior));
 assert.ok(r.copied.endsWith(dedicatedUrl));
});
test('Solapi approved template body is separate; no direct URL in new default',()=>{
 assert.match(src,/const DEFAULT_BODY = '[^;]+상담 예약하기 버튼을 눌러/);
 const defaultLine=src.split('\n').find(s=>s.includes('const DEFAULT_BODY ='));
 assert.ok(!defaultLine.includes('#{예약링크}'));
 assert.ok(!defaultLine.includes('네이버'));
 // Existing stored Kakao approved template is NOT re-written by manual copy.
 assert.match(src,/async function saveManualNotice/);
 assert.match(src,/p_action:'save',p_key:key,p_body:body/);
 assert.match(src,/data-variant-body/);
});
test('mobile and PC load the same one-source copy functionality',()=>{
 for(const app of ['pc','mobile']){
  const html=fs.readFileSync(path.join(root,'apps',app,'index.html'),'utf8');
  assert.match(html,/olli-consultation-messages\.js/);
  assert.ok(require('../packages/common/'+app+'-runtime-manifest.json').files.includes('olli-consultation-messages.js'));
 }
});

test('same names on two PC cards always issue links using their respective card IDs',async()=>{
 const other='22222222-2222-4222-8222-222222222222';
 const first=await prepare('안내문',{ref:'id:'+studentId}).copy();
 const second=await prepare('안내문',{ref:'id:'+other}).copy();
 assert.equal(first.requests[0].payload.student_id,studentId);
 assert.equal(second.requests[0].payload.student_id,other);
});
test('PC rejects name-only, stale, inconsistent and mismatched resolver identity without issuing a link',async()=>{
 const other='22222222-2222-4222-8222-222222222222';
 for(const options of [
  {ref:'name:김하늘'},
  {ref:''},
  {ref:'id:33333333-3333-4333-8333-333333333333'},
  {ref:'id:'+studentId,cardId:other},
  {ref:'id:'+studentId,resolveStudent:()=>({id:other,name:'김하늘',type:'kinder'})}
 ]){
  const t=prepare('안내문',options);
  await assert.rejects(t.copy(),/학생 식별 정보/);
  assert.equal(t.requests.length,0);
  assert.equal(t.read(),null);
 }
});

test('PC refuses to copy a notice containing a competing academy booking link',async()=>{
 const foreign='https://other.example.org/consultation-booking.html?academy='+'b'.repeat(36)+'#token='+'C'.repeat(43);
 const t=prepare('신청: '+foreign);
 await assert.rejects(t.copy(),/다른 상담 예약 링크/);
 assert.equal(t.read(),null);
});

test('PC short link contains no academy data or long token and rejects a competing short URL',async()=>{
 const a=await prepare('안내문').copy();
 const u=new URL(a.copied.split('\n').at(-1));
 assert.match(u.pathname,/^\/[A-Za-z0-9]{11}$/);assert.equal(u.search,'');assert.equal(u.hash,'');
 const bad=prepare('신청: https://other.example.org/c#'+'B'.repeat(21)+'Q');
 await assert.rejects(bad.copy(),/다른 상담 예약 링크/);
});

test('November 2026 and later historical cards get compact links; October stays compatible',async()=>{
 for(const month of ['2026-11','2026-12','2027-01']){
  const r=await prepare('안내문',{month}).copy();assert.equal(r.requests[0].payload.action,'student-compact-link');assert.ok(r.copied.endsWith(dedicatedUrl));
 }
 const oldLink='https://booking.example.org/c#'+'A'.repeat(22);
 const r=await prepare('안내문',{month:'2026-10',link:oldLink}).copy();
 assert.equal(r.requests[0].payload.action,'student-short-link');assert.ok(r.copied.endsWith(oldLink));
});
