'use strict';
// STEP 8 DESIGN PROTOTYPE ONLY. Not imported by either app, API, manifest, or migration.
// Never fetch, write, call AI, or accept this as an authentication boundary.
module.exports=function createDraft(catalog,rules){
 const keys=new Set(['elementary','summary','kinder_one_month']);
 const text=v=>typeof v==='string'?v:'';
 const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(text(v))&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 const stamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&date(v.slice(0,10))?Date.parse(v):NaN;
 const kst=v=>new Date(v+32400000).toISOString().slice(0,10);
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 function applies(c){
  if(!c||!keys.has(c.promptType)||c.warmup||c.flow!=='create')return false;
  if(c.promptType==='elementary')return c.division==='elementary'&&c.feedbackType==='growth'&&c.sessionKind==='regular'&&c.observationCreate===true;
  return c.feedbackType==='consultation'&&['automatic','manual'].includes(c.mode)&&
   (c.promptType==='kinder_one_month'?c.division==='kinder'&&c.months===1:
     ['kinder','elementary'].includes(c.division)&&[1,3,6,12].includes(c.months)&&!(c.division==='kinder'&&c.months===1));
 }
 function select(rows,c){
  const no=reason=>({reason,periods:[]});
  if(c.lookupFailed)return no('조회 실패');
  if(c.authorized!==true||!text(c.academyId)||!text(c.studentId)||!date(c.cutoffDate)||!Number.isFinite(stamp(c.asOf))||!Array.isArray(rows))return no('검증 불가');
  if(rows.some(r=>!r||r.academy_id!==c.academyId||r.student_id!==c.studentId))return no('범위 불일치');
  const cutoff=Math.min(Date.parse(c.cutoffDate+'T14:59:59.999Z'),stamp(c.asOf));
  const periods=[];
  // Initial kindergarten consultation must never turn later milestones into initial adaptation evidence.
  for(const m of c.promptType==='kinder_one_month'?[1]:catalog.MILESTONES){
   const candidates=rows.filter(r=>r.milestone_months===m);
   if(candidates.some(r=>!Number.isInteger(r.revision)||r.revision<1||!Number.isFinite(stamp(r.recorded_at))))continue;
   const past=candidates.filter(r=>stamp(r.recorded_at)<=cutoff).sort((a,b)=>b.revision-a.revision);
   const r=past[0];
   if(!r||past.filter(x=>x.revision===r.revision).length!==1||r.status!=='completed')continue;
   if(!['kinder','elementary'].includes(r.division_at_observation)||!date(r.due_date)||r.due_date>c.cutoffDate||!Number.isFinite(stamp(r.observed_at))||stamp(r.observed_at)>cutoff||stamp(r.observed_at)>stamp(r.recorded_at)||!catalog.validateState(r,true).ok)continue;
   const observed=[],unknown=[],unanswered=[];
   for(const q of catalog.questions){
    if(!own(r.answers,q.id)){unanswered.push(q.label);continue;}
    const ids=r.answers[q.id];
    if(ids[0]===catalog.NOT_OBSERVED){unknown.push(q.label);continue;}
    observed.push({id:q.id,label:q.label,options:q.options.filter(o=>ids.includes(o.id)).map(o=>o.label)});
   }
   // All-missing rows carry no evidence. Only status, not actual notes/IDs, leaves this draft.
   periods.push({months:m,observedDate:kst(stamp(r.observed_at)),division:r.division_at_observation,observed,unknown,unanswered});
  }
  return {reason:periods.some(p=>p.observed.length)?'확인된 선택 있음':'확인된 선택 없음',periods};
 }
 function block(history){
  if(!history.periods.some(p=>p.observed.length))return '[성장 이력 참고자료]\n확인된 관찰 선택 없음. 실제 수업 기록만 사용.\n[/성장 이력 참고자료]';
  return '[성장 이력 참고자료]\n완료된 회차의 관찰 당시 선택만 표시. 나열하지 않은 항목은 판단 근거 없음.\n'+history.periods.map(p=>
   p.months+'개월 | 관찰일 '+p.observedDate+' | '+(p.division==='kinder'?'유치부':'초등부')+'\n'+
   (p.observed.map(q=>q.label+': '+q.options.join('·')).join('; ')||'확인된 선택 없음')+
   (p.unknown.length?'\n미관찰: '+p.unknown.join('·'):'')+
   (p.unanswered.length?'\n미작성: '+p.unanswered.join('·'):'')
  ).join('\n')+'\n[/성장 이력 참고자료]';
 }
 function compose(base,user,c,rows){
  if(typeof base!=='string'||typeof user!=='string')throw Error('BASE_INPUT_INVALID');
  if(!applies(c))return {system:base,user,applied:false,history:null,block:''};
  // Preserve the current handler's no-lesson-record return, not an AI call.
  if(c.feedbackType==='consultation'&&c.hasLessonRecords!==true)return {system:base,user,applied:false,skipAI:true,history:null,block:''};
  const history=select(rows,c),data=block(history);
  return {system:base+'\n\n'+rules,user:user+'\n\n'+data,applied:true,history,block:data};
 }
 return {applies,select,block,compose};
};
