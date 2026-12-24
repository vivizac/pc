import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/olli-consultation-admin-email/handler.mjs';
import {composeEmail,createResendSender,runWorker} from '../supabase/functions/olli-consultation-admin-email/core.mjs';
const base={id:'11111111-1111-4111-8111-111111111111',claim_token:'22222222-2222-4222-8222-222222222222',recipient:'ipro721@gmail.com',student_name:'테스트학생',start_at:'2027-01-12T14:00:00+09:00'};
const jobs=[
 {...base,action:'created'},
 {...base,id:'33333333-3333-4333-8333-333333333333',action:'rescheduled',previous_start_at:base.start_at,start_at:'2027-01-13T15:00:00+09:00'},
 {...base,id:'44444444-4444-4444-8444-444444444444',action:'cancelled',start_at:'2027-01-13T15:00:00+09:00'}
];
test('mock delivery produces exactly three minimal Korean email drafts using Seoul time',async()=>{
 const sent=[],finished=[];
 const r=await runWorker({enabled:true,claim:async()=>jobs,send:async(job,mail)=>{sent.push(mail);return {result:'accepted',providerId:'mock-'+job.id};},finish:async(j,o)=>{finished.push([j.id,o]);return true;}});
 assert.equal(r.accepted,3);assert.equal(finished.length,3);
 assert.deepEqual(sent,[
  {to:[base.recipient],subject:'[올리] 정기상담 예약',text:'학생 이름: 테스트학생\n상담 일시: 2027년 1월 12일(화) 14:00'},
  {to:[base.recipient],subject:'[올리] 정기상담 일정 변경',text:'학생 이름: 테스트학생\n이전 상담 일시: 2027년 1월 12일(화) 14:00\n새 상담 일시: 2027년 1월 13일(수) 15:00'},
  {to:[base.recipient],subject:'[올리] 정기상담 취소',text:'학생 이름: 테스트학생\n상담 일시: 2027년 1월 13일(수) 15:00'}
 ]);
});
test('disabled worker never queries or sends',async()=>{
 const forbidden=()=>{throw Error('must not call');};
 assert.deepEqual(await runWorker({enabled:false,claim:forbidden,finish:forbidden,send:forbidden}),{disabled:true,claimed:0});
});
test('network failure and unknown acceptance retry with same provider key',async()=>{
 const calls=[],accepted=new Map();let physicalSends=0;
 const send=createResendSender({apiKey:'MOCK_ONLY',from:'Olli <mock@example.invalid>',fetchFn:async(url,opts)=>{
  calls.push({url,opts});const key=opts.headers['Idempotency-Key'];
  if(!accepted.has(key)){accepted.set(key,'mock-accepted');physicalSends++;throw Error('mock timeout after acceptance');}
  return {ok:true,json:async()=>({id:accepted.get(key)})};
 }});
 const first=await runWorker({enabled:true,claim:async()=>[jobs[0]],send,finish:async(_j,o)=>{assert.equal(o.result,'retry');return true;}});
 assert.equal(first.retry,1);
 const second=await runWorker({enabled:true,claim:async()=>[{...jobs[0],claim_token:'55555555-5555-4555-8555-555555555555'}],send,finish:async()=>true});
 assert.equal(second.accepted,1);
 assert.equal(calls[0].opts.headers['Idempotency-Key'],calls[1].opts.headers['Idempotency-Key']);
 assert.equal(calls[0].opts.body,calls[1].opts.body);
 assert.equal(physicalSends,1,'same idempotency key produces one mock transmission');
});
test('provider acceptance but database write fails does not create a new idempotency key',async()=>{
 const sent=[];
 const send=createResendSender({apiKey:'MOCK_ONLY',from:'mock@example.invalid',fetchFn:async(_url,opts)=>{sent.push(opts.headers['Idempotency-Key']);return {ok:true,json:async()=>({id:'same-mock-id'})};}});
 const a=await runWorker({enabled:true,claim:async()=>[jobs[0]],send,finish:async()=>{throw Error('mock DB outage');}});
 assert.equal(a.unconfirmed,1);
 const b=await runWorker({enabled:true,claim:async()=>[jobs[0]],send,finish:async()=>true});assert.equal(b.accepted,1);
 assert.deepEqual(sent,[sent[0],sent[0]]);
});
test('invalid jobs fail closed and no email transport is invoked',async()=>{
 for(const job of [{...jobs[0],recipient:'x@example.invalid,another@example.invalid'},{...jobs[0],action:'intake'},{...jobs[1],previous_start_at:null}]){
  assert.throws(()=>composeEmail(job));
  const r=await runWorker({enabled:true,claim:async()=>[job],send:async()=>{throw Error('must not send');},finish:async(_job,outcome)=>{assert.equal(outcome.result,'rejected');return true;}});
  assert.equal(r.rejected,1);
 }
});
test('provider rate limit is retryable, invalid credentials rejected, only mock fetch',async()=>{
 for(const [status,expected] of [[429,'retry'],[503,'retry'],[401,'rejected'],[422,'rejected']]){
  const send=createResendSender({apiKey:'MOCK_ONLY',from:'mock@example.invalid',fetchFn:async()=>({ok:false,status})});
  assert.equal((await send(jobs[0],composeEmail(jobs[0]))).result,expected);
 }
});

test('Edge endpoint requires dedicated worker secret and explicit live gate before any network',async()=>{
 const secrets={OLLI_BOOKING_EMAIL_WORKER_SECRET:'test-secret-'.repeat(4)};
 const handler=createHandler({env:key=>secrets[key],fetchFn:async()=>{assert.fail('network must not be called');}});
 const req=(method,secret)=>new Request('https://edge.example.invalid/',{method,headers:secret?{'x-olli-mail-worker-secret':secret}:{}});
 assert.equal((await handler(req('GET',secrets.OLLI_BOOKING_EMAIL_WORKER_SECRET))).status,405);
 assert.equal((await handler(req('POST','bad'))).status,403);
 const off=await handler(req('POST',secrets.OLLI_BOOKING_EMAIL_WORKER_SECRET));
 assert.equal(off.status,200);assert.deepEqual(await off.json(),{ok:true,disabled:true,claimed:0});
 secrets.OLLI_BOOKING_EMAIL_ENABLED='true';
 assert.equal((await handler(req('POST',secrets.OLLI_BOOKING_EMAIL_WORKER_SECRET))).status,503);
});
test('Edge endpoint with entirely mocked transport reads only claimed jobs and sends minimal payload',async()=>{
 const settings={OLLI_BOOKING_EMAIL_WORKER_SECRET:'test-secret-'.repeat(4),OLLI_BOOKING_EMAIL_ENABLED:'true',
  SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'MOCK_DB',
  RESEND_API_KEY:'MOCK_MAIL',OLLI_BOOKING_EMAIL_FROM:'Olli <mock@example.invalid>'};
 const requests=[];
 const handler=createHandler({env:key=>settings[key],fetchFn:async(url,opts)=>{
  requests.push({url,body:JSON.parse(opts.body),headers:opts.headers});
  return {ok:true,status:200,json:async()=>url.endsWith('/claim')?jobs:
   url.endsWith('olli_booking_admin_email_claim')?jobs:url.endsWith('/emails')?{id:'mock-provider-id'}:true};
 }});
 const response=await handler(new Request('https://edge.example.invalid/',{method:'POST',headers:{'x-olli-mail-worker-secret':settings.OLLI_BOOKING_EMAIL_WORKER_SECRET},body:JSON.stringify({recipient:'attacker@example.invalid',student_name:'untrusted'})}));
 assert.equal(response.status,200);assert.equal((await response.json()).accepted,3);
 const deliveries=requests.filter(r=>r.url==='https://api.resend.com/emails');
 assert.equal(deliveries.length,3);
 for(let i=0;i<3;i++){
  assert.deepEqual(deliveries[i].body,{from:settings.OLLI_BOOKING_EMAIL_FROM,...composeEmail(jobs[i])});
  assert.equal(deliveries[i].headers['Idempotency-Key'],'olli-regular-consultation/'+jobs[i].id);
  assert.ok(!JSON.stringify(deliveries[i].body).includes('attacker'));
 }
});
