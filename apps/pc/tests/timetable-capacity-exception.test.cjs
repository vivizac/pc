'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname,'../pc-timetable.js'),'utf8');
const css = fs.readFileSync(path.join(__dirname,'../pc-timetable.css'),'utf8');
const a = ui.indexOf('  async function registerWithCapacityConfirmation(');
const b = ui.indexOf('  async function saveAdd()', a);
const source=ui.slice(a,b);
function fixture(type='regular', approved=true) {
  const dialog={addType:type}, state={dialog};
  let academy='A', prompts=0, calls=[];
  const full=Object.assign(new Error('full'),{capacityFull:true,canOverride:true,capacity:5,occupied:5});
  const register=async override=>{calls.push(override); if (!override) throw full; return {ok:true};};
  const helper=new Function('state','currentSyncAcademyId','confirmCapacityException','clean',source+';return registerWithCapacityConfirmation;')(
    state,()=>academy,async()=>{prompts++;return typeof approved==='function'?approved(state):approved}, value=>String(value??''));
  return {dialog, state, full, register, helper, calls, prompts:()=>prompts};
}
test('normal registration never prompts and uses normal RPC',async()=>{
 const f=fixture(); assert.deepEqual(await f.helper(f.dialog,async value=>{assert.equal(value,null);return {ok:true};}),{ok:true});
 assert.equal(f.prompts(),0);
});
for (const type of ['regular','makeup','trial']) test(type+' requires explicit confirmation and exact count',async()=>{
 const f=fixture(type); assert.deepEqual(await f.helper(f.dialog,f.register),{ok:true});
 assert.deepEqual(f.calls,[null,{capacity:5,occupied:5}]);assert.equal(f.prompts(),1);
});
test('cancel, insufficient role, and waiting do not retry',async()=>{
 const f=fixture('regular',false); await assert.rejects(f.helper(f.dialog,f.register),e=>e.capacityCancelled===true);assert.deepEqual(f.calls,[null]);
 const g=fixture();g.full.canOverride=false;await assert.rejects(g.helper(g.dialog,g.register),g.full);assert.equal(g.prompts(),0);
 const h=fixture('wait');await assert.rejects(h.helper(h.dialog,h.register),h.full);assert.equal(h.prompts(),0);
});
test('changed dialog and stale count never silently retry',async()=>{
 const f=fixture('regular',state=>{state.dialog={};return true;});await assert.rejects(f.helper(f.dialog,f.register),/변경/);assert.deepEqual(f.calls,[null]);
 const g=fixture();let calls=0;await assert.rejects(g.helper(g.dialog,async()=>{calls++;throw g.full;}),g.full);assert.equal(calls,2);assert.equal(g.prompts(),1);
});
test('requested button styling uses white background and red text/border',()=>{
 assert.match(css,/\[data-capacity-approve\]\s*\{\s*color:#d83c46;\s*background:#fff;\s*border-color:#d83c46;/);
 assert.match(css,/\.olliTtCapacityPrompt h2\s*\{[^}]*color:#d83c46/);
});

