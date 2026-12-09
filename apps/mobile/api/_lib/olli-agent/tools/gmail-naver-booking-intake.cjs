'use strict';

const { createHash }=require('node:crypto');
const { callSupabaseRpc }=require('../supabase-rpc.cjs');

const BASE='https://gmail.googleapis.com/gmail/v1/users/me/messages';
const MAX_PAGE=25;
const KEY=/^[a-zA-Z0-9_-]{1,128}$/;
const SENDER=/^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}$/i;
const TYPES={
  request:['예약 신청','신규 예약','예약 접수'],
  confirmation:['예약 확정'],
  change:['예약 변경','예약 일정 변경'],
  cancellation:['예약 취소'],
};
const COPY={
  request:'네이버 예약 신청 알림이 도착했어요.',
  confirmation:'네이버 예약 확정 알림이 도착했어요.',
  change:'네이버 예약 변경 알림이 도착했어요.',
  cancellation:'네이버 예약 취소 알림이 도착했어요.',
};

function sha(value){return createHash('sha256').update(value).digest('hex');}
function address(value){
  const s=String(value||'').trim();
  const named=s.match(/^[^<>]*<([^<>]+)>$/);
  const result=(named?named[1]:s).trim().toLowerCase();
  return SENDER.test(result)?result:'';
}
function header(headers,name){
  const matching=headers.filter(h=>typeof h?.name==='string'&&h.name.toLowerCase()===name);
  return matching.length===1&&typeof matching[0].value==='string'&&matching[0].value.length<=512
    ? matching[0].value :'';
}

// Mail classification only: From can be spoofed, so never treat this as the reservation record.
// Do not retain subject/From text, links, body, names, age, or identifiers from the subject.
function parseNaverBookingMetadata(message,{ labelId, sender }={}){
  const configuredSender=String(sender||'').trim().toLowerCase();
  if(!KEY.test(labelId||'')||!SENDER.test(configuredSender)||!KEY.test(message?.id||'')||
    !Array.isArray(message.labelIds)||!message.labelIds.includes(labelId)||
    !Array.isArray(message.payload?.headers)||message.payload.headers.length>15) return null;
  const headers=message.payload.headers;
  if(address(header(headers,'from'))!==configuredSender) return null;
  const rawSubject=header(headers,'subject');
  if(/[\r\n]/.test(rawSubject)) return null;
  const subject=rawSubject.replace(/\s+/g,' ').trim();
  const marker=subject.match(/^\[(?:네이버 예약|네이버예약)\]\s*(.+)$/);
  if(!marker) return null;
  const text=marker[1];
  const kinds=new Set(Object.entries(TYPES).filter(([,words])=>words.some(word=>new RegExp(
    '(?:^|[\\s(·:])'+word+'(?=$|[\\s)·:!]|되었|됐|되었습니다|했습니다)','u'
  ).test(text))).map(([name])=>name));
  // A notice can put the customer context before the status. Keep that prefix private
  // and accept only a complete reservation-status phrase at the end.
  const observed=[
    ['confirmation',/(?:^|\s)예약이\s+확정\s*(?:되었습니다|됐습니다)[.!。]?$/u],
    ['change',/(?:^|\s)예약을\s+변경\s*(?:했습니다|하였습니다|하셨습니다)[.!。]?$/u],
    ['cancellation',/(?:^|\s)예약을\s+취소\s*(?:했습니다|하였습니다|하셨습니다)[.!。]?$/u],
  ];
  const observedKinds=observed.filter(([,pattern])=>pattern.test(text)).map(([name])=>name);
  for(const kind of observedKinds) kinds.add(kind);
  if(kinds.size!==1) return null;
  const [kind]=kinds;
  if(!observedKinds.includes(kind) && !TYPES[kind].some(word=>text.startsWith(word)&&(
    text.length===word.length||/^[\s·:!(]|^되었|^됐|^했습니다/.test(text.slice(word.length))
  ))) return null;
  const received=String(message.internalDate||'');
  const millis=/^\d{13}$/.test(received)?Number(received):0;
  if(millis<946684800000 || millis>=4102444800000) return null;
  return {
    kind:'naver_booking_notice',
    source:'gmail_naver_notice',
    noticeKind:kind,
    noticeReceivedAt:new Date(millis).toISOString(),
    detailsVerified:false,
    status:'needs_review',
    reason:'booking_details_missing',
    message:COPY[kind]+' 학생·상담 일정 등 예약 상세는 확인되지 않았어요.',
    slots:[],
    booked:false,
    sent:false,
    requiresStaffReview:true,
  };
}

function gmailInputAllowed({requestContext,config,accessToken,pageToken=''}){
  return Boolean(requestContext?.academyId&&requestContext?.sessionToken&&
    ['owner','manager'].includes(requestContext.memberRole)&&
    config?.academyId===requestContext.academyId&&
    KEY.test(config?.labelId||'')&&KEY.test(config?.sourceKey||'')&&
    SENDER.test(config?.sender||'')&&
    typeof accessToken==='string'&&accessToken.length>0&&accessToken.length<=4096&&
    !/[\r\n]/.test(accessToken)&&typeof pageToken==='string'&&pageToken.length<=1024);
}

function createGmailMetadataReader({accessToken,fetchFn=fetch}){
  return async function read(url,{allowMissing=false,hasPageToken=false}={}){
    const result=await fetchFn(url,{
      method:'GET',headers:{Authorization:'Bearer '+accessToken},redirect:'error',
      signal:AbortSignal.timeout(8000),
    });
    if(allowMissing && result.status===404) return null;
    if(hasPageToken && result.status===400) {
      const invalid=await result.json().catch(()=>null);
      if(invalid?.error?.errors?.some?.(e=>e?.reason==='invalid' && e?.location==='pageToken') ||
        /invalid page token/i.test(invalid?.error?.message||'')) {
        throw Object.assign(new Error('Expired cursor'),{code:'GMAIL_INVALID_PAGE_TOKEN'});
      }
    }
    if(!result.ok) throw new Error('Gmail read unavailable');
    return result.json();
  };
}

async function stageGmailNoticeIds(ids,{config,requestContext,read,callRpc=callSupabaseRpc,isPaused=()=>false}){
  const state={savedOrSeen:0,ignored:0,nextPageToken:null};
  if(!Array.isArray(ids)||ids.length>MAX_PAGE||ids.some(id=>typeof id!=='string'||!KEY.test(id))){
    return {...state,status:'source_unavailable'};
  }
  for(const id of new Set(ids)){
    if(await isPaused()) return {...state,status:'paused'};
    let draft;
    try{
      const url=new URL(BASE+'/'+encodeURIComponent(id));
      url.searchParams.set('format','metadata');
      url.searchParams.append('metadataHeaders','From');
      url.searchParams.append('metadataHeaders','Subject');
      url.searchParams.set('fields','id,labelIds,internalDate,payload(headers)');
      const raw=await read(url,{allowMissing:true});
      draft=raw?.id===id?parseNaverBookingMetadata(raw,config):null;
    }catch(_){return {...state,status:'source_unavailable'};}
    if(!draft){state.ignored++;continue;}
    if(await isPaused()) return {...state,status:'paused'};
    try{
      const result=await callRpc('olli_automation_review_inbox',{
        p_session_token:requestContext.sessionToken,
        p_academy_id:requestContext.academyId,
        p_action:'save',
        p_event_key:sha('gmail_naver_notice:'+config.sourceKey+':'+id),
        p_revision:1,
        p_fingerprint:sha(JSON.stringify(draft)),
        p_draft:draft,
      });
      if(result?.code==='EVENT_CONFLICT'){
        state.ignored++;
        continue; // Existing mail's review must never be reset by parser or configuration changes.
      }
      if(result?.ok!==true) throw new Error('Review unavailable');
      state.savedOrSeen++;
    }catch(_){return {...state,status:'review_unavailable'};}
  }
  return {...state,status:'complete'};
}

// Full label scan for a new or expired history cursor.
async function runGmailNaverIntakePage({
  requestContext, config, accessToken, fetchFn=fetch, callRpc=callSupabaseRpc,
  pageToken='', isPaused=()=>false,
}={}){
  const state={ savedOrSeen:0, ignored:0, nextPageToken:null };
  if(!gmailInputAllowed({requestContext,config,accessToken,pageToken})) return {...state,status:'blocked'};
  if(await isPaused()) return {...state,status:'paused'};
  const read=createGmailMetadataReader({accessToken,fetchFn});
  const list=new URL(BASE);
  list.searchParams.set('labelIds',config.labelId);
  list.searchParams.set('maxResults',String(MAX_PAGE));
  list.searchParams.set('fields','messages(id),nextPageToken');
  if(pageToken) list.searchParams.set('pageToken',pageToken);
  let page;
  try{
    page=await read(list,{hasPageToken:Boolean(pageToken)});
    if(!page || (page.messages!==undefined&&!Array.isArray(page.messages))||
      (page.messages||[]).length>MAX_PAGE ||
      (page.nextPageToken!==undefined&&(typeof page.nextPageToken!=='string'||page.nextPageToken.length>1024))) {
      throw new Error('Invalid Gmail page');
    }
  }catch(error){return {...state,status:error?.code==='GMAIL_INVALID_PAGE_TOKEN'?'invalid_page_token':'source_unavailable'};}
  if(page.nextPageToken && page.nextPageToken===pageToken) return {...state,status:'source_unavailable'};

  const result=await stageGmailNoticeIds((page.messages||[]).map(m=>m?.id),
    {config,requestContext,read,callRpc,isPaused});
  return result.status==='complete'?{...result,nextPageToken:page.nextPageToken||null}:result;
}
module.exports={parseNaverBookingMetadata,runGmailNaverIntakePage,gmailInputAllowed,
  createGmailMetadataReader,stageGmailNoticeIds,MAX_PAGE};
