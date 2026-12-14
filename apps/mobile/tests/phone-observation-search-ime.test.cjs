'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../olli-observation-roster-phone.js'),'utf8');
const section=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return src.slice(i,j)};
function fixture(){
 const listeners={};
 const input={value:'',addEventListener:(name,fn)=>{listeners[name]=fn}};
 const classList={remove(){},toggle(){}};
 const list={innerHTML:'',classList,style:{removeProperty(){}},removeAttribute(){},inert:true};
 const label={textContent:''};let replacements=0;
 const container={querySelector(sel){return {'#memoRosterSearchInput':input,'.memoBodyRosterList':list,'.memoBodyRosterSortValue':label}[sel]||null},set innerHTML(v){replacements++}};
 const doc={activeElement:input,getElementById:id=>({'memoRosterSearchInput':input,'memoStudentRosterView':container}[id]||null),querySelector:()=>null,querySelectorAll:()=>[]};
 const code="let observationRosterSearchFocused=true,observationRosterSearchComposing=false,observationRosterSearchQuery='',observationRosterSortPopupOpen=false;\n"+
 section('function bindObservationRosterFooterEvents()','function getObservationRosterScheduleSignature()')+
 section('function renderObservationMemoRoster()','function applyObservationMemoNavigationIcons()')+
 '\nreturn {bind:bindObservationRosterFooterEvents,render:renderObservationMemoRoster,query:()=>observationRosterSearchQuery};';
 const api=new Function('document','getObservationRosterSortCriterion','getObservationRosterStudentsForCurrentSort','getObservationRosterSortLabel','escapeHtml','getObservationRosterMeta','renderOlliStudentGroupUnsetGuideMarker','renderOlliStudentRosterMarkers','getObservationRosterRightGuide','getObservationRosterSectionKey','renderObservationRosterFooter',code)(
 doc,()=> 'lessonDay',()=>[{id:'1',name:'윤리언'}],()=> '요일',String,()=>'',()=>'',()=>'',()=>'',()=>'',()=> 'footer');
 api.bind();return {api,input,list,listeners,doc,replacements:()=>replacements};
}
test('Korean composition is not interrupted by input or background refresh; committed name filters without replacing DOM',()=>{
 const f=fixture();
 f.listeners.compositionstart();
 f.input.value='ㅇ';f.listeners.input({isComposing:true});f.api.render();
 assert.equal(f.api.query(),'');assert.equal(f.replacements(),0);
 f.input.value='윤리언';f.listeners.compositionend();
 assert.equal(f.api.query(),'윤리언');assert.match(f.list.innerHTML,/윤리언/);
 f.listeners.input({isComposing:false});f.api.render();
 assert.equal(f.doc.activeElement,f.input);assert.equal(f.replacements(),0);
});
test('ordinary input, backspace and closing focus do not force the caret to the end',()=>{
 const f=fixture();
 f.input.value='윤';f.listeners.input({isComposing:false});assert.equal(f.api.query(),'윤');
 f.input.value='';f.listeners.input({isComposing:false});assert.equal(f.api.query(),'');assert.equal(f.list.innerHTML,'');
 assert.equal(f.replacements(),0);
 f.listeners.blur();f.doc.activeElement=null;f.api.render();assert.equal(f.replacements(),1);
});
test('search uses normalized Korean and does not refocus or rewrite the input during updates',()=>{
 const body=section('function bindObservationRosterFooterEvents()','function getObservationRosterScheduleSignature()');
 assert.match(body,/compositionstart/);assert.match(body,/compositionend/);
 assert.doesNotMatch(body,/nextInput|setSelectionRange/);
 assert.match(src,/normalize\('NFC'\)\.includes\(observationRosterSearchQuery\)/);
});
