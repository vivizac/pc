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
 const original={quantity:item.purchase_quantity==null?'':String(item.purchase_quantity),amount:item.purchase_total_amount==null?'':String(item.purchase_total_amount),revision:Number(item.revision||0)};
 const values=drafts.get(key)||original;
 for(const [input,title,value,min,max] of [[qty,'구매 개수',values.quantity,1,1000000],[amount,'총 결제금액(원)',values.amount,0,1000000000]]){
  const label=node('label');input.type='number';input.inputMode='numeric';input.min=String(min);input.max=String(max);input.step='1';input.value=value;input.placeholder='미입력';label.append(node('span',title),input);fields.append(label);
 }
 const status=node('small');status.setAttribute('role','status');
 const actions=node('div');actions.className='olliMaterialPurchaseActions';
 const save=node('button','구매 내역 저장'),reset=node('button','입력 취소');save.type=reset.type='button';reset.hidden=!drafts.has(key);
 const remember=()=>{drafts.set(key,{quantity:qty.value,amount:amount.value,revision:drafts.get(key)?.revision??original.revision});reset.hidden=false;};
 qty.addEventListener('input',remember);amount.addEventListener('input',remember);
 reset.addEventListener('click',()=>{drafts.delete(key);qty.value=original.quantity;amount.value=original.amount;status.textContent='';reset.hidden=true;});
 if(values.revision!==original.revision)status.textContent='다른 기기에서 변경되었습니다. 입력 취소 후 다시 입력해 주세요.';
 save.addEventListener('click',async()=>{
  if(save.disabled)return;
  const parse=(input,min,max)=>{if(input.validity.badInput)throw Error('숫자를 확인해 주세요.');if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('개수와 금액을 올바른 정수로 입력해 주세요.');return n;};
  let q,a;try{if((drafts.get(key)?.revision??original.revision)!==original.revision)throw Error('주문이 변경되었습니다. 입력 취소 후 다시 입력해 주세요.');q=parse(qty,1,1000000);a=parse(amount,0,1000000000);}catch(e){status.textContent=e.message;return;}
  save.disabled=reset.disabled=qty.disabled=amount.disabled=true;status.textContent='저장 중...';
  try{await onSave({quantity:q,amount:a,revision:original.revision,discardDraft:()=>drafts.delete(key)});drafts.delete(key);status.textContent='저장했습니다.';}
  catch(e){status.textContent=e?.message||'저장하지 못했습니다.';}
  finally{save.disabled=reset.disabled=qty.disabled=amount.disabled=false;}
 });
 actions.append(save,reset);wrap.append(node('strong','실제 구매 내역'),fields,node('small','주문완료·도착 상태의 결제금액만 주문일 기준 월별 재료비에 반영됩니다. 주문일이 없는 기존 도착 건은 기록된 도착일 기준입니다.'),actions,status);return wrap;
}
global.OlliMaterialPurchaseCommon=Object.freeze({createEditor});
})(window);
