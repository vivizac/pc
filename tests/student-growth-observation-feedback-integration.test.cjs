'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const names=[
  "supabase/migrations/20261213035111_student_growth_observations.sql",
  "packages/common/olli-growth-observation-common.js",
  "packages/common/olli-feedback-registration-runtime.js",
  "apps/mobile/kinder-feedback.js",
  "packages/common/olli-feedback-runtime.js",
  "apps/pc/olli-record-feedback-generation.js",
  "apps/mobile/olli-observation-runtime.js",
  "apps/mobile/index.html",
  "apps/pc/index.html"
];
const src=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(root,name),'utf8')]));
const api=require(path.join(root,'packages/common/olli-growth-observation-common.js'));
async function runIntegrationTests(src,api) {
  const results=[];
  const check=async(name,fn)=>{try{if(await fn()!==true)throw Error('assertion failed');results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e)});}};
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const k={division:'kinder',feedbackType:'class',sessionKind:'regular',flow:'create',feedbackDate:'2027-01-26',studentId:'student-1',studentName:'Fixture'};
  const due={ok:true,eligible:true,code:'DUE',milestone_months:1,due_date:'2027-01-26',current_revision:0,feedback_reference_date:'2027-01-26',history_basis:'recorded_lifecycle_only'};
  const ref={academyId:'academy-1',studentId:'student-1',milestoneMonths:1,revision:1,clientRecordId:'growthobs_student-1_1'};
  const binding={academyId:'academy-1',sessionToken:'synthetic-token'};
  const complete=api.questions.filter(q=>q.required).reduce((s,q)=>api.toggleOption(s,q.id,'not_observed'),api.createDraft());
  const baseDeps={scope:()=>binding,uuid:()=> 'fixture-request-id',notice:()=>{}};
  const saved=(p,action)=>({ok:true,row:{academy_id:binding.academyId,student_id:k.studentId,milestone_months:p.p_milestone_months,revision:p.p_expected_revision+1,status:action==='complete'?'completed':'draft',due_date:p.p_due_date,questionnaire_version:p.p_questionnaire_version,answers:p.p_answers,special_notes:p.p_special_notes}});
  await check('ordinary feedback does not open or save observation',async()=>{
    const calls=[];const r=await api.beforeFeedback(k,{...baseDeps,rpc:async(_,action)=>{calls.push(action);return {ok:true,eligible:false,code:'NOT_DUE'}},dialog:()=>{throw Error('unexpected modal')}});
    return r.proceed&&!r.ref&&eq(calls,['eligibility']);
  });
  await check('lookup transport failure is fail-open',async()=>{const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>{throw Error('offline')}});return r.proceed&&!r.ref;});
  await check('hanging eligibility read times out without a modal or save',async()=>{
    let finish,modal=0;
    const r=await api.beforeFeedback(k,{...baseDeps,lookupTimeoutMs:5,rpc:()=>new Promise(resolve=>{finish=resolve;}),dialog:()=>{modal++;}});
    finish(due);await Promise.resolve();
    return r.proceed&&!r.ref&&r.warning==='OBSERVATION_LOOKUP_TIMEOUT'&&modal===0;
  });
  await check('late lookup timeout after academy change stops cross-academy request',async()=>{
    let calls=0;
    const r=await api.beforeFeedback(k,{...baseDeps,scope:()=>++calls===1?binding:{...binding,academyId:'other'},lookupTimeoutMs:5,rpc:()=>new Promise(()=>{})});
    return !r.proceed&&r.error==='OBSERVATION_SCOPE_CHANGED';
  });
  await check('pause history review is fail-open',async()=>{const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>({ok:true,eligible:false,code:'PAUSE_HISTORY_INCOMPLETE',allow_feedback:true,review_required:true,pending:[]})});return r.proceed&&!r.ref;});
  await check('excluded makeup and trial make no RPC',async()=>{let count=0;for(const sessionKind of ['makeup','trial','unknown']){const r=await api.beforeFeedback({...k,sessionKind},{...baseDeps,rpc:async()=>{count++;throw Error('unexpected')}});if(!r.proceed)return false;}return count===0;});
  await check('excluded regeneration and failed growth make no RPC',async()=>{let count=0;for(const x of [{...k,flow:'regenerate'},{...k,feedbackType:'fail'}]){const r=await api.beforeFeedback(x,{...baseDeps,rpc:async()=>{count++}});if(!r.proceed)return false;}return count===0;});
  await check('confirmed due: modal and successful completion precede AI',async()=>{
    const calls=[];const result=await api.beforeFeedback(k,{...baseDeps,rpc:async(_,a,p)=>{calls.push(a);return a==='eligibility'?due:saved(p,a)},dialog:async({save,state})=>{calls.push('dialog');if(Object.keys(state.answers).length)throw Error('not blank');return {ref:await save('complete',complete)};}});
    if(result.proceed)calls.push('AI');
    return eq(calls,['eligibility','dialog','complete','AI'])&&eq(result.ref,ref)&&!('sessionToken' in result.ref);
  });
  await check('confirmed due save failure never reaches AI',async()=>{
    const calls=[];const result=await api.beforeFeedback(k,{...baseDeps,rpc:async(_,a)=>{calls.push(a);return a==='eligibility'?due:{ok:false,code:'SAVE_FAILED'}},dialog:async({save})=>({ref:await save('complete',complete)})});
    if(result.proceed)calls.push('AI');return !result.proceed&&eq(calls,['eligibility','complete']);
  });
  await check('cancel preserves original feedback flow without AI',async()=>{const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>due,dialog:async()=>({cancelled:true})});return !r.proceed;});
  await check('retry of lost save response reuses request id',async()=>{
    const attempts=[];let seq=0;
    const r=await api.beforeFeedback(k,{...baseDeps,uuid:()=>String(++seq),rpc:async(_,a,p)=>{if(a==='eligibility')return due;attempts.push(p.p_request_id);if(attempts.length===1)throw Error('response lost');return saved(p,a);},dialog:async({save})=>{try{await save('complete',complete);}catch(_){}return {ref:await save('complete',complete)}}});
    return r.proceed&&eq(attempts,['1','1']);
  });
  await check('draft restoration and completion use latest revision',async()=>{
    const draft=api.toggleOption(api.createDraft(),'art_interest','form');const calls=[];
    const r=await api.beforeFeedback(k,{...baseDeps,rpc:async(_,a,p)=>{calls.push(a);if(a==='eligibility')return {...due,code:'RESUME_DRAFT',current_revision:2};if(a==='list')return {ok:true,rows:[{...draft,milestone_months:1,revision:2,status:'draft'}]};return saved(p,a);},dialog:async({state,save})=>{if(!eq(state,draft))throw Error('draft lost');return {ref:await save('complete',complete)}}});
    return r.proceed&&r.ref.revision===3&&eq(calls,['eligibility','list','complete']);
  });
  await check('same milestone already linked: no duplicate AI',async()=>{
    const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>({...due,eligible:false,code:'ALREADY_COMPLETED',current_revision:3,observation_id:'record',feedback_id:88})});
    return !r.proceed&&r.reused;
  });
  await check('completed observation without feedback is reused, not rewritten',async()=>{
    const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>({...due,eligible:false,code:'ALREADY_COMPLETED',current_revision:3,observation_id:'record',feedback_id:null}),dialog:()=>{throw Error('duplicate modal')}});
    return r.proceed&&r.ref.revision===3&&r.ref.clientRecordId===ref.clientRecordId;
  });
  await check('recover saved feedback by exact id, no AI regeneration',async()=>{
    const calls=[];const r=await api.beforeFeedback(k,{...baseDeps,rpc:async(_,a,p)=>{calls.push(a);if(a==='eligibility')return {...due,eligible:false,code:'ALREADY_COMPLETED',current_revision:3,observation_id:'record',feedback_id:null,recoverable_feedback_id:88};if(a==='list')return {ok:true,rows:[{milestone_months:1,status:'completed',revision:3,feedback_id:null}]};return {ok:true,row:{feedback_id:p.p_feedback_id}};}});
    return !r.proceed&&r.reused&&eq(calls,['eligibility','list','link_feedback']);
  });
  await check('pending feedback row cannot link',async()=>{let calls=0;return !(await api.linkSavedFeedback(ref,{id:88,__pending_sync:true},k.studentId,{...baseDeps,rpc:async()=>{calls++}}))&&calls===0;});
  await check('foreign student cannot link',async()=>{let calls=0;return !(await api.linkSavedFeedback(ref,{id:88},'other',{...baseDeps,rpc:async()=>{calls++}}))&&calls===0;});
  await check('verified feedback link uses latest revision and exact numeric id',async()=>{
    const calls=[];const ok=await api.linkSavedFeedback(ref,{id:88},k.studentId,{...baseDeps,rpc:async(_,a,p)=>{calls.push(a);if(a==='list')return {ok:true,rows:[{milestone_months:1,status:'completed',revision:3,feedback_id:null}]};if(p.p_expected_revision!==3||p.p_feedback_id!==88)throw Error('wrong link');return {ok:true,row:{feedback_id:88}};}});
    return ok&&eq(calls,['list','link_feedback']);
  });
  await check('already linked retry is read-only',async()=>{const calls=[];const ok=await api.linkSavedFeedback(ref,{id:88},k.studentId,{...baseDeps,rpc:async(_,a)=>{calls.push(a);return {ok:true,rows:[{milestone_months:1,status:'completed',revision:3,feedback_id:88}]}}});return ok&&eq(calls,['list']);});
  await check('duplicate in-flight observation checks are blocked',async()=>{
    let release;const wait=new Promise(r=>release=r);
    const first=api.beforeFeedback(k,{...baseDeps,rpc:async()=>{await wait;return {ok:true,eligible:false,code:'NOT_DUE'}}});
    const second=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>{throw Error('duplicate RPC')}});release();const done=await first;
    return !second.proceed&&done.proceed;
  });
  await check('session/academy changed during lookup stops rather than misroutes',async()=>{const r=await api.beforeFeedback(k,{...baseDeps,rpc:async()=>{const e=Error('changed');e.code='OBSERVATION_SCOPE_CHANGED';throw e}});return !r.proceed;});
  // Run the actual original handler bodies in a synthetic browser scope, not
  // reimplementations of their control flow. No real API/network is touched.
  const makeFn=(path,start,end,ctx)=>{
    const s=src[path],a=s.indexOf(start),b=end?s.indexOf(end,a+start.length):s.length;
    if(a<0||b<a)throw Error('source boundary missing '+path);
    return new Function('ctx','with(ctx){return ('+s.slice(a,b).trim()+');}')(ctx);
  };
  const pc='apps/pc/olli-record-feedback-generation.js',mob='apps/mobile/olli-observation-runtime.js';
  for(const [platform,path,end] of [['pc',pc,null],['mobile',mob,'function getStudentModeEntries']]){
    const run=async(proceed,withRef)=>{
      const calls=[],opts=[];
      const ctx={loading:false,observationFeedbackLoading:false,currentMemoStudent:{id:k.studentId,type:'elementary',name:'Fixture'},
        normalizeTodayFeedbackStudentName:x=>x,getOlliCurrentAcademyId:()=>binding.academyId,
        getOlliFeedbackTargetMonthForSave:(type,value)=>{calls.push('target_month');return value||'2027-07'},
        getFeedbackMonthLabel:()=> '8월',getFeedbackMonthNumber:()=>8,
        buildSceneCardUserText:x=>x,buildTodayFeedbackRequestContent:x=>x,
        document:{getElementById:()=>null},showFeedbackLoading:()=>{},hideFeedbackLoading:()=>{},
        window:{OlliGrowthObservation:{beforeFeedback:async c=>{calls.push('eligibility');if(c.targetMonth!=='2027-07')throw Error('wrong target');return {proceed,ref:withRef?ref:undefined}},ensureFeedbackScope:()=>{}}},
        fetch:async(_,request)=>{calls.push('AI');opts.push(JSON.parse(request.body));return {ok:true,text:async()=>JSON.stringify({reply:'fixture result'})}},
        parseReplyType:x=>({cleanText:x}),restoreFeedbackStudentAliases:x=>x,getFutureDirectionFromApiData:()=> '',
        saveElementaryFeedbackDirectly:async(_,o)=>{calls.push('save');opts.push(o);return true},
        openMemoFeedbackReviewPopup:(_,o)=>{calls.push('review');opts.push(o);return true},
        showPushToast:()=>{},alert:x=>calls.push('alert:'+x),console:{error:()=>{}}
      };
      const f=makeFn(path,'async function requestSceneCardFeedbackFromElementary',end,ctx);
      await f('Fixture','memo','',{studentId:k.studentId,studentDivision:'elementary',feedbackType:'growth',observationCreate:true});
      return {calls,opts};
    };
    await check(platform+' actual growth handler blocks AI on gate cancel',async()=>{const r=await run(false,false);return eq(r.calls,['target_month','eligibility']);});
    await check(platform+' actual growth handler freezes target and gate before AI',async()=>{const r=await run(true,true);return eq(r.calls,['target_month','eligibility','AI',platform==='pc'?'save':'review'])&&r.opts[0].feedbackMonthNumber===7&&r.opts[1].targetMonth==='2027-07'&&eq(r.opts[1].growthObservationRef,ref)&&!('growthObservationRef' in r.opts[0]);});
    await check(platform+' actual growth normal path unchanged after gate',async()=>{const r=await run(true,false);return eq(r.calls,['target_month','eligibility','AI',platform==='pc'?'save':'review'])&&r.opts[1].growthObservationRef===null;});
    const direct=async(pending)=>{
      const calls=[],payloads=[];
      const ctx={currentMemoStudent:{id:k.studentId,name:'Fixture',type:'elementary'},
        normalizeTodayFeedbackStudentName:x=>x,getOrCreateStudentForSupabaseSave:async()=>({id:k.studentId,name:'Fixture'}),
        window:{OlliGrowthObservation:{ensureFeedbackScope:()=>{},linkSavedFeedback:async(r,row,id)=>{calls.push('link');return r.clientRecordId===ref.clientRecordId&&row.id===88&&id===k.studentId;}}},
        getFeedbackTableNameByType:()=> 'feedbacks',getOlliFeedbackTargetMonthForSave:(_,v)=>v,
        getFeedbackMonthLabel:()=> '7월',getFeedbackMonthNumber:()=>7,addOlliAcademyToPayload:x=>({...x,academy_id:binding.academyId}),
        saveFeedbackRowVerified:async(_,p)=>{calls.push('save');payloads.push(p);return {id:88,target_month:p.target_month,__pending_sync:pending}},
        refreshRecordsAfterFeedbackSave:async()=>calls.push('refresh'),resetElementaryMemoAfterFeedbackSave:()=>calls.push('reset'),
        addMemoFeedbackArchiveItem:()=>calls.push('archive'),loadMemoFeedbackArchiveItemsFromSupabase:async()=>{},console:{warn:()=>{}}
      };
      const f=makeFn(path,platform==='pc'?'async function saveElementaryFeedbackDirectly(':'async function saveElementaryFeedbackDirectlyToArchive(',platform==='pc'?'async function requestSceneCardFeedbackFromElementary':'let observationFeedbackLoading',ctx);
      let failed=false;try{await f('fixture',{studentId:k.studentId,studentName:'Fixture',studentDivision:'elementary',feedbackType:'growth',targetMonth:'2027-07',growthObservationRef:ref});}catch(_){failed=true}
      return {calls,payloads,failed};
    };
    await check(platform+' actual growth save sends frozen month and verified id before link',async()=>{const r=await direct(false);return !r.failed&&r.payloads[0].target_month==='2027-07'&&r.payloads[0].client_record_id===ref.clientRecordId&&r.calls[0]==='save'&&r.calls[1]==='link';});
    await check(platform+' pending growth save does not link or clear memo',async()=>{const r=await direct(true);return r.failed&&eq(r.calls,['save']);});
  }
  const reg='packages/common/olli-feedback-registration-runtime.js';
  await check('actual weekly submit preserves input on canceled observation',async()=>{
    const input={value:'memo'},calls=[];
    const ctx={document:{getElementById:()=>input},window:{getOlliCurrentAcademyId:()=>binding.academyId,OlliGrowthObservation:{weeklyContext:async()=>({sessionKind:'regular',feedbackDate:k.feedbackDate}),beforeFeedback:async()=>{calls.push('eligibility');return {proceed:false}}}},growthObservationSubmitLocks:new Set(),normalizeKcfStudentType:()=> 'kinder',startKcfFeedbackRequestGuaranteed:()=>{calls.push('AI');return {id:'job'}}};
    await makeFn(reg,'async function continueKinderChatFeedbackSubmit','window.submitKinderChatFeedback',ctx)('memo',{id:k.studentId,name:'Fixture'},null);
    return input.value==='memo'&&eq(calls,['eligibility'])&&ctx.growthObservationSubmitLocks.size===0;
  });
  await check('actual weekly submit forwards reference only after gate succeeds',async()=>{
    const input={value:'memo'},calls=[];
    const ctx={document:{getElementById:()=>input},window:{getOlliCurrentAcademyId:()=>binding.academyId,OlliGrowthObservation:{weeklyContext:async()=>({sessionKind:'regular',feedbackDate:k.feedbackDate}),beforeFeedback:async()=>{calls.push('eligibility');return {proceed:true,ref}},ensureFeedbackScope:()=>{}}},growthObservationSubmitLocks:new Set(),normalizeKcfStudentType:()=> 'kinder',getKcfStudentPromptType:()=> 'class',getKcfStudentFeedbackLabel:()=> 'fixture',startKcfFeedbackRequestGuaranteed:o=>{calls.push('AI');if(!eq(o.growthObservationRef,ref))throw Error('missing reference');return {id:'job'}},clearKcfSelectedStudent:()=>{},console:{warn:()=>{}}};
    await makeFn(reg,'async function continueKinderChatFeedbackSubmit','window.submitKinderChatFeedback',ctx)('memo',{id:k.studentId,name:'Fixture'},null);
    return input.value===''&&eq(calls,['eligibility','AI'])&&ctx.growthObservationSubmitLocks.size===0;
  });
  const common='packages/common/olli-feedback-runtime.js',live='apps/mobile/kinder-feedback.js';
  for(const [platform,path,start,end] of [['queue',common,'async function saveTodayFeedbackItem','function getFeedbackMonthNumber'],['live',live,'async function saveKinderChatFeedbackLiveOnce','function reportKinderChatFeedbackFailure']]){
    const run=async(pending)=>{
      const calls=[],item={id:'job',resultText:'fixture',studentName:'Fixture',studentDivision:'kinder',studentId:k.studentId,feedbackType:'class',growthObservationRef:ref};
      const ctx={window:{OlliGrowthObservation:{ensureFeedbackScope:()=>{},linkSavedFeedback:async(r,row,id)=>{calls.push('link');if(row.id!==88||id!==k.studentId)throw Error('wrong saved id');return true}}},
        getTodayFeedbackItemById:()=>item,getKinderChatFeedbackLiveItem:()=>item,getTodayFeedbackExportBlockReason:()=>'',normalizeTodayFeedbackStudentName:x=>x,
        autoSaveGeneratedFeedback:async(_,o)=>{calls.push('save');if(o.clientRecordId!==ref.clientRecordId)throw Error('wrong mutation id');return {id:88,__pending_sync:pending}},
        linkFeedbackPhotosToStudent:async()=>{},getFeedbackTableNameByType:()=> 'feedbacks',getOlliCurrentAcademyId:()=>binding.academyId,updateTodayFeedbackItem:()=>{},
        document:{querySelector:()=>null},CSS:{escape:x=>x},showPushToast:()=>{},persistKinderChatFeedbackLiveSessionNow:()=>{},syncKinderChatFeedbackLiveItemToInbox:()=>{},refreshKinderChatFeedbackLiveActions:()=>{},console:{warn:()=>{},error:()=>{}}
      };
      const f=makeFn(path,start,end,ctx);
      const ok=await (platform==='queue'?f('job',null,k.studentId):f('job',k.studentId));return {ok,calls};
    };
    await check(platform+' original save links exact server row after save',async()=>{const r=await run(false);return r.ok&&eq(r.calls,['save','link']);});
    await check(platform+' pending save does not link',async()=>{const r=await run(true);return !r.ok&&eq(r.calls,['save']);});
  }
  await check('both HTML entries load one common module before shared feedback runtime',()=>['apps/pc/index.html','apps/mobile/index.html'].every(p=>{
    const s=src[p];return (s.match(/src="olli-growth-observation-common\.js\?/g)||[]).length===1&&s.indexOf('src="olli-growth-observation-common.js?')<s.indexOf('src="olli-feedback-runtime.js?');
  }));
  await check('server link bound to exact mutation id without changing existing tables',()=>{const s=src['supabase/migrations/20261213035111_student_growth_observations.sql'];return (s.match(/f\.client_mutation_id='growthobs_'\|\|p_student_id::text\|\|'_'\|\|v_current\.milestone_months::text/g)||[]).length===2&&!/(insert into|update|delete from)\s+public\.(students|feedbacks|summary_feedbacks)\b/i.test(s);});
  return results;
}
test('STEP 5 shared gate and actual feedback handlers with isolated synthetic RPC/API',async()=>{const results=await runIntegrationTests(src,api);assert.deepEqual(results.filter(x=>!x.ok),[]);});
