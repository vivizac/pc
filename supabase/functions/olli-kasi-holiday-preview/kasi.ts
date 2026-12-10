import { SaxesParser } from "npm:saxes@6.0.0";

export const KASI_ENDPOINT = "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo";
export const SECRET_NAME = "KASI_SPECIAL_DAY_SERVICE_KEY";
export type Holiday = { session_date: string; name: string; kind: "holiday" | "substitute" | "election" };
type Period = { year: number; month: number };
type XmlNode = { name: string; text: string; children: XmlNode[] };
export class KasiError extends Error {
  constructor(public code: string) { super(code); }
}
function fail(code: string): never { throw new KasiError(code); }
export function validatePeriod(year: unknown, month: unknown): Period {
  if (typeof year !== "number" || !Number.isInteger(year) || year < 1900 || year > 2100 ||
      typeof month !== "number" || !Number.isInteger(month) || month < 1 || month > 12) fail("INVALID_PERIOD");
  return {year, month};
}
function xmlTree(xml: string): XmlNode {
  if (xml.length > 262144) fail("INVALID_RESPONSE");
  const root: XmlNode = {name:"",text:"",children:[]};
  const stack = [root];
  const parser = new SaxesParser();
  parser.on("doctype", () => fail("INVALID_RESPONSE"));
  parser.on("error", () => fail("INVALID_RESPONSE"));
  parser.on("opentag", (tag) => {
    if (stack.length > 16) fail("INVALID_RESPONSE");
    const node = {name:tag.name,text:"",children:[]};
    stack[stack.length-1].children.push(node); stack.push(node);
  });
  parser.on("text", t => { stack[stack.length-1].text += t; });
  parser.on("cdata", t => { stack[stack.length-1].text += t; });
  parser.on("closetag", () => { stack.pop(); });
  try { parser.write(xml).close(); } catch (_) { fail("INVALID_RESPONSE"); }
  if (root.children.length !== 1) fail("INVALID_RESPONSE");
  return root.children[0];
}
function child(node: XmlNode, name: string): XmlNode {
  const found = node.children.filter(n => n.name === name);
  if (found.length !== 1) fail("INVALID_RESPONSE");
  return found[0];
}
function value(node: XmlNode, name: string): string {
  const n = child(node,name);
  if (n.children.length) fail("INVALID_RESPONSE");
  return n.text.trim();
}
function integer(node: XmlNode, name: string): number {
  const s=value(node,name);
  if (!/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) fail("INVALID_RESPONSE");
  return Number(s);
}
// data.go.kr standard gateway codes; never forward resultMsg or the raw body.
function gatewayCode(code:string): string {
  if (code==="03") return "NO_DATA";
  if (code==="22") return "RATE_LIMIT";
  if (code==="31") return "API_EXPIRED";
  if (["20","21","30","32","33"].includes(code)) return "INVALID_SERVICE_KEY";
  if (["01","02","04","05"].includes(code)) return "UPSTREAM_UNAVAILABLE";
  return "INVALID_RESPONSE";
}
function gatewayError(root:XmlNode): string | null {
  if(root.name==="OpenAPI_ServiceResponse") return gatewayCode(value(child(root,"cmmMsgHeader"),"returnReasonCode"));
  if(root.name==="response"){
    const code=value(child(root,"header"),"resultCode");
    return code==="00"?null:gatewayCode(code);
  }
  return "INVALID_RESPONSE";
}
export function parsePage(xml: string, period: Period, page: number) {
  const root = xmlTree(xml);
  const error=gatewayError(root);
  if(error==="NO_DATA") return {total:0,rows:100,holidays:[] as Holiday[]};
  if(error) fail(error);
  const body = child(root,"body");
  const total = integer(body,"totalCount");
  const rows = integer(body,"numOfRows");
  if (integer(body,"pageNo") !== page || rows < 1 || rows > 100 || total > 1000) fail("INVALID_RESPONSE");
  const containers = body.children.filter(n=>n.name==="items");
  if (containers.length > 1) fail("INVALID_RESPONSE");
  if (total > 0 && containers.length !== 1) fail("INCOMPLETE_RESPONSE");
  const items = containers[0]?.children ?? [];
  const expected = Math.max(0,Math.min(rows,total-(page-1)*rows));
  if (items.length !== expected || items.some(n=>n.name!=="item")) fail("INCOMPLETE_RESPONSE");
  const holidays: Holiday[] = [];
  for (const item of items) {
    const flag = value(item,"isHoliday"), kind = value(item,"dateKind");
    if (!["Y","N"].includes(flag) || !/^\d{2}$/.test(kind)) fail("INVALID_RESPONSE");
    const raw = value(item,"locdate"), name=value(item,"dateName");
    if (!/^\d{8}$/.test(raw) || !name || name.length > 100 || /[\x00-\x1f]/.test(name)) fail("INVALID_RESPONSE");
    const date = raw.slice(0,4)+"-"+raw.slice(4,6)+"-"+raw.slice(6);
    const ms = Date.parse(date+"T00:00:00Z");
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10)!==date ||
        Number(raw.slice(0,4))!==period.year || Number(raw.slice(4,6))!==period.month) fail("INVALID_RESPONSE");
    if (flag !== "Y" || kind !== "01") continue;
    holidays.push({session_date:date,name,kind:name.includes("대체공휴일")?"substitute":/선거/.test(name)?"election":"holiday"});
  }
  return {total,rows,holidays};
}
export type PageTransport = (period: Period, page: number) => Promise<string>;
export function createKasiTransport(readSecret: (name: string)=>string|undefined, fetcher: typeof fetch = fetch): PageTransport {
  return async (period,page) => {
    // The decoded service key is supplied only by the server environment.
    const serviceKey=readSecret(SECRET_NAME)?.trim();
    if (!serviceKey) fail("MISSING_SERVICE_KEY");
    const url=new URL(KASI_ENDPOINT);
    url.searchParams.set("ServiceKey",serviceKey);
    url.searchParams.set("solYear",String(period.year));
    url.searchParams.set("solMonth",String(period.month).padStart(2,"0"));
    url.searchParams.set("pageNo",String(page));
    url.searchParams.set("numOfRows","100");
    try {
      const response=await fetcher(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(10000),headers:{accept:"application/xml,text/xml"}});
      if(response.status===429) fail("RATE_LIMIT");
      const reader=response.body?.getReader();
      if (!reader) fail("INVALID_RESPONSE");
      const decoder=new TextDecoder("utf-8",{fatal:true}); let result="", bytes=0;
      try {
        while (true) {
          const {done,value}=await reader.read(); if(done) break;
          bytes+=value.byteLength; if(bytes>262144) { await reader.cancel(); fail("INVALID_RESPONSE"); }
          try {result+=decoder.decode(value,{stream:true});} catch (_) {fail("INVALID_RESPONSE");}
        }
        try {result+=decoder.decode();} catch (_) {fail("INVALID_RESPONSE");}
        if(!response.ok){
          let code:string|null=null;
          try {code=gatewayError(xmlTree(result));} catch (_) {}
          if(code==="RATE_LIMIT"||code==="INVALID_SERVICE_KEY"||code==="API_EXPIRED") fail(code);
          if(response.status===401||response.status===403) fail("INVALID_SERVICE_KEY");
          if(response.status>=500) fail("UPSTREAM_UNAVAILABLE");
          if(code==="NO_DATA") return result;
          fail("INVALID_RESPONSE");
        }
        return result;
      } finally { reader.releaseLock(); }
    } catch (e) {
      // Never return or log request URLs, raw response bodies, or network errors.
      if(e instanceof KasiError) throw e;
      if(e instanceof Error && (e.name==="TimeoutError"||e.name==="AbortError")) fail("TIMEOUT");
      fail("UPSTREAM_UNAVAILABLE");
    }
  };
}
export async function fetchHolidays(year: unknown, month: unknown, transport: PageTransport): Promise<Holiday[]> {
  const period=validatePeriod(year,month);
  const first=parsePage(await transport(period,1),period,1);
  const pages=Math.max(1,Math.ceil(first.total/first.rows));
  if (pages>10) fail("INCOMPLETE_RESPONSE");
  const all=[...first.holidays];
  for(let page=2;page<=pages;page++){
    const next=parsePage(await transport(period,page),period,page);
    if(next.total!==first.total || next.rows!==first.rows) fail("INCOMPLETE_RESPONSE");
    all.push(...next.holidays);
  }
  // Multiple official labels on a date must not create duplicate global dates.
  const byDate=new Map<string,Holiday[]>();
  for(const row of all) byDate.set(row.session_date,[...(byDate.get(row.session_date)??[]),row]);
  return [...byDate].sort(([a],[b])=>a.localeCompare(b)).map(([session_date,rows])=>({
    session_date,name:[...new Set(rows.map(r=>r.name))].sort().join(" / "),
    kind:rows.some(r=>r.kind==="substitute")?"substitute":rows.some(r=>r.kind==="election")?"election":"holiday",
  }));
}
