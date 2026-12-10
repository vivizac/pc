'use strict';

const { SUPABASE_URL }=require('./supabase-rpc.cjs');
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const READ_OR_REVIEW_ONLY=new Set([
  'olli_team_talk_settings_get','olli_team_chat_members',
  'olli_automation_review_inbox','olli_gmail_notice_checkpoint','olli_consultation_review_preview','olli_automation_source_check','olli_schedule_availability_slots','olli_schedule_availability_horizon','olli_schedule_calendar_range',
]);

// An independently deployed preview must never silently use the regular Agent's database.
// Test instances use a distinct Supabase URL and key for both authorization and feature data.
function createAutomationPreviewRpc({academyId,env=process.env,fetchFn=fetch}={}){
  if(env.VERCEL_ENV!=='preview'||env.OLLI_AUTOMATION_REVIEW_ENABLED!=='1')return null;
  const permitted=String(env.OLLI_AUTOMATION_REVIEW_ACADEMY_IDS||'').split(',').map(x=>x.trim());
  if(!UUID.test(academyId||'')||!permitted.includes(academyId))return null;
  let url;
  try{url=new URL(env.OLLI_AUTOMATION_REVIEW_SUPABASE_URL);}catch(_){return null;}
  if(url.protocol!=='https:'||!/^[a-z0-9]+\.supabase\.co$/.test(url.hostname)||
    url.origin===new URL(SUPABASE_URL).origin||url.username||url.password||url.port||
    url.pathname!=='/'||url.search||url.hash) return null;
  const key=env.OLLI_AUTOMATION_REVIEW_SUPABASE_KEY;
  if(typeof key!=='string'||!key||key.length>4096||/[\s]/.test(key)||
    key===env.SUPABASE_SECRET_KEY||key===env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return async function callPreviewRpc(name,data){
    if(!READ_OR_REVIEW_ONLY.has(name)||data?.p_academy_id!==academyId) throw new Error('Unexpected preview RPC');
    const headers={apikey:key,'Content-Type':'application/json'};
    if(!key.startsWith('sb_secret_')) headers.Authorization='Bearer '+key;
    const result=await fetchFn(url.origin+'/rest/v1/rpc/'+name,{
      method:'POST',headers,body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(8000),
    });
    if(!result.ok) throw new Error('Preview storage unavailable');
    return result.json();
  };
}

module.exports={createAutomationPreviewRpc};
