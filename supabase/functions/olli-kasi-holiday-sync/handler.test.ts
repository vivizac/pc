import {createSyncHandler} from "./handler.ts";
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error("assertion failed");}
const req=(year=2028,month=1)=>new Request("https://example.invalid",{method:"POST",body:JSON.stringify({year,month})});
const xml=(items:string,total:number)=>`<response><header><resultCode>00</resultCode></header><body><items>${items}</items><numOfRows>100</numOfRows><pageNo>1</pageNo><totalCount>${total}</totalCount></body></response>`;
const positive=xml("<item><dateKind>01</dateKind><dateName>1월 1일</dateName><isHoliday>Y</isHoliday><locdate>20280101</locdate></item>",1);
Deno.test("only returned positive dates are written, not entire month or year",async()=>{
 const writes:unknown[]=[];
 const handler=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,transport:async()=>positive,apply:async(...args)=>{writes.push(args);}});
 eq(await (await handler(req())).json(),{ok:true,received:1});
 eq(writes,[[2028,1,[{session_date:"2028-01-01",name:"1월 1일",kind:"holiday"}]]]);
});
Deno.test("missing key, empty response and failed response are silent no-write skips",async()=>{
 let reads=0,writes=0;
 for(const mode of ["missing","empty","error","bad"]){
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>mode!=="missing",currentYear:()=>2026,
 transport:async()=>{reads++;if(mode==="error")throw Error("not available");return mode==="bad"?"<response>":xml("",0);},
 apply:async()=>{writes++;}});
 eq(await(await h(req())).json(),{ok:true,skipped:true});
 }
 eq([reads,writes],[3,0]);
});
Deno.test("auth and rolling year bounds enforced before I/O",async()=>{
 let calls=0;
 for(const authorized of [false,true]){
 const h=createSyncHandler({authorize:()=>authorized,hasKey:()=>true,currentYear:()=>2026,
 transport:async()=>{calls++;return positive;},apply:async()=>{calls++;}});
 eq((await h(req(2031))).status,authorized?400:403);
 eq((await h(req(2026))).status,authorized?400:403);
 }
 eq(calls,0);
});
Deno.test("DB error never retries or exposes diagnostics",async()=>{
 let calls=0;
 const h=createSyncHandler({authorize:()=>true,hasKey:()=>true,currentYear:()=>2026,transport:async()=>positive,apply:async()=>{calls++;throw Error("private diagnostic");}});
 eq(await(await h(req())).json(),{ok:true,skipped:true});eq(calls,1);
});
