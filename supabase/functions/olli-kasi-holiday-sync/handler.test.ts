import {createSyncHandler,classifySyncError,type SyncError} from "./handler.ts";
import {KasiError} from "../olli-kasi-holiday-preview/kasi.ts";
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error("assertion failed: "+JSON.stringify(a)+" != "+JSON.stringify(b));}
const req=()=>new Request("https://example.invalid",{method:"POST",body:"{}"});
const job={year:2028,month:1,lease:"fixture-lease"};
const xml=(items:string,total:number)=>`<response><header><resultCode>00</resultCode></header><body><items>${items}</items><numOfRows>100</numOfRows><pageNo>1</pageNo><totalCount>${total}</totalCount></body></response>`;
const positive=xml("<item><dateKind>01</dateKind><dateName>1월 1일</dateName><isHoliday>Y</isHoliday><locdate>20280101</locdate></item>",1);
Deno.test("only returned positive dates are finalized for the claimed month",async()=>{
 const writes:unknown[]=[];
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,transport:async()=>positive,claim:async()=>job,finish:async(...args)=>{writes.push(args);}});
 eq(await(await h(req())).json(),{ok:true,received:1});
 eq(writes,[[job,[{session_date:"2028-01-01",name:"1월 1일",kind:"holiday"}],null]]);
});
Deno.test("setup incomplete and unauthorized requests never claim or call upstream",async()=>{
 let calls=0;
 for(const authorized of [false,true]){
 const h=createSyncHandler({authorize:()=>authorized,hasKey:()=>false,currentYear:()=>2026,transport:async()=>{calls++;return positive;},claim:async()=>{calls++;return job;},finish:async()=>{calls++;}});
 eq((await h(req())).status,authorized?200:403);
 }
 eq(calls,0);
});
Deno.test("error categories reach DB without any holiday writes or raw diagnostic",async()=>{
 for(const [raw,expected] of [["MISSING_SERVICE_KEY","SETUP_INCOMPLETE"],["INVALID_SERVICE_KEY","INVALID_SERVICE_KEY"],["API_EXPIRED","API_EXPIRED"],["RATE_LIMIT","RATE_LIMIT"],["INVALID_RESPONSE","INVALID_RESPONSE"],["TIMEOUT","NETWORK_ERROR"],["UPSTREAM_UNAVAILABLE","NETWORK_ERROR"],["INCOMPLETE_RESPONSE","PARTIAL_RESPONSE"]]){
 const writes:unknown[]=[];
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,claim:async()=>job,transport:async()=>{throw new KasiError(raw);},finish:async(...args)=>{writes.push(args);}});
 eq(await(await h(req())).json(),{ok:true,skipped:true,code:expected});
 eq(writes,[[job,null,expected]]);
 }
 eq(classifySyncError(Error("private diagnostic")),"NETWORK_ERROR");
});
Deno.test("valid empty response completes the check without any confirmed date",async()=>{
 const writes:unknown[]=[];
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,claim:async()=>job,transport:async()=>xml("",0),finish:async(...args)=>{writes.push(args);}});
 eq(await(await h(req())).json(),{ok:true,received:0});eq(writes,[[job,[],null]]);
});
Deno.test("blocked/no due job does not fetch or finalize",async()=>{
 let calls=0;
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,claim:async()=>null,transport:async()=>{calls++;return positive;},finish:async()=>{calls++;}});
 eq(await(await h(req())).json(),{ok:true,skipped:true});eq(calls,0);
});
Deno.test("database finish failure is not an upstream failure or a second write",async()=>{
 let calls=0;
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,claim:async()=>job,transport:async()=>positive,finish:async()=>{calls++;throw Error("private diagnostic");}});
 const r=await h(req());eq(r.status,503);eq(await r.json(),{ok:false,code:"DATABASE_ERROR"});eq(calls,1);
});

Deno.test("actual gateway expiry reaches the owner notice pipeline without writing holiday rows",async()=>{
 const writes:unknown[]=[];
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,claim:async()=>job,transport:async()=>"<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>31</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>",finish:async(...args)=>{writes.push(args);}});
 eq(await(await h(req())).json(),{ok:true,skipped:true,code:"API_EXPIRED"});
 eq(writes,[[job,null,"API_EXPIRED"]]);
});
