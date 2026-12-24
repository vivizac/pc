// Shared testable worker: no real sending unless BOTH the deployment gate
// and the academy DB settings are enabled. All credentials remain server-side.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mail=/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const subject={created:'[올리] 정기상담 예약',rescheduled:'[올리] 정기상담 일정 변경',cancelled:'[올리] 정기상담 취소'};
const formatter=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function date(value){
 const d=new Date(value);
 if(typeof value!=='string'||!Number.isFinite(d.getTime()))throw Error('INVALID_DATE');
 const f=Object.fromEntries(formatter.formatToParts(d).map(p=>[p.type,p.value]));
 return f.year+'년 '+f.month+'월 '+f.day+'일('+f.weekday+') '+f.hour+':'+f.minute;
}
export function composeEmail(job){
 if(!Object.hasOwn(subject,job.action)||!uuid.test(job.id||'')||typeof job.recipient!=='string'||!mail.test(job.recipient)||job.recipient.length>254)throw Error('INVALID_JOB');
 const name=typeof job.student_name==='string'?job.student_name.replace(/[\r\n\t]+/g,' ').trim():'';
 if(!name)throw Error('INVALID_NAME');
 const text='학생 이름: '+name+'\n'+(job.action==='rescheduled'?
  '이전 상담 일시: '+date(job.previous_start_at)+'\n새 상담 일시: '+date(job.start_at):
  '상담 일시: '+date(job.start_at));
 return {to:[job.recipient],subject:subject[job.action],text};
}
export function createResendSender({apiKey,from,fetchFn=fetch}){
 if(typeof apiKey!=='string'||!apiKey||typeof from!=='string'||!from.trim())throw Error('SENDER_NOT_CONFIGURED');
 return async(job,message)=>{
  let response;
  try{response=await fetchFn('https://api.resend.com/emails',{method:'POST',
    headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':'olli-regular-consultation/'+job.id},
    body:JSON.stringify({from,...message}),signal:AbortSignal.timeout(10000),redirect:'error'});}
  catch{return {result:'retry'};}
  if(!response.ok){
   // 409 may mean an identical key is currently processing. A mismatched
   // payload will keep failing and stop at the bounded retry limit.
   return {result:response.status===408||response.status===409||response.status===429||response.status>=500?'retry':'rejected'};
  }
  const data=await response.json().catch(()=>null);
  return typeof data?.id==='string'&&data.id.length<=128?{result:'accepted',providerId:data.id}:{result:'retry'};
 };
}
export async function runWorker({enabled,claim,finish,send}){
 if(enabled!==true)return {disabled:true,claimed:0};
 const jobs=await claim();
 if(!Array.isArray(jobs)||jobs.length>5)throw Error('INVALID_CLAIM');
 const summary={disabled:false,claimed:jobs.length,accepted:0,retry:0,rejected:0,unconfirmed:0};
 for(const job of jobs){
  let outcome;
  try{
   if(!uuid.test(job.claim_token||''))throw Error('INVALID_CLAIM_TOKEN');
   const message=composeEmail(job);
   try{outcome=await send(job,message);}catch{outcome={result:'retry'};}
   if(!['accepted','retry','rejected'].includes(outcome?.result))outcome={result:'retry'};
   if(outcome.result==='accepted'&&(!outcome.providerId||typeof outcome.providerId!=='string'))outcome={result:'retry'};
  }catch{outcome={result:'rejected'};}
  // If recording acceptance fails, lease reclaim retries with the same
  // provider key; never generate a different key for the same job.
  try{
   const recorded=await finish(job,outcome);
   if(recorded===true)summary[outcome.result]++;
   else summary.unconfirmed++;
  }catch{summary.unconfirmed++;}
 }
 return summary;
}
