'use strict';

const { normalizeDateRange, readScheduleAvailability } = require('./availability-tools.cjs');
const { readAutomationAvailability } = require('./automation-availability.cjs');
const { callSupabaseRpc } = require('../supabase-rpc.cjs');

const MAX_SUGGESTIONS = 3;

function todayInSeoul() {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}

function responseFor(purpose) {
  return (status, reason, message, slots = []) => {
  return {
      kind: purpose+'_preview', status, reason, message, slots,
      booked: false, sent: false, requiresStaffReview: true,
    };
  };
}

function candidate(slot) {
  return {
    date: slot.date,
    timeLabel: slot.time_label,
    classGroup: slot.grouped ? slot.class_group : null,
    remaining: slot.remaining,
  };
}

function statusForDate(data,purpose) {
  const rows = data.slots.filter(slot => slot.date === data.start_date);
  if(purpose==='trial' && rows.some(slot=>slot.absent_count>0)) return {status:'unverified',slots:[]};
  const available = rows.filter(slot => slot.capacity > 0 && slot.available && slot.remaining > 0);
  const closed = data.closed_dates.some(day => day.date === data.start_date);
  if (closed && !rows.length) return { status:'closed', slots:[] };
  if (closed || data.slots.length !== rows.length) return { status:'unverified', slots:[] };
  if (available.length) return { status:'available', slots:available.map(candidate) };
  if (rows.length && rows.every(slot => slot.capacity > 0 && !slot.available && slot.class_full && slot.remaining === 0)) {
    return { status:'full', slots:[] };
  }
  return { status:'unverified', slots:[] };
}

// Accepts an already structured request, not a parent message or an instruction.
// No mutation, invitation, reply, or student eligibility decision occurs here.
async function previewClassRequest(purpose,{
  requestContext, request, asOfDate = todayInSeoul(), callRpc = callSupabaseRpc,
} = {}) {
  const response=responseFor(purpose);
  const label=purpose==='trial'?'체험수업':'보강';
  if (!requestContext?.academyId || !requestContext?.sessionToken) {
    return response('needs_review','access_required','학원 조회 권한을 확인해 주세요.');
  }
  const {
    division, date, recurring = false, weekday = 0, timeSlot = 0, classGroup = '',
  } = request || {};
  if (
    !['kinder','elementary'].includes(division) ||
    typeof recurring !== 'boolean' ||
    !Number.isInteger(timeSlot) || timeSlot < 0 || timeSlot > 12 ||
    !Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
    !['','A','B'].includes(classGroup) ||
    Boolean(date) === recurring ||
    (!recurring && weekday !== 0)
  ) {
    return response('needs_review','request_unclear','수업 구분과 희망 날짜 또는 반복 시간대를 확인해 주세요.');
  }

  let today, target;
  try {
    today = normalizeDateRange(asOfDate, asOfDate).startDate;
    target = recurring ? today : normalizeDateRange(date,date).startDate;
    if (target < today) return response('blocked','past_date','지난 날짜에는 '+label+' 일정을 잡을 수 없어요.');
  } catch (_) {
    return response('needs_review','date_invalid','조회할 날짜를 확인해 주세요.');
  }

  const dayRead = async (dateKey, slot, group) => statusForDate(await readScheduleAvailability({
    requestContext, division, purpose, startDate:dateKey, endDate:dateKey,
    timeSlot:slot, classGroup:group || 'ALL',
    sanitizePayload(value) { return value; },
    async callRpc(name, params) {
      const result = await callRpc(name, params);
      if (result?.ok && (!Array.isArray(result.slots) || !Array.isArray(result.closed_dates))) {
        throw new Error('Incomplete availability response');
      }
      return result;
    },
  }),purpose);

  try {
    if (!recurring) {
      const check = await dayRead(target,timeSlot,classGroup);
      if (check.status === 'available') {
        return response('candidate','seat_found','자리 후보예요. '+label+' 대상과 수업 조건을 확인한 뒤 등록해야 해요.',
          check.slots.slice(0, MAX_SUGGESTIONS));
      }
      if (check.status === 'closed') return response('blocked','closed_date','희망하신 날짜에는 수업이 없어요.');
      if (check.status === 'full') return response('blocked','slot_full','희망하신 날짜에 확인한 수업은 정원이 찼어요.');
      return response('needs_review','no_confirmed_slot','희망하신 날짜의 수업이나 빈자리를 확인하지 못했어요.');
    }

    const forecast = await readAutomationAvailability({
      requestContext, date:target, division, purpose, weekday, timeSlot, classGroup, callRpc,
    });
    const proposed = forecast.candidates.filter(slot => slot.bookingAvailable && slot.firstBookingDate)
      .sort((a,b) => a.firstBookingDate.localeCompare(b.firstBookingDate) || a.timeSlot - b.timeSlot ||
        a.classGroup.localeCompare(b.classGroup)).slice(0,MAX_SUGGESTIONS);
    // The forecast is advisory. Verify each suggested date and group using the dated read.
    const checks = await Promise.all(proposed.map(slot => dayRead(slot.firstBookingDate,slot.timeSlot,slot.classGroup)));
    const slots = checks.flatMap(check => check.slots).slice(0,MAX_SUGGESTIONS);
    if (slots.length) {
      return response('candidate','suggestions_found','현재 확인한 '+label+' 후보예요. 조건 검토가 필요하며 아직 등록하지 않았어요.',slots);
    }
    return response('needs_review','no_confirmed_suggestion','현재 확인된 '+label+' 후보가 없어요. 다른 날짜나 반을 확인해 주세요.');
  } catch (_) {
    // Do not pass provider error content or infer capacity from failed reads.
    return response('needs_review','availability_unverified','시간표를 확인하지 못했어요. 자리 여부를 안내하기 전에 다시 확인해 주세요.');
  }
}

function previewMakeupRequest(options){return previewClassRequest('makeup',options);}
function previewTrialRequest(options){return previewClassRequest('trial',options);}

module.exports = { previewMakeupRequest,previewTrialRequest };
