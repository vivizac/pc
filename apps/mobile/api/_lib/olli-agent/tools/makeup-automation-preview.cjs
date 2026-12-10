'use strict';

const { MAX_AVAILABILITY_DAYS, normalizeDateRange, readScheduleAvailability } = require('./availability-tools.cjs');
const { OlliCommandSchedule } = require('../../../../../../packages/common/olli-command-schedule-common.js');
const { callSupabaseRpc } = require('../supabase-rpc.cjs');

const MAX_SUGGESTIONS = 3;
const RECURRING_SEARCH_BUDGET_MS = 20000;

function addDays(date, days) {
  const value = new Date(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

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

function statusForDate(data,purpose,date = data.start_date) {
  const rows = data.slots.filter(slot => slot.date === date);
  if(purpose==='trial' && rows.some(slot=>slot.absent_count>0)) return {status:'unverified',slots:[]};
  const available = rows.filter(slot => slot.capacity > 0 && slot.available && slot.remaining > 0);
  const closed = data.closed_dates.some(day => day.date === date);
  if (closed && !rows.length) return { status:'closed', slots:[] };
  if (closed) return { status:'unverified', slots:[] };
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
    division, date, recurring = false, weekday = 0, timeSlot = 0, classGroup = '', requestedTimeLabel = '',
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

  const rangeRead = (startDate, endDate) => readScheduleAvailability({
    requestContext, division, purpose, startDate, endDate,
    timeSlot, classGroup:classGroup || 'ALL', requestedTimeLabel,
    sanitizePayload(value) { return value; },
    async callRpc(name, params) {
      const result = await callRpc(name, params);
      if (result?.ok && (!Array.isArray(result.slots) || !Array.isArray(result.closed_dates))) {
        throw new Error('Incomplete availability response');
      }
      if (result?.ok && [...result.slots, ...result.closed_dates].some(row =>
        typeof row?.date !== 'string' || row.date < startDate || row.date > endDate)) {
        throw new Error('Out-of-range availability response');
      }
      return result;
    },
  });

  try {
    if (!recurring) {
      const check = statusForDate(await rangeRead(target, target), purpose);
      if (check.status === 'available') {
        return response('candidate','seat_found','자리 후보예요. '+label+' 대상과 수업 조건을 확인한 뒤 등록해야 해요.',
          check.slots.slice(0, MAX_SUGGESTIONS));
      }
      if (check.status === 'closed') return response('blocked','closed_date','희망하신 날짜에는 수업이 없어요.');
      if (check.status === 'full') return response('blocked','slot_full','희망하신 날짜에 확인한 수업은 정원이 찼어요.');
      return response('needs_review','no_confirmed_slot','희망하신 날짜의 수업이나 빈자리를 확인하지 못했어요.');
    }

    // The dated RPC applies each booking purpose's vacancy and attendance rules.
    const { endDate } = OlliCommandSchedule.recurringAvailabilityWindow(target);
    const deadline = performance.now() + RECURRING_SEARCH_BUDGET_MS;
    const slots = [];
    let checkedThrough;
    for (let start = target; start <= endDate && slots.length < MAX_SUGGESTIONS;) {
      if (performance.now() >= deadline) break;
      const last = addDays(start, MAX_AVAILABILITY_DAYS - 1);
      const end = last < endDate ? last : endDate;
      const data = await rangeRead(start, end);
      for (let day = start; day <= end; day = addDays(day, 1)) {
        if (weekday && new Date(day).getUTCDay() !== weekday) continue;
        const check = statusForDate(data, purpose, day);
        slots.push(...check.slots);
        if (slots.length >= MAX_SUGGESTIONS) break;
      }
      checkedThrough = end;
      start = addDays(end, 1);
    }
    if (slots.length) {
      return response('candidate','suggestions_found','현재 확인한 '+label+' 후보예요. 조건 검토가 필요하며 아직 등록하지 않았어요.',slots.slice(0,MAX_SUGGESTIONS));
    }
    if (checkedThrough !== endDate) {
      return response('needs_review','search_incomplete','조회 시간이 지나 일부 일정만 확인했어요. 날짜나 시간 범위를 좁혀 다시 확인해 주세요.');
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
