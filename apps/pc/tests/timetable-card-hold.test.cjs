'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ui=fs.readFileSync('pc-timetable.js','utf8');
const css=fs.readFileSync('pc-timetable.css','utf8');
function part(a,b){const i=ui.indexOf(a),j=ui.indexOf(b,i+1);assert.ok(i>=0&&j>i);return ui.slice(i,j);}
function harness(){
 const classes=new Set(),card={isConnected:true,closest:()=>null,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}};
 const state={active:true,pane:'schedule',cardPress:null,suppressCardPressClickUntil:0};
 let timer=null;
 const global={setTimeout:(fn,ms)=>{assert.equal(ms,250);timer=fn;return 1;},clearTimeout:()=>{timer=null;}};
 const src=part('  const TIMETABLE_CARD_HOLD_MS','  function clearTimetableDrag()');
 const api=new Function('state','global','dragSourceForCard',src+';return {onTimetableCardPress,onTimetableCardPressMove,onTimetableCardPressEnd,cancelTimetableCardPress};')(state,global,()=>({id:'x'}));
 const event=(opts={})=>({pointerId:1,pointerType:'mouse',button:0,buttons:1,clientX:20,clientY:20,target:{closest:s=>s==='.olliTtStudent[data-tt-drag-kind]'?card:null},...opts});
 return {state,classes,card,api,event,tick:()=>timer?.()};
}
test('plain hover stays stationary, only ready or dragging lifts',()=>{
 const hover=css.match(/\.olliTtStudent:hover\s*\{([^}]*)\}/)[1];
 assert.doesNotMatch(hover,/transform/);
 assert.match(css,/\.olliTtStudent\.olliTtDragReady\s*\{[^}]*translateY\(-3px\)/);
 assert.match(ui,/press && press.card === card && !press.ready/);
});
test('short click remains normal, held release does not click',()=>{
 const h=harness();
 h.api.onTimetableCardPress(h.event());h.api.onTimetableCardPressEnd(h.event());
 assert.equal(h.state.suppressCardPressClickUntil,0);h.tick();assert.equal(h.classes.size,0);
 h.api.onTimetableCardPress(h.event());h.tick();assert.ok(h.classes.has('olliTtDragReady'));
 h.api.onTimetableCardPressEnd(h.event());assert.equal(h.classes.size,0);assert.ok(h.state.suppressCardPressClickUntil>Date.now());
});
test('early motion rejects hold, touch retains native path, cancellation clears ready',()=>{
 const h=harness();
 h.api.onTimetableCardPress(h.event());h.api.onTimetableCardPressMove(h.event({clientX:40}));h.tick();
 assert.equal(h.state.cardPress.ready,false);assert.equal(h.state.cardPress.rejected,true);
 h.api.onTimetableCardPressEnd(h.event());assert.ok(h.state.suppressCardPressClickUntil>Date.now());
 h.api.onTimetableCardPress(h.event({pointerType:'touch'}));h.tick();assert.equal(h.state.cardPress,null);
 h.api.onTimetableCardPress(h.event());h.tick();h.api.cancelTimetableCardPress();assert.equal(h.classes.size,0);
});
test('card padding routes to existing action without opening empty slot',()=>{
 const primary={name:'attendance'},secondary={name:'settings',getBoundingClientRect:()=>({left:90})};
 const card={closest:()=>null,hasAttribute:()=>false,querySelector:s=>s.includes('.olliTtAttendanceBtn')?primary:secondary};
 const target={closest:s=>s==='.olliTtStudent'?card:null};
 const f=new Function(part('  function timetableCardClickAction(','  function onTimetableClick(')+';return timetableCardClickAction;')();
 assert.equal(f({target,clientX:5}),primary);assert.equal(f({target,clientX:95}),secondary);
 assert.match(ui,/if \(event.target.closest\('\.olliTtStudent'\)\) \{ event.stopPropagation\(\); return; \}/);
});

test('holding the menu button on an already enrolled card still opens its exact lesson',()=>{
 const h=harness();
 const entry={dataset:{ttEntry:'regular',studentId:'registered-student',enrollmentId:'wednesday-class',sessionDate:'2027-01-06'}};
 const target={
  closest(selector){
   if(selector.includes('.olliTtStudentMore[data-tt-entry]')||selector==='[data-tt-entry]') return entry;
   if(selector==='.olliTtStudent[data-tt-drag-kind]') return h.card;
   return null;
  }
 };
 const event=h.event({target,detail:1,preventDefault(){},stopPropagation(){}});
 h.api.onTimetableCardPress(event);
 h.tick();
 h.api.onTimetableCardPressEnd(event);
 const opened=[];
 const click=new Function('state','handleScheduleControl','timetableCardClickAction','openRegularCardSettings',
  part('  function onTimetableClick(','  function studentScheduleText(')+';return onTimetableClick;'
 )(h.state,()=>false,()=>null,(...args)=>opened.push(args));
 click(event);
 assert.deepEqual(opened,[['registered-student','wednesday-class','2027-01-06']]);
 assert.equal(h.state.suppressCardPressClickUntil,0);
});
