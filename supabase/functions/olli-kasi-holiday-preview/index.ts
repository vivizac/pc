import { createKasiTransport, KasiError } from "./kasi.ts";
import { createHandler } from "./handler.ts";

// Stage 2 is a manual, read-only operator preview. No public/client access,
// scheduled invocation, calendar write, or future-year generation.
const env=(name:string)=>Deno.env.get(name);
const serverKey=()=>env("SUPABASE_SERVICE_ROLE_KEY");
Deno.serve(createHandler({
  authorize(request) {
    const key=serverKey();
    return !!key && request.headers.get("authorization")==="Bearer "+key;
  },
  transport:createKasiTransport(env),
  async readExisting(year,month) {
    const key=serverKey(), base=env("SUPABASE_URL");
    if(!key||!base) throw new KasiError("DATABASE_NOT_CONFIGURED");
    const response=await fetch(new URL("/rest/v1/rpc/olli_kasi_holiday_preview_existing",base),{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
      headers:{"content-type":"application/json",apikey:key,authorization:"Bearer "+key},
      body:JSON.stringify({p_year:year,p_month:month}),
    });
    if(!response.ok) throw new KasiError("DATABASE_READ_FAILED");
    const result=await response.json();
    if(!Array.isArray(result)||result.some(r=>typeof r?.session_date!=="string"||typeof r?.name!=="string"||typeof r?.kind!=="string")) throw new KasiError("DATABASE_READ_FAILED");
    return result;
  },
}));
