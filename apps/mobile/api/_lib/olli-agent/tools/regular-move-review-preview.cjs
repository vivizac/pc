'use strict';

const { normalizeDateRange,readScheduleAvailability }=require('./availability-tools.cjs');
const { readAutomationAvailability }=require('./automation-availability.cjs');
const { callSupabaseRpc }=require('../supabase-rpc.cjs');

function result(status,reason,message,extras={}){
  return {kind:'regular_move_preview',status,reason,message,slots:[],...extras,
    booked:false,sent:false,requiresStaffReview:true};
}
function localToday(){return new Date(Date.now()+9*3600000).toISOString().slice(0,10);}

async function previewRegularMove({requestContext,request,asOfDate=localToday(),callRpc=callSupabaseRpc}={}){
  const {division,date,timeSlot=0,classGroup='',requestedTimeLabel=''}=request||{};
  if(!requestContext?.academyId||!requestContext?.sessionToken||
    !['elementary','kinder'].includes(division)||!date||request?.recurring!==false||
    !Number.isInteger(timeSlot)||timeSlot<0||timeSlot>12||!['','A','B'].includes(classGroup)){
    return result('needs_review','request_unclear','수업 구분과 정규 이동 시작일을 확인해 주세요.');
  }
  let start,today;
  try{
    start=normalizeDateRange(date,date).startDate;
    today=normalizeDateRange(asOfDate,asOfDate).startDate;
  }catch(_){
    return result('needs_review','date_invalid','정규 이동 시작일을 확인해 주세요.');
  }
  if(start<today) return result('blocked','past_date','지난 날짜로 정규 이동을 시작할 수 없어요.');
  const weekday=new Date(start).getUTCDay();
  if(!weekday) return result('blocked','closed_date','일요일은 정규수업 이동 후보가 아니에요.');

  try{
    const initial=await readScheduleAvailability({requestContext,division,purpose:'regular',
      startDate:start,endDate:start,timeSlot,classGroup:classGroup||'ALL',requestedTimeLabel,sanitizePayload(v){return v;},callRpc});
    if(initial.closed_dates.some(d=>d.date===start)){
      return result('blocked','closed_date','희망 시작일은 수업이 없는 날이에요.');
    }
    const startingSlots=initial.slots.filter(s=>s.date===start&&s.capacity>0&&s.remaining>0&&s.available&&s.absent_count===0);
    if(!startingSlots.length){
      const knownFull=initial.slots.length>0&&initial.slots.every(s=>s.date===start&&s.capacity>0&&s.class_full);
      return knownFull?result('blocked','slot_full','희망 시작일의 정규 자리가 찼어요.'):
        result('needs_review','no_confirmed_slot','희망 시작일의 정규 자리를 확인하지 못했어요.');
    }

    const forecast=await readAutomationAvailability({requestContext,division,purpose:'schedule_move',
      date:start,weekday,timeSlot,classGroup,callRpc});
    const bySlot=new Map(forecast.candidates.map(s=>[String(s.timeSlot)+':'+s.classGroup,s]));
    const candidates=[], conflicts=[];
    for(const slot of startingSlots){
      const projected=bySlot.get(String(slot.time_slot)+':'+slot.class_group);
      const firstConflict=projected?[projected.firstRegularConflictDate,projected.firstOneTimeConflictDate]
        .filter(Boolean).sort()[0]:null;
      if(projected?.regularAdmissionAvailable===true && !firstConflict){
        candidates.push({date:start,timeLabel:slot.time_label,classGroup:slot.grouped?slot.class_group:null,
          remaining:slot.remaining});
      }else if(firstConflict){
        conflicts.push(firstConflict);
      }
    }
    if(candidates.length){
      return result('candidate','regular_seat_candidate',
        '지금 확인한 일정 기준으로 정규 이동 후보예요. 학생과 기존 수업을 확인한 뒤에만 변경해야 해요.',
        {slots:candidates.slice(0,3),checkedThrough:forecast.endDate});
    }
    if(conflicts.length===startingSlots.length){
      const firstConflictDate=conflicts.sort()[0];
      return result('blocked','future_regular_conflict',
        '시작일에는 자리가 있지만 '+firstConflictDate+'부터 확인한 후보 중 정원이 차는 반이 있어요. 현재로서는 정규 이동을 확정할 수 없어요.',
        {firstConflictDate,checkedThrough:forecast.endDate});
    }
    return result('needs_review','projection_unverified','앞으로의 정규 자리까지 확인하지 못했어요. 변경하지 않았습니다.');
  }catch(_){
    return result('needs_review','availability_unverified','현재와 미래의 시간표를 모두 확인하지 못했어요. 변경하지 않았습니다.');
  }
}

module.exports={previewRegularMove};
