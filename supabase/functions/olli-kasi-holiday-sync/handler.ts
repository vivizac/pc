import { fetchHolidays, KasiError, SECRET_NAME, validatePeriod, type Holiday, type PageTransport } from "../olli-kasi-holiday-preview/kasi.ts";
export type SyncJob={year:number;month:number;lease:string};
export type SyncError="SETUP_INCOMPLETE"|"INVALID_SERVICE_KEY"|"API_EXPIRED"|"RATE_LIMIT"|"INVALID_RESPONSE"|"NETWORK_ERROR"|"PARTIAL_RESPONSE"|"DATABASE_ERROR";
export function classifySyncError(e:unknown):SyncError{
 const code=e instanceof KasiError?e.code:"UPSTREAM_UNAVAILABLE";
 if(code==="MISSING_SERVICE_KEY")return "SETUP_INCOMPLETE";
 if(code==="API_EXPIRED")return "API_EXPIRED";
 if(code==="INVALID_SERVICE_KEY")return "INVALID_SERVICE_KEY";
 if(code==="RATE_LIMIT")return "RATE_LIMIT";
 if(code==="INCOMPLETE_RESPONSE")return "PARTIAL_RESPONSE";
 if(["TIMEOUT","UPSTREAM_UNAVAILABLE","UPSTREAM_HTTP_ERROR"].includes(code))return "NETWORK_ERROR";
 return "INVALID_RESPONSE";
}
export function createSyncHandler(deps:{
 authorize:(request:Request)=>boolean; hasKey:()=>boolean;
 transport:PageTransport; currentYear:()=>number;
 claim:()=>Promise<SyncJob|null>;
 finish:(job:SyncJob,rows:Holiday[]|null,error:SyncError|null)=>Promise<void>;
}) {
 const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
 return async (request:Request)=>{
  if(request.method!=="POST") return reply({ok:false},405);
  if(!deps.authorize(request)) return reply({ok:false},403);
  if(!deps.hasKey()) return reply({ok:true,skipped:true});
  // All period selection is server-side; callers cannot bypass queue backoff.
  let job:SyncJob|null;
  try{job=await deps.claim();}catch(_){return reply({ok:false,code:"DATABASE_ERROR"},503);}
  if(!job)return reply({ok:true,skipped:true});
  let rows:Holiday[]|null=null,error:SyncError|null=null;
  try{
   const period=validatePeriod(job.year,job.month),y=deps.currentYear();
   if(period.year<Math.max(2027,y)||period.year>y+4)throw new KasiError("INVALID_PERIOD");
   rows=await fetchHolidays(period.year,period.month,deps.transport);
  }catch(e){error=classifySyncError(e);}
  // The database finalizes only the matching lease and commits a complete
  // validated month. Empty data completes a check, not a coverage assertion.
  try{await deps.finish(job,rows,error);}
  catch(_){return reply({ok:false,code:"DATABASE_ERROR"},503);}
  return error?reply({ok:true,skipped:true,code:error}):reply({ok:true,received:rows?.length??0});
 };
}
export {SECRET_NAME};
