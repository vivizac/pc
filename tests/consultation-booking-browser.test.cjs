'use strict';
// Browser UI E2E with entirely mocked API. No SMS, DB or real guardian data.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const js=fs.readFileSync(path.join(root,'packages/common/olli-booking-guardian.js'),'utf8');
const css=fs.readFileSync(path.join(root,'packages/common/olli-booking-guardian.css'),'utf8');
const slug='0123456789abcdef0123456789abcdef0123';
function futureDate(days){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const map=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return new Date(Date.UTC(+map.year,+map.month-1,+map.day+days)).toISOString().slice(0,10);
}
function validFutureDates(){
 const found=[];
 for(let offset=1;offset<=120&&found.length<2;offset++){
  const date=futureDate(offset);
  const [year,month,day]=date.split('-').map(Number);
  const dt=new Date(Date.UTC(year,month-1,day));
  const week=Math.floor((day-1+new Date(Date.UTC(year,month-1,1)).getUTCDay())/7)+1;
  const weekday=(dt.getUTCDay()+6)%7+1;
  if([2,3].includes(week)&&weekday<=5)found.push(date);
 }
 return found;
}
for(const {width,app,academyName} of [
 {width:390,app:'mobile',academyName:'별빛미술학원'},
 {width:1280,app:'pc',academyName:'나무 & 색 미술학원'}
]){
 test('choice first at '+width+'px: book, reopen page, lookup by phone, change and cancel',async()=>{
  const html=fs.readFileSync(path.join(root,'apps',app,'consultation-booking.html'),'utf8');
  const [date,date2]=validFutureDates();
  const first=date+'T11:00:00+09:00',second=date2+'T11:30:00+09:00';
  let current=null,requests=[],reservationSeq=0;
  function monthSlots(month){
   const byDate=Object.create(null);
   if(date.slice(0,7)===month)byDate[date]=[{start_at:first}];
   if(date2.slice(0,7)===month)byDate[date2]=[{start_at:second}];
   return {ok:true,month,slots_by_date:byDate};
  }
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try{
   const page=await browser.newPage({viewport:{width,height:850}});
   // Vercel protected previews use a same-origin authentication cookie.
   // API requests without this cookie must be rejected by the mocked preview gate.
   await page.context().addCookies([{name:'_vercel_share_session',
     value:'qa-sso-session',domain:'olli-booking.test',path:'/',secure:true,sameSite:'Lax'}]);
   const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
   await page.route('https://olli-booking.test/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/olli-booking-guardian.js')return route.fulfill({contentType:'application/javascript',body:js});
    if(url.pathname==='/olli-booking-guardian.css')return route.fulfill({contentType:'text/css',body:css});
    if(url.pathname==='/consultation-booking.html')return route.fulfill({contentType:'text/html',body:html});
    if(url.pathname.startsWith('/api/')){
     if(!String(req.headers().cookie||'').includes('_vercel_share_session=qa-sso-session'))
       return route.fulfill({status:401,contentType:'text/html',body:'<html>Vercel Authentication</html>'});
     const body=req.postDataJSON();requests.push({endpoint:url.pathname,...body});
     if(url.pathname==='/api/olli-booking-public'){
      if(body.action==='info')return route.fulfill({json:{ok:true,academy_name:academyName,weeks:[2,3],weekdays:[1,2,3,4,5]}});
      if(body.action==='month-slots')return route.fulfill({json:monthSlots(body.month)});
      if(body.action==='slots')return route.fulfill({json:{ok:true,slots:[{start_at:body.date===date?first:second}]}});
      if(body.action==='lookup'){
       if(body.guardian_phone!=='01012345678'||body.student_name!=='김하늘')
        return route.fulfill({status:400,json:{ok:false,code:'MATCH_NOT_FOUND'}});
       if(!current)return route.fulfill({status:404,json:{ok:false,code:'BOOKING_NOT_FOUND'}});
       return route.fulfill({json:{ok:true,session_token:'mock-guardian-session'}});
      }
      if(body.action==='reserve'){
       if(body.guardian_phone!=='01012345678'||body.student_name!=='김하늘')
        return route.fulfill({status:400,json:{ok:false,code:'MATCH_NOT_FOUND'}});
       current={id:'22222222-2222-4222-8222-222222222222',start_at:body.start_at};
       return route.fulfill({json:{ok:true,session_token:'mock-guardian-session',existing:false}});
      }
      return route.fulfill({status:400,json:{ok:false,code:'INVALID_ACTION'}});
     }
     if(body.token!=='mock-guardian-session')return route.fulfill({status:403,json:{ok:false,code:'ACCESS_DENIED'}});
     if(body.action==='snapshot')return route.fulfill({json:{ok:true,reservation:current,can_reschedule:true,can_cancel:true}});
     if(body.action==='month-slots')return route.fulfill({json:monthSlots(body.month)});
     if(body.action==='slots')return route.fulfill({json:{ok:true,slots:[{start_at:body.date===date?first:second}]}});
     if(body.action==='reschedule'){current={...current,start_at:body.start_at};return route.fulfill({json:{ok:true}});}
     if(body.action==='cancel'){current=null;return route.fulfill({json:{ok:true}});}
     return route.fulfill({status:400,json:{ok:false,code:'INVALID_ACTION'}});
    }
    return route.fulfill({status:404,body:'not found'});
   });
   await page.goto('https://olli-booking.test/consultation-booking.html?academy='+slug);
   await page.getByRole('button',{name:'상담 예약하기',exact:true}).waitFor();
   assert.equal(await page.title(),academyName);
   assert.equal(await page.locator('.ogbBrand').count(),0,'no academy-name header above the booking panel');
   assert.equal(await page.locator('input[name=student_name]').count(),0);
   assert.equal(await page.locator('.ogbCalendar').count(),0);
   assert.equal(await page.getByRole('button',{name:'기존 예약 변경하기'}).count(),1);
   // Choice screen: only two teal buttons, no third 상담 예약 title tile.
   assert.equal(await page.locator('.ogbChoicePanel .ogbTitleBand').count(),0);
   assert.equal(await page.locator('.ogbEyebrow').count(),0);
   assert.equal(await page.locator('.ogbChoiceActions button').count(),2);
   for(const node of await page.locator('.ogbChoiceActions button').all()){
     assert.equal(await node.evaluate(el=>getComputedStyle(el).backgroundColor),
       'rgb(7, 158, 179)','exact uploaded color must match on BOTH choice buttons');
   }
   await page.getByRole('button',{name:'상담 예약하기'}).click();
   // Read both computed colors in a single browser tick; a concurrent month
   // schedule refresh can replace the entire DOM between locator evaluations.
   const [headerGreen,buttonGreen]=await page.evaluate(()=>[
     getComputedStyle(document.querySelector('.ogbTitleBand')).backgroundColor,
     getComputedStyle(document.querySelector('[data-action="commit"]')).backgroundColor
   ]);
   assert.equal(headerGreen,buttonGreen,'booking title and submit button share exact uploaded teal');
   assert.equal(buttonGreen,'rgb(7, 158, 179)');
   assert.ok((await page.locator('.ogbMonth strong').innerText()).includes(Number(date.slice(5,7))+'월'),
     'initial calendar must show next available booking month');
   assert.equal(await page.locator('input[name=student_name]').count(),1);
   assert.equal(await page.locator('input[name=guardian_phone]').count(),1);
   assert.equal(await page.locator('input[name=otp],input[name=age],input[name=grade]').count(),0);
   assert.ok(await page.getByText('비비작 채널 알림톡을 받고 계신 휴대전화번호를 입력해 주세요.').isVisible());
   assert.equal(await page.getByText('학생 정보 확인').count(),0);
   assert.equal(await page.getByText('상담 예약하기를 누르면 올리에 등록된 학생 정보와 대조합니다.').count(),0);
   const namePosition=await page.locator('[name=student_name]').boundingBox();
   const calendarPosition=await page.locator('.ogbCalendar').boundingBox();
   assert.ok(namePosition.y<calendarPosition.y,'student name and phone must appear before calendar');
   assert.equal(await page.locator('.ogbBrand').count(),0);
   assert.equal(await page.getByRole('heading',{name:'상담 예약',exact:true}).count(),1,'teal booking title remains');
   const bounds=await page.locator('.ogbPanel').boundingBox();
   assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width+1);
   await page.locator('[name=student_name]').fill('김하늘');
   await page.locator('[name=guardian_phone]').fill('01000000000');
   async function selectDate(d){
    const month=await page.locator('.ogbMonth strong').innerText();
    if(!month.includes(Number(d.slice(5,7))+'월'))await page.getByRole('button',{name:'다음 달'}).click();
    await page.locator('[data-date="'+d+'"]').click();
   }
   await selectDate(date);
   await page.locator('[data-start="'+first+'"]').click();
   assert.equal(requests.some(x=>x.action==='reserve'),false,'matching must not happen on date click');
   await page.getByRole('button',{name:'상담 예약하기'}).click();
   await page.getByText('학생 이름 또는 보호자 휴대전화번호가 올바르지 않습니다. 다시 입력해 주세요.').waitFor();
   assert.equal(current,null);
   await page.locator('[name=guardian_phone]').fill('01012345678');
   await page.getByRole('button',{name:'상담 예약하기'}).click();
   await page.getByRole('heading',{name:'예약이 완료되었습니다'}).waitFor();
   assert.ok(await page.getByText('현재 예약').isVisible());
   // Returning parents lost the ephemeral session, so a fresh navigation
   // must still allow them to find and change a previously saved booking.
   await page.reload();
   await page.getByRole('button',{name:'기존 예약 변경하기'}).click();
   assert.equal(await page.title(),academyName);
   await page.locator('[name=student_name]').fill('김하늘');
   await page.locator('[name=guardian_phone]').fill('01099999999');
   await page.getByRole('button',{name:'기존 예약 확인하기'}).click();
   await page.getByText('학생 이름 또는 보호자 휴대전화번호가 올바르지 않습니다. 다시 입력해 주세요.').waitFor();
   await page.locator('[name=guardian_phone]').fill('01012345678');
   await page.getByRole('button',{name:'기존 예약 확인하기'}).click();
   await page.getByRole('heading',{name:'상담 일정 변경'}).waitFor();
   await selectDate(date2);
   await page.locator('[data-start="'+second+'"]').click();
   await page.getByRole('button',{name:'변경 저장'}).click();
   await page.getByRole('heading',{name:'예약이 완료되었습니다'}).waitFor();
   await page.getByRole('button',{name:'예약 취소'}).click();
   await page.getByRole('button',{name:'기존 예약 변경하기'}).waitFor();
   assert.equal(current,null);
   assert.deepEqual(requests.filter(x=>['reserve','reschedule','cancel'].includes(x.action)).map(x=>x.action),
     ['reserve','reserve','reschedule','cancel']);
   assert.deepEqual(requests.filter(x=>x.action==='lookup').map(x=>x.guardian_phone),
     ['01099999999','01012345678']);
   assert.ok(!requests.some(x=>['begin','verify'].includes(x.action)));
   assert.equal(requests.find(x=>x.action==='reserve').academy,slug);
   assert.equal(await page.evaluate(()=>localStorage.length),0);
   assert.equal(await page.evaluate(()=>sessionStorage.length),0);
   assert.deepEqual(errors,[]);
   await page.close();
  }finally{await browser.close();}
 });
}


for(const [width,short] of [[390,false],[1280,false],[390,true],[1280,true]]){
 test((short?'short':'dedicated')+' link skips lookup and books the one student at '+width+'px',async()=>{
  const token='Z'.repeat(43),code='B'.repeat(21)+'Q',date=validFutureDates()[0];
  const start=date+'T11:00:00+09:00',id='22222222-2222-4222-8222-222222222222';
  const html=fs.readFileSync(path.join(root,'apps/pc/consultation-booking.html'),'utf8');
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  let current=null;const requests=[];
  try{
   const page=await browser.newPage({viewport:{width,height:850}});
   page.on('dialog',d=>d.accept());
   await page.route('https://olli-booking.test/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/consultation-booking.html'||url.pathname==='/c')return route.fulfill({contentType:'text/html',body:html});
    if(url.pathname==='/olli-booking-guardian.js')return route.fulfill({contentType:'application/javascript',body:js});
    if(url.pathname==='/olli-booking-guardian.css')return route.fulfill({contentType:'text/css',body:css});
    const body=req.postDataJSON();requests.push({endpoint:url.pathname,...body});
    if(body.action==='info')return route.fulfill({json:{ok:true,academy_name:'비비작',weeks:[2,3],weekdays:[1,2,3,4,5]}});
    if(body.action==='student-short-info')return route.fulfill({json:body.code===code?{ok:true,academy:slug,token,student_name:'김시안'}:{ok:false,code:'LINK_INVALID'}});
    if(body.token!==token)return route.fulfill({status:403,json:{ok:false,code:'LINK_INVALID'}});
    if(body.action==='student-info')return route.fulfill({json:{ok:true,student_name:'김시안'}});
    if(body.action==='snapshot')return route.fulfill({json:{ok:true,reservation:current,can_cancel:true,can_reschedule:true}});
    if(body.action==='month-slots')return route.fulfill({json:{ok:true,month:body.month,slots_by_date:{[date]:[{start_at:start}]}}});
    if(body.action==='reserve'){current={id,start_at:body.start_at};return route.fulfill({json:{ok:true,reservation_id:id}});}
    return route.fulfill({status:400,json:{ok:false,code:'INVALID_ACTION'}});
   });
   const url=short?'https://olli-booking.test/c#'+code:'https://olli-booking.test/consultation-booking.html?academy='+slug+'#token='+token;
   await page.goto(url);
   await page.getByText('김시안',{exact:true}).waitFor();
   assert.equal(await page.locator('[name="student_name"],[name="guardian_phone"],[data-action="choose-book"]').count(),0);
   if(short){assert.equal(page.url(),url);assert.ok(requests.some(r=>r.action==='student-short-info'&&r.code===code));}
   for(let i=0;i<2&&!await page.locator('[data-date="'+date+'"]').count();i++)await page.locator('[data-action="next"]').click();
   assert.ok(await page.locator('[data-date="'+date+'"]').isVisible());
   await page.locator('[data-date="'+date+'"]').click();
   await page.locator('[data-start="'+start+'"]').click();
   await page.locator('[data-action="commit"]').click();
   await page.getByText('예약이 완료되었습니다',{exact:true}).waitFor();
   const reserve=requests.find(r=>r.action==='reserve');
   assert.equal(reserve.endpoint,'/api/olli-booking');
   assert.equal(reserve.token,token);
   assert.ok(!('student_name' in reserve)&&!('guardian_phone' in reserve));
   await page.reload();
   await page.getByText('현재 예약',{exact:true}).waitFor();
   assert.equal(await page.locator('[data-action="restart"]').count(),0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await browser.close();}
 });
}
