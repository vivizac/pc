'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {callSupabaseRpc}=require('../supabase-rpc.cjs');
const {runGmailNaverIntakePage}=require('./gmail-naver-booking-intake.cjs');
const {runGmailNaverHistoryPage}=require('./gmail-naver-history.cjs');

function makeCheckpoint({requestContext,config,callRpc=callSupabaseRpc}={}){
  if(!requestContext?.academyId||!requestContext?.sessionToken||
    !['owner','manager'].includes(requestContext.memberRole)||
    config?.academyId!==requestContext.academyId||
    !/^[\w-]{1,128}$/.test(config.sourceKey||'')||!/^[\w-]{1,128}$/.test(config.labelId||'')||
    typeof config.sender!=='string'||!config.sender.trim()||config.sender.length>254){
    return null;
  }
  const key=createHash('sha256').update(JSON.stringify([
    config.sourceKey,config.labelId,config.sender.trim().toLowerCase(),
  ])).digest('hex');
  return async(action,options={})=>{
    const result=await callRpc('olli_gmail_notice_checkpoint',{
      p_session_token:requestContext.sessionToken,p_academy_id:requestContext.academyId,
      p_source_key:key,p_action:action,...options,
    });
    if(result?.ok!==true) throw new Error('Checkpoint unavailable');
    return result;
  };
}

async function setGmailPollingPaused({paused,...input}={}){
  const checkpoint=makeCheckpoint(input);
  if(!checkpoint||typeof paused!=='boolean') return {status:'blocked'};
  const result=await checkpoint(paused?'pause':'resume');
  return {status:result.status}; // never return cursor or approval material
}

// One call handles at most one page. A scheduler is intentionally not installed.
async function runGmailPollingTick({runPage=runGmailNaverIntakePage,...input}={}){
  const checkpoint=makeCheckpoint(input);
  if(!checkpoint) return {status:'blocked'};
  const lease={p_lease_id:randomUUID()};
  try{
    const acquired=await checkpoint('acquire',lease);
    if(acquired.status!=='acquired') return {status:acquired.status};
    const page=await runPage({
      ...input,pageToken:acquired.page_token||'',
      isPaused:async()=>!(await checkpoint('continue',lease)).allowed,
    }).catch(()=>({status:'source_unavailable'}));
    if(page.status==='paused') return {status:'paused'};
    let ended;
    if(page.status==='complete'){
      ended=await checkpoint('finish',{...lease,p_next_token:page.nextPageToken||null,p_idle:page.idle===true});
    }else if(page.status==='invalid_page_token'){
      ended=await checkpoint('restart',lease);
    }else{
      ended=await checkpoint('retry',lease);
    }
    return {status:ended.status,savedOrSeen:page.savedOrSeen||0,ignored:page.ignored||0};
  }catch(_){
    // Cursor did not advance unless the atomic finish had already succeeded; duplicate
    // draft keys make a replay safe even if a write response was lost.
    return {status:'checkpoint_unavailable'};
  }
}

function runGmailHistoryTick(input){
  return runGmailPollingTick({...input,runPage:runGmailNaverHistoryPage});
}

module.exports={setGmailPollingPaused,runGmailPollingTick,runGmailHistoryTick};
