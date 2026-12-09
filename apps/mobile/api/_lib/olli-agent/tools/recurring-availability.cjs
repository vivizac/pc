'use strict';

const { callSupabaseRpc } = require('../supabase-rpc.cjs');
const {
  MAX_AVAILABILITY_DAYS,
  normalizeDivision,
  normalizeDateRange,
  normalizeTimeFilter,
  normalizeGroupFilter,
  readScheduleAvailability,
} = require('./availability-tools.cjs');
const { weekdayLabel } = require('./schedule-tools.cjs');

const DAY = 86400000;
const formatDay = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);
const isoWeekday = (timestamp) => new Date(timestamp).getUTCDay() || 7;

function invalid(message) {
  return Object.assign(new Error(message), {
    statusCode: 400,
    code: 'OLLI_AGENT_RECURRING_AVAILABILITY_TARGET_INVALID',
  });
}

function sixMonthAnniversary(startTimestamp) {
  const date = new Date(startTimestamp);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 6;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay));
}

// Advisory only. Check a single, explicit recurring class rather than moving
// between open A/B seats. Existing writers must independently revalidate.
async function assessRecurringAvailability({
  requestContext,
  division,
  startDate,
  weekday,
  timeSlot,
  targetTimeLabel,
  classGroup,
  callRpc = callSupabaseRpc,
}) {
  const normalizedDivision = normalizeDivision(division);
  const slot = normalizeTimeFilter(timeSlot);
  const group = normalizeGroupFilter(classGroup);
  const wanted = String(targetTimeLabel || '').trim();
  if (wanted && (slot || !/^(?:[1-9]|1[0-2])시(?: 30분)?$/.test(wanted))) {
    throw invalid('조회할 수업 시간을 확인해 주세요.');
  }
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 6 || (!slot && !wanted) || group === 'ALL') {
    throw invalid('정규수업을 확인할 요일, 시간, 반을 지정해 주세요.');
  }
  const startKey = normalizeDateRange(startDate, startDate).startDate;
  const start = Date.parse(startKey);
  const end = sixMonthAnniversary(start) - DAY;
  const windowSize = MAX_AVAILABILITY_DAYS * DAY;
  const windows = [];
  for (let from = start; from <= end; from += windowSize) {
    windows.push([formatDay(from), formatDay(Math.min(from + windowSize - DAY, end))]);
  }

  const days = new Map();
  const closed = new Set();
  let label = '';
  let mode = '';
  let inconsistent = false;
  for (let offset = 0; offset < windows.length; offset += 3) {
    const data = await Promise.all(windows.slice(offset, offset + 3).map(async ([from, to]) => {
      const payload = await readScheduleAvailability({
        requestContext, division: normalizedDivision, purpose: 'regular',
        startDate: from, endDate: to, timeSlot: slot, classGroup: group,
        // Only the existing allowlisted aggregate fields enter this module.
        sanitizePayload(value) { return value; },
        async callRpc(name, args) {
          const raw = await callRpc(name, args);
          if (raw?.ok && (!Array.isArray(raw.slots) || !Array.isArray(raw.closed_dates))) {
            throw Object.assign(new Error('시간표 조회 결과를 확인하지 못했습니다.'), {
              code: 'OLLI_AGENT_RECURRING_AVAILABILITY_INCOMPLETE', statusCode: 502,
            });
          }
          return raw;
        },
      });
      return { from, to, payload };
    }));
    for (const { from, to, payload } of data) {
      if (mode && mode !== payload.timetable_mode) inconsistent = true;
      mode = payload.timetable_mode;
      for (const entry of payload.closed_dates) {
        if (entry.date >= from && entry.date <= to) closed.add(entry.date);
      }
      for (const row of payload.slots) {
        if (row.date < from || row.date > to || row.weekday !== weekday || (wanted && row.time_label !== wanted)) continue;
        if (days.has(row.date)) inconsistent = true;
        days.set(row.date, row);
        if (label && label !== row.time_label) inconsistent = true;
        label = row.time_label;
      }
    }
  }

  let checked = 0;
  let skipped = 0;
  let firstBlocked = null;
  let firstUnverified = null;
  for (let day = start; day <= end; day += DAY) {
    if (isoWeekday(day) !== weekday) continue;
    const date = formatDay(day);
    if (closed.has(date) && !days.has(date)) {
      skipped += 1;
      continue;
    }
    const row = days.get(date);
    if (!row || closed.has(date) || !row.capacity) {
      firstUnverified ??= date;
      continue;
    }
    checked += 1;
    if (!row.available || row.remaining < 1) firstBlocked ??= date;
  }
  return {
    division: normalizedDivision,
    class_group: group,
    weekday_label: weekdayLabel(weekday),
    time_label: inconsistent ? '' : label,
    start_date: startKey,
    end_date: formatDay(end),
    status: firstBlocked ? 'conflict' : (firstUnverified || inconsistent || !checked ? 'unverified' : 'available_as_of_check'),
    checked_class_dates: checked,
    skipped_closed_dates: skipped,
    first_conflict_date: firstBlocked,
    first_unverified_date: firstUnverified,
    advisory_only: true,
  };
}

function describeRecurringAvailability(result) {
  const divisionLabel = result.division === 'kinder' ? '유치부' : '초등부';
  const title = [divisionLabel, result.weekday_label, result.time_label, result.class_group + '반'].filter(Boolean).join(' ');
  const period = result.start_date + '부터 ' + result.end_date + '까지';
  if (result.status === 'conflict') {
    return title + ': ' + period + ' 중 처음 정원에 걸리는 날은 ' + result.first_conflict_date + '입니다. 한 번의 빈자리와 정규수업 자리는 달라요.';
  }
  if (result.status === 'available_as_of_check') {
    return title + ': 현재 예약 기준으로 ' + period + ' 수업일 ' + result.checked_class_dates + '회 모두 자리가 있습니다. 아직 등록하지 않았고, 일정이 바뀔 수 있어요.';
  }
  return title + ': ' + period + ' 전체의 정규수업 자리를 확인하지 못했어요.'
    + (result.first_unverified_date ? ' 첫 미확인 날짜는 ' + result.first_unverified_date + '입니다.' : '');
}

module.exports = { assessRecurringAvailability, describeRecurringAvailability };
