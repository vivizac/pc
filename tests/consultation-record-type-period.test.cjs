'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../packages/common/api/_lib/consultation-summary-handler.cjs');
const h=handler.__test;
const f=(date,type,extra={})=>({date,feedback_type:type,content:(type==='class'?'Quick Note lesson':'Quarterly growth')+' observations',...extra});
const month=s=>h.parseMonth(s);
test('November annual summary includes previous November through October, not new November',()=>{
  const due=month('2026-11');
  const selected=h.relevantRows([
    f('2025-10-30','class'),
    f('2025-11-05','class'),
    f('2026-10-30','class'),
    f('2026-11-01','class'),
    f('2026-11-05','growth')
  ],[],'kinder','every_12',due,12);
  assert.equal(selected.status,'ready');
  assert.equal(selected.rows.length,2);
  assert.equal(h.monthKey(selected.rows[0]._reportingDate),'2025-11');
  assert.equal(h.monthKey(selected.rows[1]._reportingDate),'2026-10');
});
test('weekly class records bypass final-month growth requirement regardless of student division',()=>{
  for(const division of ['kinder','elementary']){
    const due=month('2026-11');
    const records=[
      f('2025-12-12','growth'),
      f('2026-03-10','growth'),
      f('2026-06-20','growth'),
      f('2026-09-07','class'),
      f('2026-10-21','class')
    ];
    const result=h.relevantRows(records,[],division,'every_12',due,12);
    assert.equal(result.status,'ready');
    assert.equal(result.mode,division==='elementary'?'elementary_available_records':'weekly_class_records');
    assert.equal(result.rows.length,5);
    assert.equal(result.rows.filter(x=>x.feedback_type==='growth').length,3);
    assert.equal(result.rows.filter(x=>x.feedback_type==='class').length,2);
  }
});
test('elementary annual report accepts even one growth observation without a last-month record',()=>{
  const due=month('2026-11');
  const one=[f('2026-01-15','growth')];
  assert.equal(h.relevantRows(one,[],'elementary','every_12',due,12).status,'ready');
  assert.equal(h.relevantRows(one,[],'elementary','every_12',due,12).rows.length,1);
  assert.equal(h.relevantRows([],[],'elementary','every_12',due,12).status,'ready');
  // Existing reporting period stays closed to future November records.
  assert.equal(h.relevantRows([f('2026-11-03','growth')],[],'elementary','every_12',due,12).status,'ready');
});
test('growth saved in consultation month counts only for an explicit previous target month',()=>{
  const due=month('2026-11');
  assert.equal(h.relevantRows([f('2026-11-04','growth',{target_month:'2026-10'})],[],'elementary','every_12',due,12).status,'ready');
  assert.equal(h.relevantRows([f('2026-11-04','growth',{target_month:'2026-11'})],[],'elementary','every_12',due,12).status,'ready');
});
test('elementary 3 and 6 month summaries use available records without minimum counts',()=>{
  const due=month('2026-11');
  assert.equal(h.relevantRows([f('2026-09-10','growth')],[],'elementary','after_3',due,3).status,'ready');
  assert.equal(h.relevantRows([f('2026-07-13','growth')],[],'elementary','every_6',due,6).status,'ready');
  assert.equal(h.relevantRows([],[],'elementary','after_3',due,3).status,'ready');
  assert.equal(h.relevantRows([],[],'elementary','every_6',due,6).status,'ready');
});
test('kinder accepts any available growth records without minimum or final-month gates',()=>{
  const due=month('2026-11');
  assert.equal(h.relevantRows([f('2026-09-10','growth')],[],'kinder','after_3',due,3).status,'ready');
  assert.equal(h.relevantRows([f('2026-10-30','growth')],[],'kinder','after_3',due,3).status,'ready');
  assert.equal(h.relevantRows([f('2026-07-13','growth'),f('2026-09-11','growth')],[],'kinder','every_6',due,6).status,'ready');
  assert.equal(h.relevantRows([f('2026-07-13','growth'),f('2026-10-28','growth')],[],'kinder','every_6',due,6).status,'ready');
});
test('Quick Note actual lesson_date wins over save date around month boundary',()=>{
  const due=month('2026-11');
  const r=h.relevantRows([
    f('2026-11-02','class',{lesson_date:'2026-10-31'}),
    f('2025-10-30','class',{lesson_date:'2025-11-01'})
  ],[],'kinder','every_12',due,12);
  assert.equal(r.status,'ready');
  assert.equal(r.rows.length,2);
  assert.equal(h.monthKey(r.rows[0]._reportingDate),'2025-11');
  assert.equal(h.monthKey(r.rows[1]._reportingDate),'2026-10');
});
test('untyped legacy growth records cannot pretend to be weekly Quick Notes',()=>{
  const due=month('2026-11');
  const r=h.relevantRows([
    {date:'2026-01-01',content:'legacy a'},
    {date:'2026-04-01',content:'legacy b'}
  ],[],'kinder','every_12',due,12);
  assert.equal(r.status,'ready');
  assert.equal(r.rows.length,2);
});

test('growth and failure observations are retained alongside Quick Note records for any division',()=>{
  const due=month('2026-11');
  const base=[f('2026-06-20','growth'),f('2026-10-03','class')];
  const fail=[f('2026-07-15','fail')];
  for(const division of ['kinder','elementary']){
    const r=h.relevantRows(base,fail,division,'every_12',due,12);
    assert.equal(r.status,'ready');
    assert.equal(r.rows.length,3);
    assert.ok(r.rows.some(x=>x.source_table==='fail_feedbacks'));
  }
});

test('date-eligible empty report preserves zero sources and explicit missing-observation content',()=>{
  const due=month('2026-11');
  for(const division of ['kinder','elementary'])for(const [rule,months] of [['after_1',1],['after_3',3],['every_6',6],['every_12',12]]){
    const r=h.relevantRows([],[],division,rule,due,months);
    assert.equal(r.status,'ready');assert.deepEqual(r.rows,[]);
  }
  assert.match(h.NO_OBSERVATION_SUMMARY,/관찰 기록이 없습니다/);
  assert.match(h.NO_OBSERVATION_SUMMARY,/판단할 수 없습니다/);
  const out=h.relevantRows([f('2026-11-03','growth')],[],'elementary','every_12',due,12);
  assert.deepEqual(out.rows,[],'no next-period observation');
  const sparse=h.relevantRows([f('2026-10-03','class')],[],'kinder','after_1',due,1);
  assert.equal(sparse.rows.length,1);
});
