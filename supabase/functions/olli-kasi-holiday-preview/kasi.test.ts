import {createKasiTransport, fetchHolidays, KasiError, parsePage, SECRET_NAME} from "./kasi.ts";
import {createHandler} from "./handler.ts";
function equal(actual:unknown,expected:unknown) {
  if(JSON.stringify(actual)!==JSON.stringify(expected)) throw new Error("Assertion failed");
}
async function rejects(fn:()=>unknown,code:string) {
  try {await fn();} catch(e) {equal(e instanceof KasiError?e.code:null,code);return;}
  throw new Error("Expected rejection");
}
const period={year:2027,month:2};
const item=(date:string,name:string,flag="Y",kind="01")=>`<item><dateKind>${kind}</dateKind><dateName>${name}</dateName><isHoliday>${flag}</isHoliday><locdate>${date}</locdate><seq>1</seq></item>`;
const page=(items:string,total:number,rows=100,pageNo=1,code="00")=>`<?xml version="1.0" encoding="UTF-8"?><response><header><resultCode>${code}</resultCode><resultMsg>OK</resultMsg></header><body><items>${items}</items><numOfRows>${rows}</numOfRows><pageNo>${pageNo}</pageNo><totalCount>${total}</totalCount></body></response>`;
Deno.test("official XML: holidays, weekend dates, escaped labels, non-holiday filtering",async()=>{
 const result=await fetchHolidays(2027,2,async()=>page(item("20270207","설날")+item("20270209","대체공휴일(설날)")+item("20270214","기념일","N","02")+item("20270215","기념일","Y","02")+item("20270207","설날 &amp; 연휴"),5));
 equal(result,[{session_date:"2027-02-07",name:"설날 / 설날 & 연휴",kind:"holiday"},{session_date:"2027-02-09",name:"대체공휴일(설날)",kind:"substitute"}]);
});
Deno.test("pagination and duplicate dates",async()=>{
 const calls:number[]=[];
 const result=await fetchHolidays(2027,2,async(_,p)=>{calls.push(p);return page(item("20270207","설날"),2,1,p);});
 equal(calls,[1,2]);equal(result.length,1);
});
Deno.test("empty month is valid, not a deletion instruction",async()=>{
 equal(await fetchHolidays(2027,2,async()=>page("",0)),[]);
 equal(parsePage(page("",0).replace("<items></items>","<items/>"),period,1).holidays,[]);
});
Deno.test("gateway errors, invalid dates, truncated pages and unsafe XML are rejected",async()=>{
 await rejects(()=>parsePage(page("",0,100,1,"30"),period,1),"INVALID_SERVICE_KEY");
 await rejects(()=>parsePage("<OpenAPI_ServiceResponse/>",period,1),"INVALID_RESPONSE");
 await rejects(()=>parsePage(page(item("20270230","오류"),1),period,1),"INVALID_RESPONSE");
 await rejects(()=>parsePage(page(item("20270301","3·1절"),1),period,1),"INVALID_RESPONSE");
 await rejects(()=>parsePage(page(item("20270207","설날"),2),period,1),"INCOMPLETE_RESPONSE");
 await rejects(()=>parsePage("<!DOCTYPE response [<!ENTITY x 'x'>]><response/>",period,1),"INVALID_RESPONSE");
 await rejects(()=>parsePage("<response>",period,1),"INVALID_RESPONSE");
});
Deno.test("missing environment secret never calls fetch; no substitute credentials",async()=>{
 let calls=0; const names:string[]=[];
 const transport=createKasiTransport(name=>{names.push(name);return undefined;},()=>{calls++;throw Error("must not fetch");});
 await rejects(()=>transport(period,1),"MISSING_SERVICE_KEY");equal(calls,0);equal(names,[SECRET_NAME]);
});
Deno.test("manual handler rejects unauthenticated/invalid requests before any I/O",async()=>{
 let calls=0;
 const handler=createHandler({authorize:()=>false,transport:async()=>{calls++;return "";},readExisting:async()=>{calls++;return [];}});
 equal((await handler(new Request("https://example.invalid",{method:"POST",body:JSON.stringify(period)}))).status,403);
 equal(calls,0);
 const authorized=createHandler({authorize:()=>true,transport:async()=>{calls++;return "";},readExisting:async()=>{calls++;return [];}});
 equal((await authorized(new Request("https://example.invalid",{method:"POST",body:JSON.stringify({year:2027,month:13})}))).status,400);equal(calls,0);
});
Deno.test("preview compares dates without mutating calendar, preserves existing-only candidates",async()=>{
 const existing=[{session_date:"2027-02-07",name:"설날 연휴",kind:"holiday"},{session_date:"2027-02-08",name:"설날 연휴",kind:"holiday"}];
 const before=JSON.stringify(existing);
 const handler=createHandler({authorize:()=>true,transport:async()=>page(item("20270207","설날")+item("20270209","대체공휴일(설날)"),2),readExisting:async(y,m)=>{equal([y,m],[2027,2]);return existing;}});
 const response=await handler(new Request("https://example.invalid",{method:"POST",body:JSON.stringify(period)}));
 const result=await response.json();equal(response.status,200);equal(result.mode,"preview_only");
 equal(result.new_dates.map((r:{session_date:string})=>r.session_date),["2027-02-09"]);
 equal(result.existing_only.map((r:{session_date:string})=>r.session_date),["2027-02-08"]);
 equal(result.differing_labels.length,1);equal(JSON.stringify(existing),before);
});
Deno.test("upstream failure does not read the DB or disclose raw exceptions",async()=>{
 let reads=0;
 const handler=createHandler({authorize:()=>true,transport:async()=>{throw Error("private diagnostic");},readExisting:async()=>{reads++;return [];}});
 const response=await handler(new Request("https://example.invalid",{method:"POST",body:JSON.stringify(period)}));
 equal(response.status,502);equal(await response.json(),{ok:false,code:"PREVIEW_FAILED"});equal(reads,0);
});

Deno.test("official gateway codes and empty data are distinguished",async()=>{
 const gateway=(code:string)=>`<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>${code}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`;
 for(const code of ["20","21","30","32","33"]) await rejects(()=>parsePage(gateway(code),period,1),"INVALID_SERVICE_KEY");
 await rejects(()=>parsePage(gateway("22"),period,1),"RATE_LIMIT");
 await rejects(()=>parsePage(page("",0,100,1,"02"),period,1),"UPSTREAM_UNAVAILABLE");
 equal(parsePage(gateway("03"),period,1).holidays,[]);
});
Deno.test("partial second page never yields a successful month",async()=>{
 await rejects(()=>fetchHolidays(2027,2,async(_,p)=>p===1?page(item("20270207","설날"),2,1,1):page("",2,1,2)),"INCOMPLETE_RESPONSE");
});

Deno.test("expiry code 31 distinct from invalid credentials in both gateway shapes",async()=>{
 await rejects(()=>parsePage(page("",0,100,1,"31"),period,1),"API_EXPIRED");
 await rejects(()=>parsePage("<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>31</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>",period,1),"API_EXPIRED");
 const handler=createHandler({authorize:()=>true,transport:async()=>page("",0,100,1,"31"),readExisting:async()=>{throw Error("must not read");}});
 const r=await handler(new Request("https://example.invalid",{method:"POST",body:JSON.stringify(period)}));
 equal(r.status,502);equal(await r.json(),{ok:false,code:"API_EXPIRED"});
});
