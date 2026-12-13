'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const ROOT=path.resolve(__dirname,'..');
const NAME='olli-growth-observation-common.js';
const COMMON=path.join(ROOT,'packages','common');
const source=fs.readFileSync(path.join(COMMON,NAME),'utf8');
const sql=fs.readFileSync(path.join(ROOT,'supabase/migrations/20261213013346_student_growth_observations.sql'),'utf8');
function extractContract(sql){
  const ids=t=>Array.from(t.matchAll(/'([a-z][a-z0-9_]*)'/g),m=>m[1]);
  const required=ids(sql.match(/v_required constant text\[\] := array\[([^\]]+)\]/)[1]);
  const single=ids(sql.match(/v_single constant text\[\] := array\[([^\]]+)\]/)[1]);
  const options=Object.fromEntries(Array.from(sql.matchAll(/when '([a-z_]+)' then array\[([^\]]+)\]/g),m=>[m[1],ids(m[2])]));
  return {required,single,options};
}
function runTests(api,contract) {
  const results=[];
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const check=(name,fn)=>{try{if(fn()!==true)throw Error("assertion returned false");results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e)});}};
  const throws=(fn,code)=>{try{fn();return false;}catch(e){return e.code===code;}};
  const required=api.questions.filter(q=>q.required), single=api.questions.filter(q=>!q.multiple);
  const blank=api.createDraft();
  const full=required.reduce((s,q)=>api.toggleOption(s,q.id,q.options[0].id),blank);
  check("V1 version/counts/groups",()=>api.VERSION===1&&api.questions.length===15&&required.length===13&&single.length===5&&api.groups.length===5&&api.questions.reduce((n,q)=>n+q.options.length-1,0)===59);
  check("SQL question and option parity",()=>eq(api.questions.map(q=>q.id),Object.keys(contract.options))&&eq(required.map(q=>q.id),contract.required)&&eq(single.map(q=>q.id),contract.single)&&api.questions.every(q=>eq(q.options.map(o=>o.id),[...contract.options[q.id],"not_observed"])));
  check("immutable catalog",()=>Object.isFrozen(api)&&Object.isFrozen(api.questions)&&api.questions.every(q=>Object.isFrozen(q)&&Object.isFrozen(q.options)&&q.options.every(Object.isFrozen)));
  check("new draft has no automatic answers",()=>eq(blank.answers,{})&&!api.getProgress(blank).canComplete);
  check("required complete optional absent",()=>api.getProgress(full).canComplete&&api.validateState(full,true).ok&&Object.keys(full.answers).length===13);
  check("completion rejected with missing required",()=>throws(()=>api.toRpcPayload(blank,'complete'),'REQUIRED_UNANSWERED'));
  check("correction rejected with missing required",()=>throws(()=>api.toRpcPayload(blank,'correct'),'REQUIRED_UNANSWERED'));
  check("draft accepted with missing required",()=>eq(api.toRpcPayload(blank,'save_draft'),{p_questionnaire_version:1,p_answers:{},p_special_notes:''}));
  check("unanswered optional vs not observed",()=>api.getAnswerStatus(full,'teacher_communication')==='unanswered'&&api.getAnswerStatus(api.toggleOption(full,'teacher_communication','not_observed'),'teacher_communication')==='not_observed');
  check("not observed completes a required item",()=>api.getProgress(api.toggleOption(api.clearAnswer(full,'art_interest'),'art_interest','not_observed')).canComplete);
  check("deselect last option removes key",()=>!Object.hasOwn(api.toggleOption(full,'art_interest','form').answers,'art_interest'));
  check("clear optional removes key",()=>!Object.hasOwn(api.clearAnswer(api.toggleOption(full,'teacher_communication','respond'),'teacher_communication').answers,'teacher_communication'));
  check("no mutation of previous state",()=>eq(blank.answers,{})&&eq(full.answers.art_interest,['form']));
  check("canonical ordering and reuse",()=>eq(api.toggleOption(api.toggleOption(blank,'art_interest','story'),'art_interest','form').answers.art_interest,['form','story']));
  check("notes optional",()=>api.toRpcPayload(full,'complete').p_special_notes==='');
  check("notes preserved exactly",()=>api.deserialize(api.serialize(api.setSpecialNotes(full,'  아이 관찰\n🎨 '))).special_notes==='  아이 관찰\n🎨 ');
  check("notes unicode length",()=>api.setSpecialNotes(blank,'🎨'.repeat(2000)).special_notes.length===4000&&throws(()=>api.setSpecialNotes(blank,'🎨'.repeat(2001)),'SPECIAL_NOTES_INVALID'));
  check("invalid notes blocked",()=>[null,1,'\u0000','\ud800','\udc00'].every(v=>throws(()=>api.setSpecialNotes(blank,v),'SPECIAL_NOTES_INVALID')));
  check("wrong version rejected",()=>throws(()=>api.restore({...full,questionnaire_version:2}),'QUESTIONNAIRE_VERSION_INVALID'));
  check("corrupt JSON rejected",()=>throws(()=>api.deserialize('{oops'),'STATE_JSON_INVALID'));
  check("unknown question and option rejected",()=>throws(()=>api.toggleOption(blank,'other','form'),'QUESTION_UNKNOWN')&&throws(()=>api.toggleOption(blank,'art_interest','realistic'),'OPTION_INVALID'));
  check("no unexpected action",()=>throws(()=>api.toRpcPayload(full,'link_feedback'),'ACTION_NOT_ALLOWED'));
  check("save/read round trip matches RPC payload",()=>{const p=api.toRpcPayload(api.setSpecialNotes(full,'관찰 기록'),'complete');const row=JSON.parse(JSON.stringify({id:'fixture',revision:2,questionnaire_version:p.p_questionnaire_version,answers:p.p_answers,special_notes:p.p_special_notes}));return eq(api.toRpcPayload(api.restore(row),'complete'),p);});
  check("copy isolation",()=>{const p=api.toRpcPayload(full,'complete');p.p_answers.art_interest.push('story');return eq(full.answers.art_interest,['form']);});
  for(const q of api.questions){
    for(const o of q.options) check(q.id+" accepts "+o.id,()=>{const s=api.toggleOption(blank,q.id,o.id);return api.validateState(s).ok&&eq(s.answers[q.id],[o.id]);});
    check(q.id+" exclusive not_observed both directions",()=>{const id=q.options[0].id;const a=api.toggleOption(api.toggleOption(blank,q.id,id),q.id,'not_observed');return eq(a.answers[q.id],['not_observed'])&&eq(api.toggleOption(a,q.id,id).answers[q.id],[id]);});
    check(q.id+" selection mode",()=>{const a=q.options[0].id,b=q.options[1].id;const s=api.toggleOption(api.toggleOption(blank,q.id,a),q.id,b);return eq(s.answers[q.id],q.multiple?[a,b]:[b]);});
    for(const v of [[],null,['not_observed',q.options[0].id],[q.options[0].id,q.options[0].id],['invalid_option'],[1]]) check(q.id+" rejects "+JSON.stringify(v),()=>!api.validateAnswers({[q.id]:v}).ok);
  }
  // Direct round-trip of every question, including optional omission and
  // explicitly unobserved, plus malformed input at each public boundary.
  const roundTrip=s=>api.deserialize(api.serialize(s));
  for(const q of api.questions) {
    check(q.id+" unanswered/observed/not_observed round trip",()=>{
      const omitted=api.clearAnswer(full,q.id);
      const none=roundTrip(omitted);
      const observed=roundTrip(api.toggleOption(none,q.id,q.options[0].id));
      const unobserved=roundTrip(api.toggleOption(observed,q.id,'not_observed'));
      return api.getAnswerStatus(none,q.id)==='unanswered'
        && !Object.hasOwn(api.toRpcPayload(none,'save_draft').p_answers,q.id)
        && eq(api.toRpcPayload(observed,'save_draft').p_answers[q.id],[q.options[0].id])
        && api.getAnswerStatus(unobserved,q.id)==='not_observed'
        && eq(api.toRpcPayload(unobserved,'save_draft').p_answers[q.id],['not_observed'])
        && api.getAnswerStatus(roundTrip(api.clearAnswer(unobserved,q.id)),q.id)==='unanswered'
        && api.getProgress(none).canComplete===!q.required
        && api.getProgress(unobserved).canComplete;
    });
    for(const v of [[],null,['not_observed',q.options[0].id],['invalid_option']]) {
      check(q.id+" invalid round trip blocked "+JSON.stringify(v),()=>{
        const bad={...blank,answers:{[q.id]:v}};
        return !api.validateState(bad).ok
          && throws(()=>api.serialize(bad),api.validateState(bad).errors[0].code)
          && throws(()=>api.deserialize(JSON.stringify(bad)),api.validateState(bad).errors[0].code)
          && throws(()=>api.toRpcPayload(bad,'save_draft'),api.validateState(bad).errors[0].code);
      });
    }
  }
  check("hidden/symbol/accessor answer properties rejected",()=>{
    let reads=0;
    const hidden=Object.defineProperty({},'art_interest',{value:['invalid_option'],enumerable:false});
    const symbol={[Symbol('hidden')]:['form']};
    const accessor=Object.defineProperty({},'art_interest',{enumerable:true,get(){reads++;return ['form'];}});
    return [hidden,symbol,accessor].every(answers=>{
      const bad={...blank,answers};
      return !api.validateState(bad).ok&&throws(()=>api.serialize(bad),'ANSWER_PROPERTY_INVALID');
    })&&reads===0;
  });
  check("sparse/custom/accessor selection arrays rejected",()=>{
    let reads=0;
    const sparse=new Array(1);
    const custom=['form'];custom.extra='hidden';
    const accessor=['form'];Object.defineProperty(accessor,0,{enumerable:true,get(){reads++;return 'form';}});
    const symbol=['form'];symbol[Symbol('hidden')]=true;
    return [sparse,custom,accessor,symbol].every(v=>!api.validateAnswers({art_interest:v}).ok)&&reads===0;
  });
  check("hidden/inherited/accessor state fields rejected",()=>{
    let reads=0;
    const hidden={...blank};Object.defineProperty(hidden,'answers',{enumerable:false});
    const accessor={...blank};Object.defineProperty(accessor,'answers',{enumerable:true,get(){reads++;return {};}});
    const missing={questionnaire_version:1,special_notes:''};
    return [hidden,accessor,missing].every(s=>!api.validateState(s).ok&&throws(()=>api.serialize(s),'STATE_PROPERTY_INVALID'))&&reads===0;
  });
  check("unknown question, null, arrays rejected",()=>!api.validateAnswers({unknown:['form']}).ok&&!api.validateAnswers(null).ok&&!api.validateAnswers([]).ok);
  check("invalid state object rejected",()=>!api.validateState(null).ok&&!api.validateState([]).ok);
  return results;
}
const api=require(path.join(COMMON,NAME));
const contract=extractContract(sql);
for(const result of runTests(api,contract)) test(result.name,()=>assert.equal(result.ok,true,result.error));
test('PC/mobile manifests stage the exact same shared source and load in independent browser contexts',()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'olli-growth-v1-'));
  try {
    const paths=['pc','mobile'].map(platform=>{
      const manifest=JSON.parse(fs.readFileSync(path.join(COMMON,platform+'-runtime-manifest.json'),'utf8'));
      assert.equal(manifest.files.filter(x=>x===NAME).length,1);
      const dest=path.join(temp,platform);
      // Exercise the existing staging script with the REAL complete manifest,
      // not a single-file stand-in, in isolated output directories.
      const manifestPath=path.join(COMMON,platform+'-runtime-manifest.json');
      const stage=require(path.join(ROOT,'apps',platform,'scripts','stage-common.cjs')).stageCommon;
      const opts={commonDir:COMMON,manifestPath};
      opts[platform+'Dir']=dest;
      assert.deepEqual(stage(opts).files,manifest.files);
      for(const file of manifest.files) assert.ok(fs.readFileSync(path.join(dest,file)).equals(fs.readFileSync(path.join(COMMON,file))),file);
      assert.deepEqual(stage(opts).files,manifest.files,'same bytes may be staged again');
      const staged=fs.readFileSync(path.join(dest,NAME),'utf8');
      assert.equal(staged,source);
      const context=vm.createContext({});
      new vm.Script(staged).runInContext(context);
      assert.ok(context.OlliGrowthObservation);
      const all=runTests(context.OlliGrowthObservation,contract);
      assert.deepEqual(all.filter(x=>!x.ok),[]);
      return context.OlliGrowthObservation;
    });
    const pc=paths[0], mobile=paths[1];
    const draft=pc.toggleOption(pc.toggleOption(pc.createDraft(),'art_interest','form'),'concentration','not_observed');
    const restored=mobile.deserialize(pc.serialize(draft));
    assert.equal(mobile.serialize(restored),pc.serialize(draft));
    assert.equal(JSON.stringify(mobile.toRpcPayload(restored,'save_draft')),JSON.stringify(pc.toRpcPayload(draft,'save_draft')));
    assert.equal(mobile.getAnswerStatus(restored,'concentration'),'not_observed');
    assert.equal(mobile.getAnswerStatus(restored,'teacher_communication'),'unanswered');
    assert.throws(()=>mobile.deserialize(JSON.stringify({...draft,answers:{art_interest:[]}})),e=>e.code==='SELECTION_COUNT_INVALID');
    assert.equal(JSON.stringify(pc.questions),JSON.stringify(mobile.questions));
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
test('inventory includes one common source, no application source copies are tracked in a clean checkout',()=>{
  const inventory=JSON.parse(fs.readFileSync(path.join(COMMON,'source-manifest.json'),'utf8'));
  assert.equal(inventory.files.filter(x=>x===NAME).length,1);
  for(const platform of ['pc','mobile']){
    const candidate=path.join(ROOT,'apps',platform,NAME);
    if(fs.existsSync(candidate)) assert.equal(fs.readFileSync(candidate,'utf8'),source,'staged file must match canonical source');
  }
});
