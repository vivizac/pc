'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {startFixture,USER,A,B}=require('./fixtures/olli-automation-review-fixture.cjs');
const id=n=>'11111111-0000-4000-8000-'+String(n).padStart(12,'0');
const relative=(days,dow)=>{
  const d=new Date(Date.now()+9*3600000+days*86400000);
  d.setUTCDate(d.getUTCDate()+((dow-d.getUTCDay()+7)%7));
  if(d.toISOString().slice(8,10)==='06') d.setUTCDate(d.getUTCDate()+7);
  return d.toISOString().slice(0,10);
};
const origin=relative(-21,2);
const future=relative(14,2);
const age='2024-01-01';
const studentName='가상학생';
const quote=(value)=>"'"+value+"'";
function enrollment(e,s,academy=A,slot=7,to=null) {
  return '('+[id(e), academy,id(s),2,slot,'A','active',age,to].map(x=>
    x===null?'null':typeof x==='number'?x:quote(x)).join(',')+')';
}

test('staff must explicitly select a distinguishable source class; selection changes no stored record',async()=>{
  const f=await startFixture();
  try{
    for(const [number,academy,status] of [[1,A,'active'],[2,A,'active'],[3,B,'active'],[4,A,'paused']]){
      await f.db.query('insert into public.students(id,academy_id,name,division,status) values ($1,$2,$3,$4,$5)',
        [id(number),academy,studentName,'kinder',status]);
    }
    await f.db.exec('insert into public.olli_schedule_enrollments values '+
      [enrollment(11,1),enrollment(12,2,A,8),enrollment(13,3,B),enrollment(14,4,A,9)].join(','));
    const draft={operation:'prepare',eventId:'synthetic-source-event-1',revision:1,request:{division:'kinder',date:future}};
    const prepared=await f.request(draft);
    assert.equal(prepared.status,200);
    const eventKey=prepared.body.item.event_key;
    const check={operation:'source_check',eventKey,revision:1,studentName,sourceDate:origin};
    const snapshot=await f.db.query('select * from private.olli_automation_review_inbox');
    const choices=await f.request(check);
    assert.deepEqual(choices.body,{ok:true,outcome:'selection_required',choices:[
      {enrollmentId:id(11),timeLabel:'3시 30분',classGroup:'A'},
      {enrollmentId:id(12),timeLabel:'4시 30분',classGroup:'A'},
    ]});
    const verified=await f.request({...check,enrollmentId:id(11)});
    assert.deepEqual(verified.body,{ok:true,outcome:'source_verified'});
    assert.equal((await f.request({...check,enrollmentId:id(13)})).body.outcome,'source_unverified');
    assert.equal((await f.request({...check,enrollmentId:id(14)})).body.outcome,'source_unverified');
    assert.equal((await f.request({...check,sourceDate:'2026-02-31'})).status,400);
    assert.equal((await f.request(check,{...USER,sessionToken:'synthetic-teacher-token'})).status,403);
    assert.equal((await f.request(check,{academyId:B,sessionToken:'synthetic-other-token'})).status,409);
    assert.equal((await f.db.query("select has_function_privilege('authenticated','public.olli_automation_source_check(text,uuid,text,integer,text,date,uuid)','EXECUTE') as granted")).rows[0].granted,false);
    assert.deepEqual(await f.db.query('select * from private.olli_automation_review_inbox'),snapshot);
    assert.equal(JSON.stringify((await f.request({operation:'list'})).body).includes(studentName),false);

    await f.db.query('update public.olli_schedule_enrollments set time_slot=7 where id=$1',[id(12)]);
    assert.deepEqual((await f.request(check)).body,{ok:true,outcome:'source_unverified'});
    assert.equal((await f.request({...check,enrollmentId:id(11)})).body.outcome,'source_unverified');
    await f.request({...draft,revision:2});
    assert.equal((await f.request(check)).status,409);
    await f.request({operation:'review',eventKey,revision:2,decision:'reviewed'});
    assert.equal((await f.request({...check,revision:2})).status,409);
  }finally{await f.close();}
});

test('regular move requires an active source that still exists at the start and no pending lifecycle change',async()=>{
  const f=await startFixture();
  try{
    await f.db.query('insert into public.students(id,academy_id,name,division,status) values ($1,$2,$3,$4,$5)',
      [id(1),A,studentName,'kinder','active']);
    await f.db.exec('insert into public.olli_schedule_enrollments values '+enrollment(11,1));
    const prepared=await f.request({operation:'prepare_move',eventId:'synthetic-source-move-1',
      revision:1,request:{division:'kinder',date:future}});
    assert.equal(prepared.body.item.draft.moveStart,future);
    const check={operation:'source_check',eventKey:prepared.body.item.event_key,revision:1,studentName,sourceDate:future};
    assert.equal((await f.request({...check,sourceDate:origin})).body.outcome,'move_source_date_required');
    assert.equal((await f.request(check)).body.outcome,'selection_required');
    await f.db.query('insert into private.olli_student_lifecycle_requests(academy_id,student_id,state,effective_date) values ($1,$2,$3,$4)',[A,id(1),'pending',future]);
    assert.equal((await f.request({...check,enrollmentId:id(11)})).body.outcome,'source_unverified');
    await f.db.exec('delete from private.olli_student_lifecycle_requests');
    await f.db.query('update public.olli_schedule_enrollments set effective_to=$1 where id=$2',[origin,id(11)]);
    assert.equal((await f.request(check)).body.outcome,'source_unverified');
  }finally{await f.close();}
});
