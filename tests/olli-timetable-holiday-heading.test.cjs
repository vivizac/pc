const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync('apps/pc/pc-timetable.js', 'utf8');
const start = source.indexOf('    dates.forEach((date, index) => {', source.indexOf('  function sectionHtml('));
const end = source.indexOf('    rows.forEach(', start);
assert.ok(start >= 0 && end > start, 'weekly date heading renderer');

function renderHeader(info, { owner = false, saturday = false, collapsed = false, date = new Date(2027, 1, 9) } = {}) {
  const dates = [];
  dates[saturday ? 5 : 0] = date;
  const context = {
    dates,
    DAYS: ['월', '화', '수', '목', '금', '토'],
    state: { saturdayCollapsed: collapsed },
    grid: '',
    calendarInfo: () => info,
    holidayName: () => info?.name || '',
    dateKey: () => '2027-02-09',
    isToday: () => false,
    canSetTeacherWorkDay: () => owner,
    esc: value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  };
  vm.runInNewContext(source.slice(start, end), context);
  return context.grid;
}

test('ordinary and estimated dates display only the date', () => {
  for (const info of [undefined, { holiday_certainty: 'unknown' }, {
    holiday_certainty: 'estimated',
    estimated_holiday_name: '설날',
    default_holiday: false,
    is_holiday: false
  }]) {
    const html = renderHeader(info);
    assert.match(html, /<span class="olliTtDayDate">2월 9일<\/span>/);
    assert.doesNotMatch(html, /공휴일 미확인|예상|설날/);
  }
});

test('confirmed names share the date span in all header variants', () => {
  for (const owner of [false, true]) {
    for (const saturday of [false, true]) {
      const holiday = { default_holiday: true, is_holiday: true, name: '설날' };
      const normal = renderHeader(holiday, { owner, saturday });
      assert.match(normal, /<span class="olliTtDayDate">2월 9일 설날<\/span>/);
      assert.doesNotMatch(normal, /확정/);
      const substitute = renderHeader({
        ...holiday,
        is_holiday: false,
        name: '대체공휴일(설날)'
      }, { owner, saturday });
      assert.match(substitute, /<span class="olliTtDayDate">2월 9일 설날\(대체공휴일\)<\/span>/);
      assert.match(substitute, /data-tt-make-normal="0"/);
    }
  }
});

test('New Year and Christmas display familiar names on the date line', () => {
  for (const [name, date, label] of [
    ['1월 1일', new Date(2027, 0, 1), '1월 1일 신정'],
    ['기독탄신일', new Date(2027, 11, 25), '12월 25일 크리스마스'],
    ['대체공휴일(기독탄신일)', new Date(2027, 11, 27), '12월 27일 크리스마스(대체공휴일)']
  ]) {
    const html = renderHeader({ default_holiday: true, is_holiday: true, name }, { date });
    assert.ok(html.includes(`<span class="olliTtDayDate">${label}</span>`));
  }
});

test('academy closures reuse red holiday heading and suppress the public holiday toggle',()=>{
 for(const [closure_kind,label] of [['vacation','방학'],['temporary_closure','임시 휴원']]){
  for(const owner of [false,true]){
   const html=renderHeader({closure_kind,is_holiday:true,default_holiday:true,name:'설날'},{owner});
   assert.ok(html.includes('2월 9일 '+label));assert.match(html,/class="olliTtDay [^"]*holiday/);assert.doesNotMatch(html,/data-tt-normal-class-date/);
  }
 }
});

test('Saturday owner date and weekday open workday settings while separate arrow keeps collapse',()=>{
  for(const collapsed of [false,true]){
    const html=renderHeader({closure_kind:'vacation',is_holiday:true},{owner:true,saturday:true,collapsed});
    const arrow=html.match(/<button[^>]*data-tt-saturday-toggle[^>]*>[\s\S]*?<\/button>/)?.[0];
    const work=html.match(/<button[^>]*data-tt-work-day[^>]*>[\s\S]*?<\/button>/)?.[0];
    assert.ok(arrow&&work);assert.match(arrow,/data-tt-saturday-icon-only/);
    assert.doesNotMatch(arrow,/<strong>/);assert.match(arrow,new RegExp('aria-expanded="'+(!collapsed)+'"'));
    assert.match(work,/<strong>토요일<\/strong>/);assert.match(work,/2월 9일 방학/);
    assert.doesNotMatch(work,/data-tt-saturday-toggle/);
  }
  const nonOwner=renderHeader(null,{saturday:true});
  assert.match(nonOwner,/data-tt-saturday-toggle[^>]*>[\s\S]*<strong>토요일<\/strong><\/button>/);
  assert.doesNotMatch(nonOwner,/data-tt-work-day/);
});
test('Saturday arrow click does not open settings; work header clicks open the same popup',()=>{
  const a=source.indexOf('    const saturdayToggle = event.target.closest',source.indexOf('function onTimetableClick('));
  const b=source.indexOf('    const pickupToggle =',a);
  const handler=vm.runInNewContext('(function(event){'+source.slice(a,b)+'})',{
    state:{saturdayCollapsed:false},openTeacherWorkDay:date=>calls.push(date)
  });
  const calls=[],attrs={};
  const arrow={closest:()=>({classList:{toggle:()=>{}}}),setAttribute:(k,v)=>attrs[k]=v,hasAttribute:()=>true,innerHTML:''};
  handler({target:{closest:s=>s==='[data-tt-saturday-toggle]'?arrow:null}});
  assert.equal(calls.length,0);assert.equal(attrs['aria-expanded'],'false');assert.doesNotMatch(arrow.innerHTML,/<strong>/);
  handler({target:{closest:s=>s==='[data-tt-work-day]'?{dataset:{ttWorkDay:'2026-12-19'}}:null},stopPropagation(){}});
  assert.deepEqual(calls,['2026-12-19']);
});
