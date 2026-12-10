'use strict';

const {
  gmailInputAllowed,createGmailMetadataReader,runGmailNaverIntakePage,stageGmailNoticeIds,MAX_PAGE,
}=require('./gmail-naver-booking-intake.cjs');

const GMAIL='https://gmail.googleapis.com/gmail/v1/users/me/';
const ZERO={savedOrSeen:0,ignored:0,nextPageToken:null};
const validHistory=id=>typeof id==='string'&&/^[1-9]\d{0,24}$/.test(id);
const validToken=value=>typeof value==='string'&&value.length<=1024;
function cursor(raw){
  if(!raw) return null;
  const parsed=JSON.parse(raw);
  if(!['scan','history'].includes(parsed?.phase)||!validHistory(parsed?.start)||
      !validToken(parsed?.page)||parsed.v!==1) throw new Error('Invalid cursor');
  return parsed;
}
function next(phase,start,page){
  const packed=JSON.stringify({v:1,phase,start,page});
  if(!validToken(packed)) throw new Error('Invalid next cursor');
  return packed;
}

async function runGmailNaverHistoryPage(input={}){
  const {requestContext,config,accessToken,fetchFn,callRpc,pageToken='',isPaused=()=>false}=input;
  if(!gmailInputAllowed({requestContext,config,accessToken,pageToken})) return {...ZERO,status:'blocked'};
  if(await isPaused()) return {...ZERO,status:'paused'};
  const read=createGmailMetadataReader({accessToken,fetchFn});
  let position;
  try{position=cursor(pageToken);}catch(_){return {...ZERO,status:'invalid_page_token'};}
  try{
    if(!position){
      // Capture the history boundary before the full label scan. New arrivals during
      // the scan are then eligible for a subsequent delta pass.
      const profile=new URL(GMAIL+'profile');
      profile.searchParams.set('fields','historyId');
      const boundary=await read(profile);
      if(!validHistory(boundary?.historyId)) return {...ZERO,status:'source_unavailable'};
      position={phase:'scan',start:boundary.historyId,page:''};
    }
    if(position.phase==='scan'){
      const partial=await runGmailNaverIntakePage({...input,pageToken:position.page});
      if(partial.status!=='complete') return partial;
      return {...partial,nextPageToken:partial.nextPageToken
        ? next('scan',position.start,partial.nextPageToken)
        : next('history',position.start,'')};
    }

    const history=new URL(GMAIL+'history');
    history.searchParams.set('startHistoryId',position.start);
    history.searchParams.set('labelId',config.labelId);
    history.searchParams.append('historyTypes','messageAdded');
    history.searchParams.append('historyTypes','labelAdded');
    history.searchParams.set('maxResults','10');
    history.searchParams.set('fields','history(messagesAdded(message(id)),labelsAdded(message(id),labelIds)),historyId,nextPageToken');
    if(position.page) history.searchParams.set('pageToken',position.page);
    const result=await read(history,{allowMissing:true,hasPageToken:Boolean(position.page)});
    if(!result) return {...ZERO,status:'invalid_page_token'}; // expired history anchor: restart full scan
    if(!validHistory(result.historyId) || BigInt(result.historyId)<BigInt(position.start) ||
      (result.history!==undefined&&!Array.isArray(result.history)) ||
      (result.nextPageToken!==undefined&&(!validToken(result.nextPageToken)||!result.nextPageToken||
        result.nextPageToken===position.page))) return {...ZERO,status:'source_unavailable'};
    const ids=new Set();
    for(const row of result.history||[]){
      if(!row || (row.messagesAdded!==undefined&&!Array.isArray(row.messagesAdded)) ||
        (row.labelsAdded!==undefined&&!Array.isArray(row.labelsAdded))) return {...ZERO,status:'source_unavailable'};
      for(const added of row.messagesAdded||[]) ids.add(added?.message?.id);
      for(const added of row.labelsAdded||[]){
        if(!Array.isArray(added?.labelIds)) return {...ZERO,status:'source_unavailable'};
        if(added.labelIds.includes(config.labelId)) ids.add(added.message?.id);
      }
    }
    if(ids.size>MAX_PAGE) return {...ZERO,status:'source_unavailable'}; // pause rather than skip a large batch
    const staged=await stageGmailNoticeIds([...ids],{requestContext,config,read,callRpc,isPaused});
    if(staged.status!=='complete') return staged;
    return {...staged,nextPageToken:result.nextPageToken
      ? next('history',position.start,result.nextPageToken)
      : next('history',result.historyId,''),idle:!result.nextPageToken};
  }catch(error){
    return {...ZERO,status:error?.code==='GMAIL_INVALID_PAGE_TOKEN'?'invalid_page_token':'source_unavailable'};
  }
}

module.exports={runGmailNaverHistoryPage};
