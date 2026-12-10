import {createKasiTransport} from "../olli-kasi-holiday-preview/kasi.ts";
import {createSyncHandler,SECRET_NAME} from "./handler.ts";
const env=(name:string)=>Deno.env.get(name);
const year=()=>Number(new Intl.DateTimeFormat("en",{timeZone:"Asia/Seoul",year:"numeric"}).format(new Date()));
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
 async apply(y,m,rows){
  const key=env("SUPABASE_SERVICE_ROLE_KEY"),base=env("SUPABASE_URL");
  if(!key||!base) throw Error("Unavailable");
  const r=await fetch(new URL("/rest/v1/rpc/olli_kasi_apply_confirmed_month",base),{
   method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
   headers:{"content-type":"application/json",apikey:key,authorization:"Bearer "+key},
   body:JSON.stringify({p_year:y,p_month:m,p_holidays:rows})
  });
  if(!r.ok||(await r.json())?.ok!==true) throw Error("Unavailable");
 }
}));
