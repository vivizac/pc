'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const backend=require('../packages/common/api/_lib/olli-booking-public-handler.cjs');
const source=fs.readFileSync(path.resolve(__dirname,'../packages/common/olli-booking-guardian.js'),'utf8');
const slug='0123456789abcdef0123456789abcdef0123';
const academy='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const student='11111111-1111-4111-8111-111111111111';
const token='A'.repeat(43),hash=crypto.createHash('sha256').update(token).digest('hex');
const env={SUPABASE_SECRET_KEY:'server-only',SUPABASE_URL:'https://db.example.test',
 OLLI_BOOKING_PUBLIC_ORIGIN:'https://booking.example.test',OLLI_BOOKING_AUTH_SECRET:'secret-for-unit-test-only-1234567890'};
function makeApi(mock){
 const calls=[];
 const handler=backend.createHandler({env,fetchFn:async(url,opts)=>{
  const u=new URL(url);const call={path:u.pathname,query:Object.fromEntries(u.searchParams),
   body:opts.body?JSON.parse(opts.body):null,method:opts.method};
  calls.push(call);assert.equal(opts.headers.Authorization,'Bearer server-only');
  const result=mock(call);
  return {ok:result!==null,json:async()=>result};
 }});
 return {calls,async send(body){
  const res={statusCode:0,body:null,setHeader(){},status(n){this.statusCode=n;return this;},
   json(data){this.body=data;return this;}};
  await handler({method:'POST',headers:{host:'booking.example.test',origin:'https://booking.example.test'},body},res);
  return res;
 }};
}
test('PC issues a fresh opaque student-specific token using owner-checked RPCs',async()=>{
 const t=makeApi(c=>c.path.endsWith('public_link_manage')?{ok:true,slug}:{ok:true,link_id:'unused'});
 const body={action:'student-link',academy_id:academy,session_token:'owner-session',student_id:student};
 const a=await t.send(body),b=await t.send(body);
 assert.equal(a.statusCode,200);assert.equal(b.statusCode,200);
 const u=new URL(a.body.url),raw=u.hash.slice(7);
 assert.equal(u.searchParams.get('academy'),slug);
 assert.match(raw,/^[A-Za-z0-9_-]{43}$/);
 assert.notEqual(a.body.url,b.body.url);
 assert.ok(!a.body.url.includes(student));
 assert.ok(!JSON.stringify(t.calls).includes(raw));
 assert.equal(t.calls[1].path,'/rest/v1/rpc/olli_booking_staff_link_manage');
 assert.equal(t.calls[1].body.p_student_id,student);
 assert.equal(t.calls[1].body.p_academy_id,academy);
 assert.equal(t.calls[1].body.p_token_hash,crypto.createHash('sha256').update(raw).digest('hex'));
 assert.ok(Date.parse(t.calls[1].body.p_expires_at)>Date.now()+13*86400000);
});
test('invalid student ID fails without issuance, owner rejection fails without token',async()=>{
 const t=makeApi(()=>({ok:false}));
 assert.equal((await t.send({action:'student-link',academy_id:academy,session_token:'x',student_id:'bad'})).statusCode,400);
 assert.equal(t.calls.length,0);
 const r=await t.send({action:'student-link',academy_id:academy,session_token:'x',student_id:student});
 assert.equal(r.statusCode,403);assert.equal(t.calls.length,1);assert.ok(!r.body.url);
});
function identityMock(c){
 if(c.path.endsWith('/olli_booking_public_academies'))return [{academy_id:academy}];
 if(c.path.endsWith('/olli_booking_links'))return [{student_id:student}];
 if(c.path.endsWith('/olli_booking_parent_request'))return {ok:true,reservation:null};
 if(c.path.endsWith('/students'))return [{name:'김시안',phone:'never-return',id:student}];
 throw Error('unexpected request');
}
test('identity reads only token-bound active student, ignores browser student IDs, returns only name',async()=>{
 const t=makeApi(identityMock);
 const r=await t.send({action:'student-info',academy:slug,token,student_id:academy});
 assert.equal(r.statusCode,200);assert.deepEqual(r.body,{ok:true,student_name:'김시안'});
 assert.deepEqual(t.calls[0].query,{select:'academy_id',slug:'eq.'+slug,limit:'2'});
 const q=t.calls[1].query;
 assert.equal(q.academy_id,'eq.'+academy);assert.equal(q.token_hash,'eq.'+hash);
 assert.equal(q.revoked_at,'is.null');assert.match(q.expires_at,/^gt\./);
 assert.equal(t.calls[2].body.p_token_hash,hash);
 assert.equal(t.calls[3].query.id,'eq.'+student);
 assert.equal(t.calls[3].query.academy_id,'eq.'+academy);
 assert.equal(t.calls[3].query.status,'eq.active');assert.equal(t.calls[3].query.is_deleted,'eq.false');
 assert.ok(!JSON.stringify(t.calls).includes(token));
});
test('expired, revoked, wrong academy, or unavailable student returns no name',async()=>{
 for(const endpoint of ['olli_booking_public_academies','olli_booking_links','students']){
  const t=makeApi(c=>c.path.endsWith('/'+endpoint)?[]:identityMock(c));
  const r=await t.send({action:'student-info',academy:slug,token});
  assert.equal(r.statusCode,401);assert.equal(r.body.code,'LINK_INVALID');assert.ok(!r.body.student_name);
 }
 const t=makeApi(identityMock);
 assert.equal((await t.send({action:'student-info',academy:slug,token:'bad'})).statusCode,401);
 assert.equal(t.calls.length,0);
});
async function render({fragment='#token='+token,identity=true,existing=false,short=false,compact=false,search}={}){
 const listeners={},calls=[];
 const root={innerHTML:'',addEventListener:(type,fn)=>{listeners[type]=fn;}};
 let reserved=existing;
 const start='2027-01-12T12:00:00+09:00';
 const win={document:{getElementById:()=>root},location:{search:search??(short||compact?'':'?academy='+slug),hash:fragment,pathname:compact?'/a7K9m2Q4x8P':short?'/c':'/consultation-booking.html'},
  confirm:()=>true,crypto:{randomUUID:()=>student},fetch:async(url,opt)=>{
   const body=JSON.parse(opt.body);calls.push({url,body});
   const data=body.action==='info'?{ok:true,academy_name:'비비작',weeks:[1,2,3,4,5,6],weekdays:[1,2,3,4,5,6,7]}:
   ['student-short-info','student-compact-info'].includes(body.action)?identity?{ok:true,student_name:'김시안',academy:slug,token}:{ok:false,code:'LINK_INVALID'}:
   body.action==='student-info'?identity?{ok:true,student_name:'김시안'}:{ok:false,code:'LINK_INVALID'}:
   body.action==='snapshot'?{ok:true,reservation:reserved?{id:student,start_at:start}:null,can_cancel:true,can_reschedule:true}:
   body.action==='month-slots'?{ok:true,month:body.month,slots_by_date:{'2027-01-12':[{start_at:start}]}}:
   body.action==='reserve'?(reserved=true,{ok:true}):
   body.action==='cancel'?(reserved=false,{ok:true}):{ok:false};
   return {ok:data.ok,status:data.ok?200:401,json:async()=>data};
  }};
 vm.runInNewContext(source,{window:win,URLSearchParams,Intl,Date,Map});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 await flush();
 async function click(dataset){
  await listeners.click({target:{closest:()=>({dataset,hasAttribute:k=>k==='data-date'?'date' in dataset:k==='data-start'?'start' in dataset:false})}});
  await flush();
 }
 return {root,calls,click,start};
}
test('student link bypasses choice and contact inputs, displays only student name and existing calendar',async()=>{
 const t=await render();assert.match(t.root.innerHTML,/ogbSubheading">김시안<\/p>/);
 assert.match(t.root.innerHTML,/날짜 선택/);
 assert.doesNotMatch(t.root.innerHTML,/name="student_name"|name="guardian_phone"|choose-book|1개월 차/);
 assert.ok(t.calls.some(c=>c.body.action==='snapshot'&&c.body.token===token));
 await t.click({date:'2027-01-12'});
 await t.click({start:t.start});
 await t.click({action:'commit'});
 const reserve=t.calls.find(c=>c.body.action==='reserve');
 assert.equal(reserve.url,'/api/olli-booking');
 assert.equal(reserve.body.token,token);
 assert.ok(!('student_name' in reserve.body)&&!('guardian_phone' in reserve.body));
 assert.match(t.root.innerHTML,/예약이 완료되었습니다/);
 assert.doesNotMatch(t.root.innerHTML,/다른 상담 예약하기/);
});
test('existing reservation is visible without a second booking; cancel retains exact student',async()=>{
 const t=await render({existing:true});
 assert.match(t.root.innerHTML,/현재 예약/);assert.match(t.root.innerHTML,/김시안/);
 await t.click({action:'cancel'});
 assert.match(t.root.innerHTML,/김시안/);assert.match(t.root.innerHTML,/날짜 선택/);
 assert.doesNotMatch(t.root.innerHTML,/name="guardian_phone"|choose-book/);
});
test('invalid personal link fails closed; generic academy link still displays original choice screen',async()=>{
 const invalid=await render({identity:false});assert.match(invalid.root.innerHTML,/상담 예약 페이지를 열 수 없습니다/);
 assert.doesNotMatch(invalid.root.innerHTML,/김시안|choose-book|name="guardian_phone"/);
 const malformed=await render({fragment:'#token=bad'});assert.match(malformed.root.innerHTML,/링크가 만료되었거나/);
 assert.ok(!malformed.calls.some(c=>c.body.action==='student-info'));
 const generic=await render({fragment:''});
 assert.match(generic.root.innerHTML,/choose-book/);
 await generic.click({action:'choose-book'});
 assert.match(generic.root.innerHTML,/name="student_name"/);assert.match(generic.root.innerHTML,/name="guardian_phone"/);
 assert.ok(!generic.calls.some(c=>c.body.action==='student-info'));
});

const shortCode='C'.repeat(21)+'A';
const derivedToken=code=>crypto.createHash('sha256').update('olli:guardian:short:v1:'+code).digest('base64url');
const shortHash=code=>crypto.createHash('sha256').update(derivedToken(code)).digest('hex');
test('short link issuance uses 128-bit random code and exact existing owner student scope',async()=>{
 const t=makeApi(c=>c.path.endsWith('public_link_manage')?{ok:true,slug}:{ok:true});
 const req={action:'student-short-link',academy_id:academy,session_token:'owner-session',student_id:student};
 const a=await t.send(req),b=await t.send(req);
 assert.equal(a.statusCode,200);assert.equal(b.statusCode,200);assert.notEqual(a.body.url,b.body.url);
 const u=new URL(a.body.url),code=u.hash.slice(1);
 assert.equal(u.pathname,'/c');assert.equal(u.search,'');assert.match(code,/^[A-Za-z0-9_-]{21}[AQgw]$/);
 assert.equal(Buffer.from(code,'base64url').length,16);
 assert.ok(!JSON.stringify(t.calls).includes(code));
 assert.equal(t.calls[1].body.p_token_hash,shortHash(code));
 assert.equal(t.calls[1].body.p_student_id,student);
 assert.equal(t.calls[1].body.p_academy_id,academy);
 assert.ok(!a.body.url.includes(academy)&&!a.body.url.includes(student)&&!a.body.url.includes(slug));
});
function shortMock(c){
 if(c.path.endsWith('/olli_booking_links'))return [{academy_id:academy,student_id:student}];
 if(c.path.endsWith('/olli_booking_public_academies'))return [{slug}];
 return identityMock(c);
}
test('short code resolves unique token hash, exact academy and student instead of browser-provided IDs',async()=>{
 const t=makeApi(shortMock);
 const r=await t.send({action:'student-short-info',code:shortCode,academy:'other',student_id:academy});
 assert.equal(r.statusCode,200);assert.deepEqual(r.body,{ok:true,academy:slug,token:derivedToken(shortCode),student_name:'김시안'});
 assert.equal(t.calls[0].query.token_hash,'eq.'+shortHash(shortCode));
 assert.equal(t.calls[0].query.revoked_at,'is.null');assert.match(t.calls[0].query.expires_at,/^gt\./);
 assert.equal(t.calls[1].query.academy_id,'eq.'+academy);
 assert.equal(t.calls[2].body.p_token_hash,shortHash(shortCode));
 assert.equal(t.calls[3].query.id,'eq.'+student);assert.equal(t.calls[3].query.academy_id,'eq.'+academy);
 assert.ok(!JSON.stringify(t.calls).includes(shortCode));
});
test('short-code unknown, expired, revoked, inactive, malformed and ambiguous results fail closed',async()=>{
 for(const endpoint of ['olli_booking_links','olli_booking_public_academies','students']){
  const t=makeApi(c=>c.path.endsWith('/'+endpoint)?[]:shortMock(c));
  const r=await t.send({action:'student-short-info',code:shortCode});
  assert.equal(r.statusCode,401);assert.ok(!r.body.token&&!r.body.student_name);
 }
 const t=makeApi(shortMock);
 for(const code of ['bad','C'.repeat(22),'C'.repeat(23)]){
  const r=await t.send({action:'student-short-info',code});assert.equal(r.statusCode,401);
 }
 assert.equal(t.calls.length,0);
});
test('short URL opens same calendar, books with scoped token, and never falls back to name matching',async()=>{
 const t=await render({fragment:'#'+shortCode,short:true});
 assert.match(t.root.innerHTML,/김시안/);assert.match(t.root.innerHTML,/날짜 선택/);
 assert.doesNotMatch(t.root.innerHTML,/name="student_name"|name="guardian_phone"|choose-book/);
 assert.equal(t.calls[0].body.action,'student-short-info');
 assert.equal(t.calls[0].body.code,shortCode);
 assert.ok(t.calls.some(c=>c.body.action==='snapshot'&&c.body.token===token));
 await t.click({date:'2027-01-12'});await t.click({start:t.start});await t.click({action:'commit'});
 assert.equal(t.calls.find(c=>c.body.action==='reserve').body.token,token);
 const invalid=await render({fragment:'#bad',short:true});
 assert.match(invalid.root.innerHTML,/상담 예약 페이지를 열 수 없습니다/);assert.equal(invalid.calls.length,0);
 const supplied=await render({fragment:'#'+shortCode,short:true,search:'?academy='+slug});
 assert.equal(supplied.calls.length,0);assert.match(supplied.root.innerHTML,/상담 예약 페이지를 열 수 없습니다/);
});
test('PC short path is a rewrite to the existing single-source guardian page',()=>{
 const config=require('../apps/pc/vercel.json');
 assert.ok(config.rewrites.some(r=>r.source==='/c'&&r.destination==='/consultation-booking.html'));
 for(const entry of config.headers){
  assert.deepEqual(Object.keys(entry).sort(),['headers','source']);
  assert.ok(Array.isArray(entry.headers)&&entry.headers.length>0);
 }
});

test('compact link: same student reuses 11 character URL without extending expiry',async()=>{
 const active=new Map();
 const t=makeApi(c=>{
  if(c.path.endsWith('public_link_manage'))return {ok:true,slug};
  assert.ok(c.path.endsWith('staff_compact_link_get_or_issue'));
  const p=c.body,key=p.p_academy_id+':'+p.p_student_id;
  if(active.has(key))return {...active.get(key),reused:true};
  const row={ok:true,seed:p.p_seed,token_hash:p.p_token_hash,expires_at:new Date(Date.now()+30*86400000).toISOString(),reused:false};
  active.set(key,row);return row;
 });
 const req={action:'student-compact-link',academy_id:academy,session_token:'owner-session',student_id:student};
 const [a,b]=await Promise.all([t.send(req),t.send(req)]);
 assert.equal(a.statusCode,200);assert.equal(b.statusCode,200);assert.equal(a.body.url,b.body.url);
 const u=new URL(a.body.url),code=u.pathname.slice(1);
 assert.match(code,/^[A-Za-z0-9]{11}$/);assert.equal(u.search,'');assert.equal(u.hash,'');
 const derived=crypto.createHmac('sha256',env.OLLI_BOOKING_AUTH_SECRET).update('olli:guardian:compact:v1:'+code).digest('base64url');
 const row=active.get(academy+':'+student);
 assert.equal(row.token_hash,crypto.createHash('sha256').update(derived).digest('hex'));
 const issued=t.calls.filter(c=>c.path.endsWith('staff_compact_link_get_or_issue'));
 assert.equal(issued.length,2);assert.equal(issued[0].body.p_student_id,student);
 assert.notEqual(issued[0].body.p_seed,issued[1].body.p_seed);
 assert.ok(!JSON.stringify(t.calls).includes(code));assert.ok(!JSON.stringify(t.calls).includes(derived));
 const other=await t.send({...req,student_id:'22222222-2222-4222-8222-222222222222'});
 assert.notEqual(other.body.url,a.body.url);
 active.delete(academy+':'+student); // DB replaces expired/revoked mapping.
 const next=await t.send(req);assert.notEqual(next.body.url,a.body.url);
});
test('compact issuance rejects tampered stored seed/hash and expired responses',async()=>{
 const req={action:'student-compact-link',academy_id:academy,session_token:'owner-session',student_id:student};
 for(const malformed of [{seed:'bad'},{token_hash:'0'.repeat(64)},{expires_at:'2000-01-01T00:00:00Z'}]){
  const t=makeApi(c=>c.path.endsWith('public_link_manage')?{ok:true,slug}:{ok:true,seed:c.body.p_seed,token_hash:c.body.p_token_hash,expires_at:new Date(Date.now()+86400000).toISOString(),...malformed});
  const response=await t.send(req);assert.equal(response.statusCode,503);assert.ok(!response.body.url);
 }
});
test('compact exchange throttles before lookup, returns no identity if denied',async()=>{
 const code='a7K9m2Q4x8P';
 const t=makeApi(c=>c.path.endsWith('compact_attempt')?{ok:false}:shortMock(c));
 const r=await t.send({action:'student-compact-info',code});
 assert.equal(r.statusCode,429);assert.equal(t.calls.length,1);assert.ok(!r.body.token&&!r.body.student_name);
 const allowed=makeApi(c=>c.path.endsWith('compact_attempt')?{ok:true}:shortMock(c));
 const a=await allowed.send({action:'student-compact-info',code});
 assert.equal(a.statusCode,200);assert.equal(a.body.student_name,'김시안');
 const derived=crypto.createHmac('sha256',env.OLLI_BOOKING_AUTH_SECRET).update('olli:guardian:compact:v1:'+code).digest('base64url');
 assert.equal(a.body.token,derived);assert.equal(allowed.calls[1].query.token_hash,'eq.'+crypto.createHash('sha256').update(derived).digest('hex'));
});
test('compact route opens existing guardian calendar, with exact token, no legacy matching',async()=>{
 const t=await render({fragment:'',compact:true});
 assert.match(t.root.innerHTML,/김시안/);assert.equal(t.calls[0].body.action,'student-compact-info');
 assert.equal(t.calls[0].body.code,'a7K9m2Q4x8P');
 await t.click({date:'2027-01-12'});await t.click({start:t.start});await t.click({action:'commit'});
 assert.equal(t.calls.find(c=>c.body.action==='reserve').body.token,token);
 assert.ok(require('../apps/pc/vercel.json').rewrites.some(r=>r.source==='/([A-Za-z0-9]{11})'&&r.destination==='/consultation-booking.html'));
});

// Delayed-network fixture: the request order matters more than response speed.
function prefetchFixture({dedicated=true,pendingSnapshot=false}={}){
 const calls=[],handlers={},pending=[];
 const root={innerHTML:'',addEventListener:(name,fn)=>{handlers[name]=fn;}};
 let time=Date.parse('2026-12-22T04:00:00Z');
 class TestDate extends Date {constructor(...args){super(...(args.length?args:[time]));} static now(){return time;}}
 const res=(data,ok=true)=>({ok,status:ok?200:503,json:async()=>data});
 let resolveSnapshot;
 const win={document:{getElementById:()=>root},location:{search:dedicated?'':'?academy='+slug,hash:'',pathname:dedicated?'/a7K9m2Q4x8P':'/consultation-booking.html'},
  confirm:()=>true,crypto:{randomUUID:()=>student},fetch:async(url,opts)=>{
   const body=JSON.parse(opts.body);calls.push({url,...body});
   if(body.action==='student-compact-info')return res({ok:true,academy:slug,token,student_name:'김시안'});
   if(body.action==='info')return res({ok:true,academy_name:'비비작',weeks:[1,2,3,4,5,6],weekdays:[1,2,3,4,5,6,7]});
   if(body.action==='snapshot'){
    const result={ok:true,reservation:null,can_reschedule:true,can_cancel:true};
    if(pendingSnapshot)return new Promise(resolve=>{resolveSnapshot=()=>resolve(res(result));});
    return res(result);
   }
   if(body.action==='month-slots')return new Promise(resolve=>{
    pending.push({month:body.month,finish:(slots={})=>resolve(res({ok:true,month:body.month,slots_by_date:slots})),fail:()=>resolve(res({ok:false,code:'BOOKING_NOT_AVAILABLE'},false))});
   });
   throw Error('unexpected action '+body.action);
  }};
 vm.runInNewContext(source,{window:win,URLSearchParams,Intl,Date:TestDate,Map,Set});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 return {root,calls,pending,flush,resolveSnapshot:()=>resolveSnapshot(),advance:ms=>{time+=ms;},
  async click(dataset){await handlers.click({target:{closest:()=>({dataset,hasAttribute:k=>k==='data-date'?'date'in dataset:k==='data-start'?'start'in dataset:false})}});await flush();}};
}
test('dedicated entry prefetch starts before the snapshot finishes, date clicks never fetch',async()=>{
 const t=prefetchFixture({pendingSnapshot:true});
 await t.flush();
 assert.deepEqual(t.calls.map(c=>c.action),['student-compact-info','info','snapshot','month-slots']);
 assert.equal(t.calls[3].month,'2026-12');assert.equal(t.calls[3].token,token);
 t.resolveSnapshot();await t.flush();
 await t.click({date:'2026-12-23'});
 assert.match(t.root.innerHTML,/불러오는 중입니다/);assert.equal(t.pending.length,1);
 t.pending[0].finish({'2026-12-23':[{start_at:'2026-12-23T11:00:00+09:00'}],'2026-12-24':[{start_at:'2026-12-24T12:00:00+09:00'}]});
 await t.flush();
 assert.match(t.root.innerHTML,/data-start="2026-12-23T11:00:00\+09:00"/);
 t.advance(120000);
 await t.click({date:'2026-12-24'});
 assert.match(t.root.innerHTML,/data-start="2026-12-24T12:00:00\+09:00"/);
 assert.equal(t.pending.length,1,'even after TTL, date selection is cache-only');
});
test('month turning prefetches instantly and late responses never replace selected month',async()=>{
 const t=prefetchFixture();await t.flush();
 assert.equal(t.pending[0].month,'2026-12');
 await t.click({action:'next'});assert.equal(t.pending[1].month,'2027-01');
 await t.click({date:'2027-01-03'});assert.equal(t.pending.length,2);
 t.pending[1].finish({'2027-01-03':[{start_at:'2027-01-03T13:00:00+09:00'}]});await t.flush();
 t.pending[0].finish({'2026-12-23':[{start_at:'2026-12-23T11:00:00+09:00'}]});await t.flush();
 assert.match(t.root.innerHTML,/data-start="2027-01-03T13:00:00\+09:00"/);
 assert.doesNotMatch(t.root.innerHTML,/data-start="2026-12/);
 await t.click({action:'prev'});assert.equal(t.pending[2].month,'2026-12');
 await t.click({date:'2026-12-23'});assert.equal(t.pending.length,3);
 assert.match(t.root.innerHTML,/data-start="2026-12-23T11:00:00\+09:00"/);
 t.pending[2].finish({});await t.flush();
 assert.doesNotMatch(t.root.innerHTML,/data-start="2026-12-23/);
});
test('academy-wide link prefetches on landing and failed month shows explicit retry, not false empty',async()=>{
 const t=prefetchFixture({dedicated:false});await t.flush();
 assert.deepEqual(t.calls.map(c=>c.action),['info','month-slots']);
 assert.equal(t.calls[1].token,undefined);
 await t.click({action:'choose-book'});assert.equal(t.pending.length,1);
 t.pending[0].fail();await t.flush();
 await t.click({date:'2026-12-23'});
 assert.match(t.root.innerHTML,/예약 시간 정보를 불러오지 못했습니다/);
 assert.doesNotMatch(t.root.innerHTML,/이 날짜에는 예약 가능한 시간이 없습니다/);
 assert.equal(t.pending.length,1);
 const retry=t.click({action:'refresh-month'});await t.flush();
 assert.equal(t.pending.length,2);t.pending[1].finish({'2026-12-23':[{start_at:'2026-12-23T11:00:00+09:00'}]});
 await retry;assert.match(t.root.innerHTML,/data-start="2026-12-23T11:00:00\+09:00"/);
});
