const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const sql=read('supabase/migrations/20261208062035_material_purchase_monthly_expenses.sql');
test('purchase columns, membership checks and month boundaries preserve manual values',()=>{
 assert.match(sql,/r\.academy_id=p_academy_id/);
 assert.match(sql,/r\.revision=p_expected_revision/);
 assert.match(sql,/r\.status in \('ordered','arrived'\)/);
 assert.match(sql,/Asia\/Seoul/);
 assert.match(sql,/count\(r\.purchase_total_amount\)/);
 assert.match(sql,/then mt\.amount else coalesce\(r\.amount,0\)/);
 assert.match(sql,/v_member\.role in \('owner','manager'\)/);
 assert.doesNotMatch(sql,/delete from private\.olli_academy_expense_values/i);
 for(const p of ['apps/pc','apps/mobile'])assert.match(read(p+'/index.html'),/olli-material-purchase-common\.js/);
 for(const p of ['pc','mobile'])assert.ok(JSON.parse(read('packages/common/'+p+'-runtime-manifest.json')).files.includes('olli-material-purchase-common.js'));
});
test('shared editor validates numbers, saves total not unit price and preserves draft on RPC failure',async()=>{
 const nodes=[];
 const document={createElement(tag){const x={tag,children:[],events:{},validity:{badInput:false},value:'',textContent:'',append(...els){this.children.push(...els)},setAttribute(){},addEventListener(k,fn){this.events[k]=fn}};nodes.push(x);return x}};
 const window={};
 new Function('window','document',read('packages/common/olli-material-purchase-common.js'))(window,document);
 const common=window.OlliMaterialPurchaseCommon;
 assert.equal(common.createEditor({item:{},academyId:'a',canProcess:false}),null);
 const calls=[];
 let fail=true;
 const options={item:{id:'one',revision:4},academyId:'a',canProcess:true,onSave:async v=>{calls.push(v);if(fail)throw Error('network');v.discardDraft();return {revision:5};}};
 common.createEditor(options);
 const [qty,amount]=nodes.filter(x=>x.tag==='input');
 const save=nodes.find(x=>x.tag==='button'&&x.textContent==='구매 내역 저장');
 assert.equal(save.disabled,true);
 qty.value='2.5';amount.value='10000';qty.events.input();await save.events.click();assert.equal(calls.length,0);
 qty.value='3';qty.events.input();amount.events.input();
 await save.events.click();assert.equal(calls.length,1);assert.equal(calls[0].quantity,3);assert.equal(calls[0].amount,10000);assert.equal(calls[0].revision,4);
 nodes.length=0;common.createEditor(options);
 const restored=nodes.filter(x=>x.tag==='input');assert.equal(restored[0].value,'3');assert.equal(restored[1].value,'10000');
 fail=false;const savedButton=nodes.find(x=>x.tag==='button'&&x.textContent==='구매 내역 저장');await savedButton.events.click();assert.equal(calls.length,2);assert.equal(savedButton.disabled,true);restored[1].value='12000';restored[1].events.input();assert.equal(savedButton.disabled,false);restored[1].value='10000';restored[1].events.input();assert.equal(savedButton.disabled,true);
 nodes.length=0;common.createEditor({...options,item:{id:'one',revision:5,purchase_quantity:3,purchase_total_amount:10000}});
 assert.equal(nodes.filter(x=>x.tag==='input')[1].value,'10000');
});

test('academy switch rejects timed-out flush and fulfilled error results',()=>{
 for(const p of ['apps/pc','apps/mobile']){
  const sw=read(p+'/olli-auth-academy-switch.js');
  assert.match(sw,/if \(!completed\) throw new Error/);
  assert.match(sw,/result\.value\?\.error/);
  const status=read(p+'/olli-data-student-operations.js');
  assert.match(status,/if \(!statusContextCurrent\(\)\) throw new Error/);
  assert.match(status,/flushToken && !academyContext\.isTokenCurrent\(flushToken\)/);
 }
 assert.match(sql,/coalesce\(r\.ordered_at,r\.arrived_at\)/);
});

test('direct expenses are archived as paid purchases and use the same monthly aggregation',()=>{
 const direct=read('supabase/migrations/20261208100030_material_direct_expense.sql');
 assert.match(direct,/on conflict\(academy_id,client_mutation_id\) do nothing/);
 assert.match(direct,/m\.role in \('owner','manager'\)/);
 assert.match(direct,/v_at:=.*at time zone 'Asia\/Seoul'/);
 assert.match(direct,/v_row\.purchase_total_amount is distinct from p_purchase_total_amount/);
 assert.match(direct,/when r\.direct_expense then \(r\.ordered_at at time zone 'Asia\/Seoul'\)::date/);
 for(const p of ['apps/pc/pc-team-talk-material-orders.js','apps/mobile/olli-talk-material-orders-mobile.js']){
  const src=read(p);assert.match(src,/olli_team_material_expense_register/);assert.match(src,/loadArchive\(Number\(date\.slice\(0,4\)\)\)/);
 }
});
