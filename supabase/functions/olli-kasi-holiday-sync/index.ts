import {createKasiTransport} from "../olli-kasi-holiday-preview/kasi.ts";
import {createSyncHandler,SECRET_NAME,type SyncJob} from "./handler.ts";
const env=(name:string)=>Deno.env.get(name);
const year=()=>Number(new Intl.DateTimeFormat("en",{timeZone:"Asia/Seoul",year:"numeric"}).format(new Date()));
async function rpc(name:string,body:unknown){
 const key=env("SUPABASE_SERVICE_ROLE_KEY"),base=env("SUPABASE_URL");
 if(!key||!base)throw Error("Unavailable");
 const r=await fetch(new URL("/rest/v1/rpc/"+name,base),{
  method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
  headers:{"content-type":"application/json",apikey:key,authorization:"Bearer "+key},
  body:JSON.stringify(body)
 });
 if(!r.ok)throw Error("Unavailable");
 const result=await r.json();
 if(result?.ok!==true)throw Error("Unavailable");
 return result;
}
Deno.serve(createSyncHandler({
 authorize(request){
  const expected=env("OLLI_KASI_CRON_TOKEN");
  const supplied=request.headers.get("x-olli-cron-token");
  if(!expected||expected.length<32||!supplied||supplied.length!==expected.length) return false;
  let diff=0;for(let i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^supplied.charCodeAt(i);
  return diff===0;
 },
 hasKey:()=>!!env(SECRET_NAME)?.trim(),
 currentYear:year,
 transport:createKasiTransport(env),
 async claim(){
  const result=await rpc("olli_kasi_claim_sync_job",{});
  const job=result.job;
  if(job===null)return null;
  if(!Number.isInteger(job?.year)||!Number.isInteger(job?.month)||typeof job?.lease!=="string")throw Error("Unavailable");
  return job as SyncJob;
 },
 async finish(job,rows,error){
  await rpc("olli_kasi_finish_sync_job",{p_year:job.year,p_month:job.month,p_lease:job.lease,p_holidays:rows,p_error:error});
 }
}));
