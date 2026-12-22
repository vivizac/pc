import { createResendSender, runWorker } from "./core.mjs";
const reply=(status,value)=>new Response(JSON.stringify(value),{
 status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}
});
async function equalSecret(a,b){
 const encode=new TextEncoder();
 const [x,y]=await Promise.all([crypto.subtle.digest("SHA-256",encode.encode(a)),crypto.subtle.digest("SHA-256",encode.encode(b))]);
 const left=new Uint8Array(x),right=new Uint8Array(y);
 let difference=0;for(let i=0;i<left.length;i++)difference|=left[i]^right[i];
 return difference===0;
}
// Schedule only after explicit approval. Verify-JWT can be disabled at
// deployment because this dedicated high-entropy secret authenticates callers.
export function createHandler({env,fetchFn=fetch}){
 return async request=>{
  if(request.method!=="POST")return reply(405,{ok:false});
  const secret=env("OLLI_BOOKING_EMAIL_WORKER_SECRET")||"";
  if(secret.length<32||!await equalSecret(request.headers.get("x-olli-mail-worker-secret")||"",secret))
   return reply(403,{ok:false});
  if(env("OLLI_BOOKING_EMAIL_ENABLED")!=="true")return reply(200,{ok:true,disabled:true,claimed:0});
  const key=env("SUPABASE_SERVICE_ROLE_KEY"),url=env("SUPABASE_URL");
  if(!key||!url)return reply(503,{ok:false,code:"DATABASE_NOT_CONFIGURED"});
  try{
   const sender=createResendSender({apiKey:env("RESEND_API_KEY"),from:env("OLLI_BOOKING_EMAIL_FROM"),fetchFn});
   const rpc=async(name,payload)=>{
    const response=await fetchFn(url+"/rest/v1/rpc/"+name,{method:"POST",
     headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
     body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error("RPC_FAILED");
    return response.json();
   };
   const summary=await runWorker({enabled:true,
    claim:()=>rpc("olli_booking_admin_email_claim",{p_limit:5}),
    finish:(job,outcome)=>rpc("olli_booking_admin_email_finish",{
     p_id:job.id,p_claim_token:job.claim_token,p_result:outcome.result,p_provider_id:outcome.providerId||null}),
    send:sender});
   return reply(200,{ok:true,...summary});
  }catch{return reply(503,{ok:false,code:"WORKER_UNAVAILABLE"});}
 };
}
