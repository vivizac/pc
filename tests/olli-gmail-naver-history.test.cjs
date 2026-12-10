'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {startFixture,USER}=require('./fixtures/olli-automation-review-fixture.cjs');
const {setGmailPollingPaused,runGmailHistoryTick}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-notice-checkpoint.cjs');
const {runGmailNaverHistoryPage}=require('../apps/mobile/api/_lib/olli-agent/tools/gmail-naver-history.cjs');

const cfg={academyId:USER.academyId,labelId:'Label_704',sourceKey:'history_test',sender:'booking@sample.test'};
const context={...USER,memberRole:'owner'};
const input={requestContext:context,config:cfg,accessToken:'fake_token'};
const response=(result,status=200)=>({ok:status===200,status,json:async()=>result});
const meta=(id,word='확정')=>({id,labelIds:[cfg.labelId],internalDate:'1796807852000',
  payload:{headers:[{name:'From',value:cfg.sender},{name:'Subject',value:'[네이버 예약] 예약 '+word}]}});
const add=id=>({message:{id}});
const label=(id,labelIds)=>({message:{id},labelIds});
async function state(f){
  const row=(await f.db.query('select page_token from private.olli_gmail_notice_checkpoint')).rows[0];
  return row?.page_token?JSON.parse(row.page_token):null;
}
async function rerun(f){
  await f.db.exec("update private.olli_gmail_notice_checkpoint set due_at=clock_timestamp()-interval '1 second'");
}

test('initial scan and deltas share one boundary; partial failure and stale cursor never drop notices',async t=>{
  const f=await startFixture();
  t.after(()=>f.close());
  assert.equal((await runGmailHistoryTick(input)).status,'paused');
  await setGmailPollingPaused({...input,paused:false});
  let failedOnce=false, expire=false;
  let profiles=0,scans=0;
  const seen=[];
  const fetchFn=async(url,options)=>{
    assert.equal(url.origin,'https://gmail.googleapis.com');
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    const last=url.pathname.split('/').at(-1);
    if(last==='profile'){
      assert.equal(url.searchParams.get('fields'),'historyId');
      profiles++;
      return response({historyId:profiles===1?'100':'900'});
    }
    if(last==='messages'){
      scans++;
      assert.equal(url.searchParams.get('labelIds'),cfg.labelId);
      return !url.searchParams.get('pageToken')
        ? response({messages:[{id:'old'}],nextPageToken:'scan_2'})
        : response({messages:[{id:'scan_arrival'}]});
    }
    if(last==='history'){
      const start=url.searchParams.get('startHistoryId');
      const page=url.searchParams.get('pageToken');
      seen.push([start,page]);
      assert.equal(url.searchParams.get('labelId'),cfg.labelId);
      assert.deepEqual(url.searchParams.getAll('historyTypes'),['messageAdded','labelAdded']);
      if(expire)return response({},404);
      assert.equal(start,'100');
      if(!page) return response({historyId:'250',nextPageToken:'delta_2',history:[
        {messagesAdded:[add('scan_arrival'),add('new_change')]},
      ]});
      return response({historyId:'300',history:[
        {labelsAdded:[label('new_cancel',[cfg.labelId]),label('ignore',[ 'Other_label' ])]},
      ]});
    }
    assert.equal(url.searchParams.get('format'),'metadata');
    assert.deepEqual(url.searchParams.getAll('metadataHeaders'),['From','Subject']);
    if(last==='new_change'&&!failedOnce){failedOnce=true;return response({},429);}
    assert.notEqual(last,'ignore');
    return response(meta(last,last==='new_cancel'?'취소':last==='new_change'?'변경':'확정'));
  };
  const tick=()=>runGmailHistoryTick({...input,fetchFn});
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'scan',start:'100',page:'scan_2'});
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'history',start:'100',page:''});
  assert.equal((await tick()).status,'retry_scheduled');
  assert.deepEqual(await state(f),{v:1,phase:'history',start:'100',page:''});
  await rerun(f);
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'history',start:'100',page:'delta_2'});
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'history',start:'300',page:''});
  assert.equal((await tick()).status,'waiting');
  const {items}=(await f.request({operation:'list'})).body;
  assert.equal(items.length,4);
  assert.deepEqual(items.map(i=>i.draft.noticeKind).sort(),['cancellation','change','confirmation','confirmation']);
  const completed=items.find(i=>i.draft.noticeKind==='confirmation');
  assert.equal((await f.request({operation:'review',eventKey:completed.event_key,revision:1,decision:'reviewed'})).status,200);
  expire=true;
  await rerun(f);
  assert.equal((await tick()).status,'restart_scheduled');
  assert.equal(await state(f),null);
  await rerun(f);
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'scan',start:'900',page:'scan_2'});
  assert.equal((await tick()).status,'complete');
  assert.deepEqual(await state(f),{v:1,phase:'history',start:'900',page:''});
  const again=(await f.request({operation:'list'})).body.items;
  assert.equal(again.length,4);
  assert.equal(again.find(i=>i.event_key===completed.event_key).review_state,'reviewed');
  assert.deepEqual(seen,[['100',null],['100',null],['100','delta_2'],['300',null]]);
  assert.equal(profiles,2);
  assert.equal(scans,4);
});

test('a malformed or oversized change batch does not advance or read its headers',async()=>{
  for(const payload of [
    {historyId:'99',history:[]},
    {historyId:'200',history:[{messagesAdded:Array.from({length:26},(_,i)=>add('id'+i))}]},
    {historyId:'200',history:[{labelsAdded:[{message:{id:'x'}}]}]},
  ]){
    let calls=0;
    const r=await runGmailNaverHistoryPage({...input,pageToken:'{"v":1,"phase":"history","start":"100","page":""}',
      fetchFn:async url=>{calls++;assert.ok(url.pathname.endsWith('/history'));return response(payload);}});
    assert.equal(r.status,'source_unavailable');
    assert.equal(r.nextPageToken,null);
    assert.equal(calls,1);
  }
});
