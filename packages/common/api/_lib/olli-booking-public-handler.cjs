'use strict';
// One stable public URL per academy. No SMS or OTP; matching only on final reserve.
const crypto=require('node:crypto');
const {collectMonthSlots}=require('./olli-booking-month-slots.cjs');
const SUPABASE_URL=process.env.SUPABASE_URL||'https://fvkxipjwgeyosgnfhdnx.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG=/^[0-9a-f]{36}$/;
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
// 16 cryptographically random bytes, canonical unpadded base64url (128 bits).
const SHORT_CODE=/^[A-Za-z0-9_-]{21}[AQgw]$/;
function shortCodeToken(code){
 return crypto.createHash('sha256').update('olli:guardian:short:v1:'+code).digest('base64url');
}
// Compact link: 11 independently uniform base62 characters (~65.5 bits).
const COMPACT_CODE=/^[A-Za-z0-9]{11}$/;
const COMPACT_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// The DB stores only a random seed and the existing token hash. The code is
// reproducible by the server secret, never stored in plaintext. Rejection
// sampling keeps each of the 11 characters uniformly distributed.
function compactCodeFromSeed(seed,academyId,studentId,env){
 if(typeof seed!=='string'||!/^[0-9a-f]{64}$/.test(seed))throw error('BOOKING_NOT_AVAILABLE',503);
 let code='';
 for(let block=0;code.length<11;block++){
  const bytes=crypto.createHmac('sha256',authSecret(env))
   .update('olli:guardian:compact-reuse:v1:'+academyId.toLowerCase()+':'+studentId.toLowerCase()+':'+seed+':'+block).digest();
  for(const byte of bytes){
   if(byte<248)code+=COMPACT_ALPHABET[byte%62];
   if(code.length===11)break;
  }
 }
 return code;
}
function compactCodeToken(code,env){
 return crypto.createHmac('sha256',authSecret(env)).update('olli:guardian:compact:v1:'+code).digest('base64url');
}
const DIGITS=/^01[016789][0-9]{7,8}$/;
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/;
function error(code,status=400){const e=new Error(code);e.code=code;e.status=status;return e;}
function out(res,status,payload){
 for(const [key,val] of Object.entries({'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'}))res.setHeader(key,val);
 return res.status(status).json(payload);
}
function readBody(req){
 if(req.body && typeof req.body==='object' && !Buffer.isBuffer(req.body)){
  if(Buffer.byteLength(JSON.stringify(req.body))>2048)throw error('INVALID_BODY',413);
  return Promise.resolve(req.body);
 }
 if(typeof req.body==='string'){
  if(Buffer.byteLength(req.body)>2048)throw error('INVALID_BODY',413);
  try{return Promise.resolve(JSON.parse(req.body));}catch{throw error('INVALID_BODY');}
 }
 return (async()=>{let bytes=0,parts=[];for await(const part of req){
  bytes+=part.length;if(bytes>2048)throw error('INVALID_BODY',413);parts.push(part);
 }try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw error('INVALID_BODY');}})();
}
function originGuard(req,env){
 if(!req.headers?.origin)return;
 let origin;
 try{origin=new URL(req.headers.origin);}catch{throw error('ORIGIN_FORBIDDEN',403);}
 if(origin.protocol!=='https:'||req.headers.origin!==origin.origin)
  throw error('ORIGIN_FORBIDDEN',403);
 if(origin.host===req.headers.host)return;
 // Vercel's server-side Host may differ from the public URL seen by Safari.
 // A configured HTTPS public origin is already an explicit server-side allowlist;
 // do not also depend on optional Vercel system environment variables.
 // Never trust X-Forwarded-Host as an authorization source.
 const configuredOrigin=env.OLLI_BOOKING_PUBLIC_ORIGIN;
 if(typeof configuredOrigin==='string'){
  let configured;
  try{configured=new URL(configuredOrigin);}catch{}
  if(configured?.protocol==='https:'&&configured.pathname==='/'&&
     !configured.username&&!configured.password&&!configured.search&&!configured.hash&&
     !configured.port&&configured.origin===configuredOrigin&&
     origin.origin===configured.origin)return;
 }
 throw error('ORIGIN_FORBIDDEN',403);
}
function authSecret(env){
 const value=env.OLLI_BOOKING_AUTH_SECRET;
 if(typeof value!=='string'||value.length<32)throw error('AUTH_NOT_CONFIGURED',503);
 return value;
}
function digest(secret,...parts){return crypto.createHmac('sha256',secret).update(parts.join(':')).digest('hex');}
function fixedUrl(env,slug){
 let u;try{u=new URL(env.OLLI_BOOKING_PUBLIC_ORIGIN);}catch{throw error('BOOKING_ORIGIN_NOT_CONFIGURED',503);}
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.port&&u.port!=='443')
  throw error('BOOKING_ORIGIN_NOT_CONFIGURED',503);
 if(!SLUG.test(slug))throw error('BOOKING_ORIGIN_NOT_CONFIGURED',503);
 u.pathname='/consultation-booking.html';u.searchParams.set('academy',slug);
 return u.toString();
}
function ipDigest(req,secret,env){
 const forwarded=env.VERCEL==='1'?String(req.headers?.['x-vercel-forwarded-for']||''):'';
 const ip=forwarded.slice(0,96)||String(req.socket?.remoteAddress||'unknown').slice(0,96);
 return digest(secret,'ip',ip);
}
async function rpc(name,params,fetchFn,env){
 const key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key)throw error('DATABASE_NOT_CONFIGURED',503);
 const response=await fetchFn((env.SUPABASE_URL||SUPABASE_URL)+'/rest/v1/rpc/'+name,{
  method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify(params),redirect:'error',signal:AbortSignal.timeout(12000)
 });
 if(!response.ok){
  // Only the unique token collision is retryable. Never return SQL details.
  if(['olli_booking_staff_link_manage','olli_booking_staff_compact_link_get_or_issue'].includes(name)&&response.status===409){
   const detail=await response.json().catch(()=>null);
   if(detail?.code==='23505')throw error('TOKEN_COLLISION',409);
  }
  throw error('BOOKING_NOT_AVAILABLE',503);
 }
 return response.json();
}
// Read only the exact scoped row with server credentials. No schema changes or
// browser access to booking links/students are needed.
async function selectOne(table,filters,fetchFn,env){
 const key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key)throw error('DATABASE_NOT_CONFIGURED',503);
 const url=new URL((env.SUPABASE_URL||SUPABASE_URL)+'/rest/v1/'+table);
 for(const [name,value] of Object.entries({...filters,limit:'2'}))url.searchParams.set(name,value);
 const response=await fetchFn(url.toString(),{
  method:'GET',headers:{apikey:key,Authorization:'Bearer '+key},
  redirect:'error',signal:AbortSignal.timeout(12000),cache:'no-store'
 });
 if(!response.ok)throw error('BOOKING_NOT_AVAILABLE',503);
 const rows=await response.json();
 return Array.isArray(rows)&&rows.length===1?rows[0]:null;
}
async function validateStudentLink(tokenHash,link,academyId,fetchFn,env){
 if(!UUID.test(link?.student_id||''))throw error('LINK_INVALID',401);
 const snapshot=await rpc('olli_booking_parent_request',{
  p_token_hash:tokenHash,p_action:'snapshot',p_date:null,p_start_at:null,
  p_request_key:null,p_reservation_id:null
 },fetchFn,env);
 if(snapshot?.ok!==true)throw error('LINK_INVALID',401);
 const student=await selectOne('students',{
  select:'name',id:'eq.'+link.student_id,academy_id:'eq.'+academyId,
  status:'eq.active',is_deleted:'eq.false'
 },fetchFn,env);
 if(typeof student?.name!=='string'||!student.name.trim())throw error('LINK_INVALID',401);
 return student.name;
}
function parseDate(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s+'T00:00:00Z')))
  throw error('DATE_INVALID');return s;
}
const QA_SLUG='0123456789abcdef0123456789abcdef0123';
function qaPreview(env,slug){
 // Server-controlled, isolated preview only. Never enable demo responses on production.
 return env.VERCEL_ENV==='preview'&&env.OLLI_BOOKING_QA_DEMO==='1'&&slug===QA_SLUG;
}
function previewSlots(dateStr){
 const [y,m,d]=dateStr.split('-').map(Number);
 const dt=new Date(Date.UTC(y,m-1,d));
 if(dt.toISOString().slice(0,10)!==dateStr)return [];
 const now=new Date();
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
  hourCycle:'h23'}).formatToParts(now);
 const v=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 const localToday=v.year+'-'+v.month+'-'+v.day,localTime=v.hour+':'+v.minute;
 const inDays=Math.round((dt.getTime()-new Date(localToday+'T00:00:00Z').getTime())/86400000);
 if(inDays<0||inDays>120)return [];
 const iso=(dt.getUTCDay()+6)%7+1;
 const first=new Date(Date.UTC(y,m-1,1));
 const week=Math.floor((d-1+first.getUTCDay())/7)+1;
 if(![2,3].includes(week)||iso>5)return [];
 const slots=[];
 for(let mins=660;mins+30<=1020;mins+=30){
  const t=String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0');
  if(dateStr===localToday&&t<=localTime)continue;
  slots.push({start_at:dateStr+'T'+t+':00+09:00'});
 }
 return slots;
}
function createHandler({fetchFn=fetch,env=process.env}={}){
 return async function(req,res){
  try{
   // Narrow QA-only read probe: confirms the preview really received its
   // sample-calendar environment settings, without exposing private data.
   if(req.method==='GET' && String(req.url||'').includes('qa_health=1')){
    const u=new URL(String(req.url||''),'https://local.invalid');
    const qaSlug=String(u.searchParams.get('academy')||'');
    if(!qaPreview(env,qaSlug))return out(res,404,{ok:false,code:'NOT_FOUND'});
    const date=parseDate(u.searchParams.get('date')||'2026-11-03');
    return out(res,200,{ok:true,demo:true,academy_name:
      String(env.OLLI_BOOKING_QA_ACADEMY_NAME||'테스트 학원'),
      sample_slot_count:previewSlots(date).length});
   }
   if(req.method!=='POST')return out(res,405,{ok:false,code:'METHOD_NOT_ALLOWED'});
   originGuard(req,env);
   const body=await readBody(req);
   if(!body||typeof body!=='object'||Array.isArray(body))throw error('INVALID_BODY');
   const action=String(body.action||'');
   if(['public-link','student-link','student-short-link','student-compact-link'].includes(action)){
    if(!UUID.test(body.academy_id||'')||typeof body.session_token!=='string'||!body.session_token)
     throw error('OWNER_SESSION_REQUIRED',401);
    if(action!=='public-link'&&!UUID.test(body.student_id||''))throw error('FORM_INVALID');
    const d=await rpc('olli_booking_public_link_manage',{
     p_session_token:body.session_token,p_academy_id:body.academy_id
    },fetchFn,env);
    if(!d.ok)throw error('OWNER_SESSION_REQUIRED',403);
    const url=new URL(fixedUrl(env,d.slug));
    if(action!=='public-link'){
     const compact=action==='student-compact-link';
     const short=action==='student-short-link';
     // Compact links reuse an atomically selected live link; historical
     // fragment formats retain their original issuance and 14-day expiry.
     for(let attempt=0;attempt<5;attempt++){
      const seed=compact?crypto.randomBytes(32).toString('hex'):null;
      const code=compact?compactCodeFromSeed(seed,body.academy_id,body.student_id,env):short?crypto.randomBytes(16).toString('base64url'):null;
      const raw=compact?compactCodeToken(code,env):short?shortCodeToken(code):crypto.randomBytes(32).toString('base64url');
      const hash=crypto.createHash('sha256').update(raw).digest('hex');
      let resolvedCode=code;
      try{
       const issued=compact?await rpc('olli_booking_staff_compact_link_get_or_issue',{
        p_session_token:body.session_token,p_academy_id:body.academy_id,p_student_id:body.student_id,
        p_seed:seed,p_token_hash:hash
       },fetchFn,env):await rpc('olli_booking_staff_link_manage',{
        p_session_token:body.session_token,p_academy_id:body.academy_id,
        p_action:'issue',p_student_id:body.student_id,p_intake_id:null,
        p_token_hash:hash,
        p_expires_at:new Date(Date.now()+14*86400000).toISOString(),p_link_id:null
       },fetchFn,env);
       if(issued?.ok!==true)throw error('BOOKING_NOT_AVAILABLE',503);
       if(compact){
        resolvedCode=compactCodeFromSeed(issued.seed,body.academy_id,body.student_id,env);
        const resolvedHash=crypto.createHash('sha256').update(compactCodeToken(resolvedCode,env)).digest('hex');
        if(resolvedHash!==issued.token_hash||!Number.isFinite(Date.parse(issued.expires_at))||Date.parse(issued.expires_at)<=Date.now())
         throw error('BOOKING_NOT_AVAILABLE',503);
       }
      }catch(e){
       if(e.code==='TOKEN_COLLISION'&&attempt<4)continue;
       throw e;
      }
      if(compact){url.pathname='/'+resolvedCode;url.search='';url.hash='';}
      else if(short){url.pathname='/c';url.search='';url.hash=code;}
      else url.hash='token='+raw;
      break;
     }
    }
    return out(res,200,{ok:true,url:url.toString()});
   }
   if(action==='student-short-info'||action==='student-compact-info'){
    const compact=action==='student-compact-info';
    if(typeof body.code!=='string'||!(compact?COMPACT_CODE:SHORT_CODE).test(body.code))throw error('LINK_INVALID',401);
    if(compact){
     const limit=await rpc('olli_booking_compact_attempt',{
      p_ip_digest:ipDigest(req,authSecret(env),env)
     },fetchFn,env);
     if(limit?.ok!==true)throw error('TOO_MANY_ATTEMPTS',429);
    }
    const token=compact?compactCodeToken(body.code,env):shortCodeToken(body.code);
    const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    // The short URL contains no academy/student ID; infer both only from
    // the unique hash stored by the existing owner-authorized issuance RPC.
    const link=await selectOne('olli_booking_links',{
     select:'academy_id,student_id',token_hash:'eq.'+tokenHash,
     revoked_at:'is.null',expires_at:'gt.'+new Date().toISOString()
    },fetchFn,env);
    if(!UUID.test(link?.academy_id||'')||!UUID.test(link?.student_id||''))throw error('LINK_INVALID',401);
    const academy=await selectOne('olli_booking_public_academies',{
     select:'slug',academy_id:'eq.'+link.academy_id
    },fetchFn,env);
    if(!SLUG.test(academy?.slug||'')||qaPreview(env,academy.slug))throw error('LINK_INVALID',401);
    const name=await validateStudentLink(tokenHash,link,link.academy_id,fetchFn,env);
    // Token is conveyed in a no-store POST response and kept in memory;
    // the existing parent RPC still scopes every reservation mutation.
    return out(res,200,{ok:true,academy:academy.slug,token,student_name:name});
   }
   const slug=String(body.academy||'');
   if(!SLUG.test(slug))throw error('FORM_INVALID');
   if(action==='student-info'){
    if(qaPreview(env,slug))throw error('DEMO_NOT_BOOKABLE',503);
    if(typeof body.token!=='string'||!TOKEN.test(body.token))throw error('LINK_INVALID',401);
    const tokenHash=crypto.createHash('sha256').update(body.token).digest('hex');
    // Bind the bearer token to this URL's academy and active student. The
    // existing parent RPC independently validates the same token on every write.
    const academy=await selectOne('olli_booking_public_academies',{
     select:'academy_id',slug:'eq.'+slug
    },fetchFn,env);
    if(!UUID.test(academy?.academy_id||''))throw error('LINK_INVALID',401);
    const link=await selectOne('olli_booking_links',{
     select:'student_id',academy_id:'eq.'+academy.academy_id,
     token_hash:'eq.'+tokenHash,revoked_at:'is.null',expires_at:'gt.'+new Date().toISOString()
    },fetchFn,env);
    const name=await validateStudentLink(tokenHash,link,academy.academy_id,fetchFn,env);
    return out(res,200,{ok:true,student_name:name});
   }
   if(action==='info'){
    if(qaPreview(env,slug))return out(res,200,{ok:true,
     academy_name:String(env.OLLI_BOOKING_QA_ACADEMY_NAME||'테스트 학원'),
     weeks:[2,3],weekdays:[1,2,3,4,5],demo:true});
    const d=await rpc('olli_booking_public_info',{p_slug:slug},fetchFn,env);
    if(d?.ok!==true)throw error('ACADEMY_NOT_FOUND',404);
    return out(res,200,{ok:true,academy_name:String(d.academy_name||''),
      weeks:Array.isArray(d.weeks)?d.weeks:[2,3],
      weekdays:Array.isArray(d.weekdays)?d.weekdays:[1,2,3,4,5]});
   }
   if(action==='slots'){
    const date=parseDate(body.date);
    if(qaPreview(env,slug))return out(res,200,{ok:true,slots:previewSlots(date),demo:true});
    const d=await rpc('olli_booking_public_slots',{p_slug:slug,p_date:date},fetchFn,env);
    return out(res,200,{ok:true,slots:Array.isArray(d?.slots)?d.slots:[]});
   }
   if(action==='month-slots'){
    const month=String(body.month||'');
    // One browser request per calendar month; the server reuses the established
    // day-slot RPC and never returns reservation names or personal information.
    let schedule;
    if(qaPreview(env,slug)){
     schedule=await collectMonthSlots({month,weeks:[2,3],weekdays:[1,2,3,4,5],
      fetchDay:async date=>previewSlots(date)});
    }else{
     const cfg=await rpc('olli_booking_public_info',{p_slug:slug},fetchFn,env);
     if(cfg?.ok!==true)throw error('ACADEMY_NOT_FOUND',404);
     schedule=await collectMonthSlots({month,weeks:cfg.weeks,weekdays:cfg.weekdays,
      fetchDay:async date=>{
       const d=await rpc('olli_booking_public_slots',{p_slug:slug,p_date:date},fetchFn,env);
       return d?.slots;
      }});
    }
    return out(res,200,{ok:true,month,slots_by_date:schedule});
   }
   if(action==='lookup'){
    // Lookup is allowed only after the parent enters both student name and
    // the confirmed guardian mobile. Never return student PII or booking data
    // until a fresh short-lived scoped token has been issued.
    if(qaPreview(env,slug))throw error('DEMO_NOT_BOOKABLE',503);
    const name=String(body.student_name||'').trim();
    const phone=String(body.guardian_phone||'').replace(/[-\s]/g,'');
    if(name.length<2||name.length>60||!DIGITS.test(phone))
      throw error('FORM_INVALID');
    const secret=authSecret(env);
    const token=crypto.randomBytes(32).toString('base64url');
    const d=await rpc('olli_booking_public_lookup',{
      p_slug:slug,p_student_name:name,p_guardian_phone:phone,
      p_session_hash:crypto.createHash('sha256').update(token).digest('hex'),
      p_ip_digest:ipDigest(req,secret,env)
    },fetchFn,env);
    if(d?.ok!==true){
      const code=['MATCH_NOT_FOUND','BOOKING_NOT_FOUND','TOO_MANY_ATTEMPTS']
        .includes(d?.code)?d.code:'BOOKING_NOT_AVAILABLE';
      const status={MATCH_NOT_FOUND:400,BOOKING_NOT_FOUND:404,
        TOO_MANY_ATTEMPTS:429}[code]||503;
      return out(res,status,{ok:false,code});
    }
    return out(res,200,{ok:true,session_token:token});
   }
   if(action==='reserve'){
    if(qaPreview(env,slug))throw error('DEMO_NOT_BOOKABLE',503);
    const name=String(body.student_name||'').trim();
    const phone=String(body.guardian_phone||'').replace(/[-\s]/g,'');
    const when=body.start_at;
    if(name.length<2||name.length>60||!DIGITS.test(phone)||
       !UUID.test(body.request_key||'')||typeof when!=='string'||!ISO.test(when)||!Number.isFinite(Date.parse(when)))
      throw error('FORM_INVALID');
    const secret=authSecret(env);
    const token=crypto.randomBytes(32).toString('base64url');
    const d=await rpc('olli_booking_public_reserve',{
     p_slug:slug,p_student_name:name,p_guardian_phone:phone,
     p_start_at:when,p_request_key:body.request_key,
     p_session_hash:crypto.createHash('sha256').update(token).digest('hex'),
     p_ip_digest:ipDigest(req,secret,env)
    },fetchFn,env);
    if(d?.ok!==true){
     const code=['MATCH_NOT_FOUND','SLOT_UNAVAILABLE','BOOKING_INVALID','TOO_MANY_ATTEMPTS','ACCESS_DENIED']
      .includes(d?.code)?d.code:'BOOKING_NOT_AVAILABLE';
     const status={MATCH_NOT_FOUND:400,SLOT_UNAVAILABLE:409,BOOKING_INVALID:400,
       TOO_MANY_ATTEMPTS:429,ACCESS_DENIED:403}[code]||503;
     return out(res,status,{ok:false,code});
    }
    return out(res,200,{ok:true,session_token:token,existing:d.existing===true});
   }
   return out(res,400,{ok:false,code:'INVALID_ACTION'});
  }catch(e){
   if(e.message==='MONTH_INVALID')return out(res,400,{ok:false,code:'MONTH_INVALID'});
   // Log only safe classifications. Never log request bodies, student/guardian details,
   // session tokens, full origins, or raw exception strings.
   if(e.code==='ORIGIN_FORBIDDEN'){
    let originMatchesHost=false,originMatchesConfigured=false,originStrictHTTPS=false;
    let forwardedHostMatchesConfigured=false;
    try{
     const received=new URL(String(req.headers?.origin));
     const configured=new URL(String(env.OLLI_BOOKING_PUBLIC_ORIGIN));
     originMatchesHost=received.host===req.headers?.host;
     originStrictHTTPS=received.protocol==='https:'&&req.headers?.origin===received.origin;
     originMatchesConfigured=received.origin===configured.origin;
     forwardedHostMatchesConfigured=req.headers?.['x-forwarded-host']===configured.host;
    }catch{}
    // Boolean-only evidence: never log the actual Origin, Host, student, or token.
    console.warn('OLLI_BOOKING_PUBLIC_ORIGIN_REJECTED',{
     originPresent:Boolean(req.headers?.origin),
     hostPresent:Boolean(req.headers?.host),
     originMatchesHost,
     originStrictHTTPS,
     originMatchesConfigured,
     configuredOriginPresent:Boolean(env.OLLI_BOOKING_PUBLIC_ORIGIN),
     vercelSystemFlagPresent:env.VERCEL==='1',
     forwardedHostPresent:Boolean(req.headers?.['x-forwarded-host']),
     forwardedHostMatchesConfigured
    });
   }else if(req.body?.action==='info'){
    console.warn('OLLI_BOOKING_PUBLIC_INFO_FAILED',{
     code:e.code||'INTERNAL_ERROR',status:e.status||500
    });
   }else if(!e.code){
    console.warn('OLLI_BOOKING_PUBLIC_REQUEST_FAILED',e?.name||'Error');
   }
   return out(res,e.status||500,{ok:false,code:e.code||'INTERNAL_ERROR'});
  }
 };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports._test={digest,fixedUrl,ipDigest};
