import { fetchHolidays, KasiError, validatePeriod, type Holiday, type PageTransport } from "./kasi.ts";
type Existing = {session_date:string; name:string; kind:string};
export function createHandler(deps:{
  authorize:(request:Request)=>boolean;
  transport:PageTransport;
  readExisting:(year:number,month:number)=>Promise<Existing[]>;
}) {
  const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
  return async (request:Request):Promise<Response> => {
    if(request.method!=="POST") return reply({ok:false,code:"METHOD_NOT_ALLOWED"},405);
    if(!deps.authorize(request)) return reply({ok:false,code:"FORBIDDEN"},403);
    let period;
    try {
      const body=await request.json();
      period=validatePeriod(body?.year,body?.month);
    } catch (_) { return reply({ok:false,code:"INVALID_PERIOD"},400); }
    try {
      const holidays:Holiday[]=await fetchHolidays(period.year,period.month,deps.transport);
      const existing=await deps.readExisting(period.year,period.month);
      const byDate=new Map(existing.map(row=>[row.session_date,row]));
      const dates=new Set(holidays.map(row=>row.session_date));
      return reply({ok:true,mode:"preview_only",...period,holidays,
        new_dates:holidays.filter(row=>!byDate.has(row.session_date)),
        differing_labels:holidays.filter(row=>{const old=byDate.get(row.session_date);return old&&(old.name!==row.name||old.kind!==row.kind);}),
        existing_only:existing.filter(row=>!dates.has(row.session_date)),
      });
    } catch(e) {
      const code=e instanceof KasiError?e.code:"PREVIEW_FAILED";
      return reply({ok:false,code},code==="MISSING_SERVICE_KEY"?503:502);
    }
  };
}
