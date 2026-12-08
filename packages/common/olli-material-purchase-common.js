(function(global){
'use strict';
const drafts=new Map();
function node(tag,text){const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;}
function createEditor({item,academyId,canProcess,onSave}){
 if(!canProcess)return null;
 const key=String(academyId)+':'+String(item.id);
 const wrap=node('section');wrap.className='olliMaterialPurchaseEditor';
 const fields=node('div');fields.className='olliMaterialPurchaseFields';
 const qty=node('input'),amount=node('input');
 let original={quantity:item.purchase_quantity==null?'':String(item.purchase_quantity),amount:item.purchase_total_amount==null?'':String(item.purchase_total_amount),revision:Number(item.revision||0)};
 const values=drafts.get(key)||original;
 for(const [input,title,value,min,max] of [[qty,'구매 개수',values.quantity,1,1000000],[amount,'총 결제금액(원)',values.amount,0,1000000000]]){
  const label=node('label');input.required=item.direct_expense===true;input.type='number';input.inputMode='numeric';input.min=String(min);input.max=String(max);input.step='1';input.value=value;input.placeholder='미입력';label.append(node('span',title),input);fields.append(label);
 }
 const status=node('small');status.setAttribute('role','status');
 const actions=node('div');actions.className='olliMaterialPurchaseActions';
 const save=node('button','구매 내역 저장'),reset=node('button','입력 취소');save.type=reset.type='button';reset.hidden=!drafts.has(key);
 let saving=false;
 const same=(value,base)=>value===''||base===''?value===base:Number(value)===Number(base);
 const dirty=()=>!same(qty.value,original.quantity)||!same(amount.value,original.amount)||qty.validity.badInput||amount.validity.badInput;
 const sync=()=>{save.disabled=saving||!dirty();reset.disabled=saving;reset.hidden=!dirty();qty.disabled=amount.disabled=saving;};
 const remember=()=>{if(dirty())drafts.set(key,{quantity:qty.value,amount:amount.value,revision:drafts.get(key)?.revision??original.revision});else drafts.delete(key);sync();};
 sync();
 qty.addEventListener('input',remember);amount.addEventListener('input',remember);
 reset.addEventListener('click',()=>{drafts.delete(key);qty.value=original.quantity;amount.value=original.amount;status.textContent='';sync();});
 if(values.revision!==original.revision)status.textContent='다른 기기에서 변경되었습니다. 입력 취소 후 다시 입력해 주세요.';
 save.addEventListener('click',async()=>{
  if(save.disabled)return;
  const parse=(input,min,max)=>{if(input.validity.badInput)throw Error('숫자를 확인해 주세요.');if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('개수와 금액을 올바른 정수로 입력해 주세요.');return n;};
  let q,a;try{if((drafts.get(key)?.revision??original.revision)!==original.revision)throw Error('주문이 변경되었습니다. 입력 취소 후 다시 입력해 주세요.');q=parse(qty,1,1000000);a=parse(amount,0,1000000000);if(item.direct_expense&&(q===null||a===null))throw Error('직접 지출의 개수와 결제금액은 비워 둘 수 없습니다.');}catch(e){status.textContent=e.message;return;}
  saving=true;sync();status.textContent='저장 중...';
  try{const result=await onSave({quantity:q,amount:a,revision:original.revision,discardDraft:()=>drafts.delete(key)});original={quantity:q==null?'':String(q),amount:a==null?'':String(a),revision:Number(result?.revision??original.revision+1)};drafts.delete(key);status.textContent='저장했습니다.';}
  catch(e){status.textContent=e?.message||'저장하지 못했습니다.';}
  finally{saving=false;sync();}
 });
 actions.append(save,reset);wrap.append(node('strong','실제 구매 내역'),fields,node('small','주문완료·도착 상태의 결제금액만 주문일 기준 월별 재료비에 반영됩니다. 주문일이 없는 기존 도착 건은 기록된 도착일 기준입니다.'),actions,status);return wrap;
}
const expenseDrafts=new Map();
function todayKst(){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;}
function openExpense({academyId,onSave,onSaved}){
 const key=String(academyId||'');
 if(!key||document.querySelector('.olliMaterialExpenseOverlay'))return false;
 const draft=expenseDrafts.get(key)||{name:'',date:todayKst(),quantity:'1',amount:'',memo:'',mutationId:global.crypto.randomUUID()};
 const overlay=node('div');overlay.className='olliMaterialExpenseOverlay';
 const form=node('form');form.className='olliMaterialExpenseModal';form.setAttribute('role','dialog');form.setAttribute('aria-modal','true');form.setAttribute('aria-label','지출등록');
 form.append(node('h3','지출등록'),node('small','직접 구매한 재료를 지난 주문내역에 저장하고 지출일의 재료비에 자동 반영합니다.'));
 const fields={};
 for(const [key,label,type,value] of [['name','품목명','text',draft.name],['date','지출일','date',draft.date],['quantity','구매 개수','number',draft.quantity],['amount','총 결제금액(원)','number',draft.amount],['memo','메모 (선택)','textarea',draft.memo]]){
  const wrap=node('label'),input=node(type==='textarea'?'textarea':'input');
  if(type!=='textarea')input.type=type;input.value=value;input.required=key!=='memo';
  if(key==='name')input.maxLength=120;
  if(key==='memo')input.maxLength=1000;
  if(key==='date'){input.min='2000-01-01';input.max=todayKst();}
  if(key==='quantity'||key==='amount'){input.min='1';input.max=key==='quantity'?'1000000':'1000000000';input.step='1';input.inputMode='numeric';}
  fields[key]=input;wrap.append(node('span',label),input);form.append(wrap);
 }
 const status=node('small');status.setAttribute('role','status');
 const actions=node('div');actions.className='olliMaterialPurchaseActions';
 const save=node('button','저장하기'),cancel=node('button','취소');save.type='submit';cancel.type='button';actions.append(save,cancel);form.append(status,actions);overlay.append(form);
 let busy=false;
 const remember=()=>{for(const [k,input] of Object.entries(fields))draft[k]=input.value;expenseDrafts.set(key,draft);};
 const close=()=>{if(!busy){if(draft.attempted)remember();else expenseDrafts.delete(key);overlay.remove();}};
 for(const input of Object.values(fields))input.addEventListener('input',remember);
 cancel.addEventListener('click',close);overlay.addEventListener('click',e=>{if(e.target===overlay)close();});overlay.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy||!form.reportValidity())return;
  remember();if(!draft.name.trim()){status.textContent='품목명을 입력해 주세요.';return;}
  draft.attempted=true;busy=true;save.disabled=cancel.disabled=true;Object.values(fields).forEach(input=>input.disabled=true);status.textContent='저장 중...';
  try{const result=await onSave({name:draft.name.trim(),date:draft.date,quantity:Number(draft.quantity),amount:Number(draft.amount),memo:draft.memo.trim(),mutationId:draft.mutationId});expenseDrafts.delete(key);overlay.remove();try{await onSaved?.(result,draft.date);}catch(_){}}
  catch(error){status.textContent=error?.message||'저장하지 못했습니다. 다시 시도해 주세요.';busy=false;save.disabled=cancel.disabled=false;Object.values(fields).forEach(input=>input.disabled=false);}
 });
 document.body.append(overlay);fields.name.focus();return true;
}
function bindExpenseButton({createId,canProcess,onClick}){
 const create=document.getElementById(createId);if(!create)return;
 let button=document.getElementById(createId+'Expense');
 if(!button){button=node('button','＋ 지출등록');button.id=createId+'Expense';button.type='button';button.className='olliMaterialExpenseButton';create.after(button);}
 button.hidden=!canProcess;button.onclick=()=>{if(!button.hidden&&!create.hidden)onClick();};
}
global.OlliMaterialPurchaseCommon=Object.freeze({createEditor,openExpense,bindExpenseButton});
})(window);
