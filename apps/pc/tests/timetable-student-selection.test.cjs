'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../pc-timetable.js'),'utf8');
const part=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const clean=x=>String(x??'').trim();
const listeners=()=>{const handlers=new Map();return {addEventListener(name,fn){const list=handlers.get(name)||[];list.push(fn);handlers.set(name,list);},emit(name,event={}){for(const fn of handlers.get(name)||[])fn(event);}};};
const student={id:'student-1',name:'테스트가',division:'kinder'};
const other={id:'student-2',name:'테스트나',division:'kinder'};
function fixture(students=[student]){
  const draft={kind:'add',division:'kinder',addType:'makeup',studentId:'',query:'테스트'};
  const state={dialog:draft};const clicks=[];const frames=[];
  const input={...listeners(),value:'테스트',matches:()=>true,blur(){this.blurred=true;}};
  const save={disabled:true,textContent:''};
  const buttons=students.map(s=>{const classes=new Set();const b={dataset:{ttAddStudent:s.id},matches:q=>q==='[data-tt-add-student]',closest:()=>b,classList:{contains:x=>classes.has(x),toggle(x,on){on?classes.add(x):classes.delete(x);}},setAttribute(){},scrollIntoView(){},click(){clicks.push(s.id);api.commitDialogStudentSelection(this);}};return b;});
  const picker={querySelectorAll:()=>buttons};
  input.closest=()=>({querySelector:()=>picker});
  const dialog={...listeners(),querySelector:q=>q==='[data-tt-add-search]'?input:q==='[data-tt-save-add]'?save:null,querySelectorAll:()=>[],setPointerCapture(id){this.captured=id;}};
  let renders=0;
  const service={activeStudents:()=>students};
  const renderDialog=()=>{renders++;input.value=draft.query;api.syncAddSaveButton(dialog);};
  const studentById=id=>students.find(s=>s.id===id);
  const divisionOf=s=>s.division;
  const extracted=part('  const composingStudentSearchInputs','  let activeClockPicker')+
    part('  function isGuestAddType','  // Registering a different A/B')+
    part('  function addPickerHtml','  function addStudentFieldHtml')+
    part('  function syncAddSaveButton','  function renderAddPickerResults')+
    part('  function bindAddStudentField','  function addDialogHtml');
  const api=new Function('clean','state','service','studentById','divisionOf','document','renderDialog','requestAnimationFrame','applyRecurringPickupTemplate','existingMakeupForGroupChange','renderAddPickerResults','esc','studentScheduleText',extracted+';return {handleDialogStudentSearchKeydown,commitDialogStudentSelection,bindAddStudentPointerSelection,bindAddStudentField,bindImeSafeSearch,addPickerHtml,hasAddRegistrationTarget,syncAddSaveButton};')(
    clean,state,service,studentById,divisionOf,{getElementById:()=>dialog},renderDialog,fn=>frames.push(fn),()=>{},()=>null,()=>{},clean,()=>'');
  const key=(key,extra={})=>api.handleDialogStudentSearchKeydown({key,target:input,preventDefault(){},stopPropagation(){},...extra});
  const pointer=(type,button=buttons[0],extra={})=>dialog.emit(type,{target:button,button:0,pointerType:'touch',pointerId:1,isPrimary:true,clientX:10,clientY:10,preventDefault(){this.prevented=true;},...extra});
  return {api,draft,state,buttons,clicks,input,dialog,key,pointer,frames,save,get renders(){return renders;}};
}
test('sole result Enter commits actual student ID and enables registration',()=>{
  const f=fixture();assert.match(f.api.addPickerHtml(f.draft),/keyboardActive/);assert.equal(f.api.hasAddRegistrationTarget(f.draft),false);
  f.key('Enter');assert.deepEqual(f.clicks,[student.id]);assert.equal(f.draft.studentId,student.id);assert.equal(f.draft.query,student.name);assert.equal(f.save.disabled,false);
});
test('multiple results require explicit direction-key selection',()=>{
  const f=fixture([student,other]);f.key('Enter');assert.equal(f.draft.studentId,'');f.key('ArrowDown');f.key('ArrowDown');f.key('Enter');assert.equal(f.draft.studentId,other.id);
});
test('IME Enter does not commit a partially composed name',()=>{
  const f=fixture();f.api.bindImeSafeSearch(f.input,()=>{},()=>{},null);
  f.input.emit('compositionstart');f.key('Enter');assert.equal(f.draft.studentId,'');f.input.emit('compositionend');f.key('Enter',{keyCode:229});assert.equal(f.draft.studentId,'');f.key('Enter');assert.equal(f.draft.studentId,student.id);
});
test('IME duplicate input is skipped but distinct subsequent input is preserved',()=>{
  const f=fixture();const values=[];f.api.bindImeSafeSearch(f.input,v=>values.push(v),()=>{},null);
  f.input.emit('compositionstart');f.input.value='테스트가';f.input.emit('compositionend');f.input.emit('input');f.input.value='테스트';f.input.emit('input');assert.deepEqual(values,['테스트가','테스트']);
  f.input.emit('compositionstart');f.input.value='테스트나';f.input.emit('compositionend');f.input.value='테스트';f.input.emit('input');assert.deepEqual(values,['테스트가','테스트','테스트나','테스트']);
});
test('touch confirms only on completed tap; scroll and cancellation do not select',()=>{
  const f=fixture();f.api.bindAddStudentPointerSelection(f.dialog);
  f.pointer('pointerdown');assert.equal(f.draft.studentId,'');assert.equal(f.dialog.captured,1);
  f.pointer('pointermove',f.buttons[0],{clientY:35});f.pointer('pointerup');assert.equal(f.draft.studentId,'');
  f.pointer('pointerdown');f.pointer('pointercancel');f.pointer('pointerup');assert.equal(f.draft.studentId,'');
  f.pointer('pointerdown');f.pointer('pointerup',f.dialog);assert.equal(f.draft.studentId,student.id);assert.equal(f.save.disabled,false);
});
test('mouse still selects by click, never merely pointerdown',()=>{
  const f=fixture();f.api.bindAddStudentPointerSelection(f.dialog);f.pointer('pointerdown',f.buttons[0],{pointerType:'mouse'});assert.equal(f.draft.studentId,'');f.buttons[0].click();assert.equal(f.draft.studentId,student.id);
});
test('editing selected name immediately invalidates ID even during IME',()=>{
  const f=fixture();f.draft.studentId=student.id;f.draft.query=student.name;f.input.value=student.name;f.api.syncAddSaveButton(f.dialog);assert.equal(f.save.disabled,false);f.api.bindAddStudentField(f.dialog);
  f.input.emit('compositionstart');f.input.value='테스트';f.input.emit('input',{isComposing:true});assert.equal(f.draft.studentId,'');assert.equal(f.save.disabled,true);f.input.emit('compositionend');assert.equal(f.draft.query,'테스트');
});
test('no result never registers a student',()=>{const f=fixture([]);f.key('Enter');assert.equal(f.api.hasAddRegistrationTarget(f.draft),false);assert.equal(f.save.disabled,true);});
test('old dialog touch cannot select a student in replacement dialog',()=>{
  const f=fixture();f.api.bindAddStudentPointerSelection(f.dialog);f.pointer('pointerdown');f.state.dialog={...f.draft};f.pointer('pointerup');assert.equal(f.state.dialog.studentId,'');
});
test('regular and wait registration share the same confirmed student state',()=>{
  for(const addType of ['regular','wait']){const f=fixture();f.draft.addType=addType;f.key('Enter');assert.equal(f.draft.studentId,student.id);assert.equal(f.save.disabled,false);}
});
