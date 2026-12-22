'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const common = path.join(__dirname, '../packages/common');
const routerSource = fs.readFileSync(path.join(common, 'olli-command-router-common.js'), 'utf8');
const scheduleSource = fs.readFileSync(path.join(common, 'olli-command-schedule-common.js'), 'utf8');

class SeoulBoundaryDate extends Date {
  // 23:30 UTC on December 9 is already December 10 in Seoul.
  static now() { return Date.parse('2026-12-09T23:30:00Z'); }
}

function setup({registerFutureStudent=false}={}) {
  const reads=[];
  const slot={division:'kinder',weekday:4,time_slot:5,class_group:'A',effective_from:'2026-11-01'};
  const window={
    OlliTimetableService:{
      async loadAvailabilityHorizon(start,end){
        reads.push(['horizon',start,end]);
        return {
          start_date:start,end_date:end,kinder_capacity:2,class_teachers:[slot],
          enrollments:registerFutureStudent ? [slot,{...slot,effective_from:'2027-02-04'}] : [slot],
          one_time_sessions:[{...slot,session_date:'2027-01-14',session_type:'makeup',status:'active'}],
        };
      },
      async loadCalendarRange(){return [];},
    },
  };
  const context=vm.createContext({window,Date:SeoulBoundaryDate,console});
  vm.runInContext(scheduleSource,context);
  const schedule=window.OlliCommandSchedule;
  window.OlliCommandSchedule={
    ...schedule,
    async findAvailableSlots({date,purpose}){
      reads.push(['date',date.getMonth()+1,date.getDate(),purpose]);
      return {scope:'date',slots:[]};
    },
    describeAvailableSlots(){return '하루 조회';},
  };
  vm.runInContext(routerSource,context);
  return {router:window.OlliCommandRouter,reads};
}

test('dated new enrolment starts the real 365-day calculation and distinguishes one-time fullness',async()=>{
  const {router,reads}=setup();
  const reply=await router.runQuery('1월 7일 유치부 5시 신규 등록할 자리 있어?');
  assert.deepEqual(reads,[['horizon','2027-01-07','2028-01-06']]);
  assert.equal(reply.payload.scope,'recurring');
  assert.equal(reply.payload.result.weekday,4);
  assert.match(reply.message,/365일.*2027-01-07 ~ 2028-01-06/);
  assert.equal((Date.parse(reads[0][2])-Date.parse(reads[0][1]))/86400000+1,365);
  assert.match(reply.message,/확인 기간 중 최소 정규 잔여 자리 1자리/);
  assert.match(reply.message,/1월 14일은 보강.+해당 날짜의 수업만 마감/);
});

test('shows regular fullness separately from a one-time booking',async()=>{
  const {router}=setup({registerFutureStudent:true});
  const reply=await router.runQuery('2027년 1월 7일부터 유치부 목요일 5시 신규 자리 있어?');
  assert.match(reply.message,/2월 4일은 확인 기간 중 처음 정규 인원만으로 마감/);
  assert.match(reply.message,/1월 14일은 보강.+해당 날짜의 수업만 마감/);
});

test('weekday-only and week-only new enrolment use the Seoul date and a full horizon',async()=>{
  const {router,reads}=setup();
  await router.runQuery('유치부 목요일 5시 신규 자리 있어?');
  await router.runQuery('유치부 다음 주 5시 신규 자리 있어?');
  assert.deepEqual(reads,[
    ['horizon','2026-12-10','2027-12-09'],['horizon','2026-12-14','2027-12-13'],
  ]);
});

test('a conflicting weekday, impossible date or past explicit year asks before reading',async()=>{
  const {router,reads}=setup();
  const conflict=await router.runQuery('2027년 1월 7일 금요일 유치부 5시 신규 자리 있어?');
  assert.match(conflict.message,/날짜와 요일이 서로 맞지/);
  const impossible=await router.runQuery('2027년 2월 30일 유치부 5시 신규 자리 있어?');
  assert.match(impossible.message,/시작 날짜를 확인/);
  const past=await router.runQuery('2025년 1월 7일 유치부 5시 신규 자리 있어?');
  assert.match(past.message,/이미 지났어요/);
  assert.deepEqual(reads,[]);
});

test('structured Team Chat reads use the same start-date and weekday policy',async()=>{
  const {router,reads}=setup();
  const command={action:'find_available_slots',availabilityPurpose:'new_enrollment',
    dateExpression:'2027-01-07',division:'kinder',timeSlot:5};
  const reply=await router.runStructuredQuery(command);
  assert.equal(reply.payload.result.weekday,4);
  assert.deepEqual(reads,[['horizon','2027-01-07','2028-01-06']]);
  const wrongDay=await router.runStructuredQuery({...command,weekday:5});
  assert.match(wrongDay.message,/날짜와 요일이 서로 맞지/);
  assert.equal(reads.length,1);
});

test('dated makeup, trial and move still use a one-day read',async()=>{
  const {router,reads}=setup();
  for(const purpose of ['보강','체험','이동']){
    await router.runQuery('1월 7일 유치부 5시 '+purpose+' 자리 있어?');
  }
  assert.deepEqual(reads,[['date',1,7,'makeup'],['date',1,7,'trial'],['date',1,7,'schedule_move']]);
});
