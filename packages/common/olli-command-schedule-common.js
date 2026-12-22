(function olliCommandScheduleCommon(global) {
  'use strict';

  if (global.OlliCommandSchedule) return;

  const VERSION = '2026-09-30-memo-auto-class-1';

  function clean(value) {
    return String(value == null ? '' : value).trim();
  }

  function localDateKey(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean(value))) return clean(value);
    const date = value instanceof Date ? value : new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
  }

  function parseLocalDate(value) {
    const key = localDateKey(value);
    const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  function isoWeekday(value) {
    const date = parseLocalDate(value);
    if (!date) return 0;
    const day = date.getDay();
    return day === 0 ? 7 : day;
  }

  function mondayKey(value) {
    const date = parseLocalDate(value);
    if (!date) return '';
    const day = date.getDay() || 7;
    date.setDate(date.getDate() - (day - 1));
    return localDateKey(date);
  }

  function normalizeDivision(value) {
    const raw = clean(value).toLowerCase();
    if (raw === 'elementary' || raw === '초등' || raw === '초등부') return 'elementary';
    if (raw === 'kinder' || raw === '유치' || raw === '유치부' || raw === '유아') return 'kinder';
    return '';
  }

  function classGroup(value) {
    return clean(value).toUpperCase() === 'B' ? 'B' : 'A';
  }

  function rowEffectiveOn(row, dateKey) {
    const from = clean(row && row.effective_from).slice(0, 10);
    const to = clean(row && row.effective_to).slice(0, 10);
    return (!from || from <= dateKey) && (!to || to >= dateKey);
  }

  function arrays(data, key) {
    return Array.isArray(data && data[key]) ? data[key] : [];
  }

  function isElementarySplit(data, weekday, timeSlot, targetDate) {
    const dateKey = localDateKey(targetDate);
    if (!dateKey) return false;

    const periods = arrays(data, 'class_split_periods');
    const hasCanonicalLayout = Number(data && data.class_layout_version || 0) >= 2
      || Object.prototype.hasOwnProperty.call(data || {}, 'class_split_periods');
    if (hasCanonicalLayout) {
      return periods.some(row =>
        Number(row && row.weekday) === Number(weekday)
        && Number(row && row.time_slot) === Number(timeSlot)
        && rowEffectiveOn(row, dateKey)
      );
    }

    // Temporary compatibility only. Once all Production clients use layout v2,
    // legacy class_splits is removed together with the raw bridge.
    return arrays(data, 'class_splits').some(row =>
      Number(row && row.weekday) === Number(weekday)
      && Number(row && row.time_slot) === Number(timeSlot)
    );
  }

  function isKinderMerged(data, weekday, timeSlot) {
    return arrays(data, 'kinder_class_merges').some(row =>
      Number(row && row.weekday) === Number(weekday)
      && Number(row && row.time_slot) === Number(timeSlot)
    );
  }

  function timetableMode(data) {
    const raw = clean(data && (data.timetable_mode || data.kinder_timetable_mode)).toLowerCase();
    return raw === 'half_hour' ? 'half_hour' : 'hourly';
  }

  function classGroups(data, division, weekday, timeSlot, targetDate) {
    if (timetableMode(data) === 'half_hour') return ['A'];
    if (division === 'kinder') return isKinderMerged(data, weekday, timeSlot) ? ['A'] : ['A', 'B'];
    return isElementarySplit(data, weekday, timeSlot, targetDate) ? ['A', 'B'] : ['A'];
  }

  function validTimes(data, division, weekday) {
    if (weekday < 1 || weekday > 6) return [];
    if (division === 'elementary' && weekday === 6) return [10, 11, 12];
    if (timetableMode(data) === 'half_hour') {
      if (division === 'kinder') return [4, 5, 7, 8, 9];
      if (division === 'elementary') return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      return [];
    }
    if (division === 'kinder') return [4, 5];
    return [1, 2, 3, 4, 5, 6];
  }

  function capacityFor(data, division) {
    const raw = division === 'kinder' ? data && data.kinder_capacity : data && data.elementary_capacity;
    const value = Number(raw || 5);
    return Number.isFinite(value) && value > 0 ? value : 5;
  }

  function regularCount(data, division, dateKey, weekday, timeSlot, group) {
    return arrays(data, 'enrollments').filter(row =>
      clean(row && row.division) === division
      && Number(row && row.weekday) === Number(weekday)
      && Number(row && row.time_slot) === Number(timeSlot)
      && classGroup(row && row.class_group) === group
      && rowEffectiveOn(row, dateKey)
    ).length;
  }

  function regularAbsenceCount(data, division, dateKey, weekday, timeSlot, group) {
    const regularStudentIds = new Set(
      arrays(data, 'enrollments')
        .filter(row =>
          clean(row && row.division) === division
          && Number(row && row.weekday) === Number(weekday)
          && Number(row && row.time_slot) === Number(timeSlot)
          && classGroup(row && row.class_group) === group
          && rowEffectiveOn(row, dateKey)
          && clean(row && row.student_status) !== 'paused'
          && clean(row && row.student_id)
        )
        .map(row => clean(row && row.student_id))
    );
    if (!regularStudentIds.size) return 0;
    const absentStudentIds = new Set();
    arrays(data, 'attendance_overrides').forEach(row => {
      const studentId = clean(row && row.student_id);
      if (!studentId || !regularStudentIds.has(studentId)) return;
      if (clean(row && row.session_date).slice(0, 10) !== dateKey) return;
      if (Number(row && row.time_slot) !== Number(timeSlot)) return;
      if (classGroup(row && row.class_group) !== group) return;
      if (clean(row && (row.register_session_kind || row.session_kind)).toLowerCase() !== 'regular') return;
      if (clean(row && row.register_status).toLowerCase() !== 'absent') return;
      absentStudentIds.add(studentId);
    });
    return absentStudentIds.size;
  }

  function oneTimeBreakdown(data, division, dateKey, timeSlot, group) {
    let makeupCount = 0;
    let trialCount = 0;
    arrays(data, 'one_time_sessions').forEach(row => {
      if (clean(row && row.division) !== division) return;
      if (clean(row && row.session_date).slice(0, 10) !== dateKey) return;
      if (Number(row && row.time_slot) !== Number(timeSlot)) return;
      if (classGroup(row && row.class_group) !== group) return;
      if (clean(row && row.status).toLowerCase() === 'cancelled') return;
      if (clean(row && row.session_type).toLowerCase() === 'trial') trialCount += 1;
      else makeupCount += 1;
    });
    return {
      makeupCount,
      trialCount,
      oneTimeCount:makeupCount + trialCount
    };
  }

  function oneTimeCount(data, division, dateKey, timeSlot, group) {
    return oneTimeBreakdown(data, division, dateKey, timeSlot, group).oneTimeCount;
  }

  function slotSnapshot(data, division, dateKey, weekday, timeSlot, group, grouped, includeAbsenceVacancy) {
    const capacity = capacityFor(data, division);
    const regular = regularCount(data, division, dateKey, weekday, timeSlot, group);
    const absent = includeAbsenceVacancy
      ? regularAbsenceCount(data, division, dateKey, weekday, timeSlot, group)
      : 0;
    const oneTime = oneTimeBreakdown(data, division, dateKey, timeSlot, group);
    const effectiveRegular = Math.max(0, regular - absent);
    const occupancy = effectiveRegular + oneTime.oneTimeCount;
    return {
      division,
      date:dateKey,
      weekday,
      timeSlot:Number(timeSlot),
      classGroup:classGroup(group),
      grouped:!!grouped,
      regularCount:regular,
      absentCount:absent,
      effectiveRegularCount:effectiveRegular,
      makeupCount:oneTime.makeupCount,
      trialCount:oneTime.trialCount,
      oneTimeCount:oneTime.oneTimeCount,
      occupancy,
      capacity,
      remaining:Math.max(0, capacity - occupancy)
    };
  }

  function hasTeacher(data, division, weekday, timeSlot, group) {
    return arrays(data, 'class_teachers').some(row =>
      clean(row && row.division) === division
      && Number(row && row.weekday) === Number(weekday)
      && Number(row && row.time_slot) === Number(timeSlot)
      && classGroup(row && row.class_group) === group
    );
  }

  function classOccupancy(data, division, dateKey, weekday, timeSlot, group) {
    return regularCount(data, division, dateKey, weekday, timeSlot, group)
      + oneTimeCount(data, division, dateKey, timeSlot, group);
  }

  function classIsOperating(data, division, dateKey, weekday, timeSlot, group) {
    return classOccupancy(data, division, dateKey, weekday, timeSlot, group) > 0
      || hasTeacher(data, division, weekday, timeSlot, group);
  }

  async function loadFreshWeek(dateKey) {
    const pc = global.OlliTimetableService;
    if (pc && typeof pc.loadWeek === 'function') {
      return pc.loadWeek(mondayKey(dateKey));
    }

    const phone = global.OlliPhoneStudentScheduleService;
    if (phone && typeof phone.loadWeek === 'function') {
      if (typeof phone.clearWeekCache === 'function') phone.clearWeekCache();
      return phone.loadWeek(dateKey);
    }

    throw new Error('시간표 서비스를 아직 불러오지 못했습니다.');
  }

  async function loadCalendarDay(dateKey, weekData) {
    const cached = arrays(weekData, 'calendar_days').find(row =>
      clean(row && row.session_date).slice(0, 10) === dateKey
    );
    if (cached) return cached;

    const pc = global.OlliTimetableService;
    if (pc && typeof pc.loadCalendarRange === 'function') {
      const rows = await pc.loadCalendarRange(dateKey, dateKey);
      return (Array.isArray(rows) ? rows : []).find(row =>
        clean(row && row.session_date).slice(0, 10) === dateKey
      ) || null;
    }

    const phone = global.OlliPhoneStudentScheduleService;
    if (phone && typeof phone.request === 'function') {
      const data = await phone.request('olli_schedule_calendar_range', {
        p_start_date: dateKey,
        p_end_date: dateKey
      });
      const rows = Array.isArray(data && data.days) ? data.days : [];
      return rows.find(row => clean(row && row.session_date).slice(0, 10) === dateKey) || null;
    }

    return null;
  }

  function calendarDayFor(data, dateKey) {
    return arrays(data, 'calendar_days').find(row =>
      clean(row && row.session_date).slice(0, 10) === clean(dateKey)
    ) || null;
  }

  function filterDisplaySlots(allSlots, availableSlots, options) {
    const opts = options || {};
    const timeSlot = Number(opts.timeSlot || 0);
    const wantedGroup = requestedGroup(opts.classGroup);
    const useAll = clean(opts.viewMode) === 'schedule' || !!timeSlot || !!wantedGroup;
    return (useAll ? allSlots : availableSlots).filter(slot => {
      if (timeSlot && Number(slot && slot.timeSlot) !== timeSlot) return false;
      if (wantedGroup && classGroup(slot && slot.classGroup) !== wantedGroup) return false;
      return true;
    });
  }

  function buildDateAvailabilityFromData(data, dateKey, options) {
    const opts = options || {};
    const weekday = isoWeekday(dateKey);
    const requestedDivision = normalizeDivision(opts.division);

    if (weekday === 7) {
      return {
        date:dateKey,
        purpose:clean(opts.purpose) || 'unknown',
        division:requestedDivision,
        dateLabel:clean(opts.dateLabel),
        viewMode:clean(opts.viewMode) || 'availability',
        timetableMode:timetableMode(data),
        closedDay:true,
        closedReason:'일요일',
        allSlots:[],
        slots:[],
        displaySlots:[]
      };
    }

    const calendar = calendarDayFor(data, dateKey);
    if (calendar && calendar.is_holiday === true) {
      return {
        date:dateKey,
        purpose:clean(opts.purpose) || 'unknown',
        division:requestedDivision,
        dateLabel:clean(opts.dateLabel),
        viewMode:clean(opts.viewMode) || 'availability',
        timetableMode:timetableMode(data),
        closedDay:true,
        closedReason:clean(calendar.name) || '휴원일',
        allSlots:[],
        slots:[],
        displaySlots:[]
      };
    }

    const divisions = requestedDivision ? [requestedDivision] : ['elementary', 'kinder'];
    const allSlots = [];

    divisions.forEach(division => {
      validTimes(data, division, weekday).forEach(timeSlot => {
        const groups = classGroups(data, division, weekday, timeSlot, dateKey);
        groups.forEach(group => {
          if (!classIsOperating(data, division, dateKey, weekday, timeSlot, group)) return;
          allSlots.push(slotSnapshot(
            data,
            division,
            dateKey,
            weekday,
            timeSlot,
            group,
            groups.length > 1,
            clean(opts.purpose) === 'makeup'
          ));
        });
      });
    });

    const slots = allSlots.filter(slot => Number(slot.remaining) > 0);
    return {
      date:dateKey,
      purpose:clean(opts.purpose) || 'unknown',
      division:requestedDivision,
      dateLabel:clean(opts.dateLabel),
      viewMode:clean(opts.viewMode) || 'availability',
      timetableMode:timetableMode(data),
      closedDay:false,
      closedReason:'',
      allSlots,
      slots,
      displaySlots:filterDisplaySlots(allSlots, slots, opts)
    };
  }

  async function findAvailableSlots(options) {
    const opts = options || {};
    const dateKey = localDateKey(opts.date || new Date());
    if (!dateKey) throw new Error('조회 날짜를 확인해 주세요.');

    if (isoWeekday(dateKey) === 7) {
      return buildDateAvailabilityFromData({}, dateKey, opts);
    }

    const weekData = await loadFreshWeek(dateKey);
    const calendar = await loadCalendarDay(dateKey, weekData);
    if (calendar) {
      weekData.calendar_days = arrays(weekData, 'calendar_days').filter(row =>
        clean(row && row.session_date).slice(0, 10) !== dateKey
      ).concat([calendar]);
    }
    return buildDateAvailabilityFromData(weekData, dateKey, opts);
  }

  function structuredStoredTimeMinutes(mode, division, dateKey, timeSlot) {
    const stored=Number(timeSlot || 0);
    const weekday=isoWeekday(dateKey);
    if(!stored) return Number.POSITIVE_INFINITY;
    if(division==='elementary' && weekday===6 && stored>=10 && stored<=12){
      return (stored-9)*60;
    }
    if(mode==='half_hour'){
      const elementary={1:60,7:90,2:120,8:150,3:180,9:210,4:240,10:270,5:300,11:330,6:360};
      const kinder={7:210,4:240,8:270,5:300,9:330};
      return Number((division==='kinder' ? kinder : elementary)[stored] || stored*60);
    }
    return stored*60;
  }

  async function prepareStructuredTimeChoices(options) {
    const opts=options || {};
    const action=clean(opts.action);
    const studentName=clean(opts.studentName);
    const selected=opts.selectedStudent && clean(opts.selectedStudent.id) ? opts.selectedStudent : null;
    const dateKey=localDateKey(opts.date);
    const dateLabel=clean(opts.dateLabel) || fallbackDateLabel(dateKey);
    let division=normalizeDivision(opts.division);

    if(!['add_makeup','update_makeup','add_trial','update_trial','add_waitlist','move_class'].includes(action)){
      return {ok:false,code:'unsupported_action',message:'시간 선택을 지원하지 않는 작업입니다.'};
    }
    if(!studentName) return {ok:false,code:'student_required',message:'시간을 선택할 학생을 확인하지 못했어요.'};
    if(!dateKey) return {ok:false,code:'date_required',message:'시간을 선택할 날짜를 확인하지 못했어요.'};

    if(['add_makeup','update_makeup','move_class'].includes(action)){
      const resolved=resolveCommandStudent(studentName,selected);
      if(!resolved.ok) return resolved;
      const studentDivision=normalizeStudentDivision(resolved.student);
      if(division && studentDivision && division!==studentDivision){
        return {ok:false,message:clean(resolved.student.name)+' 학생의 수업 구분과 입력한 유치부·초등부 정보가 달라요.'};
      }
      division=studentDivision || division;
    }else if(action==='update_trial'){
      division=normalizeDivision(opts.division);
    }else{
      let student=null;
      if(selected && clean(selected.name)===studentName){
        student=selected;
      }else{
        const candidates=findStudentsByExactName(studentName);
        if(candidates.length===1) student=candidates[0];
      }
      const studentDivision=student ? normalizeStudentDivision(student) : '';
      if(division && studentDivision && division!==studentDivision){
        return {ok:false,message:clean(student.name)+' 학생의 수업 구분과 입력한 유치부·초등부 정보가 달라요.'};
      }
      division=studentDivision || division;
    }

    if(!division){
      return {
        ok:false,
        code:'division_required',
        field:'division',
        choices:['kinder','elementary'],
        message:studentName+' 학생은 유치부인지 초등부인지 선택해 주세요.'
      };
    }

    const purpose=action==='move_class'
      ? 'schedule_move'
      : (['add_makeup','update_makeup'].includes(action)
        ? 'makeup'
        : (['add_trial','update_trial'].includes(action) ? 'trial' : 'unknown'));
    const availability=await findAvailableSlots({
      date:dateKey,
      dateLabel,
      division,
      purpose,
      viewMode:'schedule'
    });
    if(availability.closedDay){
      return {ok:false,code:'closed_day',message:describeAvailableSlots(availability),division,date:dateKey};
    }

    const rows=Array.isArray(availability.allSlots) ? availability.allSlots : [];
    if(!rows.length){
      return {
        ok:false,
        code:'no_operating_slots',
        message:dateLabel+'에는 '+divisionLabel(division)+' 운영 수업이 없어요.',
        division,
        date:dateKey
      };
    }

    const mode=clean(availability.timetableMode) || 'hourly';
    const grouped=new Map();
    rows.forEach(slot=>{
      const timeSlot=Number(slot && slot.timeSlot || 0);
      if(!timeSlot) return;
      if(!grouped.has(timeSlot)) grouped.set(timeSlot,[]);
      grouped.get(timeSlot).push(slot);
    });

    const choices=Array.from(grouped.entries()).map(([timeSlot,timeRows])=>{
      const open=timeRows.some(slot=>Number(slot && slot.remaining || 0)>0);
      const remaining=timeRows.reduce((sum,slot)=>sum+Math.max(0,Number(slot && slot.remaining || 0)),0);
      const selectable=action==='add_waitlist' ? true : open;
      const label=timetableMemoTimeLabel(division,dateKey,timeSlot,mode);
      return {
        timeSlot:Number(timeSlot),
        label,
        status:open ? 'available' : 'full',
        selectable,
        remaining,
        grouped:timeRows.length>1
      };
    }).sort((a,b)=>
      structuredStoredTimeMinutes(mode,division,dateKey,a.timeSlot)
      - structuredStoredTimeMinutes(mode,division,dateKey,b.timeSlot)
    );

    return {
      ok:true,
      action,
      division,
      date:dateKey,
      dateLabel,
      timetableMode:mode,
      choices,
      message:studentName+' · '+dateLabel+'\n시간을 선택해 주세요.'
    };
  }


  async function loadAvailabilityHorizon(startDate, endDate) {
    const start = localDateKey(startDate);
    const end = localDateKey(endDate);
    if (!start || !end) throw new Error('시간표 조회 기간을 확인해 주세요.');

    const pc = global.OlliTimetableService;
    const phone = global.OlliPhoneStudentScheduleService;

    let dataPromise;
    let calendarPromise;

    if (pc && typeof pc.loadAvailabilityHorizon === 'function') {
      dataPromise = pc.loadAvailabilityHorizon(start, end);
      calendarPromise = typeof pc.loadCalendarRange === 'function'
        ? pc.loadCalendarRange(start, end)
        : Promise.resolve([]);
    } else if (phone && typeof phone.request === 'function') {
      dataPromise = phone.request('olli_schedule_availability_horizon', {
        p_start_date:start,
        p_end_date:end
      });
      calendarPromise = phone.request('olli_schedule_calendar_range', {
        p_start_date:start,
        p_end_date:end
      }).then(result => Array.isArray(result && result.days) ? result.days : []);
    } else {
      throw new Error('시간표 조회 기능을 아직 불러오지 못했습니다.');
    }

    const values = await Promise.all([dataPromise, calendarPromise]);
    const data = values[0] || {};
    data.calendar_days = Array.isArray(values[1]) ? values[1] : [];
    return data;
  }

  function weekStartKey(value, offsetWeeks) {
    const date = parseLocalDate(localDateKey(value));
    if (!date) return '';
    const weekday = date.getDay() || 7;
    date.setDate(date.getDate() - (weekday - 1) + (Number(offsetWeeks || 0) * 7));
    return localDateKey(date);
  }

  async function findWeekAvailability(options) {
    const opts = options || {};
    const start = weekStartKey(opts.date || new Date(), opts.weekOffset || 0);
    const end = addDaysKey(start, 5);
    const data = await loadAvailabilityHorizon(start, end);
    const days = [];

    for (let i = 0; i < 6; i += 1) {
      const dateKey = addDaysKey(start, i);
      days.push(buildDateAvailabilityFromData(data, dateKey, Object.assign({}, opts, {
        dateLabel:fallbackDateLabel(dateKey)
      })));
    }

    return {
      scope:'week',
      startDate:start,
      endDate:end,
      label:clean(opts.dateLabel) || (Number(opts.weekOffset || 0) ? '다음 주' : '이번 주'),
      purpose:clean(opts.purpose) || 'unknown',
      division:normalizeDivision(opts.division),
      viewMode:clean(opts.viewMode) || 'availability',
      timeSlot:Number(opts.timeSlot || 0),
      classGroup:requestedGroup(opts.classGroup),
      days
    };
  }

  function candidateRecurringSlots(data, options) {
    const opts = options || {};
    const requestedDivision = normalizeDivision(opts.division);
    const requestedWeekday = Number(opts.weekday || 0);
    const requestedTime = Number(opts.timeSlot || 0);
    const requestedClassGroup = requestedGroup(opts.classGroup);
    const map = new Map();

    function add(division, weekday, timeSlot, group) {
      const d = normalizeDivision(division);
      const w = Number(weekday || 0);
      const t = Number(timeSlot || 0);
      const g = classGroup(group);
      if (!d || !w || !t) return;
      if (requestedDivision && d !== requestedDivision) return;
      if (requestedWeekday && w !== requestedWeekday) return;
      if (requestedTime && t !== requestedTime) return;
      if (requestedClassGroup && g !== requestedClassGroup) return;
      const key = [d,w,t,g].join('|');
      if (!map.has(key)) map.set(key, { division:d, weekday:w, timeSlot:t, classGroup:g });
    }

    arrays(data, 'class_teachers').forEach(row =>
      add(row && row.division, row && row.weekday, row && row.time_slot, row && row.class_group)
    );
    arrays(data, 'enrollments').forEach(row =>
      add(row && row.division, row && row.weekday, row && row.time_slot, row && row.class_group)
    );

    return Array.from(map.values()).sort((a,b) =>
      a.weekday - b.weekday
      || a.timeSlot - b.timeSlot
      || a.division.localeCompare(b.division)
      || a.classGroup.localeCompare(b.classGroup)
    );
  }

  function nextWeekdayKey(startDate, weekday) {
    const start = parseLocalDate(startDate);
    if (!start) return '';
    const current = isoWeekday(startDate);
    const target = Number(weekday || 0);
    if (!current || target < 1 || target > 6) return '';
    start.setDate(start.getDate() + ((target - current + 7) % 7));
    return localDateKey(start);
  }

  function recurringBaselineSlot(data, candidate, startDate) {
    const date = nextWeekdayKey(startDate, candidate.weekday);
    const groups = classGroups(data, candidate.division, candidate.weekday, candidate.timeSlot, date);
    const grouped = groups.length > 1;
    const capacity = capacityFor(data, candidate.division);
    const regular = regularCount(
      data,
      candidate.division,
      date,
      candidate.weekday,
      candidate.timeSlot,
      candidate.classGroup
    );
    return {
      division:candidate.division,
      date,
      weekday:candidate.weekday,
      timeSlot:candidate.timeSlot,
      classGroup:candidate.classGroup,
      grouped,
      regularCount:regular,
      makeupCount:0,
      trialCount:0,
      oneTimeCount:0,
      occupancy:regular,
      capacity,
      remaining:Math.max(0, capacity - regular)
    };
  }

  function regularChangePoints(data, baseline, startDate, endDate) {
    const changes = [];
    let date = nextWeekdayKey(startDate, baseline.weekday);
    let previousCount = Number(baseline.regularCount || 0);

    while (date && date <= endDate) {
      if (calendarDayFor(data,date)?.is_holiday === true) {
        date = addDaysKey(date,7);
        continue;
      }
      const count = regularCount(
        data,
        baseline.division,
        date,
        baseline.weekday,
        baseline.timeSlot,
        baseline.classGroup
      );
      if (count !== previousCount) {
        changes.push({
          division:baseline.division,
          date,
          weekday:baseline.weekday,
          timeSlot:baseline.timeSlot,
          classGroup:baseline.classGroup,
          grouped:baseline.grouped,
          regularCount:count,
          capacity:baseline.capacity,
          remaining:Math.max(0, baseline.capacity - count)
        });
        previousCount = count;
      }
      date = addDaysKey(date, 7);
    }
    return changes;
  }

  function oneTimeExceptionSlots(data, candidates, startDate, endDate) {
    const candidateKeys = new Set(candidates.map(item =>
      [item.division,item.weekday,item.timeSlot,item.classGroup].join('|')
    ));
    const grouped = new Map();

    arrays(data, 'one_time_sessions').forEach(row => {
      const date = clean(row && row.session_date).slice(0, 10);
      if (!date || date < startDate || date > endDate) return;
      if (clean(row && row.status).toLowerCase() === 'cancelled') return;
      if (calendarDayFor(data,date)?.is_holiday === true) return;
      const division = normalizeDivision(row && row.division);
      const weekday = isoWeekday(date);
      const timeSlot = Number(row && row.time_slot || 0);
      const group = classGroup(row && row.class_group);
      const candidateKey = [division,weekday,timeSlot,group].join('|');
      if (!candidateKeys.has(candidateKey)) return;
      grouped.set([date,candidateKey].join('|'), { date, division, weekday, timeSlot, classGroup:group });
    });

    return Array.from(grouped.values()).map(item => {
      const groups = classGroups(data, item.division, item.weekday, item.timeSlot, item.date);
      return slotSnapshot(
        data,
        item.division,
        item.date,
        item.weekday,
        item.timeSlot,
        item.classGroup,
        groups.length > 1
      );
    }).sort((a,b) =>
      a.date.localeCompare(b.date)
      || a.timeSlot - b.timeSlot
      || a.division.localeCompare(b.division)
      || a.classGroup.localeCompare(b.classGroup)
    );
  }

  function slotKey(slot) {
    return [slot && slot.division,slot && slot.weekday,slot && slot.timeSlot,slot && slot.classGroup].join('|');
  }

  function recurringBookingState(data, slot, startDate, endDate) {
    let date = nextWeekdayKey(startDate, slot && slot.weekday);
    while (date && date <= endDate) {
      const calendar = calendarDayFor(data, date);
      if (!(calendar && calendar.is_holiday === true)) {
        const snapshot = slotSnapshot(
          data,
          slot.division,
          date,
          slot.weekday,
          slot.timeSlot,
          slot.classGroup,
          slot.grouped
        );
        if (Number(snapshot.remaining || 0) > 0) {
          return { available:true, firstDate:date };
        }
      }
      date = addDaysKey(date, 7);
    }
    return { available:false, firstDate:'' };
  }

  async function findRecurringAvailability(options) {
    const opts = options || {};
    const start = localDateKey(opts.date || new Date());
    const end = addDaysKey(start, 364); // Inclusive 365-day horizon, matching enrollment RPC.
    const data = await loadAvailabilityHorizon(start, end);
    const candidates = candidateRecurringSlots(data, opts);
    const baselineSlots = candidates.map(candidate => recurringBaselineSlot(data, candidate, start));
    const regularChanges = [];
    baselineSlots.forEach(slot => {
      regularChanges.push.apply(regularChanges, regularChangePoints(data, slot, start, end));
    });

    const allBaselineSlots = baselineSlots.map(slot => {
      // Capacity admission is evaluated only on actual teaching dates, as in
      // olli_team_chat_register_student. Keep the baseline display separate.
      let date=nextWeekdayKey(start,slot.weekday), safeRegularRemaining=null;
      while(date && date<=end){
        if(calendarDayFor(data,date)?.is_holiday !== true){
          const remaining=Math.max(0,slot.capacity-regularCount(data,slot.division,date,slot.weekday,slot.timeSlot,slot.classGroup));
          safeRegularRemaining=safeRegularRemaining===null?remaining:Math.min(safeRegularRemaining,remaining);
        }
        date=addDaysKey(date,7);
      }
      safeRegularRemaining=safeRegularRemaining??0;
      const booking = recurringBookingState(data, slot, start, end);
      return Object.assign({}, slot, {
        safeRegularRemaining,
        regularAdmissionAvailable:safeRegularRemaining > 0,
        bookingAvailable:booking.available,
        firstBookingDate:booking.firstDate
      });
    });

    const purpose = clean(opts.purpose) || 'unknown';
    const availabilitySlots = allBaselineSlots.filter(slot => {
      if (purpose === 'makeup' || purpose === 'trial') return slot.bookingAvailable === true;
      return slot.regularAdmissionAvailable === true;
    });

    const oneTimeExceptions = oneTimeExceptionSlots(data, candidates, start, end);
    const displaySlots = filterDisplaySlots(allBaselineSlots, availabilitySlots, opts);

    return {
      scope:'recurring',
      startDate:start,
      endDate:end,
      purpose,
      division:normalizeDivision(opts.division),
      viewMode:clean(opts.viewMode) || 'availability',
      weekday:Number(opts.weekday || 0),
      timeSlot:Number(opts.timeSlot || 0),
      classGroup:requestedGroup(opts.classGroup),
      allSlots:allBaselineSlots,
      slots:availabilitySlots,
      displaySlots,
      regularChanges,
      oneTimeExceptions
    };
  }

  function divisionLabel(value) {
    return value === 'kinder' ? '유치부' : '초등부';
  }

  const DAY_LABELS = Object.freeze(['일','월','화','수','목','금','토']);

  function fallbackDateLabel(value) {
    const date = parseLocalDate(value);
    if (!date) return '해당 날짜';
    return (date.getMonth() + 1) + '월 ' + date.getDate() + '일 ' + DAY_LABELS[date.getDay()] + '요일';
  }

  function resultDateLabel(data) {
    return clean(data && data.dateLabel) || fallbackDateLabel(data && data.date);
  }

  function purposeLabel(value) {
    if (value === 'makeup') return '보강 가능한';
    if (value === 'trial') return '체험수업 가능한';
    if (value === 'new_enrollment') return '신규등록 가능한';
    if (value === 'schedule_move') return '수업 이동 가능한';
    return '자리가 남은';
  }

  function slotCountText(slot) {
    const parts = ['정규 ' + Number(slot && slot.regularCount || 0) + '명'];
    if (Number(slot && slot.absentCount || 0) > 0) parts.push('결석 ' + Number(slot.absentCount) + '명');
    if (Number(slot && slot.makeupCount || 0) > 0) parts.push('보강 ' + Number(slot.makeupCount) + '명');
    if (Number(slot && slot.trialCount || 0) > 0) parts.push('체험 ' + Number(slot.trialCount) + '명');
    return parts.join(' + ');
  }

  function slotLabel(slot) {
    const group = slot && slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    const status = Number(slot && slot.remaining || 0) > 0
      ? Number(slot.remaining) + '자리'
      : '마감';
    return String(Number(slot && slot.timeSlot || 0)) + '시' + group
      + ' · ' + slotCountText(slot)
      + ' · 총 ' + Number(slot && slot.occupancy || slot && slot.regularCount || 0)
      + '/' + Number(slot && slot.capacity || 0)
      + ' · ' + status;
  }

  function compactAvailabilitySlotLabel(slot) {
    const group = slot && slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    const parts = [
      String(Number(slot && slot.timeSlot || 0)) + '시' + group,
      '정규 ' + Number(slot && slot.regularCount || 0) + '명'
    ];
    if (Number(slot && slot.absentCount || 0) > 0) {
      parts.push(Number(slot.absentCount) + '결석');
    }
    if (Number(slot && slot.makeupCount || 0) > 0) {
      parts.push(Number(slot.makeupCount) + '보강');
    }
    if (Number(slot && slot.trialCount || 0) > 0) {
      parts.push(Number(slot.trialCount) + '체험');
    }
    const status = Number(slot && slot.remaining || 0) > 0
      ? Number(slot.remaining) + '자리'
      : '마감';
    return parts.join(' · ') + ' (' + status + ')';
  }

  function recurringSlotLabel(slot) {
    const group = slot && slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    const status = Number(slot && slot.remaining || 0) > 0
      ? Number(slot.remaining) + '자리'
      : '마감';
    return weekdayLabel(slot && slot.weekday) + ' ' + Number(slot && slot.timeSlot || 0) + '시' + group
      + ' · 정규 ' + Number(slot && slot.regularCount || 0) + '명'
      + ' · ' + status;
  }

  function describeAvailableSlots(result) {
    const data = result || {};
    const purpose = clean(data.purpose) || 'unknown';
    const purposeText = purposeLabel(purpose);
    const dateLabel = resultDateLabel(data);
    if (data.closedDay) {
      return dateLabel + '은 ' + (data.closedReason || '휴원일') + '이라 정상 수업이 없어요.';
    }

    const slots = Array.isArray(data.displaySlots) ? data.displaySlots : (Array.isArray(data.slots) ? data.slots : []);
    const operating = Array.isArray(data.allSlots) ? data.allSlots : [];
    const isSchedule = clean(data.viewMode) === 'schedule';
    const hasOpenSeat = slots.some(slot => Number(slot && slot.remaining || 0) > 0);

    if (isSchedule) {
      if (!slots.length) return dateLabel + ' 확인할 수업이 없어요.';
      const divisions = data.division ? [data.division] : ['elementary', 'kinder'];
      const lines = divisions.map(division => {
        const rows = slots.filter(slot => slot.division === division);
        if (!rows.length) return '';
        return divisionLabel(division) + ': ' + rows.map(slotLabel).join(' · ');
      }).filter(Boolean);
      return [dateLabel + ' 시간표예요.'].concat(lines).join('\n');
    }

    let intro = '';
    if (purpose === 'makeup') {
      intro = dateLabel + (hasOpenSeat ? ' 보강 가능합니다.' : ' 보강 자리가 없습니다.');
    } else if (purpose === 'trial') {
      intro = dateLabel + (hasOpenSeat ? ' 체험 예약 가능합니다.' : ' 체험 자리가 없습니다.');
    } else if (purpose === 'new_enrollment') {
      intro = dateLabel + (hasOpenSeat ? ' 신규등록 가능합니다.' : ' 신규등록 자리가 없습니다.');
    } else if (purpose === 'schedule_move') {
      intro = dateLabel + (hasOpenSeat ? ' 수업 이동 가능합니다.' : ' 수업 이동 가능한 자리가 없습니다.');
    } else {
      intro = dateLabel + (hasOpenSeat ? ' 자리 있습니다.' : ' 빈자리가 없습니다.');
    }

    if (!slots.length) {
      if (!operating.length && purpose === 'unknown') {
        return dateLabel + ' 운영 수업이 없어요.';
      }
      return intro;
    }

    const divisions = data.division ? [data.division] : ['elementary', 'kinder'];
    const lines = divisions.map(division => {
      const rows = slots.filter(slot => slot.division === division);
      if (!rows.length) return '';
      return divisionLabel(division) + ': ' + rows.map(compactAvailabilitySlotLabel).join(' · ');
    }).filter(Boolean);

    return [intro].concat(lines).join('\n');
  }

  function describeWeekAvailability(result) {
    const data = result || {};
    const lines = [];
    (Array.isArray(data.days) ? data.days : []).forEach(day => {
      const dateLabel = fallbackDateLabel(day && day.date);
      if (day && day.closedDay) {
        if (clean(data.viewMode) === 'schedule') {
          lines.push(dateLabel + ' · ' + (day.closedReason || '휴원일'));
        }
        return;
      }
      const rows = Array.isArray(day && day.displaySlots) ? day.displaySlots : [];
      if (!rows.length) return;
      const byDivision = data.division ? [data.division] : ['elementary', 'kinder'];
      byDivision.forEach(division => {
        const items = rows.filter(slot => slot.division === division);
        if (!items.length) return;
        lines.push(dateLabel + ' ' + divisionLabel(division) + ': ' + items.map(slotLabel).join(' · '));
      });
    });

    if (!lines.length) {
      return (data.label || '이번 주') + (clean(data.viewMode) === 'schedule'
        ? ' 확인할 수업이 없어요.'
        : ' 정규·보강·체험을 포함해 빈자리가 없어요.');
    }

    const intro = (data.label || '이번 주')
      + (clean(data.viewMode) === 'schedule'
        ? ' 시간표예요. 정규·보강·체험 인원을 따로 표시했어요.'
        : ' 빈자리예요. 정규·보강·체험 인원을 따로 계산했어요.');
    return [intro].concat(lines).join('\n');
  }

  function describeRecurringAvailability(result) {
    const data = result || {};
    const display = Array.isArray(data.displaySlots) ? data.displaySlots : [];
    const allSlots = Array.isArray(data.allSlots) ? data.allSlots : [];
    const newEnrollment = clean(data.purpose) === 'new_enrollment';
    const lines = newEnrollment && data.startDate && data.endDate
      ? ['신규 정규 자리 확인 기간 (365일) ' + data.startDate + ' ~ ' + data.endDate]
      : [];
    const relevantKeys = new Set(allSlots.map(slot => slotKey(slot)));
    const singleSlot = allSlots.length === 1;
    const baselineByKey = new Map(allSlots.map(slot => [slotKey(slot), slot]));
    const isScheduleView = clean(data.viewMode) === 'schedule';

    function className(slot, includeDivision) {
      const group = slot && slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
      const prefix = includeDivision ? divisionLabel(slot && slot.division) + ' ' : '';
      return prefix + weekdayLabel(slot && slot.weekday) + ' ' + Number(slot && slot.timeSlot || 0) + '시' + group;
    }

    function currentDetail(slot) {
      const group = slot && slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
      const status = Number(slot && slot.remaining || 0) > 0
        ? Number(slot.remaining) + '자리'
        : '마감';
      return divisionLabel(slot && slot.division) + ': '
        + Number(slot && slot.timeSlot || 0) + '시' + group
        + ' · 정규 ' + Number(slot && slot.regularCount || 0) + '명'
        + ' (조회 시작일 기준 ' + status + ')';
    }

    function shortDateLabel(value) {
      const date = parseLocalDate(value);
      if (!date) return '해당 날짜';
      return (date.getMonth() + 1) + '월 ' + date.getDate() + '일';
    }

    function oneTimeReservationText(slot) {
      const makeup = Number(slot && slot.makeupCount || 0);
      const trial = Number(slot && slot.trialCount || 0);
      if (makeup > 0 && trial > 0) return '보강 ' + makeup + '명과 체험 ' + trial + '명';
      if (makeup > 0) return '보강 ' + makeup + '명';
      if (trial > 0) return '체험 ' + trial + '명';
      return '';
    }

    const regularChanges = (Array.isArray(data.regularChanges) ? data.regularChanges : [])
      .filter(item => relevantKeys.has(slotKey(item)));
    const exceptions = (Array.isArray(data.oneTimeExceptions) ? data.oneTimeExceptions : [])
      .filter(item => relevantKeys.has(slotKey(item)));

    if (!display.length && !allSlots.length) {
      if (isScheduleView && Number(data.weekday || 0) && Number(data.timeSlot || 0)) {
        const divisions = data.division ? [data.division] : ['elementary', 'kinder'];
        divisions.forEach(division => {
          lines.push(
            divisionLabel(division) + ' ' + weekdayLabel(data.weekday) + ' '
            + Number(data.timeSlot) + '시는 운영 수업이 없어요.'
          );
        });
      } else {
        lines.push('확인할 정규수업이 없어요.');
      }
    } else {
      const rows = display.length ? display : allSlots.filter(slot => {
        if (data.timeSlot || data.classGroup || data.weekday) return true;
        return false;
      });

      if (!rows.length && clean(data.purpose) !== 'makeup' && clean(data.purpose) !== 'trial') {
        lines.push('정규수업 기준 빈자리가 없습니다.');
      }

      rows.forEach((slot, index) => {
        const includeDivision = !data.division;
        const label = className(slot, includeDivision);
        const safeRemaining = Number(
          slot && slot.safeRegularRemaining != null
            ? slot.safeRegularRemaining
            : slot && slot.remaining || 0
        );

        if (index > 0 && lines.length) lines.push('');
        const reportedRemaining = isScheduleView
          ? Number(slot && slot.remaining || 0)
          : safeRemaining;
        if (reportedRemaining > 0) {
          lines.push(
            label + (isScheduleView ? '는 조회 시작일 정규수업 기준 ' : '는 확인 기간 중 최소 정규 잔여 자리 ')
            + reportedRemaining + '자리 있습니다.'
          );
        } else {
          lines.push(
            label + (isScheduleView ? '는 조회 시작일 정규수업 기준 마감되었습니다.' : '는 확인 기간 중 정규수업 정원이 마감되는 날이 있습니다.')
          );
        }
        lines.push(currentDetail(slot));

        const key = slotKey(slot);
        const changesForSlot = regularChanges.filter(item => slotKey(item) === key);
        if (newEnrollment) {
          const firstFull = slot.remaining === 0 ? slot : changesForSlot.find(item => item.remaining === 0);
          if (firstFull) lines.push(shortDateLabel(firstFull.date) + '은 확인 기간 중 처음 정규 인원만으로 마감되는 날이에요.');
        }
        let previousRegularCount = Number(slot && slot.regularCount || 0);
        changesForSlot
          .slice(0, 12)
          .forEach(item => {
            const nextRegularCount = Number(item.regularCount || 0);
            const delta = nextRegularCount - previousRegularCount;
            const status = Number(item.remaining || 0) > 0
              ? Number(item.remaining) + '자리'
              : '마감';
            let changeText = '';
            if (delta > 0) changeText = '정규 등록 +' + delta + '명 예정 · ';
            else if (delta < 0) changeText = '정규 인원 ' + Math.abs(delta) + '명 감소 예정 · ';
            lines.push(
              shortDateLabel(item.date) + '부터 ' + changeText + '정규 '
              + nextRegularCount + '명 / ' + status
            );
            previousRegularCount = nextRegularCount;
          });

        const exceptionsForSlot = exceptions.filter(item => slotKey(item) === key);
        const shownExceptions = exceptionsForSlot.slice(0, 12);
        if (newEnrollment) {
          const firstTemporaryFull = exceptionsForSlot.find(item => item.remaining === 0 && item.regularCount < item.capacity);
          if (firstTemporaryFull && !shownExceptions.includes(firstTemporaryFull)) {
            shownExceptions[shownExceptions.length - 1] = firstTemporaryFull;
          }
        }
        shownExceptions
          .forEach(item => {
            const reservation = oneTimeReservationText(item);
            if (!reservation) return;
            if (Number(item.remaining || 0) > 0) {
              lines.push(
                shortDateLabel(item.date) + '은 ' + reservation
                + '이 예약되어 있어 ' + Number(item.remaining) + '자리 있습니다.'
              );
            } else {
              lines.push(
                shortDateLabel(item.date) + '은 ' + reservation
                + (newEnrollment && item.regularCount < item.capacity
                  ? '이 예약되어 있어 해당 날짜의 수업만 마감입니다.'
                  : '이 예약되어 있어 해당 날짜도 마감입니다.')
              );
            }
          });
      });

      if (isScheduleView && !data.division && Number(data.weekday || 0) && Number(data.timeSlot || 0)) {
        const presentDivisions = new Set(rows.map(slot => clean(slot && slot.division)).filter(Boolean));
        ['elementary', 'kinder'].forEach(division => {
          if (presentDivisions.has(division)) return;
          if (lines.length && lines[lines.length - 1] !== '') lines.push('');
          lines.push(
            divisionLabel(division) + ' ' + weekdayLabel(data.weekday) + ' '
            + Number(data.timeSlot) + '시는 운영 수업이 없어요.'
          );
        });
      }
    }

    const purpose = clean(data.purpose) || 'unknown';
    if (purpose === 'makeup' || purpose === 'trial') {
      const relevant = (display.length ? display : allSlots);
      const canBook = relevant.some(slot => slot && slot.bookingAvailable === true);
      if (purpose === 'makeup') {
        lines.push(canBook ? '보강 예약 가능합니다.' : '보강 자리가 없습니다.');
      } else {
        lines.push(canBook ? '체험 예약 가능합니다.' : '체험 자리가 없습니다.');
      }
    }

    return lines.filter((line, index, arr) => line !== '' || (index > 0 && arr[index - 1] !== '')).join('\n');
  }


  function normalizeStudentDivision(student) {
    const raw = clean(
      student && (
        student.division
        || student.student_division
        || student.studentDivision
        || student.type
        || student.student_type
        || student.studentType
      )
    ).toLowerCase();
    if (/kinder|유치|유아/.test(raw)) return 'kinder';
    if (/elementary|초등/.test(raw)) return 'elementary';
    return '';
  }

  function normalizeStudentSearchName(name) {
    let value=clean(name);
    if(!value) return '';
    value=value.replace(/^토\)\s*/,'');
    value=value.replace(/\(\d+\)\s*$/,'');
    value=value.replace(/\*+\s*$/,'');
    return clean(value);
  }

  function collectCommandStudentCandidates(studentName) {
    const rows=[];

    function pushRows(items) {
      (Array.isArray(items) ? items : []).forEach(student=>{
        if(!student || !clean(student.name)) return;
        rows.push(student);
      });
    }

    try {
      if (typeof global.getKinderChatFeedbackSaveStudentCandidates === 'function') {
        pushRows(global.getKinderChatFeedbackSaveStudentCandidates(studentName) || []);
        const baseName=normalizeStudentSearchName(studentName);
        if(baseName && baseName!==studentName){
          pushRows(global.getKinderChatFeedbackSaveStudentCandidates(baseName) || []);
        }
      }
    } catch (_) {}

    try {
      if (typeof global.getAllStudents === 'function') {
        const all=global.getAllStudents() || [];
        pushRows((Array.isArray(all) ? all : []).filter(student=>{
          if (typeof global.getStudentStatus !== 'function') return true;
          try { return global.getStudentStatus(student) === 'active'; } catch (_) { return true; }
        }));
      }
    } catch (_) {}

    try {
      const pc = global.OlliTimetableService;
      if (pc && typeof pc.activeStudents === 'function') pushRows(pc.activeStudents() || []);
    } catch (_) {}

    const seen=new Set();
    return rows.filter(student=>{
      const id=clean(student && student.id);
      const key=id
        ? 'id:'+id
        : [
            'fallback',
            clean(student && student.name),
            normalizeStudentDivision(student),
            clean(student && (student.school || student.school_name)),
            clean(student && (student.grade || student.age))
          ].join('|');
      if(seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function findStudentsByExactName(name) {
    const studentName=clean(name);
    if(!studentName) return [];

    const rows=collectCommandStudentCandidates(studentName);
    const exact=rows.filter(student=>clean(student && student.name)===studentName);
    if(exact.length) return exact;

    const baseName=normalizeStudentSearchName(studentName);
    if(!baseName) return [];
    return rows.filter(student=>normalizeStudentSearchName(student && student.name)===baseName);
  }

  function resolveStructuredStudentReference(options) {
    const opts=options || {};
    const action=clean(opts.action);
    const requestedName=clean(opts.studentName);
    const selected=opts.selectedStudent && clean(opts.selectedStudent.id) ? opts.selectedStudent : null;

    if(!requestedName){
      if(selected){
        return {
          ok:true,
          matched:true,
          student:selected,
          studentName:clean(selected.name),
          division:normalizeStudentDivision(selected)
        };
      }
      return {ok:false,code:'student_required',message:'학생 이름을 확인하지 못했어요.'};
    }

    if(selected){
      const selectedName=clean(selected.name);
      if(selectedName===requestedName || normalizeStudentSearchName(selectedName)===normalizeStudentSearchName(requestedName)){
        return {
          ok:true,
          matched:true,
          student:selected,
          studentName:selectedName,
          division:normalizeStudentDivision(selected)
        };
      }
    }

    const candidates=findStudentsByExactName(requestedName);
    if(candidates.length===1){
      const student=candidates[0];
      return {
        ok:true,
        matched:true,
        student,
        studentName:clean(student.name),
        division:normalizeStudentDivision(student)
      };
    }
    if(candidates.length>1){
      return {
        ok:false,
        code:'student_choice_required',
        studentName:requestedName,
        choices:candidates.map(student=>({
          studentName:clean(student.name),
          label:clean(student.name),
          division:normalizeStudentDivision(student)
        })),
        message:requestedName+' 학생이 여러 명 있어요. 학생을 선택해 주세요.'
      };
    }

    if(['add_makeup','update_makeup','update_pickup','cancel_pickup','move_class'].includes(action)){
      return {ok:false,code:'student_not_found',message:requestedName+' 학생을 찾지 못했어요.'};
    }

    return {
      ok:true,
      matched:false,
      guest:true,
      student:null,
      studentName:requestedName,
      division:normalizeDivision(opts.division)
    };
  }

  function resolveCommandStudent(studentName, selectedStudent) {
    const requestedName = clean(studentName);
    const selected = selectedStudent && clean(selectedStudent.id) ? selectedStudent : null;

    if (!requestedName) {
      if (selected) return { ok:true, student:selected };
      return { ok:false, message:'학생 이름을 입력하거나 학생을 먼저 선택해 주세요.' };
    }

    if (selected && clean(selected.name) === requestedName) {
      return { ok:true, student:selected };
    }

    const candidates = findStudentsByExactName(requestedName);
    if (candidates.length === 1) return { ok:true, student:candidates[0] };
    if (candidates.length > 1) {
      return {
        ok:false,
        message: requestedName + ' 학생이 여러 명 있어요. 학생 목록에서 먼저 학생을 선택한 뒤 다시 명령해 주세요.'
      };
    }
    return { ok:false, message: requestedName + ' 학생을 찾지 못했어요.' };
  }

  function addDaysKey(value, amount) {
    const date = parseLocalDate(value);
    if (!date) return '';
    date.setDate(date.getDate() + Number(amount || 0));
    return localDateKey(date);
  }

  function nextOccurrenceKey(value, weekday) {
    const key = localDateKey(value);
    const current = isoWeekday(key);
    const target = Number(weekday || 0);
    if (!key || !current || target < 1 || target > 6) return '';
    return addDaysKey(key, (target - current + 7) % 7);
  }

  function weekdayLabel(value) {
    const map = ['', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    return map[Number(value)] || '';
  }

  function requestedGroup(value) {
    const raw = clean(value).toUpperCase();
    return raw === 'A' || raw === 'B' ? raw : '';
  }

  function chooseOpenSlot(result, timeSlot, group, preferredGroup) {
    const rows = (Array.isArray(result && result.slots) ? result.slots : [])
      .filter(slot => Number(slot && slot.timeSlot) === Number(timeSlot));
    const requested = requestedGroup(group);
    const preferred = requestedGroup(preferredGroup);

    if (requested) {
      const exact = rows.find(slot => classGroup(slot && slot.classGroup) === requested);
      if (exact) return { ok:true, slot:exact };
      return { ok:false, message:Number(timeSlot) + '시 ' + requested + '반은 현재 자리가 없어요.' };
    }

    if (!rows.length) {
      return { ok:false, message:Number(timeSlot) + '시는 현재 자리가 없거나 운영하지 않는 클래스예요.' };
    }

    if (rows.length === 1) return { ok:true, slot:rows[0] };

    if (preferred) {
      const sameGroup = rows.find(slot => classGroup(slot && slot.classGroup) === preferred);
      if (sameGroup) return { ok:true, slot:sameGroup };
    }

    const groups = Array.from(new Set(rows
      .map(slot => classGroup(slot && slot.classGroup))
      .filter(group => group === 'A' || group === 'B')));
    const choices = rows.map(slot => classGroup(slot.classGroup) + '반 ' + Number(slot.remaining || 0) + '자리').join(' · ');
    return {
      ok:false,
      code:'class_group_required',
      choices:groups,
      message:Number(timeSlot) + '시는 반이 나뉘어 있어요. ' + choices + '\n반을 선택해 주세요.'
    };
  }

  function operatingGroupsForTarget(weekData, division, dateKey, timeSlot) {
    const weekday = isoWeekday(dateKey);
    if (!weekday || weekday > 6) return [];
    return classGroups(weekData, division, weekday, timeSlot, dateKey).filter(group =>
      classIsOperating(weekData, division, dateKey, weekday, timeSlot, group)
    );
  }

  function chooseTargetGroup(weekData, division, dateKey, timeSlot, requested) {
    const groups = operatingGroupsForTarget(weekData, division, dateKey, timeSlot);
    const wanted = requestedGroup(requested);
    if (!groups.length) {
      return { ok:false, message:Number(timeSlot) + '시는 현재 운영하지 않는 클래스예요.' };
    }
    if (wanted) {
      if (groups.includes(wanted)) return { ok:true, classGroup:wanted };
      return { ok:false, message:Number(timeSlot) + '시 ' + wanted + '반은 현재 운영하지 않는 클래스예요.' };
    }
    if (groups.length === 1) return { ok:true, classGroup:groups[0] };
    return {
      ok:false,
      code:'class_group_required',
      choices:groups.slice(),
      message:Number(timeSlot) + '시는 A반과 B반으로 나뉘어 있어요. 대기할 반을 선택해 주세요.'
    };
  }

  function duplicateWaitlist(weekData, options) {
    const opts = options || {};
    return arrays(weekData, 'waitlist').some(row => {
      if (Number(row && row.target_weekday) !== Number(opts.targetWeekday)) return false;
      if (Number(row && row.target_time_slot) !== Number(opts.targetTimeSlot)) return false;
      if (classGroup(row && row.target_class_group) !== classGroup(opts.classGroup)) return false;
      if (clean(row && row.status).toLowerCase() === 'cancelled') return false;
      if (opts.studentId) return clean(row && row.student_id) === clean(opts.studentId);
      return row && row.is_guest === true && clean(row.student_name) === clean(opts.guestName);
    });
  }

  function duplicateTrial(weekData, guestName, sessionDate, timeSlot, group) {
    return arrays(weekData, 'one_time_sessions').some(row =>
      row && row.is_guest === true
      && clean(row.student_name) === clean(guestName)
      && clean(row.session_type).toLowerCase() === 'trial'
      && clean(row.session_date).slice(0, 10) === clean(sessionDate)
      && Number(row.time_slot) === Number(timeSlot)
      && classGroup(row.class_group) === classGroup(group)
      && clean(row.status).toLowerCase() !== 'cancelled'
    );
  }

  function rowDateLabel(row) {
    return fallbackDateLabel(clean(row && row.session_date).slice(0, 10));
  }

  function commandRequiresReason(command) {
    const intent = clean(command && command.intent);
    return intent === 'mark_absent' || intent === 'cancel_makeup' || intent === 'cancel_trial';
  }

  function writeReasonPrompt(command) {
    const item = command || {};
    const name = clean(item.studentName || item.guestName) || '학생';
    if (item.intent === 'mark_absent') return name + ' 학생의 결석 사유를 알려주세요.';
    if (item.intent === 'cancel_makeup') return name + ' 학생의 보강 취소 사유를 알려주세요.';
    if (item.intent === 'cancel_trial') return name + ' 학생의 체험 취소 사유를 알려주세요.';
    return '사유를 알려주세요.';
  }

  function writeConfirmationMessage(command) {
    const item = command || {};
    const reason = clean(item.reason);
    if (item.intent === 'mark_absent') {
      return clean(item.studentName) + ' · ' + fallbackDateLabel(item.sessionDate) + ' ' + Number(item.timeSlot) + '시'
        + '\n결석 사유: ' + reason
        + '\n결석 처리할까요?';
    }
    if (item.intent === 'update_makeup') {
      return [
        clean(item.studentName)+' 보강 변경',
        '현재: '+fallbackDateLabel(item.sourceSessionDate)+' '
          +timetableMemoTimeLabel(item.division,item.sourceSessionDate,item.sourceTimeSlot,item.timetableMode)+' '
          +classGroup(item.sourceClassGroup)+'반',
        '변경: '+fallbackDateLabel(item.targetSessionDate)+' '
          +timetableMemoTimeLabel(item.division,item.targetSessionDate,item.targetTimeSlot,item.timetableMode)+' '
          +classGroup(item.targetClassGroup)+'반',
        '이렇게 변경할까요?'
      ].join('\n');
    }
    if (item.intent === 'update_trial') {
      return [
        clean(item.guestName || item.studentName)+' 체험수업 변경',
        '현재: '+fallbackDateLabel(item.sourceSessionDate)+' '
          +timetableMemoTimeLabel(item.division,item.sourceSessionDate,item.sourceTimeSlot,item.timetableMode)+' '
          +classGroup(item.sourceClassGroup)+'반',
        '변경: '+fallbackDateLabel(item.targetSessionDate)+' '
          +timetableMemoTimeLabel(item.division,item.targetSessionDate,item.targetTimeSlot,item.timetableMode)+' '
          +classGroup(item.targetClassGroup)+'반',
        '이렇게 변경할까요?'
      ].join('\n');
    }
    if (item.intent === 'cancel_makeup') {
      return clean(item.studentName) + ' · ' + fallbackDateLabel(item.sessionDate) + ' ' + Number(item.timeSlot) + '시'
        + '\n보강 취소 사유: ' + reason
        + '\n이 보강을 취소할까요?';
    }
    if (item.intent === 'cancel_trial') {
      return clean(item.guestName || item.studentName) + ' · ' + fallbackDateLabel(item.sessionDate) + ' ' + Number(item.timeSlot) + '시'
        + '\n체험 취소 사유: ' + reason
        + '\n이 체험수업을 취소할까요?';
    }
    if (item.intent === 'add_timetable_memo') {
      return (clean(item.studentName) ? clean(item.studentName) + ' · ' : '')
        + divisionLabel(item.division) + ' · ' + fallbackDateLabel(item.sessionDate) + ' '
        + timetableMemoTimeLabel(item.division, item.sessionDate, item.timeSlot, item.timetableMode)
        + '\n메모: ' + clean(item.memoNote)
        + '\n등록할까요?';
    }
    if (item.intent === 'delete_timetable_memo') {
      return (clean(item.studentName) ? clean(item.studentName) + ' · ' : '')
        + divisionLabel(item.division) + ' · ' + fallbackDateLabel(item.sessionDate) + ' '
        + timetableMemoTimeLabel(item.division, item.sessionDate, item.timeSlot, item.timetableMode)
        + '\n메모: ' + clean(item.memoNote)
        + '\n삭제할까요?';
    }
    return '';
  }

  function changeSourceEnrollment(weekData, change) {
    return arrays(weekData, 'enrollments').find(row =>
      clean(row && row.id) === clean(change && change.source_enrollment_id)
    ) || null;
  }

  function changeTargetEnrollment(weekData, change) {
    return arrays(weekData, 'enrollments').find(row =>
      clean(row && row.id) === clean(change && change.target_enrollment_id)
    ) || null;
  }

  function duplicateMakeup(weekData, studentId, sessionDate, timeSlot) {
    return arrays(weekData, 'one_time_sessions').some(row =>
      clean(row && row.student_id) === clean(studentId)
      && clean(row && row.session_date).slice(0, 10) === clean(sessionDate)
      && Number(row && row.time_slot) === Number(timeSlot)
      && clean(row && row.status).toLowerCase() !== 'cancelled'
    );
  }

  function activeStudentEnrollments(weekData, studentId, effectiveDate) {
    const dateKey = localDateKey(effectiveDate);
    return arrays(weekData, 'enrollments').filter(row =>
      clean(row && row.student_id) === clean(studentId)
      && rowEffectiveOn(row, dateKey)
    );
  }


  async function findStudentSchedule(options) {
    const opts=options || {};
    const resolved=resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return { ok:false, message:resolved.message || '학생을 확인하지 못했어요.' };

    const student=resolved.student;
    const studentId=clean(student && student.id);
    const studentName=clean(student && student.name) || clean(opts.studentName) || '학생';
    const referenceDate=localDateKey(opts.referenceDate || new Date());
    if (!studentId || !referenceDate) {
      return { ok:false, message:studentName + ' 학생의 시간표 기준 날짜를 확인하지 못했어요.' };
    }

    const weekData=await loadFreshWeek(referenceDate);
    const division=normalizeStudentDivision(student);
    const mode=timetableMode(weekData);
    const monday=mondayKey(referenceDate);
    const rows=activeStudentEnrollments(weekData,studentId,referenceDate)
      .map((row)=>{
        const weekday=Number(row && row.weekday || 0);
        const timeSlot=Number(row && row.time_slot || 0);
        if(weekday<1 || weekday>6 || !timeSlot) return null;
        const sessionDate=addDaysKey(monday,weekday-1);
        return {
          weekday,
          weekdayLabel:weekdayLabel(weekday),
          timeSlot,
          timeLabel:timetableMemoTimeLabel(division,sessionDate,timeSlot,mode),
          classGroup:classGroup(row && row.class_group),
          sessionOrder:Number.isFinite(Number(row && row.session_order))
            ? Number(row.session_order)
            : null,
        };
      })
      .filter(Boolean)
      .sort((a,b)=>
        a.weekday-b.weekday
        || a.timeSlot-b.timeSlot
        || clean(a.classGroup).localeCompare(clean(b.classGroup))
        || Number(a.sessionOrder || 0)-Number(b.sessionOrder || 0)
      );

    const seen=new Set();
    const items=rows.filter((item)=>{
      const key=[item.weekday,item.timeSlot,item.classGroup].join(':');
      if(seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return {
      ok:true,
      studentName,
      division,
      referenceDate,
      dateLabel:clean(opts.dateLabel) || '현재',
      timetableMode:mode,
      items,
    };
  }

  function describeStudentSchedule(result) {
    if(!result || result.ok!==true){
      return clean(result && result.message) || '학생 시간표를 확인하지 못했어요.';
    }
    const name=clean(result.studentName) || '학생';
    const items=Array.isArray(result.items) ? result.items : [];
    const period=clean(result.dateLabel);
    const prefix=period && period!=='현재' ? period + ' 기준 ' : '';
    if(!items.length){
      return name + ' 학생의 ' + prefix + '정규 수업을 찾지 못했어요.';
    }
    const summary=items.map((item)=>{
      const group=clean(item.classGroup) ? ' ' + clean(item.classGroup) + '반' : '';
      return clean(item.weekdayLabel) + ' ' + clean(item.timeLabel) + group;
    }).join(', ');
    return name + '님의 ' + prefix + '정규 수업은 ' + summary + '입니다.';
  }

  function pickupTimeDisplay(value) {
    const match = clean(value).match(/^(\d{1,2}):(\d{2})/);
    if (!match) return clean(value);
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = hour < 12 ? '오전' : '오후';
    const displayHour = hour % 12 || 12;
    return period + ' ' + displayHour + ':' + String(minute).padStart(2, '0');
  }


  function rosterStudentName(data, row) {
    const direct = clean(row && (row.student_name || row.studentName || row.guest_name || row.guestName));
    if (direct) return direct;

    const studentId = clean(row && row.student_id);
    if (!studentId) return '';

    const enrollment = arrays(data, 'enrollments').find(item =>
      clean(item && item.student_id) === studentId && clean(item && item.student_name)
    );
    if (enrollment) return clean(enrollment.student_name);

    try {
      if (typeof global.getAllStudents === 'function') {
        const student = (global.getAllStudents() || []).find(item => clean(item && item.id) === studentId);
        if (student) return clean(student.name);
      }
    } catch (_) {}

    try {
      const pc = global.OlliTimetableService;
      if (pc && typeof pc.activeStudents === 'function') {
        const student = (pc.activeStudents() || []).find(item => clean(item && item.id) === studentId);
        if (student) return clean(student.name);
      }
    } catch (_) {}

    return '';
  }

  function rosterKindLabel(kind) {
    if (kind === 'absence') return '결석 학생';
    if (kind === 'makeup') return '보강 학생';
    if (kind === 'trial') return '체험 학생';
    if (kind === 'waitlist') return '대기 학생';
    if (kind === 'move') return '수업 이동 예약 학생';
    return '수업 학생';
  }

  function rosterUniqueStudentCount(items) {
    const keys = new Set();
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const id = clean(item && item.studentId);
      const name = clean(item && item.studentName);
      keys.add(id || name || ('row-' + index));
    });
    return keys.size;
  }

  async function findRosterEntries(options) {
    const opts = options || {};
    const kind = clean(opts.kind) || 'class_roster';
    const scope = ['date','week','all'].includes(clean(opts.scope)) ? clean(opts.scope) : 'date';
    const referenceDate = localDateKey(opts.date || new Date());
    if (!referenceDate) throw new Error('학생 명단 조회 날짜를 확인해 주세요.');

    const data = await loadFreshWeek(referenceDate);
    const requestedDivision = normalizeDivision(opts.division);
    const requestedTime = Number(opts.timeSlot || 0);
    const requestedClassGroup = requestedGroup(opts.classGroup);
    const requestedWeekday = Number(opts.weekday || 0);

    let startDate = referenceDate;
    let endDate = referenceDate;
    if (scope === 'week') {
      startDate = mondayKey(referenceDate);
      endDate = addDaysKey(startDate, 5);
    }

    function inDateScope(value) {
      const date = clean(value).slice(0, 10);
      if (scope === 'all') return true;
      if (!date) return false;
      return date >= startDate && date <= endDate;
    }

    function matchesCommon(item) {
      if (requestedDivision && normalizeDivision(item && item.division) !== requestedDivision) return false;
      if (requestedTime && Number(item && item.timeSlot) !== requestedTime) return false;
      if (requestedClassGroup && classGroup(item && item.classGroup) !== requestedClassGroup) return false;
      return true;
    }

    function regularDate(row) {
      const weekday = Number(row && row.weekday || 0);
      if (!weekday) return '';
      if (scope === 'date') {
        return isoWeekday(referenceDate) === weekday ? referenceDate : '';
      }
      if (scope === 'week') return addDaysKey(startDate, weekday - 1);
      return '';
    }

    function isAbsentRegular(row, sessionDate) {
      const studentId = clean(row && row.student_id);
      return arrays(data, 'attendance_overrides').some(status => {
        if (clean(status && status.student_id) !== studentId) return false;
        if (clean(status && status.session_date).slice(0, 10) !== sessionDate) return false;
        if (Number(status && status.time_slot) !== Number(row && row.time_slot)) return false;
        if (classGroup(status && status.class_group) !== classGroup(row && row.class_group)) return false;
        if (clean(status && (status.register_session_kind || status.session_kind)).toLowerCase() !== 'regular') return false;
        return clean(status && status.register_status).toLowerCase() === 'absent';
      });
    }

    const items = [];

    if (kind === 'class_roster') {
      arrays(data, 'enrollments').forEach(row => {
        const sessionDate = regularDate(row);
        if (!sessionDate || !rowEffectiveOn(row, sessionDate)) return;
        const item = {
          studentId:clean(row && row.student_id),
          studentName:rosterStudentName(data, row),
          division:normalizeDivision(row && row.division),
          date:sessionDate,
          weekday:Number(row && row.weekday || 0),
          timeSlot:Number(row && row.time_slot || 0),
          classGroup:classGroup(row && row.class_group),
          entryKind:'regular',
          absent:isAbsentRegular(row, sessionDate),
          isGuest:false
        };
        if (matchesCommon(item)) items.push(item);
      });

      arrays(data, 'one_time_sessions').forEach(row => {
        const sessionDate = clean(row && row.session_date).slice(0, 10);
        if (!inDateScope(sessionDate)) return;
        if (clean(row && row.status).toLowerCase() === 'cancelled') return;
        const isTrial = clean(row && row.session_type).toLowerCase() === 'trial';
        const item = {
          studentId:clean(row && row.student_id),
          studentName:rosterStudentName(data, row),
          division:normalizeDivision(row && row.division),
          date:sessionDate,
          weekday:isoWeekday(sessionDate),
          timeSlot:Number(row && row.time_slot || 0),
          classGroup:classGroup(row && row.class_group),
          entryKind:isTrial ? 'trial' : 'makeup',
          absent:false,
          isGuest:row && row.is_guest === true
        };
        if (matchesCommon(item)) items.push(item);
      });
    } else if (kind === 'absence') {
      arrays(data, 'attendance_overrides').forEach(row => {
        const sessionDate = clean(row && row.session_date).slice(0, 10);
        if (!inDateScope(sessionDate)) return;
        if (clean(row && (row.register_session_kind || row.session_kind)).toLowerCase() !== 'regular') return;
        if (clean(row && row.register_status).toLowerCase() !== 'absent') return;

        const studentId = clean(row && row.student_id);
        const enrollment = arrays(data, 'enrollments').find(item =>
          clean(item && item.student_id) === studentId
          && Number(item && item.weekday) === isoWeekday(sessionDate)
          && Number(item && item.time_slot) === Number(row && row.time_slot)
          && classGroup(item && item.class_group) === classGroup(row && row.class_group)
          && rowEffectiveOn(item, sessionDate)
        ) || null;
        const item = {
          studentId,
          studentName:rosterStudentName(data, enrollment || row),
          division:normalizeDivision(enrollment && enrollment.division || row && row.division),
          date:sessionDate,
          weekday:isoWeekday(sessionDate),
          timeSlot:Number(row && row.time_slot || enrollment && enrollment.time_slot || 0),
          classGroup:classGroup(row && row.class_group || enrollment && enrollment.class_group),
          entryKind:'absence',
          absent:true,
          isGuest:false
        };
        if (matchesCommon(item)) items.push(item);
      });
    } else if (kind === 'makeup' || kind === 'trial') {
      arrays(data, 'one_time_sessions').forEach(row => {
        const sessionDate = clean(row && row.session_date).slice(0, 10);
        if (!inDateScope(sessionDate)) return;
        if (clean(row && row.status).toLowerCase() === 'cancelled') return;
        const isTrial = clean(row && row.session_type).toLowerCase() === 'trial';
        if (kind === 'trial' && !isTrial) return;
        if (kind === 'makeup' && isTrial) return;
        const item = {
          studentId:clean(row && row.student_id),
          studentName:rosterStudentName(data, row),
          division:normalizeDivision(row && row.division),
          date:sessionDate,
          weekday:isoWeekday(sessionDate),
          timeSlot:Number(row && row.time_slot || 0),
          classGroup:classGroup(row && row.class_group),
          entryKind:kind,
          absent:false,
          isGuest:row && row.is_guest === true
        };
        if (matchesCommon(item)) items.push(item);
      });
    } else if (kind === 'waitlist') {
      arrays(data, 'waitlist').forEach(row => {
        if (clean(row && row.status).toLowerCase() === 'cancelled') return;
        const weekday = Number(row && row.target_weekday || 0);
        if (scope === 'date' && weekday !== isoWeekday(referenceDate)) return;
        if (requestedWeekday && weekday !== requestedWeekday) return;

        const effectiveDate = clean(row && row.effective_date).slice(0, 10);
        if (scope === 'date' && effectiveDate && effectiveDate > referenceDate) return;
        if (scope === 'week' && effectiveDate && effectiveDate > endDate) return;

        const item = {
          studentId:clean(row && row.student_id),
          studentName:rosterStudentName(data, row),
          division:normalizeDivision(row && row.division),
          date:scope === 'date' ? referenceDate : '',
          weekday,
          timeSlot:Number(row && row.target_time_slot || 0),
          classGroup:classGroup(row && row.target_class_group),
          entryKind:'waitlist',
          absent:false,
          isGuest:row && row.is_guest === true
        };
        if (matchesCommon(item)) items.push(item);
      });
    } else if (kind === 'move') {
      arrays(data, 'changes').forEach(row => {
        if (clean(row && row.status).toLowerCase() !== 'scheduled') return;
        if (clean(row && row.change_type).toLowerCase() !== 'move') return;
        const effectiveDate = clean(row && row.effective_date).slice(0, 10);
        if (scope !== 'all' && !inDateScope(effectiveDate)) return;

        const source = changeSourceEnrollment(data, row);
        const target = changeTargetEnrollment(data, row);
        const division = normalizeDivision(target && target.division || source && source.division || row && row.division);
        const sourceTime = Number(source && source.time_slot || 0);
        const targetTime = Number(target && target.time_slot || 0);
        const sourceGroup = classGroup(source && source.class_group);
        const targetGroup = classGroup(target && target.class_group);
        if (requestedDivision && division !== requestedDivision) return;
        if (requestedTime && sourceTime !== requestedTime && targetTime !== requestedTime) return;
        if (requestedClassGroup && sourceGroup !== requestedClassGroup && targetGroup !== requestedClassGroup) return;
        if (requestedWeekday) {
          const sourceWeekday = Number(source && source.weekday || 0);
          const targetWeekday = Number(target && target.weekday || 0);
          if (sourceWeekday !== requestedWeekday && targetWeekday !== requestedWeekday) return;
        }

        items.push({
          studentId:clean(row && row.student_id),
          studentName:rosterStudentName(data, row),
          division,
          date:effectiveDate,
          weekday:Number(target && target.weekday || 0),
          timeSlot:targetTime,
          classGroup:targetGroup,
          entryKind:'move',
          absent:false,
          isGuest:false,
          sourceWeekday:Number(source && source.weekday || 0),
          sourceTimeSlot:sourceTime,
          sourceClassGroup:sourceGroup,
          targetWeekday:Number(target && target.weekday || 0),
          targetTimeSlot:targetTime,
          targetClassGroup:targetGroup
        });
      });
    }

    items.sort((a,b) =>
      clean(a && a.date).localeCompare(clean(b && b.date))
      || Number(a && a.weekday) - Number(b && b.weekday)
      || Number(a && a.timeSlot) - Number(b && b.timeSlot)
      || clean(a && a.division).localeCompare(clean(b && b.division))
      || clean(a && a.classGroup).localeCompare(clean(b && b.classGroup))
      || clean(a && a.studentName).localeCompare(clean(b && b.studentName))
    );

    return {
      kind,
      scope,
      date:referenceDate,
      dateLabel:clean(opts.dateLabel),
      division:requestedDivision,
      timeSlot:requestedTime,
      classGroup:requestedClassGroup,
      weekday:requestedWeekday,
      items
    };
  }

  function describeRosterEntries(result) {
    const data = result || {};
    const items = Array.isArray(data.items) ? data.items : [];
    const kind = clean(data.kind) || 'class_roster';
    const typeText = rosterKindLabel(kind);
    const scope = clean(data.scope);
    const dateText = scope === 'all'
      ? '현재'
      : (clean(data.dateLabel) || (scope === 'week' ? '이번 주' : fallbackDateLabel(data.date)));
    const timeText = Number(data.timeSlot || 0) ? ' ' + Number(data.timeSlot) + '시' : '';
    const prefix = dateText + timeText;

    if (!items.length) {
      return prefix + ' ' + typeText + '이 없어요.';
    }

    const lines = [
      prefix + ' ' + typeText + '은 ' + rosterUniqueStudentCount(items) + '명이에요.'
    ];

    items.forEach(item => {
      const details = [];
      if (scope === 'week' && item.date) details.push(fallbackDateLabel(item.date));
      if (scope === 'all' && kind === 'move' && item.date) details.push(fallbackDateLabel(item.date));
      if (scope === 'all' && kind === 'waitlist' && item.weekday) details.push(weekdayLabel(item.weekday));
      if (!Number(data.timeSlot || 0) && Number(item.timeSlot || 0)) details.push(Number(item.timeSlot) + '시');
      if (item.division) details.push(divisionLabel(item.division));
      if (item.classGroup) details.push(item.classGroup + '반');

      if (kind === 'class_roster') {
        const entryText = item.entryKind === 'trial' ? '체험' : (item.entryKind === 'makeup' ? '보강' : '정규');
        details.push(entryText + (item.absent ? ' · 결석' : ''));
      } else if (kind === 'move') {
        const sourceText = weekdayLabel(item.sourceWeekday) + ' ' + Number(item.sourceTimeSlot || 0) + '시';
        const targetText = weekdayLabel(item.targetWeekday) + ' ' + Number(item.targetTimeSlot || 0) + '시';
        details.push(sourceText + ' → ' + targetText);
      } else if (kind === 'waitlist' && item.isGuest) {
        details.push('비재원');
      }

      lines.push('• ' + (clean(item.studentName) || '이름 없음') + (details.length ? ' · ' + details.join(' · ') : ''));
    });

    return lines.join('\n');
  }


  async function findPickups(options) {
    const opts = options || {};
    const dateKey = localDateKey(opts.date || new Date());
    if (!dateKey) throw new Error('픽업 조회 날짜를 확인해 주세요.');

    const weekday = isoWeekday(dateKey);
    if (weekday < 1 || weekday > 6) {
      return {
        date:dateKey,
        dateLabel:clean(opts.dateLabel) || fallbackDateLabel(dateKey),
        classTime:Number(opts.classTime || 0),
        kind:clean(opts.kind) || 'all',
        items:[]
      };
    }

    const data = await loadFreshWeek(dateKey);
    let pickups = arrays(data, 'pickups').slice();

    // PC loadWeek already attaches is_dropoff. Phone week data keeps the base
    // pickup rows, so enrich only when that marker is absent.
    if (
      pickups.some(row => typeof (row && row.is_dropoff) !== 'boolean')
      && global.OlliPhoneStudentScheduleService
      && typeof global.OlliPhoneStudentScheduleService.request === 'function'
    ) {
      try {
        const flagsResult = await global.OlliPhoneStudentScheduleService.request(
          'olli_schedule_pickup_dropoff_flags',
          { p_start_date:dateKey, p_end_date:dateKey }
        );
        const flagMap = new Map(
          (Array.isArray(flagsResult && flagsResult.flags) ? flagsResult.flags : [])
            .map(row => [clean(row && row.id), row && row.is_dropoff === true])
        );
        pickups = pickups.map(row => Object.assign({}, row, {
          is_dropoff:flagMap.get(clean(row && row.id)) === true
        }));
      } catch (error) {
        console.warn('폰 픽업 하원 구분 조회 실패:', error);
      }
    }

    const classTime = Number(opts.classTime || 0);
    const kind = ['pickup','dropoff'].includes(clean(opts.kind)) ? clean(opts.kind) : 'all';
    const studentName = clean(opts.studentName);
    const items = pickups.filter(row => {
      if (Number(row && row.weekday) !== weekday) return false;
      if (!rowEffectiveOn(row, dateKey)) return false;
      if (studentName && clean(row && row.student_name) !== studentName) return false;
      if (classTime && Number(row && row.class_time) !== classTime) return false;
      if (kind === 'dropoff' && row && row.is_dropoff !== true) return false;
      if (kind === 'pickup' && row && row.is_dropoff === true) return false;
      return true;
    }).sort((a,b) =>
      Number(a && a.class_time) - Number(b && b.class_time)
      || clean(a && a.pickup_time).localeCompare(clean(b && b.pickup_time))
      || clean(a && a.student_name).localeCompare(clean(b && b.student_name))
    );

    return {
      date:dateKey,
      dateLabel:clean(opts.dateLabel) || fallbackDateLabel(dateKey),
      studentName,
      classTime,
      kind,
      items
    };
  }

  function describePickups(result) {
    const data = result || {};
    const items = Array.isArray(data.items) ? data.items : [];
    const label = clean(data.dateLabel) || fallbackDateLabel(data.date);
    const studentName = clean(data.studentName);
    const classTime = Number(data.classTime || 0);
    const classText = classTime ? ' ' + classTime + '시 수업' : '';
    const kind = clean(data.kind);
    const kindText = kind === 'dropoff'
      ? '하원 픽업 학생'
      : (kind === 'pickup' ? '등원 픽업 학생' : '픽업 관리 학생');

    if (!items.length) {
      return (studentName ? studentName + ' · ' : '') + label + classText + '에는 등록된 ' + kindText + '이 없어요.';
    }

    const grouped = new Map();
    items.forEach((row, index) => {
      const studentName = clean(row && row.student_name) || '이름 없음';
      const studentKey = clean(row && row.student_id) || studentName || ('row-' + index);
      if (!grouped.has(studentKey)) grouped.set(studentKey, { name:studentName, rows:[] });
      grouped.get(studentKey).rows.push(row);
    });

    const lines = [
      (studentName ? studentName + ' · ' : '') + label + classText + ' ' + kindText + '은 ' + grouped.size + '명이에요.'
    ];

    grouped.forEach(group => {
      const details = group.rows.map(row => {
        const rowDetails = [
          !classTime && Number(row && row.class_time) ? Number(row.class_time) + '시 수업' : '',
          row && row.is_dropoff === true ? '하원 픽업' : '등원 픽업',
          clean(row && row.pickup_label),
          pickupTimeDisplay(row && row.pickup_time)
        ].filter(Boolean);
        return rowDetails.join(' · ');
      }).filter(Boolean);
      lines.push('• ' + group.name + (details.length ? ' · ' + details.join(' / ') : ''));
    });
    return lines.join('\n');
  }

  function activePickupRows(data, studentId, effectiveDate) {
    const dateKey = localDateKey(effectiveDate || new Date());
    return arrays(data, 'pickups').filter(row =>
      clean(row && row.student_id) === clean(studentId)
      && rowEffectiveOn(row, dateKey)
    );
  }

  function pickupDropoffLabel(row) {
    if (!row) return '';
    return clean(row.dropoff_label) || (row.is_dropoff === true ? clean(row.pickup_label) : '');
  }

  function pickupStoredClassTarget(data, referenceDate, options) {
    const opts = options || {};
    const requested = Number(opts.classTime || 0);
    if (!requested) return { ok:true, classTime:0, timetableMode:timetableMode(data), label:'' };

    const mode = timetableMode(data);
    const weekday = isoWeekday(referenceDate);
    const minuteSpecified = Object.prototype.hasOwnProperty.call(opts, 'classMinute')
      && opts.classMinute !== null
      && opts.classMinute !== '';
    const minute = Number(opts.classMinute || 0);
    const allowed = validTimes(data, 'kinder', weekday);

    let stored = requested;
    if (minuteSpecified) {
      stored = timetableMemoTimeSlot(mode, 'kinder', referenceDate, requested, minute);
    } else if (!allowed.includes(stored)) {
      stored = timetableMemoTimeSlot(mode, 'kinder', referenceDate, requested, 0);
    }

    if (!allowed.includes(Number(stored))) {
      return { ok:false, message:'현재 시간표 모드에서 사용할 수 있는 유치부 수업 시간을 확인해 주세요.' };
    }

    return {
      ok:true,
      classTime:Number(stored),
      timetableMode:mode,
      label:timetableMemoTimeLabel('kinder', referenceDate, stored, mode)
    };
  }

  function pickupClassTimeLabel(data, referenceDate, classTime) {
    return timetableMemoTimeLabel('kinder', referenceDate, classTime, timetableMode(data));
  }

  async function preparePickupUpdateCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;
    const student = resolved.student;
    const studentId = clean(student && student.id);
    if (normalizeStudentDivision(student) !== 'kinder') {
      return { ok:false, message:'픽업 수정은 유치부 학생만 지원해요.' };
    }

    const referenceDate = localDateKey(opts.effectiveDate || new Date());
    const lookupDate = Number(opts.weekday || 0)
      ? nextOccurrenceKey(referenceDate, Number(opts.weekday))
      : referenceDate;
    const weekData = await loadFreshWeek(lookupDate);
    const requestedTarget = pickupStoredClassTarget(weekData, lookupDate, opts);
    if (!requestedTarget.ok) return requestedTarget;

    let rows = activePickupRows(weekData, studentId, lookupDate);
    if (clean(opts.pickupId)) rows = rows.filter(row => clean(row && row.id) === clean(opts.pickupId));
    if (Number(opts.weekday || 0)) rows = rows.filter(row => Number(row && row.weekday) === Number(opts.weekday));
    if (requestedTarget.classTime) rows = rows.filter(row => Number(row && row.class_time) === requestedTarget.classTime);

    if (!rows.length) return { ok:false, message:clean(student.name) + ' 학생의 수정할 픽업 일정을 찾지 못했어요.' };
    if (rows.length > 1) {
      const choices = rows.map(row => {
        const rowDate=nextOccurrenceKey(referenceDate,Number(row && row.weekday)) || lookupDate;
        return {
          id:clean(row && row.id),
          label:weekdayLabel(row && row.weekday) + ' ' + pickupClassTimeLabel(weekData,rowDate,row && row.class_time)
        };
      }).filter(choice=>choice.id);
      return {
        ok:false,
        code:'target_choice_required',
        field:'target_choice',
        targetType:'pickup',
        choices,
        message:clean(student.name) + ' 학생의 픽업 일정이 여러 개 있어요. 수정할 일정을 선택해 주세요.'
      };
    }

    const item = rows[0];
    const classTimeText = pickupClassTimeLabel(weekData, lookupDate, item.class_time);
    if (clean(opts.pickupKind) === 'dropoff') {
      const label = clean(opts.pickupLabel) || pickupDropoffLabel(item);
      if (!label) return { ok:false, message:'수정할 하원 장소를 함께 적어 주세요.' };
      return {
        ok:true,
        command:{
          intent:'update_pickup_dropoff',
          studentId,
          studentName:clean(student.name),
          pickupId:clean(item.id),
          weekday:Number(item.weekday),
          classTime:Number(item.class_time),
          dropoffLabel:label
        },
        message:clean(student.name) + ' · ' + weekdayLabel(item.weekday) + ' ' + classTimeText + '\n하원 장소를 ' + label + '(으)로 수정할까요?'
      };
    }

    const existingArrivalLabel = item && item.is_dropoff === true ? '' : clean(item && item.pickup_label);
    const existingArrivalTime = item && item.is_dropoff === true ? '' : clean(item && item.pickup_time);
    const label = clean(opts.pickupLabel) || existingArrivalLabel;
    const time = clean(opts.pickupTime) || existingArrivalTime;
    if (!label || !time) {
      return { ok:false, message:'등원 픽업 수정은 장소와 시간을 확인해 주세요. 기존 하원 전용 일정에 등원을 추가할 때는 등원 장소도 함께 적어 주세요.' };
    }

    return {
      ok:true,
      command:{
        intent:'update_pickup_arrival',
        studentId,
        studentName:clean(student.name),
        pickupId:clean(item.id),
        weekday:Number(item.weekday),
        classTime:Number(item.class_time),
        pickupLabel:label,
        pickupTime:time
      },
      message:clean(student.name) + ' · ' + weekdayLabel(item.weekday) + ' ' + classTimeText + '\n등원 픽업을 ' + label + ' · ' + pickupTimeDisplay(time) + '(으)로 수정할까요?'
    };
  }

  async function preparePickupCancelCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;
    const student = resolved.student;
    const studentId = clean(student && student.id);
    const referenceDate = localDateKey(opts.effectiveDate || new Date());
    const lookupDate = Number(opts.weekday || 0)
      ? nextOccurrenceKey(referenceDate, Number(opts.weekday))
      : referenceDate;
    const weekData = await loadFreshWeek(lookupDate);
    const requestedTarget = pickupStoredClassTarget(weekData, lookupDate, opts);
    if (!requestedTarget.ok) return requestedTarget;

    let rows = activePickupRows(weekData, studentId, lookupDate);
    if (clean(opts.pickupId)) rows = rows.filter(row => clean(row && row.id) === clean(opts.pickupId));
    if (Number(opts.weekday || 0)) rows = rows.filter(row => Number(row && row.weekday) === Number(opts.weekday));
    if (requestedTarget.classTime) rows = rows.filter(row => Number(row && row.class_time) === requestedTarget.classTime);
    if (clean(opts.pickupKind) === 'dropoff') {
      rows = rows.filter(row => row && (row.is_dropoff === true || !!pickupDropoffLabel(row)));
    }

    if (!rows.length) return { ok:false, message:clean(student.name) + ' 학생의 삭제할 픽업 일정을 찾지 못했어요.' };
    if (rows.length > 1) {
      const choices = rows.map(row => {
        const rowDate=nextOccurrenceKey(referenceDate,Number(row && row.weekday)) || lookupDate;
        return {
          id:clean(row && row.id),
          label:weekdayLabel(row && row.weekday) + ' ' + pickupClassTimeLabel(weekData,rowDate,row && row.class_time)
        };
      }).filter(choice=>choice.id);
      return {
        ok:false,
        code:'target_choice_required',
        field:'target_choice',
        targetType:'pickup',
        choices,
        message:clean(student.name) + ' 학생의 픽업 일정이 여러 개 있어요. 삭제할 일정을 선택해 주세요.'
      };
    }

    const item = rows[0];
    const dropoffOnly = clean(opts.pickupKind) === 'dropoff';
    return {
      ok:true,
      command:{
        intent:dropoffOnly ? 'cancel_pickup_dropoff' : 'cancel_pickup',
        studentId,
        studentName:clean(student.name),
        pickupId:clean(item.id),
        weekday:Number(item.weekday),
        classTime:Number(item.class_time),
        effectiveDate:referenceDate
      },
      message:clean(student.name) + ' · ' + weekdayLabel(item.weekday) + ' ' + pickupClassTimeLabel(weekData, lookupDate, item.class_time) + '\n'
        + (dropoffOnly ? '하원 픽업만 삭제할까요?' : '픽업 일정을 삭제할까요?')
    };
  }

  async function prepareCancelWaitlistCommand(options) {
    const opts = options || {};
    const studentName = clean(opts.studentName);
    if (!studentName) return { ok:false, message:'대기를 취소할 학생 이름을 입력해 주세요.' };

    const referenceDate = localDateKey(opts.date || opts.effectiveDate || new Date());
    const weekData = await loadFreshWeek(referenceDate);
    const mode=timetableMode(weekData);
    let rows = arrays(weekData, 'waitlist').filter(row =>
      clean(row && row.student_name) === studentName
      && clean(row && row.status).toLowerCase() !== 'cancelled'
    );
    if (clean(opts.waitlistId)) rows = rows.filter(row => clean(row && row.id) === clean(opts.waitlistId));

    const wantedWeekday = opts.date ? isoWeekday(referenceDate) : 0;
    if (wantedWeekday) rows = rows.filter(row => Number(row && row.target_weekday) === wantedWeekday);

    const requestedVisibleHour=Number(opts.classHour || 0);
    const requestedMinute=Number(opts.classMinute || 0);
    if(requestedVisibleHour){
      rows=rows.filter(row=>{
        const division=normalizeDivision(row && row.division);
        const rowDate=wantedWeekday
          ? referenceDate
          : nextOccurrenceKey(referenceDate,Number(row && row.target_weekday));
        const stored=timetableMemoTimeSlot(
          mode,
          division,
          rowDate,
          requestedVisibleHour,
          requestedMinute
        );
        return stored>0 && Number(row && row.target_time_slot)===Number(stored);
      });
    }else if (Number(opts.timeSlot || 0)) {
      rows = rows.filter(row => Number(row && row.target_time_slot) === Number(opts.timeSlot));
    }

    if (requestedGroup(opts.classGroup)) rows = rows.filter(row => classGroup(row && row.target_class_group) === requestedGroup(opts.classGroup));

    if (!rows.length) return { ok:false, message:studentName + ' 학생의 취소 가능한 대기를 찾지 못했어요.' };
    if (rows.length > 1) {
      const choices = rows.map(row => {
        const rowDate=wantedWeekday
          ? referenceDate
          : nextOccurrenceKey(referenceDate,Number(row && row.target_weekday));
        const division=normalizeDivision(row && row.division);
        const group=classGroup(row && row.target_class_group);
        return {
          id:clean(row && row.id),
          label:divisionLabel(division) + ' · ' + weekdayLabel(row && row.target_weekday) + ' '
            + timetableMemoTimeLabel(
              division,
              rowDate,
              Number(row && row.target_time_slot),
              mode
            )
            + ' ' + group + '반'
        };
      }).filter(choice=>choice.id);
      return {
        ok:false,
        code:'target_choice_required',
        field:'target_choice',
        targetType:'waitlist',
        choices,
        message:studentName + ' 학생의 대기가 여러 개 있어요. 취소할 대기를 선택해 주세요.'
      };
    }

    const item = rows[0];
    const itemDate=wantedWeekday
      ? referenceDate
      : nextOccurrenceKey(referenceDate,Number(item.target_weekday));
    return {
      ok:true,
      command:{
        intent:'cancel_waitlist',
        studentId:clean(item.student_id),
        studentName,
        division:normalizeDivision(item.division),
        waitlistId:clean(item.id),
        targetWeekday:Number(item.target_weekday),
        targetTimeSlot:Number(item.target_time_slot),
        targetClassGroup:classGroup(item.target_class_group),
        effectiveDate:referenceDate,
        isGuest:item && item.is_guest === true
      },
      message:studentName + ' · ' + weekdayLabel(item.target_weekday) + ' '
        + timetableMemoTimeLabel(
          normalizeDivision(item.division),
          itemDate,
          Number(item.target_time_slot),
          mode
        )
        + '\n대기를 취소할까요?'
    };
  }


  async function preparePickupCommand(options) {
    const opts = options || {};
    const requestedWeekday = Number(opts.weekday || 0);
    const requestedClassTime = Number(opts.classTime || 0);
    const sourceEnrollmentId = clean(opts.sourceEnrollmentId || opts.source_enrollment_id);
    const pickupLabel = clean(opts.pickupLabel);
    const pickupTime = clean(opts.pickupTime);
    const isDropoff = opts.isDropoff === true;
    const pickupGuide = isDropoff
      ? '하원 픽업 등록은 학생 이름과 하원 장소를 알려 주세요.\n예: 김민서 정문 하원 픽업 등록해줘'
      : '등원 픽업 등록은 학생 이름, 픽업 장소, 픽업 시간을 알려 주세요.\n예: 김민서 리슈빌 3시 30분 픽업 등록해줘';

    if (
      !clean(opts.studentName)
      || !pickupLabel
      || (!isDropoff && !/^\d{2}:\d{2}$/.test(pickupTime))
    ) {
      return { ok:false, message:pickupGuide };
    }

    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;
    const student = resolved.student;
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    if (!studentId) return { ok:false, message:'학생 정보를 확인하지 못했어요.' };
    if (division !== 'kinder') return { ok:false, message:'픽업 등록은 유치부 학생만 지원해요.' };

    const referenceDate = localDateKey(opts.effectiveDate || new Date());
    if (!referenceDate) return { ok:false, message:'픽업 적용 기준 날짜를 확인하지 못했어요.' };

    let weekday = requestedWeekday;
    let classTime = 0;
    let effectiveDate = '';
    let weekData = null;
    let targetLabel = '';

    if (
      !sourceEnrollmentId
      && requestedWeekday >= 1 && requestedWeekday <= 6
      && requestedClassTime > 0
    ) {
      effectiveDate = nextOccurrenceKey(referenceDate, requestedWeekday);
      if (!effectiveDate) return { ok:false, message:'픽업 적용 요일을 확인하지 못했어요.' };
      weekData = await loadFreshWeek(effectiveDate);
      const requestedTarget = pickupStoredClassTarget(weekData, effectiveDate, opts);
      if (!requestedTarget.ok) return requestedTarget;
      classTime = requestedTarget.classTime;
      targetLabel = requestedTarget.label;
    } else {
      const currentWeek = await loadFreshWeek(referenceDate);
      let rows = activeStudentEnrollments(currentWeek, studentId, referenceDate)
        .filter(row => Number(row && row.weekday) >= 1 && Number(row && row.weekday) <= 6 && Number(row && row.time_slot) > 0);

      if (sourceEnrollmentId) {
        rows = rows.filter(row => clean(row && row.id) === sourceEnrollmentId);
      }
      if (requestedWeekday >= 1 && requestedWeekday <= 6) {
        rows = rows.filter(row => Number(row && row.weekday) === requestedWeekday);
      }
      if (requestedClassTime > 0) {
        rows = rows.filter(row => {
          const rowDate = nextOccurrenceKey(referenceDate, Number(row && row.weekday));
          const requestedTarget = pickupStoredClassTarget(currentWeek, rowDate, {
            classTime:requestedClassTime,
            classMinute:Object.prototype.hasOwnProperty.call(opts,'classMinute') ? opts.classMinute : null
          });
          return requestedTarget.ok && Number(row && row.time_slot) === Number(requestedTarget.classTime);
        });
      }

      const seen = new Set();
      rows = rows.filter(row => {
        const key = [Number(row && row.weekday), Number(row && row.time_slot)].join(':');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a,b) =>
        Number(a && a.weekday)-Number(b && b.weekday)
        || Number(a && a.time_slot)-Number(b && b.time_slot)
      );

      if (!rows.length) {
        return {
          ok:false,
          message:sourceEnrollmentId
            ? clean(student.name) + ' 학생의 선택한 정규 수업을 현재 시간표에서 찾지 못했어요.'
            : clean(student.name) + ' 학생의 현재 정규 수업을 찾지 못했어요.'
        };
      }

      if (rows.length > 1) {
        const choices = rows.map(row => {
          const rowDate = nextOccurrenceKey(referenceDate, Number(row && row.weekday)) || referenceDate;
          return {
            id:clean(row && row.id),
            label:weekdayLabel(row && row.weekday) + ' ' + pickupClassTimeLabel(currentWeek,rowDate,row && row.time_slot)
          };
        }).filter(choice => choice.id);

        if (choices.length > 1) {
          return {
            ok:false,
            code:'target_choice_required',
            field:'target_choice',
            targetType:'pickup_class',
            choiceKey:'sourceEnrollmentId',
            choices,
            message:clean(student.name) + ' 학생의 정규 수업이 여러 개 있어요. 픽업을 연결할 수업을 선택해 주세요.'
          };
        }
      }

      const selected = rows[0];
      weekday = Number(selected && selected.weekday || 0);
      classTime = Number(selected && selected.time_slot || 0);
      effectiveDate = nextOccurrenceKey(referenceDate, weekday);
      if (!effectiveDate || !classTime) {
        return { ok:false, message:'픽업을 연결할 정규 수업 정보를 확인하지 못했어요.' };
      }

      weekData = await loadFreshWeek(effectiveDate);
      const selectedStillActive = activeStudentEnrollments(weekData, studentId, effectiveDate)
        .some(row =>
          clean(row && row.id) === clean(selected && selected.id)
          || (
            Number(row && row.weekday) === weekday
            && Number(row && row.time_slot) === classTime
          )
        );
      if (!selectedStillActive) {
        return { ok:false, message:clean(student.name) + ' 학생의 다음 수업일 정규 수업을 다시 확인해 주세요.' };
      }
      targetLabel = pickupClassTimeLabel(weekData, effectiveDate, classTime);
    }

    const existing = activePickupRows(weekData, studentId, effectiveDate).find(row =>
      Number(row && row.weekday) === weekday && Number(row && row.class_time) === classTime
    );

    if (existing) {
      if (isDropoff) {
        return {
          ok:true,
          command:{
            intent:'update_pickup_dropoff', studentId, studentName:clean(student.name),
            pickupId:clean(existing.id), weekday, classTime, dropoffLabel:pickupLabel
          },
          message:clean(student.name) + ' 학생은 이미 이 수업의 픽업 카드가 있어요.\n하원 장소 ' + pickupLabel + '을 추가할까요?'
        };
      }
      return {
        ok:true,
        command:{
          intent:'update_pickup_arrival', studentId, studentName:clean(student.name),
          pickupId:clean(existing.id), weekday, classTime, pickupLabel, pickupTime
        },
        message:clean(student.name) + ' 학생은 이미 이 수업의 픽업 카드가 있어요.\n등원 픽업 ' + pickupLabel + ' · ' + pickupTimeDisplay(pickupTime) + '을 저장할까요?'
      };
    }

    return {
      ok:true,
      command:{
        intent:'add_pickup', studentId, studentName:clean(student.name), division:'kinder',
        weekday, classTime,
        timetableMode:timetableMode(weekData),
        pickupLabel:isDropoff ? '' : pickupLabel,
        pickupTime:isDropoff ? '' : pickupTime,
        dropoffLabel:isDropoff ? pickupLabel : '',
        effectiveDate, isDropoff
      },
      message:clean(student.name) + ' · ' + weekdayLabel(weekday) + ' ' + targetLabel + ' 수업'
        + '\n' + pickupLabel
        + (isDropoff ? ' · 하원 픽업' : ' · ' + pickupTimeDisplay(pickupTime) + ' · 등원 픽업')
        + '\n등록할까요?\n\'확인\' 또는 \'취소\'라고 입력해 주세요.'
    };
  }


  async function prepareMakeupCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    const sessionDate = localDateKey(opts.date);
    const timeSlot = Number(opts.timeSlot || 0);

    if (!studentId || !division) return { ok:false, message:'학생의 수업 구분을 확인하지 못했어요.' };
    if (!sessionDate || !timeSlot) return { ok:false, message:'보강 날짜와 시간을 확인해 주세요.' };

    const weekData = await loadFreshWeek(sessionDate);
    if (duplicateMakeup(weekData, studentId, sessionDate, timeSlot)) {
      return { ok:false, message:clean(student.name) + ' 학생은 이미 ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시 보강이 등록되어 있어요.' };
    }

    const availability = await findAvailableSlots({
      date: sessionDate,
      dateLabel: clean(opts.dateLabel),
      division,
      purpose:'makeup'
    });
    if (availability.closedDay) {
      return { ok:false, message:describeAvailableSlots(availability) };
    }

    const target = chooseOpenSlot(availability, timeSlot, opts.classGroup, '');
    if (!target.ok) {
      if (target.code === 'class_group_required' && Array.isArray(target.choices) && target.choices.length > 1) {
        return {
          ok:false,
          code:'class_group_required',
          choices:target.choices.slice(),
          commandDraft:{
            intent:'choose_makeup_group',
            targetIntent:'add_makeup',
            studentId,
            studentName:clean(student.name),
            division,
            sessionDate,
            timeSlot,
            classGroup:'',
            allowedClassGroups:target.choices.slice()
          },
          message:
            clean(student.name) + ' · ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시\n'
            + target.message
        };
      }
      return target;
    }

    const slot = target.slot;
    const groupText = slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    return {
      ok:true,
      command:{
        intent:'add_makeup',
        studentId,
        studentName:clean(student.name),
        division,
        sessionDate,
        timeSlot,
        classGroup:classGroup(slot.classGroup)
      },
      message:
        clean(student.name) + ' · ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시' + groupText
        + '\n보강으로 등록할까요?\n\'확인\' 또는 \'취소\'라고 입력해 주세요.'
    };
  }


  async function prepareMakeupUpdateCommand(options) {
    const opts=options || {};
    const resolved=resolveCommandStudent(opts.studentName,opts.selectedStudent);
    if(!resolved.ok) return resolved;

    const student=resolved.student;
    const studentId=clean(student && student.id);
    const studentName=clean(student && student.name);
    const division=normalizeStudentDivision(student);
    const effectiveDate=localDateKey(opts.effectiveDate || new Date());
    const horizonEnd=addDaysKey(effectiveDate,56);
    const oneTimeSessionId=clean(opts.oneTimeSessionId);
    const sourceDate=opts.sourceDate ? localDateKey(opts.sourceDate) : '';
    const sourceHour=Number(opts.sourceTimeSlot || 0);
    const sourceMinute=Number(opts.sourceMinute || 0);
    const sourceGroup=requestedGroup(opts.sourceClassGroup);
    let targetDate=opts.targetDate ? localDateKey(opts.targetDate) : '';
    const targetHourOrSlot=Number(opts.targetTimeSlot || 0);
    const targetMinute=Number(opts.targetMinute || 0);
    const targetTimeStored=opts.targetTimeStored===true;
    const targetGroup=requestedGroup(opts.targetClassGroup);

    if(!studentId || !division) return {ok:false,message:'학생의 수업 구분을 확인하지 못했어요.'};
    if(!effectiveDate || !horizonEnd) return {ok:false,message:'보강 변경 기준 날짜를 확인하지 못했어요.'};

    let sourceData;
    if(sourceDate){
      sourceData=await loadFreshWeek(sourceDate);
    }else{
      sourceData=await loadAvailabilityHorizon(effectiveDate,horizonEnd);
    }
    const sourceMode=timetableMode(sourceData);
    let sourceRows=arrays(sourceData,'one_time_sessions').filter(row=>
      clean(row && row.student_id)===studentId
      && clean(row && row.session_type).toLowerCase()==='makeup'
      && clean(row && row.status).toLowerCase()!=='cancelled'
      && clean(row && row.session_date).slice(0,10)>=effectiveDate
    );
    if(sourceDate) sourceRows=sourceRows.filter(row=>clean(row && row.session_date).slice(0,10)===sourceDate);
    if(oneTimeSessionId) sourceRows=sourceRows.filter(row=>clean(row && row.id)===oneTimeSessionId);
    if(sourceHour){
      sourceRows=sourceRows.filter(row=>{
        const rowDate=clean(row && row.session_date).slice(0,10);
        const stored=timetableMemoTimeSlot(sourceMode,division,rowDate,sourceHour,sourceMinute);
        return stored>0 && Number(row && row.time_slot)===stored;
      });
    }
    if(sourceGroup) sourceRows=sourceRows.filter(row=>classGroup(row && row.class_group)===sourceGroup);
    sourceRows.sort((a,b)=>
      clean(a && a.session_date).localeCompare(clean(b && b.session_date))
      || structuredStoredTimeMinutes(
        sourceMode,division,clean(a && a.session_date).slice(0,10),Number(a && a.time_slot)
      )-structuredStoredTimeMinutes(
        sourceMode,division,clean(b && b.session_date).slice(0,10),Number(b && b.time_slot)
      )
      || classGroup(a && a.class_group).localeCompare(classGroup(b && b.class_group))
    );

    if(!sourceRows.length){
      return {ok:false,message:studentName+' 학생의 변경 가능한 보강 일정을 찾지 못했어요.'};
    }
    if(sourceRows.length>1){
      return {
        ok:false,
        code:'target_choice_required',
        field:'target_choice',
        targetType:'makeup_source',
        choiceKey:'oneTimeSessionId',
        choices:sourceRows.slice(0,12).map(row=>{
          const rowDate=clean(row && row.session_date).slice(0,10);
          return {
            id:clean(row && row.id),
            label:fallbackDateLabel(rowDate)+' '
              +timetableMemoTimeLabel(division,rowDate,Number(row && row.time_slot),sourceMode)
              +' '+classGroup(row && row.class_group)+'반'
          };
        }).filter(choice=>choice.id),
        message:studentName+' 학생의 변경할 보강이 여러 개 있어요. 변경할 보강을 선택해 주세요.'
      };
    }

    const source=sourceRows[0];
    const sourceId=clean(source && source.id);
    const sourceSessionDate=clean(source && source.session_date).slice(0,10);
    const sourceTimeSlot=Number(source && source.time_slot || 0);
    const sourceClassGroup=classGroup(source && source.class_group);
    const sourceTimeLabel=timetableMemoTimeLabel(division,sourceSessionDate,sourceTimeSlot,sourceMode);
    if(!sourceId || !sourceSessionDate || !sourceTimeSlot){
      return {ok:false,message:'기존 보강 정보를 확인하지 못했어요.'};
    }

    const hasExplicitTarget=
      !!clean(opts.targetDate)
      || targetHourOrSlot>0
      || !!targetGroup;
    if(!targetDate && hasExplicitTarget) targetDate=sourceSessionDate;
    if(!targetDate){
      return {
        ok:false,
        code:'target_date_required',
        field:'target_date',
        source:{
          oneTimeSessionId:sourceId,
          sessionDate:sourceSessionDate,
          timeSlot:sourceTimeSlot,
          classGroup:sourceClassGroup
        },
        message:studentName+' · '+fallbackDateLabel(sourceSessionDate)+' '+sourceTimeLabel+' '+sourceClassGroup+'반\n변경할 날짜를 선택해 주세요.'
      };
    }
    if(targetDate<effectiveDate){
      return {ok:false,message:'지난 날짜로는 보강을 변경할 수 없어요.'};
    }

    if(!targetHourOrSlot){
      return {
        ok:false,
        code:'target_time_required',
        field:'target_time',
        source:{
          oneTimeSessionId:sourceId,
          sessionDate:sourceSessionDate,
          timeSlot:sourceTimeSlot,
          classGroup:sourceClassGroup
        },
        targetDate,
        message:studentName+' · '+fallbackDateLabel(targetDate)+'\n변경할 시간을 선택해 주세요.'
      };
    }

    const availability=await findAvailableSlots({
      date:targetDate,
      dateLabel:fallbackDateLabel(targetDate),
      division,
      purpose:'makeup',
      viewMode:'schedule'
    });
    if(availability.closedDay) return {ok:false,message:describeAvailableSlots(availability)};

    const targetMode=clean(availability.timetableMode) || 'hourly';
    const targetTimeSlot=targetTimeStored
      ? targetHourOrSlot
      : timetableMemoTimeSlot(targetMode,division,targetDate,targetHourOrSlot,targetMinute);
    if(targetTimeSlot<=0){
      return {ok:false,message:'변경할 보강 시간을 확인하지 못했어요.'};
    }

    const target=chooseOpenSlot(
      availability,
      targetTimeSlot,
      targetGroup,
      sourceClassGroup
    );
    if(!target.ok){
      if(target.code==='class_group_required' && Array.isArray(target.choices) && target.choices.length>1){
        return {
          ok:false,
          code:'target_choice_required',
          field:'target_choice',
          targetType:'makeup_group',
          choiceKey:'targetClassGroup',
          choices:target.choices.map(group=>({id:group,label:group+'반'})),
          message:studentName+' · '+fallbackDateLabel(targetDate)+' '
            +timetableMemoTimeLabel(division,targetDate,targetTimeSlot,targetMode)
            +'\n변경할 반을 선택해 주세요.'
        };
      }
      return target;
    }

    const slot=target.slot;
    const actualTargetGroup=classGroup(slot && slot.classGroup);
    if(
      sourceSessionDate===targetDate
      && sourceTimeSlot===targetTimeSlot
      && sourceClassGroup===actualTargetGroup
    ){
      return {ok:false,message:'현재 보강 일정과 변경할 일정이 같아요.'};
    }

    const targetWeek=sourceSessionDate===targetDate
      ? sourceData
      : await loadFreshWeek(targetDate);
    const duplicate=arrays(targetWeek,'one_time_sessions').some(row=>
      clean(row && row.id)!==sourceId
      && clean(row && row.student_id)===studentId
      && clean(row && row.session_date).slice(0,10)===targetDate
      && Number(row && row.time_slot)===targetTimeSlot
      && clean(row && row.status).toLowerCase()!=='cancelled'
    );
    if(duplicate){
      return {ok:false,message:studentName+' 학생은 변경할 날짜와 시간에 이미 다른 수업이 등록되어 있어요.'};
    }

    const targetTimeLabel=timetableMemoTimeLabel(division,targetDate,targetTimeSlot,targetMode);
    return {
      ok:true,
      command:{
        intent:'update_makeup',
        studentId,
        studentName,
        division,
        oneTimeSessionId:sourceId,
        sourceSessionDate,
        sourceTimeSlot,
        sourceClassGroup,
        targetSessionDate:targetDate,
        targetTimeSlot,
        targetClassGroup:actualTargetGroup,
        timetableMode:targetMode
      },
      message:[
        studentName+' 보강 변경',
        '현재: '+fallbackDateLabel(sourceSessionDate)+' '+sourceTimeLabel+' '+sourceClassGroup+'반',
        '변경: '+fallbackDateLabel(targetDate)+' '+targetTimeLabel+' '+actualTargetGroup+'반',
        '이렇게 변경할까요?'
      ].join('\n')
    };
  }


  async function prepareTrialUpdateCommand(options) {
    const opts=options || {};
    const guestName=clean(opts.guestName || opts.studentName);
    const requestedDivision=normalizeDivision(opts.division);
    const effectiveDate=localDateKey(opts.effectiveDate || new Date());
    const horizonEnd=addDaysKey(effectiveDate,370);
    const oneTimeSessionId=clean(opts.oneTimeSessionId);
    const sourceDate=opts.sourceDate ? localDateKey(opts.sourceDate) : '';
    const sourceHour=Number(opts.sourceTimeSlot || 0);
    const sourceMinute=Number(opts.sourceMinute || 0);
    const sourceGroup=requestedGroup(opts.sourceClassGroup);
    let targetDate=opts.targetDate ? localDateKey(opts.targetDate) : '';
    const targetHourOrSlot=Number(opts.targetTimeSlot || 0);
    const targetMinute=Number(opts.targetMinute || 0);
    const targetTimeStored=opts.targetTimeStored===true;
    const targetGroup=requestedGroup(opts.targetClassGroup);

    if(!guestName) return {ok:false,message:'변경할 체험 학생 이름을 확인하지 못했어요.'};
    if(!effectiveDate || !horizonEnd) return {ok:false,message:'체험 변경 기준 날짜를 확인하지 못했어요.'};

    const sameGuest=(value)=>clean(value).toLocaleLowerCase('ko-KR')===guestName.toLocaleLowerCase('ko-KR');
    let sourceData=sourceDate
      ? await loadFreshWeek(sourceDate)
      : await loadAvailabilityHorizon(effectiveDate,horizonEnd);
    const sourceMode=timetableMode(sourceData);

    let sourceRows=arrays(sourceData,'one_time_sessions').filter(row=>
      row && row.is_guest===true
      && clean(row.session_type).toLowerCase()==='trial'
      && clean(row.status).toLowerCase()!=='cancelled'
      && sameGuest(row.student_name)
      && clean(row.session_date).slice(0,10)>=effectiveDate
    );
    if(sourceDate) sourceRows=sourceRows.filter(row=>clean(row.session_date).slice(0,10)===sourceDate);
    if(oneTimeSessionId) sourceRows=sourceRows.filter(row=>clean(row.id)===oneTimeSessionId);
    if(requestedDivision) sourceRows=sourceRows.filter(row=>normalizeDivision(row.division)===requestedDivision);
    if(sourceHour){
      sourceRows=sourceRows.filter(row=>{
        const rowDate=clean(row.session_date).slice(0,10);
        const rowDivision=normalizeDivision(row.division);
        const stored=timetableMemoTimeSlot(sourceMode,rowDivision,rowDate,sourceHour,sourceMinute);
        return stored>0 && Number(row.time_slot)===stored;
      });
    }
    if(sourceGroup) sourceRows=sourceRows.filter(row=>classGroup(row.class_group)===sourceGroup);
    sourceRows.sort((a,b)=>
      clean(a.session_date).localeCompare(clean(b.session_date))
      || structuredStoredTimeMinutes(
        sourceMode,normalizeDivision(a.division),clean(a.session_date).slice(0,10),Number(a.time_slot)
      )-structuredStoredTimeMinutes(
        sourceMode,normalizeDivision(b.division),clean(b.session_date).slice(0,10),Number(b.time_slot)
      )
      || classGroup(a.class_group).localeCompare(classGroup(b.class_group))
    );

    if(!sourceRows.length){
      return {ok:false,message:guestName+' 학생의 변경 가능한 체험 일정을 찾지 못했어요.'};
    }
    if(sourceRows.length>1){
      return {
        ok:false,
        code:'target_choice_required',
        field:'target_choice',
        targetType:'trial_source',
        choiceKey:'oneTimeSessionId',
        choices:sourceRows.slice(0,12).map(row=>{
          const rowDate=clean(row.session_date).slice(0,10);
          const rowDivision=normalizeDivision(row.division);
          return {
            id:clean(row.id),
            label:divisionLabel(rowDivision)+' · '+fallbackDateLabel(rowDate)+' '
              +timetableMemoTimeLabel(rowDivision,rowDate,Number(row.time_slot),sourceMode)
              +' '+classGroup(row.class_group)+'반'
          };
        }).filter(choice=>choice.id),
        message:guestName+' 학생의 변경할 체험이 여러 개 있어요. 변경할 체험을 선택해 주세요.'
      };
    }

    const source=sourceRows[0];
    const sourceId=clean(source.id);
    const division=normalizeDivision(source.division);
    const sourceSessionDate=clean(source.session_date).slice(0,10);
    const sourceTimeSlot=Number(source.time_slot || 0);
    const sourceClassGroup=classGroup(source.class_group);
    const sourceTimeLabel=timetableMemoTimeLabel(division,sourceSessionDate,sourceTimeSlot,sourceMode);
    if(!sourceId || !division || !sourceSessionDate || !sourceTimeSlot){
      return {ok:false,message:'기존 체험 정보를 확인하지 못했어요.'};
    }
    if(requestedDivision && requestedDivision!==division){
      return {ok:false,message:'요청한 유치부·초등부 구분과 기존 체험 정보가 달라요.'};
    }

    const hasExplicitTarget=!!clean(opts.targetDate) || targetHourOrSlot>0 || !!targetGroup;
    if(!targetDate && hasExplicitTarget) targetDate=sourceSessionDate;
    if(!targetDate){
      return {
        ok:false,
        code:'target_date_required',
        field:'target_date',
        source:{
          oneTimeSessionId:sourceId,
          guestName,
          division,
          sessionDate:sourceSessionDate,
          timeSlot:sourceTimeSlot,
          classGroup:sourceClassGroup
        },
        message:guestName+' · '+fallbackDateLabel(sourceSessionDate)+' '+sourceTimeLabel+' '+sourceClassGroup+'반\n변경할 날짜를 선택해 주세요.'
      };
    }
    if(targetDate<effectiveDate){
      return {ok:false,message:'지난 날짜로는 체험수업을 변경할 수 없어요.'};
    }

    if(!targetHourOrSlot){
      return {
        ok:false,
        code:'target_time_required',
        field:'target_time',
        source:{
          oneTimeSessionId:sourceId,
          guestName,
          division,
          sessionDate:sourceSessionDate,
          timeSlot:sourceTimeSlot,
          classGroup:sourceClassGroup
        },
        targetDate,
        message:guestName+' · '+fallbackDateLabel(targetDate)+'\n변경할 시간을 선택해 주세요.'
      };
    }

    const availability=await findAvailableSlots({
      date:targetDate,
      dateLabel:fallbackDateLabel(targetDate),
      division,
      purpose:'trial',
      viewMode:'schedule'
    });
    if(availability.closedDay) return {ok:false,message:describeAvailableSlots(availability)};

    const targetMode=clean(availability.timetableMode) || 'hourly';
    const targetTimeSlot=targetTimeStored
      ? targetHourOrSlot
      : timetableMemoTimeSlot(targetMode,division,targetDate,targetHourOrSlot,targetMinute);
    if(targetTimeSlot<=0){
      return {ok:false,message:'변경할 체험 시간을 확인하지 못했어요.'};
    }

    const target=chooseOpenSlot(
      availability,
      targetTimeSlot,
      targetGroup,
      sourceClassGroup
    );
    if(!target.ok){
      if(target.code==='class_group_required' && Array.isArray(target.choices) && target.choices.length>1){
        return {
          ok:false,
          code:'target_choice_required',
          field:'target_choice',
          targetType:'trial_group',
          choiceKey:'targetClassGroup',
          choices:target.choices.map(group=>({id:group,label:group+'반'})),
          message:guestName+' · '+fallbackDateLabel(targetDate)+' '
            +timetableMemoTimeLabel(division,targetDate,targetTimeSlot,targetMode)
            +'\n변경할 반을 선택해 주세요.'
        };
      }
      return target;
    }

    const slot=target.slot;
    const actualTargetGroup=classGroup(slot && slot.classGroup);
    if(
      sourceSessionDate===targetDate
      && sourceTimeSlot===targetTimeSlot
      && sourceClassGroup===actualTargetGroup
    ){
      return {ok:false,message:'현재 체험 일정과 변경할 일정이 같아요.'};
    }

    const targetWeek=sourceSessionDate===targetDate
      ? sourceData
      : await loadFreshWeek(targetDate);
    const duplicate=arrays(targetWeek,'one_time_sessions').some(row=>
      clean(row && row.id)!==sourceId
      && row && row.is_guest===true
      && clean(row.session_type).toLowerCase()==='trial'
      && clean(row.status).toLowerCase()!=='cancelled'
      && clean(row.student_name).toLocaleLowerCase('ko-KR')===guestName.toLocaleLowerCase('ko-KR')
      && clean(row.session_date).slice(0,10)===targetDate
      && Number(row.time_slot)===targetTimeSlot
      && classGroup(row.class_group)===actualTargetGroup
    );
    if(duplicate){
      return {ok:false,message:'같은 이름의 체험수업이 변경할 날짜와 시간에 이미 등록되어 있어요.'};
    }

    const targetTimeLabel=timetableMemoTimeLabel(division,targetDate,targetTimeSlot,targetMode);
    return {
      ok:true,
      command:{
        intent:'update_trial',
        guestName,
        studentName:guestName,
        division,
        oneTimeSessionId:sourceId,
        sourceSessionDate,
        sourceTimeSlot,
        sourceClassGroup,
        targetSessionDate:targetDate,
        targetTimeSlot,
        targetClassGroup:actualTargetGroup,
        timetableMode:targetMode,
        isGuest:true
      },
      message:[
        guestName+' 체험수업 변경',
        '현재: '+fallbackDateLabel(sourceSessionDate)+' '+sourceTimeLabel+' '+sourceClassGroup+'반',
        '변경: '+fallbackDateLabel(targetDate)+' '+targetTimeLabel+' '+actualTargetGroup+'반',
        '이렇게 변경할까요?'
      ].join('\n')
    };
  }


  async function prepareClassOnceCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    const requestedDivision = normalizeDivision(opts.division);
    const sessionDate = localDateKey(opts.date);
    const timeSlot = Number(opts.timeSlot || 0);

    if (!studentId || !division) return { ok:false, message:'학생의 수업 구분을 확인하지 못했어요.' };
    if (requestedDivision && requestedDivision !== division) {
      return { ok:false, message:clean(student.name) + ' 학생의 소속과 요청한 수업 구분이 달라요.' };
    }
    if (!sessionDate || !timeSlot) return { ok:false, message:'등록할 수업 날짜와 시간을 확인해 주세요.' };

    const weekData = await loadFreshWeek(sessionDate);
    if (duplicateMakeup(weekData, studentId, sessionDate, timeSlot)) {
      return {
        ok:false,
        message:clean(student.name) + ' 학생은 이미 ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시에 1회 수업이 등록되어 있어요.'
      };
    }

    const availability = await findAvailableSlots({
      date:sessionDate,
      dateLabel:clean(opts.dateLabel),
      division,
      purpose:'makeup'
    });
    if (availability.closedDay) return { ok:false, message:describeAvailableSlots(availability) };

    const target = chooseOpenSlot(availability, timeSlot, opts.classGroup, '');
    if (!target.ok) return target;

    const slot = target.slot;
    const groupText = slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    return {
      ok:true,
      command:{
        intent:'add_class_once',
        studentId,
        studentName:clean(student.name),
        division,
        sessionDate,
        timeSlot,
        classGroup:classGroup(slot.classGroup)
      },
      message:
        clean(student.name) + ' · ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시' + groupText
        + '\n이 수업에 등록할까요?'
    };
  }

  async function prepareMoveCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    const effectiveDate = localDateKey(opts.effectiveDate || new Date());
    const sourceWeekday = Number(opts.sourceWeekday || 0);
    const sourceTimeSlot = Number(opts.sourceTimeSlot || 0);
    const sourceEnrollmentId = clean(opts.sourceEnrollmentId);
    const targetWeekday = Number(opts.targetWeekday || 0);
    const targetTimeSlot = Number(opts.targetTimeSlot || 0);
    const explicitTargetDate = clean(opts.targetDate) ? localDateKey(opts.targetDate) : '';

    if (!studentId || !division) return { ok:false, message:'학생의 수업 구분을 확인하지 못했어요.' };
    if (!effectiveDate || !targetWeekday || !targetTimeSlot) {
      return { ok:false, message:'이동할 요일과 시간을 확인해 주세요.' };
    }

    const currentWeek = await loadFreshWeek(effectiveDate);
    let sources = activeStudentEnrollments(currentWeek, studentId, effectiveDate);
    if (sourceWeekday) sources = sources.filter(row => Number(row && row.weekday) === sourceWeekday);
    if (sourceTimeSlot) sources = sources.filter(row => Number(row && row.time_slot) === sourceTimeSlot);
    if (sourceEnrollmentId) sources = sources.filter(row => clean(row && row.id) === sourceEnrollmentId);

    if (!sources.length) {
      const sourceText = sourceWeekday
        ? weekdayLabel(sourceWeekday) + (sourceTimeSlot ? ' ' + sourceTimeSlot + '시' : '')
        : '현재';
      return { ok:false, message:clean(student.name) + ' 학생의 ' + sourceText + ' 정규수업을 찾지 못했어요.' };
    }
    if (sources.length > 1) {
      const mode = timetableMode(currentWeek);
      const choices = sources.slice(0, 8).map(row => {
        const rowWeekday=Number(row && row.weekday || 0);
        const sourceDate=nextOccurrenceKey(effectiveDate,rowWeekday);
        return {
          id:clean(row && row.id),
          label:[
            weekdayLabel(rowWeekday),
            timetableMemoTimeLabel(division, sourceDate, Number(row && row.time_slot), mode),
            classGroup(row && row.class_group) + '반'
          ].join(' · ')
        };
      }).filter(item => item.id && item.label);
      if (choices.length > 1) {
        return {
          ok:false,
          code:'target_choice_required',
          field:'target_choice',
          targetType:'regular_enrollment',
          choiceKey:'sourceEnrollmentId',
          choices,
          message:clean(student.name) + ' 학생의 이동할 기존 수업을 선택해 주세요.'
        };
      }
      return {
        ok:false,
        message:clean(student.name) + ' 학생의 이동할 기존 수업을 한 개로 확인하지 못했어요.'
      };
    }

    const source = sources[0];
    const resolvedSourceWeekday=Number(source && source.weekday || 0);
    const resolvedSourceTimeSlot=Number(source && source.time_slot || 0);
    if (resolvedSourceWeekday === targetWeekday && resolvedSourceTimeSlot === targetTimeSlot) {
      return { ok:false, message:'현재 수업과 같은 요일·시간이에요.' };
    }

    const existingTarget = activeStudentEnrollments(currentWeek, studentId, effectiveDate).find(row =>
      clean(row && row.id) !== clean(source.id)
      && Number(row && row.weekday) === targetWeekday
      && Number(row && row.time_slot) === targetTimeSlot
    );
    if (existingTarget) {
      return { ok:false, message:clean(student.name) + ' 학생은 이미 ' + weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시에 정규수업이 있어요.' };
    }

    const targetDate = explicitTargetDate || nextOccurrenceKey(effectiveDate, targetWeekday);
    const availability = await findAvailableSlots({
      date: targetDate,
      dateLabel:weekdayLabel(targetWeekday),
      division,
      purpose:'schedule_move'
    });
    if (availability.closedDay) {
      return { ok:false, message:describeAvailableSlots(availability) };
    }

    const target = chooseOpenSlot(
      availability,
      targetTimeSlot,
      opts.classGroup,
      classGroup(source && source.class_group)
    );
    if (!target.ok) {
      if (target.code === 'class_group_required' && Array.isArray(target.choices) && target.choices.length > 1) {
        const sourceText = weekdayLabel(resolvedSourceWeekday) + ' ' + resolvedSourceTimeSlot + '시';
        return {
          ok:false,
          code:'class_group_required',
          choices:target.choices.slice(),
          commandDraft:{
            intent:'choose_move_group',
            targetIntent:'move_class',
            studentId,
            studentName:clean(student.name),
            division,
            sourceEnrollmentId:clean(source.id),
            sourceWeekday:resolvedSourceWeekday,
            sourceTimeSlot:resolvedSourceTimeSlot,
            targetWeekday,
            targetTimeSlot,
            targetClassGroup:'',
            targetCheckDate:targetDate,
            effectiveDate,
            allowedClassGroups:target.choices.slice()
          },
          message:
            clean(student.name) + ' · ' + sourceText + ' → '
            + weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시\n'
            + '이동할 반을 선택해 주세요.'
        };
      }
      return target;
    }

    const slot = target.slot;
    const sourceText = weekdayLabel(resolvedSourceWeekday) + ' ' + resolvedSourceTimeSlot + '시';
    const groupText = slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    const targetText = weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시' + groupText;

    return {
      ok:true,
      command:{
        intent:'move_class',
        studentId,
        studentName:clean(student.name),
        division,
        sourceEnrollmentId:clean(source.id),
        sourceWeekday:resolvedSourceWeekday,
        sourceTimeSlot:resolvedSourceTimeSlot,
        targetWeekday,
        targetTimeSlot,
        targetClassGroup:classGroup(slot.classGroup),
        targetCheckDate:targetDate,
        effectiveDate
      },
      message:
        clean(student.name) + ' · ' + sourceText + ' → ' + targetText
        + '\n정규수업 시간을 변경할까요?\n\'확인\' 또는 \'취소\'라고 입력해 주세요.'
    };
  }

  async function prepareWaitlistCommand(options) {
    const opts = options || {};
    const sessionDate = localDateKey(opts.date);
    const targetWeekday = isoWeekday(sessionDate);
    const targetTimeSlot = Number(opts.timeSlot || 0);
    const requestedDivision = normalizeDivision(opts.division);
    const requestedName = clean(opts.studentName);
    const selected = opts.selectedStudent && clean(opts.selectedStudent.id) ? opts.selectedStudent : null;

    if (!sessionDate || !targetWeekday || targetWeekday > 6 || !targetTimeSlot) {
      return { ok:false, message:'대기할 날짜와 시간을 확인해 주세요.' };
    }

    let student = null;
    let guestName = '';
    if (requestedName) {
      if (selected && clean(selected.name) === requestedName) {
        student = selected;
      } else {
        const candidates = findStudentsByExactName(requestedName);
        if (candidates.length > 1) {
          return { ok:false, message:requestedName + ' 학생이 여러 명 있어요. 학생 목록에서 먼저 학생을 선택한 뒤 다시 명령해 주세요.' };
        }
        if (candidates.length === 1) student = candidates[0];
        else guestName = requestedName;
      }
    } else if (selected) {
      student = selected;
    } else {
      return { ok:false, message:'대기할 학생 이름을 입력해 주세요.' };
    }

    const division = student ? normalizeStudentDivision(student) : requestedDivision;
    if (!division) {
      return { ok:false, message:(guestName || requestedName || '학생') + ' 대기는 유치부인지 초등부인지 함께 적어 주세요.' };
    }
    if (student && requestedDivision && requestedDivision !== division) {
      return { ok:false, message:clean(student.name) + ' 학생의 수업 구분과 입력한 유치부·초등부 정보가 달라요.' };
    }

    const weekData = await loadFreshWeek(sessionDate);
    const groupResult = chooseTargetGroup(weekData, division, sessionDate, targetTimeSlot, opts.classGroup);

    const studentId = clean(student && student.id);
    const studentName = clean(student && student.name) || guestName;

    if (!groupResult.ok) {
      if (groupResult.code === 'class_group_required' && Array.isArray(groupResult.choices) && groupResult.choices.length > 1) {
        return {
          ok:false,
          code:'class_group_required',
          choices:groupResult.choices.slice(),
          commandDraft:{
            intent:'choose_waitlist_group',
            targetIntent:'add_waitlist',
            studentId,
            studentName,
            guestName,
            isGuest:!studentId,
            division,
            effectiveDate:sessionDate,
            sessionDate,
            targetWeekday,
            targetTimeSlot,
            targetClassGroup:'',
            allowedClassGroups:groupResult.choices.slice()
          },
          message:
            studentName + (studentId ? '' : ' (비재원)') + ' · '
            + weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시\n'
            + groupResult.message
        };
      }
      return groupResult;
    }
    if (duplicateWaitlist(weekData, {
      studentId,
      guestName,
      targetWeekday,
      targetTimeSlot,
      classGroup:groupResult.classGroup
    })) {
      return { ok:false, message:studentName + ' 학생은 이미 ' + weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시 대기에 등록되어 있어요.' };
    }

    const groupText = operatingGroupsForTarget(weekData, division, sessionDate, targetTimeSlot).length > 1
      ? ' ' + groupResult.classGroup + '반'
      : '';

    return {
      ok:true,
      command:{
        intent:'add_waitlist',
        studentId,
        studentName,
        guestName,
        isGuest:!studentId,
        division,
        effectiveDate:sessionDate,
        sessionDate,
        targetWeekday,
        targetTimeSlot,
        targetClassGroup:groupResult.classGroup
      },
      message:
        studentName + (studentId ? '' : ' (비재원)') + ' · '
        + weekdayLabel(targetWeekday) + ' ' + targetTimeSlot + '시' + groupText
        + '\n대기로 등록할까요?'
    };
  }

  async function prepareTrialCommand(options) {
    const opts = options || {};
    const guestName = clean(opts.guestName || opts.studentName);
    const sessionDate = localDateKey(opts.date);
    const timeSlot = Number(opts.timeSlot || 0);
    let division = normalizeDivision(opts.division);

    if (!guestName) return { ok:false, message:'체험할 학생 이름을 입력해 주세요.' };
    if (!sessionDate || !timeSlot) return { ok:false, message:'체험 날짜와 시간을 확인해 주세요.' };

    if (!division) {
      const candidates = findStudentsByExactName(guestName);
      if (candidates.length === 1) division = normalizeStudentDivision(candidates[0]);
    }
    if (!division) {
      return { ok:false, message:guestName + ' 체험은 유치부인지 초등부인지 함께 적어 주세요.' };
    }

    const weekData = await loadFreshWeek(sessionDate);
    const availability = await findAvailableSlots({
      date:sessionDate,
      dateLabel:clean(opts.dateLabel),
      division,
      purpose:'trial'
    });
    if (availability.closedDay) return { ok:false, message:describeAvailableSlots(availability) };

    const target = chooseOpenSlot(availability, timeSlot, opts.classGroup, '');
    if (!target.ok) {
      if (target.code === 'class_group_required' && Array.isArray(target.choices) && target.choices.length > 1) {
        return {
          ok:false,
          code:'class_group_required',
          choices:target.choices.slice(),
          commandDraft:{
            intent:'choose_trial_group',
            targetIntent:'add_trial',
            guestName,
            studentName:guestName,
            division,
            sessionDate,
            timeSlot,
            classGroup:'',
            allowedClassGroups:target.choices.slice()
          },
          message:
            guestName + ' · ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시\n'
            + target.message
        };
      }
      return target;
    }
    const slot = target.slot;

    if (duplicateTrial(weekData, guestName, sessionDate, timeSlot, slot.classGroup)) {
      return { ok:false, message:guestName + ' 학생의 ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시 체험은 이미 등록되어 있어요.' };
    }

    const groupText = slot.grouped ? ' ' + classGroup(slot.classGroup) + '반' : '';
    return {
      ok:true,
      command:{
        intent:'add_trial',
        guestName,
        studentName:guestName,
        division,
        sessionDate,
        timeSlot,
        classGroup:classGroup(slot.classGroup)
      },
      message:
        guestName + ' · ' + fallbackDateLabel(sessionDate) + ' ' + timeSlot + '시' + groupText
        + '\n체험수업으로 등록할까요?'
    };
  }

  async function prepareAbsenceCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    const sessionDate = localDateKey(opts.date || opts.effectiveDate || new Date());
    const weekday = isoWeekday(sessionDate);
    const timeSlot = Number(opts.timeSlot || 0);
    const wantedGroup = requestedGroup(opts.classGroup);

    if (!studentId || !division) return { ok:false, message:'학생의 수업 구분을 확인하지 못했어요.' };
    if (!sessionDate || !weekday || weekday > 6) return { ok:false, message:'결석 처리할 수업 날짜를 확인해 주세요.' };

    const weekData = await loadFreshWeek(sessionDate);
    let rows = activeStudentEnrollments(weekData, studentId, sessionDate)
      .filter(row => Number(row && row.weekday) === weekday);

    if (timeSlot) rows = rows.filter(row => Number(row && row.time_slot) === timeSlot);
    if (wantedGroup) rows = rows.filter(row => classGroup(row && row.class_group) === wantedGroup);
    rows.sort((a,b) => Number(a && a.time_slot) - Number(b && b.time_slot));

    if (!rows.length) {
      const detail = fallbackDateLabel(sessionDate) + (timeSlot ? ' ' + timeSlot + '시' : '');
      return { ok:false, message:clean(student.name) + ' 학생의 ' + detail + ' 정규수업을 찾지 못했어요.' };
    }
    if (rows.length > 1) {
      const choices = rows.map(row => Number(row.time_slot) + '시'
        + (wantedGroup ? ' ' + classGroup(row.class_group) + '반' : '')).join(' · ');
      return {
        ok:false,
        message:clean(student.name) + ' 학생은 ' + fallbackDateLabel(sessionDate) + ' 수업이 여러 개 있어요: ' + choices
          + '\n결석 처리할 시간을 함께 적어 주세요.'
      };
    }

    const item = rows[0];
    return {
      ok:true,
      command:{
        intent:'mark_absent',
        studentId,
        studentName:clean(student.name),
        division,
        sessionDate,
        timeSlot:Number(item.time_slot),
        classGroup:classGroup(item.class_group),
        reason:clean(opts.reason)
      },
      message:clean(student.name) + ' · ' + fallbackDateLabel(sessionDate) + ' ' + Number(item.time_slot) + '시'
    };
  }

  async function prepareCancelMakeupCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const baseDate = localDateKey(opts.date || opts.effectiveDate || new Date());
    const explicitDate = !!opts.date;
    const timeSlot = Number(opts.timeSlot || 0);
    const wantedGroup = requestedGroup(opts.classGroup);
    const weekData = await loadFreshWeek(baseDate);

    let rows = arrays(weekData, 'one_time_sessions').filter(row =>
      clean(row && row.student_id) === studentId
      && clean(row && row.status).toLowerCase() !== 'cancelled'
      && clean(row && row.session_type).toLowerCase() !== 'trial'
    );

    if (explicitDate) rows = rows.filter(row => clean(row && row.session_date).slice(0, 10) === baseDate);
    else rows = rows.filter(row => clean(row && row.session_date).slice(0, 10) >= baseDate);
    if (timeSlot) rows = rows.filter(row => Number(row && row.time_slot) === timeSlot);
    if (wantedGroup) rows = rows.filter(row => classGroup(row && row.class_group) === wantedGroup);

    rows.sort((a,b) =>
      clean(a && a.session_date).localeCompare(clean(b && b.session_date))
      || Number(a && a.time_slot) - Number(b && b.time_slot)
    );

    if (!rows.length) {
      const detail = explicitDate ? fallbackDateLabel(baseDate) + (timeSlot ? ' ' + timeSlot + '시' : '') : '이번 주 남은 일정';
      return { ok:false, message:clean(student.name) + ' 학생의 ' + detail + ' 보강을 찾지 못했어요.' };
    }
    if (rows.length > 1) {
      const choices = rows.slice(0, 6).map(row =>
        rowDateLabel(row) + ' ' + Number(row.time_slot) + '시'
        + (requestedGroup(row.class_group) ? ' ' + classGroup(row.class_group) + '반' : '')
      ).join(' · ');
      return {
        ok:false,
        message:clean(student.name) + ' 학생의 취소 가능한 보강이 여러 개 있어요: ' + choices
          + '\n취소할 날짜와 시간을 함께 적어 주세요.'
      };
    }

    const item = rows[0];
    return {
      ok:true,
      command:{
        intent:'cancel_makeup',
        studentId,
        studentName:clean(student.name),
        division:normalizeDivision(item.division) || normalizeStudentDivision(student),
        oneTimeSessionId:clean(item.id),
        sessionDate:clean(item.session_date).slice(0, 10),
        timeSlot:Number(item.time_slot),
        classGroup:classGroup(item.class_group),
        reason:clean(opts.reason)
      },
      message:
        clean(student.name) + ' · ' + rowDateLabel(item) + ' ' + Number(item.time_slot) + '시'
        + '\n이 보강을 취소할까요?'
    };
  }

  async function prepareCancelTrialCommand(options) {
    const opts = options || {};
    const guestName = clean(opts.guestName || opts.studentName);
    if (!guestName) return { ok:false, message:'취소할 체험 학생 이름을 입력해 주세요.' };

    const baseDate = localDateKey(opts.date || opts.effectiveDate || new Date());
    const explicitDate = !!opts.date;
    const timeSlot = Number(opts.timeSlot || 0);
    const wantedGroup = requestedGroup(opts.classGroup);
    const weekData = await loadFreshWeek(baseDate);

    let rows = arrays(weekData, 'one_time_sessions').filter(row =>
      row && row.is_guest === true
      && clean(row.student_name) === guestName
      && clean(row.session_type).toLowerCase() === 'trial'
      && clean(row.status).toLowerCase() !== 'cancelled'
    );

    if (explicitDate) rows = rows.filter(row => clean(row.session_date).slice(0, 10) === baseDate);
    else rows = rows.filter(row => clean(row.session_date).slice(0, 10) >= baseDate);
    if (timeSlot) rows = rows.filter(row => Number(row.time_slot) === timeSlot);
    if (wantedGroup) rows = rows.filter(row => classGroup(row.class_group) === wantedGroup);

    rows.sort((a,b) =>
      clean(a && a.session_date).localeCompare(clean(b && b.session_date))
      || Number(a && a.time_slot) - Number(b && b.time_slot)
    );

    if (!rows.length) {
      const detail = explicitDate ? fallbackDateLabel(baseDate) + (timeSlot ? ' ' + timeSlot + '시' : '') : '이번 주 남은 일정';
      return { ok:false, message:guestName + ' 학생의 ' + detail + ' 체험수업을 찾지 못했어요.' };
    }
    if (rows.length > 1) {
      const choices = rows.slice(0, 6).map(row =>
        rowDateLabel(row) + ' ' + Number(row.time_slot) + '시'
        + (requestedGroup(row.class_group) ? ' ' + classGroup(row.class_group) + '반' : '')
      ).join(' · ');
      return {
        ok:false,
        message:guestName + ' 학생의 취소 가능한 체험수업이 여러 개 있어요: ' + choices
          + '\n취소할 날짜와 시간을 함께 적어 주세요.'
      };
    }

    const item = rows[0];
    return {
      ok:true,
      command:{
        intent:'cancel_trial',
        guestName,
        studentName:guestName,
        division:normalizeDivision(item.division),
        oneTimeSessionId:clean(item.id),
        sessionDate:clean(item.session_date).slice(0, 10),
        timeSlot:Number(item.time_slot),
        classGroup:classGroup(item.class_group),
        reason:clean(opts.reason)
      },
      message:guestName + ' · ' + rowDateLabel(item) + ' ' + Number(item.time_slot) + '시'
    };
  }

  async function prepareCancelMoveCommand(options) {
    const opts = options || {};
    const resolved = resolveCommandStudent(opts.studentName, opts.selectedStudent);
    if (!resolved.ok) return resolved;

    const student = resolved.student;
    const studentId = clean(student && student.id);
    const referenceDate = localDateKey(opts.effectiveDate || new Date());
    const sourceWeekday = Number(opts.sourceWeekday || 0);
    const sourceTimeSlot = Number(opts.sourceTimeSlot || 0);
    const weekData = await loadFreshWeek(referenceDate);

    let rows = arrays(weekData, 'changes').filter(row =>
      clean(row && row.student_id) === studentId
      && clean(row && row.status).toLowerCase() === 'scheduled'
      && clean(row && row.change_type).toLowerCase() === 'move'
    );

    if (sourceWeekday || sourceTimeSlot) {
      rows = rows.filter(row => {
        const source = changeSourceEnrollment(weekData, row);
        if (!source) return false;
        if (sourceWeekday && Number(source.weekday) !== sourceWeekday) return false;
        if (sourceTimeSlot && Number(source.time_slot) !== sourceTimeSlot) return false;
        return true;
      });
    }

    if (!rows.length) {
      return { ok:false, message:clean(student.name) + ' 학생의 취소 가능한 수업 이동 예약을 찾지 못했어요.' };
    }
    if (rows.length > 1) {
      const choices = rows.slice(0, 6).map(row => {
        const source = changeSourceEnrollment(weekData, row);
        const target = changeTargetEnrollment(weekData, row);
        const sourceText = source ? weekdayLabel(source.weekday) + ' ' + Number(source.time_slot) + '시' : '기존 수업';
        const targetText = target ? weekdayLabel(target.weekday) + ' ' + Number(target.time_slot) + '시' : '변경 수업';
        return fallbackDateLabel(row.effective_date) + ' · ' + sourceText + ' → ' + targetText;
      }).join(' · ');
      return {
        ok:false,
        message:clean(student.name) + ' 학생의 수업 이동 예약이 여러 개 있어요: ' + choices
          + '\n기존 수업 요일과 시간을 함께 적어 주세요.'
      };
    }

    const item = rows[0];
    const source = changeSourceEnrollment(weekData, item);
    const target = changeTargetEnrollment(weekData, item);
    const sourceText = source ? weekdayLabel(source.weekday) + ' ' + Number(source.time_slot) + '시' : '기존 수업';
    const targetText = target ? weekdayLabel(target.weekday) + ' ' + Number(target.time_slot) + '시' : '변경 수업';

    return {
      ok:true,
      command:{
        intent:'cancel_move',
        studentId,
        studentName:clean(student.name),
        changeId:clean(item.id),
        effectiveDate:clean(item.effective_date).slice(0, 10),
        sourceWeekday:source ? Number(source.weekday) : 0,
        sourceTimeSlot:source ? Number(source.time_slot) : 0,
        targetWeekday:target ? Number(target.weekday) : 0,
        targetTimeSlot:target ? Number(target.time_slot) : 0
      },
      message:
        clean(student.name) + ' · ' + sourceText + ' → ' + targetText
        + '\n예약된 수업 이동을 취소할까요?'
    };
  }

  function timetableMemoTimeSlot(mode, division, sessionDate, requestedTimeSlot, requestedMinute) {
    const hour = Number(requestedTimeSlot || 0);
    const minute = Number(requestedMinute || 0);
    const weekday = isoWeekday(sessionDate);
    if (!hour) return 0;
    if (minute !== 0 && minute !== 30) return -1;

    if (division === 'elementary' && weekday === 6) {
      if (minute !== 0) return -1;
      if (hour >= 1 && hour <= 3) return hour + 9;
      return hour;
    }

    if (mode === 'half_hour') {
      const key = String(hour) + ':' + String(minute);
      const elementary = {
        '1:0':1, '1:30':7, '2:0':2, '2:30':8, '3:0':3, '3:30':9,
        '4:0':4, '4:30':10, '5:0':5, '5:30':11, '6:0':6
      };
      const kinder = {
        '3:30':7, '4:0':4, '4:30':8, '5:0':5, '5:30':9
      };
      return Number((division === 'kinder' ? kinder : elementary)[key] || -1);
    }

    return minute === 0 ? hour : -1;
  }

  function timetableMemoTimeLabel(division, sessionDate, timeSlot, mode) {
    const weekday = isoWeekday(sessionDate);
    const stored = Number(timeSlot || 0);
    if (division === 'elementary' && weekday === 6 && stored >= 10 && stored <= 12) {
      return String(stored - 9) + '시';
    }
    if (mode === 'half_hour') {
      const elementary = {
        1:'1시', 7:'1시 30분', 2:'2시', 8:'2시 30분', 3:'3시', 9:'3시 30분',
        4:'4시', 10:'4시 30분', 5:'5시', 11:'5시 30분', 6:'6시'
      };
      const kinder = {
        7:'3시 30분', 4:'4시', 8:'4시 30분', 5:'5시', 9:'5시 30분'
      };
      const label = (division === 'kinder' ? kinder : elementary)[stored];
      if (label) return label;
    }
    return String(stored) + '시';
  }

  function timetableMemoStudentClassTargets(weekData, student, sessionDate) {
    const studentId = clean(student && student.id);
    const division = normalizeStudentDivision(student);
    const weekday = isoWeekday(sessionDate);
    if (!studentId || !division || !weekday) return [];

    const targets = [];
    activeStudentEnrollments(weekData, studentId, sessionDate)
      .filter(row => Number(row && row.weekday) === weekday)
      .forEach(row => {
        targets.push({
          division,
          timeSlot:Number(row && row.time_slot || 0),
          classGroup:classGroup(row && row.class_group),
          source:'regular'
        });
      });

    arrays(weekData, 'one_time_sessions')
      .filter(row =>
        clean(row && row.student_id) === studentId
        && clean(row && row.session_date).slice(0, 10) === sessionDate
        && clean(row && row.status).toLowerCase() !== 'cancelled'
      )
      .forEach(row => {
        targets.push({
          division:normalizeDivision(row && row.division) || division,
          timeSlot:Number(row && row.time_slot || 0),
          classGroup:classGroup(row && row.class_group),
          source:clean(row && row.session_type) || 'one_time'
        });
      });

    const seen = new Set();
    return targets.filter(target => {
      if (!target.timeSlot) return false;
      const key = target.division + '|' + target.timeSlot + '|' + target.classGroup;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function timetableMemoTargetSummary(target, sessionDate, mode) {
    return timetableMemoTimeLabel(target.division, sessionDate, target.timeSlot, mode) + ' ' + target.classGroup + '반';
  }

  async function resolveTimetableMemoTarget(options) {
    const opts = options || {};
    const sessionDate = localDateKey(opts.date);
    if (!sessionDate) return { ok:false, message:'시간표 메모의 날짜를 함께 적어 주세요.' };

    const requestedName = clean(opts.studentName);
    const selectedStudent = opts.selectedStudent && clean(opts.selectedStudent.id) ? opts.selectedStudent : null;
    let student = null;
    if (requestedName || selectedStudent) {
      const resolved = resolveCommandStudent(requestedName, selectedStudent);
      if (!resolved.ok) return resolved;
      student = resolved.student;
    }

    const requestedDivision = normalizeDivision(opts.division);
    const studentDivision = student ? normalizeStudentDivision(student) : '';
    if (student && requestedDivision && requestedDivision !== studentDivision) {
      return { ok:false, message:clean(student.name) + ' 학생의 소속과 요청한 시간표 구분이 달라요.' };
    }
    const division = requestedDivision || studentDivision;
    if (!division) return { ok:false, message:'시간표 메모가 초등부인지 유치부인지 함께 적어 주세요.' };

    let targetGroup = clean(opts.classGroup).toUpperCase();
    const weekData = await loadFreshWeek(sessionDate);
    const mode = timetableMode(weekData);
    let timeSlot = timetableMemoTimeSlot(
      mode,
      division,
      sessionDate,
      Number(opts.timeSlot || 0),
      Number(opts.timeMinute || 0)
    );

    if (student) {
      let targets = timetableMemoStudentClassTargets(weekData, student, sessionDate);
      if (timeSlot) targets = targets.filter(target => Number(target.timeSlot) === Number(timeSlot));
      if (targetGroup && mode !== 'half_hour') targets = targets.filter(target => target.classGroup === classGroup(targetGroup));

      if (!targets.length) {
        const when = fallbackDateLabel(sessionDate);
        return {
          ok:false,
          message:clean(student.name) + ' 학생의 ' + when
            + (timeSlot ? ' ' + timetableMemoTimeLabel(division, sessionDate, timeSlot, mode) : '')
            + ' 수업 클래스를 찾지 못했어요.'
        };
      }
      if (targets.length > 1) {
        return {
          ok:false,
          message:clean(student.name) + ' 학생은 ' + fallbackDateLabel(sessionDate) + '에 '
            + targets.map(target => timetableMemoTargetSummary(target, sessionDate, mode)).join(', ')
            + ' 수업이 있어요. 메모를 남길 시간을 함께 적어 주세요.'
        };
      }

      const target = targets[0];
      timeSlot = Number(target.timeSlot);
      targetGroup = mode === 'half_hour' ? 'A' : target.classGroup;
    }

    if (!student) {
      const targetCheck = validateTimetableMemoTarget(weekData, division, sessionDate, timeSlot);
      if (!targetCheck.ok) return targetCheck;
    }

    const groups = classGroups(weekData, division, isoWeekday(sessionDate), timeSlot, sessionDate);
    if (!student && targetGroup && !groups.includes(classGroup(targetGroup))) {
      return { ok:false, message:'해당 시간표 칸에서 ' + targetGroup + '반을 사용할 수 없어요.' };
    }
    if (!student && !targetGroup && groups.length > 1) {
      return { ok:false, message:'이 시간은 A반과 B반이 나뉘어 있어요. 메모를 넣을 반을 함께 적어 주세요.' };
    }

    return {
      ok:true,
      student,
      studentName:student ? clean(student.name) : '',
      division,
      sessionDate,
      timeSlot,
      classGroup:targetGroup ? classGroup(targetGroup) : classGroup(groups[0] || 'A'),
      timetableMode:mode,
      weekData,
      groups
    };
  }

  function timetableMemoRows(weekData, division, sessionDate, timeSlot, requestedClassGroup) {
    const requested = clean(requestedClassGroup).toUpperCase();
    return arrays(weekData, 'cell_memos').filter(row =>
      clean(row && row.division) === division
      && clean(row && row.session_date).slice(0, 10) === sessionDate
      && Number(row && row.time_slot) === Number(timeSlot)
      && (!requested || classGroup(row && row.class_group) === classGroup(requested))
    );
  }

  function validateTimetableMemoTarget(data, division, sessionDate, timeSlot) {
    if (!division) return { ok:false, message:'시간표 메모가 초등부인지 유치부인지 함께 적어 주세요.' };
    if (!sessionDate) return { ok:false, message:'시간표 메모의 날짜를 함께 적어 주세요.' };
    if (!timeSlot) return { ok:false, message:'시간표 메모의 시간을 함께 적어 주세요.' };

    const weekday = isoWeekday(sessionDate);
    if (weekday < 1 || weekday > 6) {
      return { ok:false, message:'시간표 메모는 월요일부터 토요일 수업에 등록할 수 있어요.' };
    }
    if (!validTimes(data, division, weekday).includes(Number(timeSlot))) {
      return { ok:false, message:divisionLabel(division) + ' ' + weekdayLabel(weekday) + ' 시간표에서 사용할 수 있는 시간을 확인해 주세요.' };
    }
    return { ok:true };
  }

  async function prepareAddTimetableMemoCommand(options) {
    const opts = options || {};
    const memoNote = clean(opts.memoNote);
    if (!memoNote) return { ok:false, message:'등록할 메모 내용을 함께 적어 주세요.' };

    const target = await resolveTimetableMemoTarget(opts);
    if (!target.ok) return target;

    return {
      ok:true,
      command:{
        intent:'add_timetable_memo',
        studentId:clean(target.student && target.student.id),
        studentName:target.studentName,
        division:target.division,
        sessionDate:target.sessionDate,
        timeSlot:target.timeSlot,
        classGroup:target.classGroup,
        timetableMode:target.timetableMode,
        memoNote
      },
      message:
        (target.studentName ? target.studentName + ' · ' : '')
        + divisionLabel(target.division) + ' · ' + fallbackDateLabel(target.sessionDate) + ' '
        + timetableMemoTimeLabel(target.division, target.sessionDate, target.timeSlot, target.timetableMode)
        + (target.groups.length > 1 ? ' ' + target.classGroup + '반' : '')
        + '\n메모: ' + memoNote
        + '\n등록할까요?'
    };
  }

  async function prepareDeleteTimetableMemoCommand(options) {
    const opts = options || {};
    const memoNote = clean(opts.memoNote);
    const target = await resolveTimetableMemoTarget(opts);
    if (!target.ok) return target;

    const division = target.division;
    const sessionDate = target.sessionDate;
    const timeSlot = target.timeSlot;
    const requestedGroup = target.classGroup;
    const weekData = target.weekData;
    let rows = timetableMemoRows(weekData, division, sessionDate, timeSlot, requestedGroup);
    if (!rows.length) {
      return { ok:false, message:'해당 시간표 칸에서 삭제할 메모를 찾지 못했어요.' };
    }

    if (memoNote) {
      const exact = rows.filter(row => clean(row && row.note) === memoNote);
      if (exact.length === 1) rows = exact;
      else if (exact.length > 1) rows = exact;
      else {
        const partial = rows.filter(row => clean(row && row.note).includes(memoNote));
        if (partial.length === 1) rows = partial;
        else if (partial.length > 1) rows = partial;
        else return { ok:false, message:'"' + memoNote + '" 내용과 일치하는 메모를 찾지 못했어요.' };
      }
    }

    if (rows.length !== 1) {
      const preview = rows.slice(0, 5).map((row, index) =>
        (index + 1) + '. ' + classGroup(row && row.class_group) + '반 · ' + clean(row && row.note)
      ).join('\n');
      return {
        ok:false,
        message:'삭제할 메모가 여러 개 있어요. 반 또는 메모 내용을 함께 적어 주세요.\n' + preview
      };
    }

    const row = rows[0];
    return {
      ok:true,
      command:{
        intent:'delete_timetable_memo',
        studentId:clean(target.student && target.student.id),
        studentName:target.studentName,
        division,
        sessionDate,
        timeSlot,
        classGroup:classGroup(row && row.class_group),
        timetableMode:target.timetableMode,
        memoId:clean(row && row.id),
        memoNote:clean(row && row.note)
      },
      message:
        (target.studentName ? target.studentName + ' · ' : '')
        + divisionLabel(division) + ' · ' + fallbackDateLabel(sessionDate) + ' '
        + timetableMemoTimeLabel(division, sessionDate, timeSlot, target.timetableMode)
        + '\n메모: ' + clean(row && row.note)
        + '\n삭제할까요?'
    };
  }

  async function prepareWriteCommand(intent, options) {
    if (intent === 'batch_write') {
      const commands = [];
      const preparedMessages = [];
      for (const item of (Array.isArray(options && options.commands) ? options.commands : [])) {
        const prepared = await prepareWriteCommand(item.intent, item);
        if (!prepared || prepared.ok !== true || !prepared.command) {
          return { ok:false, message:String(prepared && prepared.message || '묶음 작업 중 준비하지 못한 항목이 있어요.') };
        }
        if (commandRequiresReason(prepared.command) && !clean(prepared.command.reason)) {
          return { ok:false, message:'여러 쓰기 작업을 한 번에 처리할 때는 결석·보강취소·체험취소 사유를 각 명령에 함께 적어 주세요.' };
        }
        commands.push(prepared.command);
        preparedMessages.push(clean(prepared.message));
      }
      if (commands.length < 2) return { ok:false, message:'묶음 쓰기 작업은 2개 이상이어야 해요.' };
      const labels = commands.map(command => {
        const action = clean(command && command.intent);
        if (action === 'cancel_waitlist') return clean(command.studentName) + ' · 대기 취소';
        if (action === 'add_makeup') return clean(command.studentName) + ' · 보강 등록';
        if (action === 'cancel_makeup') return clean(command.studentName) + ' · 보강 취소';
        if (action === 'add_trial') return clean(command.guestName || command.studentName) + ' · 체험 등록';
        if (action === 'cancel_trial') return clean(command.guestName || command.studentName) + ' · 체험 취소';
        if (action === 'move_class') return clean(command.studentName) + ' · 수업 이동';
        if (action === 'cancel_move') return clean(command.studentName) + ' · 수업 이동 취소';
        if (action === 'add_waitlist') return clean(command.studentName) + ' · 대기 등록';
        if (action === 'add_pickup') return clean(command.studentName) + ' · ' + (command.isDropoff ? '하원 픽업 등록' : '등원 픽업 등록');
        if (action === 'update_pickup_arrival') return clean(command.studentName) + ' · 등원 픽업 수정';
        if (action === 'update_pickup_dropoff') return clean(command.studentName) + ' · 하원 픽업 수정';
        if (action === 'cancel_pickup_dropoff') return clean(command.studentName) + ' · 하원 픽업 삭제';
        if (action === 'cancel_pickup') return clean(command.studentName) + ' · 픽업 삭제';
        if (action === 'add_timetable_memo') return divisionLabel(command.division) + ' · 메모 등록';
        if (action === 'delete_timetable_memo') return divisionLabel(command.division) + ' · 메모 삭제';
        return preparedMessages[commands.indexOf(command)].split('\n')[0];
      });
      return {
        ok:true,
        command:{ intent:'batch_write', commands },
        message:'다음 ' + commands.length + '개 작업을 함께 진행할까요?\n'
          + labels.map((label, index) => (index + 1) + '. ' + label).join('\n')
      };
    }
    if (intent === 'add_timetable_memo') return prepareAddTimetableMemoCommand(options);
    if (intent === 'delete_timetable_memo') return prepareDeleteTimetableMemoCommand(options);
    if (intent === 'mark_absent') return prepareAbsenceCommand(options);
    if (intent === 'add_class_once') return prepareClassOnceCommand(options);
    if (intent === 'add_pickup') return preparePickupCommand(options);
    if (intent === 'update_pickup') return preparePickupUpdateCommand(options);
    if (intent === 'cancel_pickup') return preparePickupCancelCommand(options);
    if (intent === 'cancel_waitlist') return prepareCancelWaitlistCommand(options);
    if (intent === 'add_makeup') return prepareMakeupCommand(options);
    if (intent === 'update_makeup') return prepareMakeupUpdateCommand(options);
    if (intent === 'update_trial') return prepareTrialUpdateCommand(options);
    if (intent === 'move_class') return prepareMoveCommand(options);
    if (intent === 'add_waitlist') return prepareWaitlistCommand(options);
    if (intent === 'add_trial') return prepareTrialCommand(options);
    if (intent === 'cancel_makeup') return prepareCancelMakeupCommand(options);
    if (intent === 'cancel_trial') return prepareCancelTrialCommand(options);
    if (intent === 'cancel_move') return prepareCancelMoveCommand(options);
    return { ok:false, message:'아직 지원하지 않는 쓰기 명령이에요.' };
  }

  async function executePreparedWrite(command) {
    const item = command || {};
    const intent = clean(item.intent);
    let result;
    let memoError = null;

    if (intent === 'batch_write') {
      const results = [];
      const commands = Array.isArray(item.commands) ? item.commands : [];
      for (let index = 0; index < commands.length; index += 1) {
        try {
          results.push(await executePreparedWrite(commands[index]));
        } catch (error) {
          const wrapped = new Error((index > 0 ? index + '개 작업은 완료됐지만 ' : '') + (error && (error.message || error) || '묶음 작업을 저장하지 못했어요.'));
          wrapped.partialCompleted = index;
          wrapped.results = results;
          throw wrapped;
        }
      }
      return { ok:true, batch:true, results };
    }

    const pc = global.OlliTimetableService;
    const phone = global.OlliPhoneStudentScheduleService;

    if (commandRequiresReason(item) && !clean(item.reason)) {
      throw new Error(writeReasonPrompt(item));
    }

    async function saveTimetableMemo(note, memoId) {
      if (pc && typeof pc.saveCellMemo === 'function') {
        return pc.saveCellMemo(
          normalizeDivision(item.division),
          item.sessionDate,
          Number(item.timeSlot),
          clean(note),
          item.classGroup || 'A',
          clean(memoId) || null
        );
      }
      if (phone && typeof phone.request === 'function') {
        return phone.request('olli_schedule_save_cell_memo_v3', {
          p_division:normalizeDivision(item.division),
          p_session_date:item.sessionDate,
          p_time_slot:Number(item.timeSlot),
          p_note:clean(note),
          p_class_group:item.classGroup || 'A',
          p_memo_id:clean(memoId) || null
        });
      }
      throw new Error('시간표 메모 저장 기능을 아직 불러오지 못했습니다.');
    }

    async function saveStatusMemo(tag) {
      const note = '[' + clean(item.studentName || item.guestName) + '][' + tag + '] : ' + clean(item.reason);
      if (pc && typeof pc.saveCellMemo === 'function') {
        return pc.saveCellMemo(
          normalizeDivision(item.division),
          item.sessionDate,
          Number(item.timeSlot),
          note,
          item.classGroup || 'A',
          null
        );
      }
      if (phone && typeof phone.request === 'function') {
        return phone.request('olli_schedule_save_cell_memo_v3', {
          p_division:normalizeDivision(item.division),
          p_session_date:item.sessionDate,
          p_time_slot:Number(item.timeSlot),
          p_note:note,
          p_class_group:item.classGroup || 'A',
          p_memo_id:null
        });
      }
      throw new Error('사유 메모 저장 기능을 아직 불러오지 못했습니다.');
    }

    if (intent === 'add_timetable_memo') {
      result = await saveTimetableMemo(item.memoNote, null);
    } else if (intent === 'delete_timetable_memo') {
      if (!clean(item.memoId)) throw new Error('삭제할 시간표 메모를 찾지 못했어요.');
      result = await saveTimetableMemo('', item.memoId);
    } else if (intent === 'add_pickup') {
      if (pc && typeof pc.savePickup === 'function') {
        result = await pc.savePickup({
          studentId:item.studentId,
          weekday:Number(item.weekday),
          classTime:Number(item.classTime),
          pickupLabel:item.pickupLabel || '',
          pickupTime:item.pickupTime || null,
          dropoffLabel:item.dropoffLabel || '',
          effectiveDate:item.effectiveDate
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_save_pickup_v3', {
          p_student_id:item.studentId,
          p_weekday:Number(item.weekday),
          p_class_time:Number(item.classTime),
          p_arrival_label:item.pickupLabel || null,
          p_pickup_time:item.pickupTime || null,
          p_dropoff_label:item.dropoffLabel || null,
          p_effective_date:item.effectiveDate
        });
      } else {
        throw new Error('픽업 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'update_pickup_arrival') {
      if (pc && typeof pc.savePickupArrival === 'function') {
        result = await pc.savePickupArrival(item.pickupId, item.pickupLabel, item.pickupTime);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_save_pickup_arrival', {
          p_pickup_id:item.pickupId, p_pickup_label:item.pickupLabel, p_pickup_time:item.pickupTime
        });
      } else throw new Error('등원 픽업 수정 기능을 아직 불러오지 못했습니다.');
    } else if (intent === 'update_pickup_dropoff') {
      if (pc && typeof pc.registerPickupDropoff === 'function') {
        result = await pc.registerPickupDropoff(item.pickupId, item.dropoffLabel);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_register_pickup_dropoff', {
          p_pickup_id:item.pickupId, p_dropoff_label:item.dropoffLabel
        });
      } else throw new Error('하원 픽업 수정 기능을 아직 불러오지 못했습니다.');
    } else if (intent === 'cancel_pickup_dropoff') {
      if (pc && typeof pc.removePickupDropoff === 'function') {
        result = await pc.removePickupDropoff(item.pickupId);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_remove_pickup_dropoff', { p_pickup_id:item.pickupId });
      } else throw new Error('하원 픽업 삭제 기능을 아직 불러오지 못했습니다.');
    } else if (intent === 'cancel_pickup') {
      if (pc && typeof pc.removePickup === 'function') {
        result = await pc.removePickup(item.pickupId, item.effectiveDate);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'remove_pickup',
          p_params:{ pickup_id:item.pickupId, effective_date:item.effectiveDate }
        });
      } else throw new Error('픽업 삭제 기능을 아직 불러오지 못했습니다.');
    } else if (intent === 'cancel_waitlist') {
      if (pc && typeof pc.resolveWaitlist === 'function') {
        result = await pc.resolveWaitlist(item.waitlistId, 'cancel', item.effectiveDate);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'resolve_waitlist',
          p_params:{ waitlist_id:item.waitlistId, action:'cancel', effective_date:item.effectiveDate }
        });
      } else throw new Error('대기 취소 기능을 아직 불러오지 못했습니다.');
    } else if (intent === 'mark_absent') {
      if (pc && typeof pc.setAttendanceSessionStatus === 'function') {
        result = await pc.setAttendanceSessionStatus({
          studentId:item.studentId,
          sessionDate:item.sessionDate,
          sessionKind:'regular',
          timeSlot:Number(item.timeSlot),
          classGroup:item.classGroup || 'A',
          status:'absent'
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_set_attendance_session_status_v2', {
          p_student_id:item.studentId,
          p_session_date:item.sessionDate,
          p_session_kind:'regular',
          p_time_slot:Number(item.timeSlot),
          p_class_group:item.classGroup || 'A',
          p_status:'absent'
        });
      } else {
        throw new Error('결석 저장 기능을 아직 불러오지 못했습니다.');
      }
      try { await saveStatusMemo('결석'); }
      catch (error) { memoError = error; }
    } else if (intent === 'add_makeup') {
      if (pc && typeof pc.addMakeup === 'function') {
        result = await pc.addMakeup(item.studentId, item.sessionDate, item.timeSlot, '', item.classGroup || 'A');
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'add_one_time',
          p_params:{
            student_id:item.studentId,
            session_date:item.sessionDate,
            time_slot:Number(item.timeSlot),
            class_group:item.classGroup || 'A',
            note:''
          }
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'move_class') {
      const recheck = await findAvailableSlots({
        date:item.targetCheckDate || nextOccurrenceKey(item.effectiveDate, item.targetWeekday),
        dateLabel:weekdayLabel(item.targetWeekday),
        division:item.division,
        purpose:'schedule_move'
      });
      const recheckedTarget = chooseOpenSlot(
        recheck,
        item.targetTimeSlot,
        item.targetClassGroup,
        item.targetClassGroup
      );
      if (!recheckedTarget.ok) {
        throw new Error('확인하는 동안 목적지 수업의 자리가 변경되었어요. 다시 조회해 주세요.');
      }

      if (pc && typeof pc.changeSchedule === 'function') {
        result = await pc.changeSchedule({
          studentId:item.studentId,
          sourceEnrollmentId:item.sourceEnrollmentId,
          targetWeekday:Number(item.targetWeekday),
          targetTimeSlot:Number(item.targetTimeSlot),
          targetClassGroup:item.targetClassGroup || 'A',
          effectiveDate:item.effectiveDate,
          changeType:'move',
          allowWait:false
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'change',
          p_params:{
            student_id:item.studentId,
            source_enrollment_id:item.sourceEnrollmentId,
            target_weekday:Number(item.targetWeekday),
            target_time_slot:Number(item.targetTimeSlot),
            target_class_group:item.targetClassGroup || 'A',
            effective_date:item.effectiveDate,
            change_type:'move',
            allow_wait:false
          }
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'add_waitlist') {
      if (item.isGuest) {
        if (pc && typeof pc.addGuestEntry === 'function') {
          result = await pc.addGuestEntry({
            guestName:item.guestName || item.studentName,
            division:item.division,
            entryType:'wait',
            sessionDate:item.sessionDate || item.effectiveDate,
            timeSlot:Number(item.targetTimeSlot),
            classGroup:item.targetClassGroup || 'A'
          });
        } else if (phone && typeof phone.request === 'function') {
          result = await phone.request('olli_schedule_add_guest_entry', {
            p_guest_name:item.guestName || item.studentName,
            p_division:item.division,
            p_entry_type:'wait',
            p_session_date:item.sessionDate || item.effectiveDate,
            p_time_slot:Number(item.targetTimeSlot),
            p_class_group:item.targetClassGroup || 'A'
          });
        } else {
          throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
        }
      } else if (pc && typeof pc.addWaitlist === 'function') {
        result = await pc.addWaitlist({
          studentId:item.studentId,
          targetWeekday:Number(item.targetWeekday),
          targetTimeSlot:Number(item.targetTimeSlot),
          targetClassGroup:item.targetClassGroup || 'A',
          effectiveDate:item.effectiveDate
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'add_waitlist',
          p_params:{
            student_id:item.studentId,
            target_weekday:Number(item.targetWeekday),
            target_time_slot:Number(item.targetTimeSlot),
            target_class_group:item.targetClassGroup || 'A',
            effective_date:item.effectiveDate
          }
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'add_trial') {
      const trialAvailability = await findAvailableSlots({
        date:item.sessionDate,
        dateLabel:fallbackDateLabel(item.sessionDate),
        division:item.division,
        purpose:'trial'
      });
      const trialTarget = chooseOpenSlot(
        trialAvailability,
        item.timeSlot,
        item.classGroup,
        item.classGroup
      );
      if (!trialTarget.ok) {
        throw new Error('확인하는 동안 체험수업 자리가 변경되었어요. 다시 조회해 주세요.');
      }

      if (pc && typeof pc.addGuestEntry === 'function') {
        result = await pc.addGuestEntry({
          guestName:item.guestName,
          division:item.division,
          entryType:'trial',
          sessionDate:item.sessionDate,
          timeSlot:Number(item.timeSlot),
          classGroup:item.classGroup || 'A'
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_add_guest_entry', {
          p_guest_name:item.guestName,
          p_division:item.division,
          p_entry_type:'trial',
          p_session_date:item.sessionDate,
          p_time_slot:Number(item.timeSlot),
          p_class_group:item.classGroup || 'A'
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'update_makeup' || intent === 'update_trial') {
      if (pc && typeof pc.updateOneTimeSession === 'function') {
        result = await pc.updateOneTimeSession(item.oneTimeSessionId, {
          sessionDate:item.targetSessionDate,
          timeSlot:Number(item.targetTimeSlot),
          classGroup:item.targetClassGroup || 'A'
        });
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_update_one_time_session', {
          p_one_time_session_id:item.oneTimeSessionId,
          p_session_date:item.targetSessionDate,
          p_time_slot:Number(item.targetTimeSlot),
          p_class_group:item.targetClassGroup || 'A'
        });
      } else {
        throw new Error((intent === 'update_trial' ? '체험' : '보강')+' 변경 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else if (intent === 'cancel_makeup' || intent === 'cancel_trial') {
      if (pc && typeof pc.cancelMakeup === 'function') {
        result = await pc.cancelMakeup(item.oneTimeSessionId);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'cancel_one_time',
          p_params:{ one_time_session_id:item.oneTimeSessionId }
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
      try { await saveStatusMemo('취소'); }
      catch (error) { memoError = error; }
    } else if (intent === 'cancel_move') {
      if (pc && typeof pc.cancelChange === 'function') {
        result = await pc.cancelChange(item.changeId);
      } else if (phone && typeof phone.request === 'function') {
        result = await phone.request('olli_schedule_execute', {
          p_action:'cancel_change',
          p_params:{ change_id:item.changeId }
        });
      } else {
        throw new Error('시간표 저장 기능을 아직 불러오지 못했습니다.');
      }
    } else {
      throw new Error('지원하지 않는 쓰기 명령입니다.');
    }

    try {
      if (phone && typeof phone.clearWeekCache === 'function') phone.clearWeekCache();
    } catch (_) {}

    try {
      global.dispatchEvent(new CustomEvent('olli:schedule-changed', {
        detail:{
          studentId:clean(item.studentId),
          source:'olli_command',
          intent
        }
      }));
    } catch (_) {}

    try {
      if (typeof global.olliTtRefreshSchedule === 'function') await global.olliTtRefreshSchedule();
    } catch (error) {
      console.warn('명령 실행 후 PC 시간표 갱신 실패:', error);
    }

    if (memoError) {
      const actionLabel = intent === 'mark_absent' ? '결석 처리는' : '취소는';
      const error = new Error(actionLabel + ' 완료됐지만 사유 메모를 저장하지 못했어요. ' + clean(memoError && (memoError.message || memoError)));
      error.primaryCompleted = true;
      throw error;
    }

    return result || {};
  }

  function writeSuccessMessage(command, result) {
    const item = command || {};
    if (item.intent === 'batch_write') {
      const commands = Array.isArray(item.commands) ? item.commands : [];
      const results = result && Array.isArray(result.results) ? result.results : [];
      return commands.map((child, index) => writeSuccessMessage(child, results[index] || {})).join('\n');
    }
    if (item.intent === 'update_pickup_arrival') {
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.weekday) + ' ' + Number(item.classTime) + '시 등원 픽업을 수정했어요.';
    }
    if (item.intent === 'update_pickup_dropoff') {
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.weekday) + ' ' + Number(item.classTime) + '시 하원 픽업을 수정했어요.';
    }
    if (item.intent === 'cancel_pickup_dropoff') {
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.weekday) + ' ' + Number(item.classTime) + '시 하원 픽업을 삭제했어요.';
    }
    if (item.intent === 'cancel_pickup') {
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.weekday) + ' ' + Number(item.classTime) + '시 픽업 일정을 삭제했어요.';
    }
    if (item.intent === 'cancel_waitlist') {
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.targetWeekday) + ' ' + Number(item.targetTimeSlot) + '시 대기를 취소했어요.';
    }
    if (item.intent === 'add_pickup') {
      const typeLabel = item.isDropoff === true ? '하원 픽업' : '픽업';
      return clean(item.studentName) + ' 학생의 ' + weekdayLabel(item.weekday) + ' '
        + Number(item.classTime) + '시 수업 ' + typeLabel + '을 등록했어요.';
    }
    if (item.intent === 'mark_absent') {
      return clean(item.studentName) + ' 학생의 ' + fallbackDateLabel(item.sessionDate) + ' '
        + Number(item.timeSlot) + '시 수업을 결석 처리했고 사유를 메모에 남겼어요.';
    }
    if (item.intent === 'add_makeup') {
      if (result && result.unchanged) {
        return clean(item.studentName) + ' 학생의 보강은 이미 등록되어 있었어요.';
      }
      return clean(item.studentName) + ' 학생의 ' + fallbackDateLabel(item.sessionDate) + ' ' + Number(item.timeSlot) + '시 보강을 등록했어요.';
    }
    if (item.intent === 'update_makeup') {
      return clean(item.studentName)+' 학생의 보강을 '
        +fallbackDateLabel(item.targetSessionDate)+' '
        +timetableMemoTimeLabel(item.division,item.targetSessionDate,item.targetTimeSlot,item.timetableMode)+' '
        +classGroup(item.targetClassGroup)+'반으로 변경했어요.';
    }
    if (item.intent === 'update_trial') {
      return clean(item.guestName || item.studentName)+' 학생의 체험수업을 '
        +fallbackDateLabel(item.targetSessionDate)+' '
        +timetableMemoTimeLabel(item.division,item.targetSessionDate,item.targetTimeSlot,item.timetableMode)+' '
        +classGroup(item.targetClassGroup)+'반으로 변경했어요.';
    }
    if (item.intent === 'move_class') {
      return clean(item.studentName) + ' 학생의 수업을 '
        + weekdayLabel(item.sourceWeekday) + ' ' + Number(item.sourceTimeSlot) + '시에서 '
        + weekdayLabel(item.targetWeekday) + ' ' + Number(item.targetTimeSlot) + '시로 변경했어요.';
    }
    if (item.intent === 'add_waitlist') {
      return clean(item.studentName) + (item.isGuest ? ' (비재원)' : ' 학생') + '을 '
        + weekdayLabel(item.targetWeekday) + ' ' + Number(item.targetTimeSlot) + '시 대기에 등록했어요.';
    }
    if (item.intent === 'add_trial') {
      return clean(item.guestName) + ' 학생의 ' + fallbackDateLabel(item.sessionDate) + ' '
        + Number(item.timeSlot) + '시 체험수업을 등록했어요.';
    }
    if (item.intent === 'cancel_makeup') {
      return clean(item.studentName) + ' 학생의 ' + fallbackDateLabel(item.sessionDate) + ' '
        + Number(item.timeSlot) + '시 보강을 취소했고 사유를 메모에 남겼어요.';
    }
    if (item.intent === 'cancel_trial') {
      return clean(item.guestName || item.studentName) + ' 학생의 ' + fallbackDateLabel(item.sessionDate) + ' '
        + Number(item.timeSlot) + '시 체험수업을 취소했고 사유를 메모에 남겼어요.';
    }
    if (item.intent === 'cancel_move') {
      return clean(item.studentName) + ' 학생의 예약된 수업 이동을 취소했어요.';
    }
    if (item.intent === 'add_timetable_memo') {
      return (clean(item.studentName) ? clean(item.studentName) + ' · ' : '')
        + divisionLabel(item.division) + ' ' + fallbackDateLabel(item.sessionDate) + ' '
        + timetableMemoTimeLabel(item.division, item.sessionDate, item.timeSlot, item.timetableMode) + ' 메모를 등록했어요.';
    }
    if (item.intent === 'delete_timetable_memo') {
      return (clean(item.studentName) ? clean(item.studentName) + ' · ' : '')
        + divisionLabel(item.division) + ' ' + fallbackDateLabel(item.sessionDate) + ' '
        + timetableMemoTimeLabel(item.division, item.sessionDate, item.timeSlot, item.timetableMode) + ' 메모를 삭제했어요.';
    }
    return '시간표 작업을 완료했어요.';
  }

  global.OlliCommandSchedule = Object.freeze({
    VERSION,
    findAvailableSlots,
    findWeekAvailability,
    findRecurringAvailability,
    findRosterEntries,
    findPickups,
    findStudentSchedule,
    normalizeStudentSearchName,
    resolveStructuredStudentReference,
    prepareStructuredTimeChoices,
    describeAvailableSlots,
    describeWeekAvailability,
    describeRecurringAvailability,
    describeRosterEntries,
    describePickups,
    describeStudentSchedule,
    prepareWriteCommand,
    executePreparedWrite,
    writeReasonPrompt,
    writeConfirmationMessage,
    writeSuccessMessage
  });
})(window);
