'use strict';
const {callSupabaseRpc}=require('../supabase-rpc.cjs');

const STATUS={
  existing_reservation:['needs_review','올리에 이미 확정된 예약이 있어요. 새 예약을 만들지 말고 기존 예약을 확인해 주세요.'],
  reference_unverified:['needs_review','입력한 올리 예약을 확인하지 못했어요.'],
  reference_required:['needs_review','변경·취소 알림은 기존 예약을 먼저 확인해야 해요. 새 예약 후보는 만들지 않아요.'],
  details_required:['needs_review','메일에는 예약 시간이 없어요. 확인한 날짜와 시간을 입력해 주세요.'],
  outside_window:['blocked','지난 시간이거나 상담 가능 시간을 조회할 수 있는 기간을 벗어났어요.'],
  settings_unverified:['needs_review','이 학원의 상담 시간 설정을 확인하지 못했어요.'],
  time_conflict:['blocked','이 시간에는 기존 예약이 있어요. 같은 분의 예약인지는 별도 확인이 필요해요.'],
  candidate:['candidate','현재 올리에서 비어 있는 시간이에요. 상담 예약이 확정된 것은 아니에요.'],
  slot_unavailable:['blocked','현재 올리 상담 시간표에서 선택할 수 없는 시간이에요.'],
};
function invalid(code,statusCode){
  return Object.assign(new Error(code),{code,statusCode});
}
async function consultationReviewPreview({requestContext,body,callRpc=callSupabaseRpc}){
  if(!requestContext?.academyId||!requestContext?.sessionToken||requestContext.memberRole!=='owner'){
    throw invalid('FORBIDDEN',403);
  }
  const {eventKey,revision,date=null,time=null,reservationId=null}=body||{};
  if(typeof eventKey!=='string'||!/^[a-f0-9]{64}$/.test(eventKey)||
    !Number.isInteger(revision)||revision<1||revision>2147483647||
    (date!==null&&(typeof date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(date)||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))||
    (time!==null&&(typeof time!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))||
    (reservationId!==null&&(typeof reservationId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reservationId)))){
    throw invalid('INVALID_REQUEST',400);
  }
  const result=await callRpc('olli_consultation_review_preview',{
    p_session_token:requestContext.sessionToken,p_academy_id:requestContext.academyId,
    p_event_key:eventKey,p_revision:revision,p_date:date,p_time:time,p_reservation_id:reservationId,
  });
  if(result?.code==='STALE_REVIEW')throw invalid('STALE_REVIEW',409);
  if(result?.code==='FORBIDDEN')throw invalid('FORBIDDEN',403);
  if(result?.ok!==true||!Object.hasOwn(STATUS,result.outcome))throw invalid('INBOX_UNAVAILABLE',502);
  const [status,message]=STATUS[result.outcome];
  return {ok:true,result:{kind:'consultation_preview',status,reason:result.outcome,message,
    booked:false,sent:false,requiresStaffReview:true}};
}
module.exports={consultationReviewPreview};
