'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {startFixture,USER}=require('./fixtures/olli-automation-review-fixture.cjs');
const {setGmailPollingPaused,runGmailPollingTick}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-notice-checkpoint.cjs');

const CO={academyId:USER.academyId,labelId:'Label_701',sender:'booking@sample.test',sourceKey:'checkpoint_test_mailbox'};
const OWNER={...USER,memberRole:'owner'};
const args={requestContext:OWNER,config:CO,accessToken:'fake_token'};
const metadata=(id,kind)=>({
  id,labelIds:[CO.labelId],internalDate:'1796807259000',payload:{headers:[
    {name:'From',value:CO.sender},{name:'Subject',value:'[네이버 예약] 예약 '+kind},
  ]},
});
const resp=(value,status=200)=>({ok:status===200,status,json:async()=>value});
async function row(f){return (await f.db.query('select * from private.olli_gmail_notice_checkpoint')).rows[0];}
async function makeDue(f){
  await f.db.exec("update private.olli_gmail_notice_checkpoint set due_at=clock_timestamp()-interval '1 second'");
}

test('worker restart replays a partial page without reopening review and then advances only after success',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  const never=()=>assert.fail('paused source must not be read');
  assert.equal((await runGmailPollingTick({...args,fetchFn:never})).status,'paused');
  assert.equal((await setGmailPollingPaused({...args,paused:false})).status,'ready');
  let failSecond=true;
  const tokens=[];
  const fetchFn=async url=>{
    const id=url.pathname.split('/').at(-1);
    if(id==='messages'){
      const cursor=url.searchParams.get('pageToken');
      tokens.push(cursor);
      return cursor==='c2' ? resp({messages:[{id:'m3'}]}) :
        resp({messages:[{id:'m1'},{id:'m2'}],nextPageToken:'c2'});
    }
    if(id==='m2'&&failSecond) return resp({},429);
    return resp(metadata(id,{m1:'신청',m2:'변경',m3:'취소'}[id]));
  };
  assert.equal((await runGmailPollingTick({...args,fetchFn})).status,'retry_scheduled');
  assert.equal((await row(f)).page_token,null);
  assert.equal((await row(f)).retry_count,1);
  const [first]=(await f.request({operation:'list'})).body.items;
  assert.equal(first.draft.noticeKind,'request');
  assert.equal((await f.request({operation:'review',eventKey:first.event_key,revision:1,decision:'reviewed'})).status,200);
  assert.equal((await runGmailPollingTick({...args,fetchFn:never})).status,'waiting');
  await makeDue(f);
  failSecond=false;
  assert.equal((await runGmailPollingTick({...args,fetchFn})).status,'complete');
  assert.equal((await row(f)).page_token,'c2');
  assert.equal((await setGmailPollingPaused({...args,paused:true})).status,'paused');
  assert.equal((await runGmailPollingTick({...args,fetchFn:never})).status,'paused');
  assert.equal((await row(f)).page_token,'c2');
  await setGmailPollingPaused({...args,paused:false});
  assert.equal((await runGmailPollingTick({...args,fetchFn})).status,'complete');
  assert.deepEqual(tokens,[null,null,'c2']);
  const {items}= (await f.request({operation:'list'})).body;
  assert.equal(items.length,3);
  assert.equal(items.find(i=>i.event_key===first.event_key).review_state,'reviewed');
  assert.ok(items.every(i=>!i.draft.booked&&!i.draft.sent));
});

test('one lease per source, old worker cannot commit after pause, expired page token safely restarts',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  await setGmailPollingPaused({...args,paused:false});
  let release,started;
  const ready=new Promise(r=>{started=r;});
  const pending=runGmailPollingTick({...args,runPage:()=>{started();return new Promise(r=>{release=r;});}});
  await ready;
  assert.equal((await runGmailPollingTick({...args,runPage:()=>assert.fail('busy source must not run')})).status,'busy');
  await setGmailPollingPaused({...args,paused:true});
  release({status:'complete',nextPageToken:'must_not_commit'});
  assert.equal((await pending).status,'paused');
  assert.equal((await row(f)).page_token,null);
  await setGmailPollingPaused({...args,paused:false});
  assert.equal((await runGmailPollingTick({...args,runPage:async()=>({status:'complete',nextPageToken:'expired_page'})})).status,'complete');
  const expired=await runGmailPollingTick({...args,fetchFn:async url=>{
    assert.equal(url.searchParams.get('pageToken'),'expired_page');
    return resp({error:{errors:[{reason:'invalid',location:'pageToken'}]}},400);
  }});
  assert.equal(expired.status,'restart_scheduled');
  assert.equal((await row(f)).page_token,null);
});

test('five temporary failures pause the pilot without losing the outstanding cursor',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  await setGmailPollingPaused({...args,paused:false});
  await runGmailPollingTick({...args,runPage:async()=>({status:'complete',nextPageToken:'saved_page'})});
  for(let i=0;i<5;i++){
    await makeDue(f);
    const result=await runGmailPollingTick({...args,runPage:async()=>({status:'source_unavailable'})});
    assert.equal(result.status,i===4?'paused_after_failures':'retry_scheduled');
  }
  assert.equal((await row(f)).page_token,'saved_page');
  assert.equal((await row(f)).paused,true);
});

test('the next cursor survives closing and reopening the local database',async t=>{
  const fs=require('node:fs/promises');
  const os=require('node:os');
  const path=require('node:path');
  const dbDir=await fs.mkdtemp(path.join(os.tmpdir(),'olli-checkpoint-'));
  let fixture;
  t.after(async()=>{
    if(fixture) await fixture.close();
    await fs.rm(dbDir,{recursive:true,force:true});
  });
  fixture=await startFixture({dbDir});
  await setGmailPollingPaused({...args,paused:false});
  assert.equal((await runGmailPollingTick({...args,runPage:async()=>({status:'complete',nextPageToken:'persisted_cursor'})})).status,'complete');
  await fixture.close();
  fixture=null;
  fixture=await startFixture({dbDir,initialize:false});
  let restored='';
  const result=await runGmailPollingTick({...args,runPage:async ({pageToken})=>{
    restored=pageToken;
    return {status:'complete',nextPageToken:null};
  }});
  assert.equal(result.status,'complete');
  assert.equal(restored,'persisted_cursor');
});
