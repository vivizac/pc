'use strict';

const { callSupabaseRpc } = require('../supabase-rpc.cjs');
const { normalizeDateRange } = require('./availability-tools.cjs');
const { OlliCommandSchedule } = require('../../../../../../packages/common/olli-command-schedule-common.js');

const PURPOSES = new Set(['new_enrollment', 'schedule_move', 'makeup', 'trial']);
const DIVISIONS = new Set(['elementary', 'kinder']);

function error(code, message) {
  return Object.assign(new Error(message), { code });
}

// This is an internal advisory read, not an action approval or a booking.
// Both requests must succeed under the same validated academy session.
async function readAutomationAvailability({
  requestContext, date, division, purpose, weekday = 0, timeSlot = 0, classGroup = '',
  callRpc = callSupabaseRpc,
}) {
  if (!requestContext?.academyId || !requestContext?.sessionToken) {
    throw error('OLLI_AUTOMATION_AVAILABILITY_CONTEXT_REQUIRED', '학원과 로그인 세션이 필요합니다.');
  }
  if (!DIVISIONS.has(division) || !PURPOSES.has(purpose) ||
      !Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
      !Number.isInteger(timeSlot) || timeSlot < 0 || timeSlot > 12 ||
      !['', 'A', 'B'].includes(classGroup)) {
    throw error('OLLI_AUTOMATION_AVAILABILITY_QUERY_INVALID', '수업 구분과 조회 조건이 올바르지 않습니다.');
  }
  const start = normalizeDateRange(date, date).startDate;
  const window = OlliCommandSchedule.recurringAvailabilityWindow(start);
  const args = {
    p_session_token: requestContext.sessionToken,
    p_academy_id: requestContext.academyId,
    p_start_date: window.startDate,
    p_end_date: window.endDate,
  };
  const [horizon, calendar] = await Promise.all([
    callRpc('olli_schedule_availability_horizon', args),
    callRpc('olli_schedule_calendar_range', args),
  ]);
  if (horizon?.ok !== true || !Array.isArray(horizon.enrollments) ||
      !Array.isArray(horizon.one_time_sessions) || !Array.isArray(horizon.class_teachers) ||
      horizon.start_date !== window.startDate || horizon.end_date !== window.endDate ||
      calendar?.ok !== true || !Array.isArray(calendar.days) ||
      calendar.start_date !== window.startDate || calendar.end_date !== window.endDate) {
    throw error('OLLI_AUTOMATION_AVAILABILITY_UNVERIFIED', '시간표와 학사일정 전체를 확인하지 못했습니다.');
  }
  const result = OlliCommandSchedule.calculateRecurringAvailability(
    { ...horizon, calendar_days: calendar.days }, { division, purpose, weekday, timeSlot, classGroup, skipClosedDates:purpose === 'schedule_move' }, window,
  );
  // Raw horizon rows can contain student and teacher names. They stay server-side.
  const candidates = result.allSlots.map((slot) => {
    const conflict = result.regularChanges.find((change) =>
      change.division === slot.division && change.weekday === slot.weekday &&
      change.timeSlot === slot.timeSlot && change.classGroup === slot.classGroup && change.remaining === 0,
    );
    const singleDateConflict=result.oneTimeExceptions.find((day)=>
      day.division===slot.division && day.weekday===slot.weekday &&
      day.timeSlot===slot.timeSlot && day.classGroup===slot.classGroup && day.remaining===0,
    );
    return {
      weekday: slot.weekday, timeSlot: slot.timeSlot, classGroup: slot.classGroup,
      bookingAvailable: slot.bookingAvailable, firstBookingDate: slot.firstBookingDate || null,
      regularAdmissionAvailable: slot.regularAdmissionAvailable,
      firstRegularConflictDate: slot.remaining === 0 ? slot.date : (conflict?.date || null),
      firstOneTimeConflictDate: singleDateConflict?.date || null,
    };
  });
  return {
    ...window, division, purpose, candidates,
    advisoryOnly: true, requiresFreshValidation: true,
  };
}

module.exports = { readAutomationAvailability };
