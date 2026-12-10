import { fetchHolidays, SECRET_NAME, validatePeriod, type Holiday, type PageTransport } from "../olli-kasi-holiday-preview/kasi.ts";
export function createSyncHandler(deps:{
 authorize:(request:Request)=>boolean; hasKey:()=>boolean;
 transport:PageTransport; currentYear:()=>number;
 apply:(year:number,month:number,rows:Holiday[])=>Promise<void>;
}) {
 const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
 return async (request:Request)=>{
  if(request.method!=="POST") return reply({ok:false},405);
  if(!deps.authorize(request)) return reply({ok:false},403);
  let period;
  try{
   const b=await request.json();period=validatePeriod(b?.year,b?.month);
   const y=deps.currentYear();
   if(period.year<Math.max(2027,y)||period.year>y+4) return reply({ok:false},400);
  }catch(_){return reply({ok:false},400);}
  if(!deps.hasKey()) return reply({ok:true,skipped:true});
  try{
   const rows=await fetchHolidays(period.year,period.month,deps.transport);
   // Empty data does not establish coverage. Never delete or mark a period complete.
   if(!rows.length) return reply({ok:true,skipped:true});
   await deps.apply(period.year,period.month,rows);
   return reply({ok:true,received:rows.length});
  }catch(_){return reply({ok:true,skipped:true});}
 };
}
export {SECRET_NAME};
