(function timetableServiceModule(global) {
  'use strict';

  const DAYS = ['월', '화', '수', '목', '금', '토'];
  const SESSION_KEY = 'olli_account_session_token_v1';
  const WEEK_CACHE_PREFIX = 'olli_schedule_week_cache_v1';
  const ATTENDANCE_MONTH_CACHE_PREFIX = 'olli_schedule_attendance_month_cache_v1';

  function clean(value) {
    return String(value == null ? '' : value).trim();
  }

  function currentAcademyId() {
    try {
      if (typeof global.getOlliCurrentAcademyId === 'function') {
        const id = clean(global.getOlliCurrentAcademyId());
        if (id) return id;
      }
    } catch (_) {}
    return clean(localStorage.getItem('olli_current_academy_id'));
  }

  function currentSessionToken() {
    return clean(localStorage.getItem(SESSION_KEY));
  }

  function weekCacheKey(weekStart) {
    return `${WEEK_CACHE_PREFIX}_${currentAcademyId() || 'unknown'}_${clean(weekStart)}`;
  }

  function getCachedWeek(weekStart) {
    try {
      const cached = JSON.parse(localStorage.getItem(weekCacheKey(weekStart)) || 'null');
      if (!cached || cached.academy_id !== currentAcademyId() || cached.week_start !== clean(weekStart)) return null;
      return cached.data && typeof cached.data === 'object' ? normalizeClassLayoutData(cached.data) : null;
    } catch (_) {
      return null;
    }
  }

  function normalizeClassLayoutData(data) {
    if (!data || typeof data !== 'object') return data || {};
    if (!Array.isArray(data.class_split_periods)) {
      const legacy = Array.isArray(data.class_splits) ? data.class_splits : [];
      data.class_split_periods = legacy.map((row) => ({
        weekday:Number(row && row.weekday),
        time_slot:Number(row && row.time_slot),
        effective_from:'0001-01-01',
        effective_to:null
      }));
      data.class_layout_version = Number(data.class_layout_version || 1);
    }
    return data;
  }

  function cacheWeek(weekStart, data) {
    if (!data || typeof data !== 'object' || data.error) return;
    try {
      localStorage.setItem(weekCacheKey(weekStart), JSON.stringify({
        academy_id: currentAcademyId(),
        week_start: clean(weekStart),
        cached_at: new Date().toISOString(),
        data
      }));
    } catch (_) {}
  }

  function attendanceMonthCacheKey(yearMonth) {
    return `${ATTENDANCE_MONTH_CACHE_PREFIX}_${currentAcademyId() || 'unknown'}_${clean(yearMonth)}`;
  }

  function getCachedAttendanceMonth(yearMonth) {
    const shared = global.OlliAttendanceData;
    if (shared && typeof shared.getCachedMonth === 'function') return shared.getCachedMonth(yearMonth);
    try {
      const cached = JSON.parse(localStorage.getItem(attendanceMonthCacheKey(yearMonth)) || 'null');
      return cached && Array.isArray(cached.attendance) ? cached.attendance : null;
    } catch (_) { return null; }
  }

  function cacheAttendanceMonth(yearMonth, rows) {
    try { localStorage.setItem(attendanceMonthCacheKey(yearMonth), JSON.stringify({ cached_at: new Date().toISOString(), attendance: rows || [] })); }
    catch (_) {}
  }

  function invalidateAttendanceMonth(value) {
    const yearMonth = clean(value).slice(0, 7);
    if (!yearMonth) return;
    try { localStorage.removeItem(attendanceMonthCacheKey(yearMonth)); } catch (_) {}
  }

  function activeStudents() {
    const elementary = typeof global.getStudentsByType === 'function' ? global.getStudentsByType('elementary') : [];
    const kinder = typeof global.getStudentsByType === 'function' ? global.getStudentsByType('kinder') : [];
    return [...(Array.isArray(elementary) ? elementary : []), ...(Array.isArray(kinder) ? kinder : [])]
      .filter((student) => {
        try {
          return typeof global.getStudentStatus !== 'function' || global.getStudentStatus(student) === 'active';
        } catch (_) {
          return true;
        }
      });
  }

  function parseTimes(value) {
    const found = [];
    clean(value).replace(/(?:오후\s*)?([1-7])\s*(?:시|:00)?/g, (_, hour) => {
      const time = Number(hour);
      if (!found.includes(time)) found.push(time);
      return '';
    });
    return found;
  }

  function legacyPairs(student) {
    const rawDay = clean(student && (student.lesson_day || student.lessonDay || student.class_day || student.classDay));
    const rawTime = clean(student && (student.lesson_time || student.lessonTime || student.class_time || student.classTime));
    const pairs = [];

    rawTime.split(/[·,\/|\n]+/).map(clean).filter(Boolean).forEach((part) => {
      const dayMatch = part.match(/([월화수목금토])/);
      const times = parseTimes(part);
      if (!dayMatch) return;
      times.forEach((time) => pairs.push({ weekday: DAYS.indexOf(dayMatch[1]) + 1, time_slot: time }));
    });

    if (!pairs.length) {
      const days = DAYS.filter((day) => rawDay.includes(day));
      const times = parseTimes(rawTime);
      if (days.length === 1) {
        times.forEach((time) => pairs.push({ weekday: DAYS.indexOf(days[0]) + 1, time_slot: time }));
      } else if (days.length > 1 && days.length === times.length) {
        days.forEach((day, index) => pairs.push({ weekday: DAYS.indexOf(day) + 1, time_slot: times[index] }));
      } else {
        days.forEach((day) => times.forEach((time) => pairs.push({ weekday: DAYS.indexOf(day) + 1, time_slot: time })));
      }
    }

    const seen = new Set();
    return pairs.filter((pair) => {
      const key = `${pair.weekday}/${pair.time_slot}`;
      if (pair.weekday < 1 || pair.weekday > 6 || pair.time_slot < 1 || pair.time_slot > 7 || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async function rpc(name, payload) {
    if (typeof global.supabase !== 'function') throw new Error('시간표 서버 연결을 찾지 못했습니다.');
    const result = await global.supabase('POST', `rpc/${name}`, payload || {});
    const data = Array.isArray(result) && result.length === 1 ? result[0] : result;
    if (data && data.ok === false && data.full === true) {
      const error = new Error(data.message || '수업 정원이 가득 찼습니다.');
      error.capacityFull = true;
      error.canOverride = data.can_override === true;
      error.capacity = data.capacity;
      error.occupied = data.occupied;
      throw error;
    }
    if (data && data.ok === false) throw new Error(data.message || '시간표 요청을 처리하지 못했습니다.');
    return data || {};
  }

  function contextPayload(extra) {
    const academyId = currentAcademyId();
    const sessionToken = currentSessionToken();
    if (!academyId) throw new Error('현재 학원 정보를 찾지 못했습니다. 다시 로그인해 주세요.');
    if (!sessionToken) throw new Error('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.');
    return Object.assign({ p_session_token: sessionToken, p_academy_id: academyId }, extra || {});
  }

  async function getStudentLifecycle(studentId) {
    return rpc('olli_student_lifecycle_get',contextPayload({p_student_id:clean(studentId)}));
  }
  async function submitStudentLifecycle(options) {
    return rpc('olli_student_lifecycle_submit',contextPayload({
      p_student_id:clean(options.studentId),p_target_status:clean(options.targetStatus),
      p_effective_date:clean(options.effectiveDate),p_release_seats:options.releaseSeats===true,
      p_expected_status:clean(options.expectedStatus),p_expected_changed_at:options.expectedChangedAt||null
    }));
  }
  async function undoStudentPause(studentId,expectedChangedAt) {
    return rpc('olli_student_lifecycle_undo_pause',contextPayload({p_student_id:clean(studentId),p_expected_changed_at:expectedChangedAt||null}));
  }
  async function cancelStudentLifecycle(studentId,requestId) {
    return rpc('olli_student_lifecycle_cancel',contextPayload({p_student_id:clean(studentId),p_request_id:clean(requestId)}));
  }

  async function loadSyncRevision() {
    return rpc('olli_schedule_sync_revision', contextPayload());
  }

  async function bootstrapLegacy() {
    const students = activeStudents()
      .filter((student) => clean(student && student.id))
      .map((student) => ({ student_id: clean(student.id), pairs: legacyPairs(student) }));
    return rpc('olli_schedule_bootstrap', contextPayload({ p_students: students }));
  }

  let legacyBootstrapAcademyId = '';
  let legacyBootstrapPromise = null;
  let legacyBootstrapPromiseAcademyId = '';

  async function ensureLegacyBootstrap() {
    const academyId = currentAcademyId();
    if (!academyId || legacyBootstrapAcademyId === academyId) return;
    if (legacyBootstrapPromise && legacyBootstrapPromiseAcademyId === academyId) {
      await legacyBootstrapPromise;
      return;
    }
    legacyBootstrapPromiseAcademyId = academyId;
    legacyBootstrapPromise = (async () => {
      await bootstrapLegacy();
      legacyBootstrapAcademyId = academyId;
    })();
    try {
      await legacyBootstrapPromise;
    } finally {
      if (legacyBootstrapPromiseAcademyId === academyId) {
        legacyBootstrapPromise = null;
        legacyBootstrapPromiseAcademyId = '';
      }
    }
  }

  async function loadCalendarRange(startDate, endDate) {
    const data = await rpc('olli_schedule_calendar_range', contextPayload({
      p_start_date: clean(startDate),
      p_end_date: clean(endDate || startDate)
    }));
    return Array.isArray(data.days) ? data.days : [];
  }

  async function setNormalClassDay(sessionDate, normalClass) {
    return rpc('olli_schedule_set_normal_class_day', contextPayload({
      p_session_date: clean(sessionDate),
      p_normal_class: !!normalClass
    }));
  }

  async function setAcademyClosure(sessionDate,kind,expectedKind) {
    return rpc('olli_schedule_set_academy_closure',contextPayload({
      p_session_date:clean(sessionDate),p_kind:clean(kind),p_expected_kind:clean(expectedKind)
    }));
  }

  async function loadAvailabilityHorizon(startDate, endDate) {
    const data = await rpc('olli_schedule_availability_horizon', contextPayload({
      p_start_date: clean(startDate),
      p_end_date: clean(endDate)
    }));
    return normalizeClassLayoutData(data);
  }

  // Retry transient read-only metadata failures once. Never persist empty
  // badges as if the server had confirmed they were not new.
  async function loadRecentCardBadges() {
    const payload = contextPayload();
    try {
      return await rpc('olli_schedule_recent_card_badges', payload);
    } catch (firstError) {
      console.warn('시간표 신규 카드 첫 조회 실패, 재시도합니다:', firstError);
      try {
        return await rpc('olli_schedule_recent_card_badges', payload);
      } catch (retryError) {
        console.warn('시간표 신규 카드 재조회 실패:', retryError);
        return { enrollments: [], pickups: [], load_failed: true };
      }
    }
  }

  async function loadWeek(weekStart) {
    const requestedAcademyId = currentAcademyId();
    const requestedSession = currentSessionToken();
    const assertCurrentContext = () => {
      if (requestedAcademyId !== currentAcademyId() || requestedSession !== currentSessionToken()) {
        throw new Error('학원 또는 세션이 변경되어 이전 시간표 조회를 취소했습니다.');
      }
    };
    await ensureLegacyBootstrap();
    assertCurrentContext();
    await rpc('olli_schedule_apply_due', contextPayload());
    assertCurrentContext();
    const start = clean(weekStart);
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(start) ? new Date(`${start}T00:00:00`) : new Date();
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + 5);
    const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;
    const attendanceOverridesPromise = loadAttendanceOverridesRange(start, end).catch((error) => {
      console.warn('시간표 결석 상태 조회 실패:', error);
      return [];
    });
    const [data, kinderLayout, calendarDays, teacherContext, memoContext, teacherOverrideContext, pickupDropoffContext, recentCardBadges, pickupDayCancellations] = await Promise.all([
      rpc('olli_schedule_week', contextPayload({ p_week_start: weekStart })),
      rpc('olli_schedule_kinder_class_layouts', contextPayload()),
      loadCalendarRange(start, end),
      rpc('olli_schedule_class_teacher_context', contextPayload()),
      rpc('olli_schedule_cell_memos_week_v2', contextPayload({ p_week_start: start })),
      loadTeacherOverridesRange(start, end),
      rpc('olli_schedule_pickup_dropoff_flags', contextPayload({ p_start_date: start, p_end_date: end })).catch((error) => {
        console.warn('픽업 하원 표시 조회 실패:', error);
        return null;
      }),
      loadRecentCardBadges(),
      rpc('olli_schedule_pickup_day_cancellations_v2', contextPayload({p_start_date:start,p_end_date:end})).catch(error => {
        console.warn('당일 픽업 취소 상태 조회 실패:', error);
        return null;
      })
    ]);
    assertCurrentContext();
    normalizeClassLayoutData(data);
    data.kinder_class_merges = Array.isArray(kinderLayout && kinderLayout.merged_slots)
      ? kinderLayout.merged_slots
      : [];
    data.calendar_days = calendarDays;
    data.class_teachers = Array.isArray(teacherContext && teacherContext.assignments) ? teacherContext.assignments : [];
    data.teacher_members = Array.isArray(teacherContext && teacherContext.teachers) ? teacherContext.teachers : [];
    data.teacher_overrides = Array.isArray(teacherOverrideContext && teacherOverrideContext.overrides) ? teacherOverrideContext.overrides : [];
    data.cell_memos = Array.isArray(memoContext && memoContext.memos) ? memoContext.memos : (Array.isArray(data.cell_memos) ? data.cell_memos : []);
    const pickupDirectionsUnavailable = !Array.isArray(pickupDropoffContext?.flags);
    const cachedWeek = pickupDirectionsUnavailable ? getCachedWeek(weekStart) : null;
    const pickupDropoffMap = new Map(
      (Array.isArray(pickupDropoffContext && pickupDropoffContext.flags) ? pickupDropoffContext.flags : [])
        .map((item) => [clean(item && item.id), {
          isDropoff:item && item.is_dropoff === true,
          dropoffLabel:clean(item && item.dropoff_label),
          dropoffTime:clean(item && item.dropoff_time),
          pickupScope:clean(item && item.pickup_scope) || 'weekly'
        }])
    );
    // Presentation-only badge metadata. Keep the existing week RPC and all
    // schedule/pickup write paths unchanged.
    data.recent_card_badges = {
      enrollments: Array.isArray(recentCardBadges?.enrollments) ? recentCardBadges.enrollments : [],
      pickups: Array.isArray(recentCardBadges?.pickups) ? recentCardBadges.pickups : []
    };
    data.recent_card_badges_unavailable = recentCardBadges?.load_failed === true;
    const cancellationReadFailed = !Array.isArray(pickupDayCancellations?.cancellations);
    data.pickup_day_cancellations_unavailable = cancellationReadFailed || pickupDirectionsUnavailable;
    data.pickup_day_cancellations = cancellationReadFailed
      ? (getCachedWeek(weekStart)?.pickup_day_cancellations || [])
      : pickupDayCancellations.cancellations;
    data.pickups = (Array.isArray(data.pickups) ? data.pickups : []).map((item) => {
      const cachedPickup = cachedWeek?.pickups?.find(row => clean(row.id) === clean(item && item.id));
      const dropoff = pickupDropoffMap.get(clean(item && item.id)) || (cachedPickup ? {
        isDropoff:cachedPickup.is_dropoff, dropoffLabel:cachedPickup.dropoff_label,
        dropoffTime:cachedPickup.dropoff_time, pickupScope:cachedPickup.pickup_scope
      } : {});
      return {
        ...item,
        pickup_direction_unknown:pickupDirectionsUnavailable && !cachedPickup,
        is_dropoff:dropoff.isDropoff === true,
        dropoff_label:clean(dropoff.dropoffLabel),
        dropoff_time:clean(dropoff.dropoffTime),
        pickup_scope:clean(dropoff.pickupScope) || 'weekly'
      };
    });
    const attendanceOverrides = await attendanceOverridesPromise;
    assertCurrentContext();
    data.attendance_overrides = Array.isArray(attendanceOverrides) ? attendanceOverrides : [];
    // A failed badge read must not replace the last verified week cache.
    if (!data.recent_card_badges_unavailable && !data.pickup_day_cancellations_unavailable) cacheWeek(weekStart, data);
    return data;
  }

  async function syncLegacyStudents() {
    const result = await bootstrapLegacy();
    legacyBootstrapAcademyId = currentAcademyId();
    return result;
  }

  async function executeScheduleAction(action, params, capacityOverride = null) {
    const result = capacityOverride
      ? await rpc('olli_schedule_register_over_capacity', contextPayload({
        p_action: action, p_params: params || {},
        p_expected_capacity: capacityOverride.capacity, p_expected_occupancy: capacityOverride.occupied
      }))
      : await rpc('olli_schedule_execute', contextPayload({
        p_action: action,
        p_params: params || {}
      }));
    if (params?.student_id && ['change','remove_enrollment','add_enrollment'].includes(action)) {
      try { global.dispatchEvent(new CustomEvent('olli:schedule-changed', { detail: {
        studentId: params.student_id, effectiveDate: clean(result && result.effective_date) || params.effective_date, source: 'pc_timetable'
      } })); } catch (_) {}
    }
    return result;
  }

  async function setSessionOrder(studentId, enrollmentId, sessionOrder, effectiveDate) {
    return executeScheduleAction('set_session_order', {
      student_id: studentId,
      enrollment_id: enrollmentId,
      session_order: Number(sessionOrder),
      effective_date: effectiveDate || new Date().toISOString().slice(0, 10)
    });
  }

  async function setClassTeacher(division, weekday, timeSlot, classGroup, teacherMemberId) {
    return rpc('olli_schedule_set_class_teacher', contextPayload({
      p_division: clean(division),
      p_weekday: Number(weekday),
      p_time_slot: Number(timeSlot),
      p_class_group: clean(classGroup || 'A').toUpperCase(),
      p_teacher_member_id: clean(teacherMemberId) || null
    }));
  }

  async function loadTeacherOverridesRange(startDate, endDate) {
    return rpc('olli_schedule_teacher_overrides_range', contextPayload({
      p_start_date: clean(startDate),
      p_end_date: clean(endDate || startDate)
    }));
  }

  async function setTeacherOverride(sessionDate, division, timeSlot, classGroup, teacherMemberId, reason) {
    return rpc('olli_schedule_set_teacher_override', contextPayload({
      p_session_date: clean(sessionDate),
      p_division: clean(division),
      p_time_slot: Number(timeSlot),
      p_class_group: clean(classGroup || 'A').toUpperCase(),
      p_teacher_member_id: clean(teacherMemberId) || null,
      p_reason: clean(reason) || 'teacher_absence'
    }));
  }

  async function loadTeacherWorkDay(date) {
    return rpc('olli_teacher_work_day_get',contextPayload({p_date:clean(date)}));
  }

  async function saveTeacherWorkDay(date,revision,changes) {
    return rpc('olli_teacher_work_day_save',contextPayload({
      p_date:clean(date),p_expected_revision:revision,p_changes:changes
    }));
  }

  async function saveCellMemo(division, sessionDate, timeSlot, note, classGroup, memoId) {
    return rpc('olli_schedule_save_cell_memo_v3', contextPayload({
      p_division: clean(division),
      p_session_date: clean(sessionDate),
      p_time_slot: Number(timeSlot),
      p_note: note || '',
      p_class_group: clean(classGroup || 'A').toUpperCase() === 'B' ? 'B' : 'A',
      p_memo_id: clean(memoId) || null
    }));
  }

  async function changeSchedule(options) {
    return executeScheduleAction('change', {
      student_id: options.studentId,
      source_enrollment_id: options.sourceEnrollmentId || null,
      target_weekday: Number(options.targetWeekday),
      target_time_slot: Number(options.targetTimeSlot),
      target_class_group: options.targetClassGroup || 'A',
      effective_date: options.effectiveDate,
      change_type: options.changeType,
      allow_wait: options.allowWait !== false
    }, options.capacityOverride || null);
  }

  async function postponeFirstClass(enrollmentId, newStartDate) {
    return rpc('olli_schedule_postpone_first_class', contextPayload({
      p_enrollment_id: enrollmentId,
      p_new_start_date: newStartDate
    }));
  }

  async function previewTrialFeedback(trialSessionId) {
    return rpc('olli_trial_feedback_preview', contextPayload({
      p_trial_session_id: trialSessionId
    }));
  }

  async function linkTrialFeedback(trialSessionId, studentId) {
    return rpc('olli_trial_feedback_link_student', contextPayload({
      p_trial_session_id: trialSessionId, p_student_id: studentId
    }));
  }

  async function resolveWaitlist(waitlistId, action, effectiveDate) {
    return executeScheduleAction('resolve_waitlist', {
      waitlist_id: waitlistId,
      action,
      effective_date: effectiveDate || new Date().toISOString().slice(0, 10)
    });
  }

  async function addMakeup(studentId, sessionDate, timeSlot, note, classGroup, capacityOverride = null) {
    return executeScheduleAction('add_one_time', {
      student_id: studentId,
      session_date: sessionDate,
      time_slot: Number(timeSlot),
      class_group: classGroup || 'A',
      note: note || ''
    }, capacityOverride);
  }

  async function temporaryMove(options) {
    const result = await rpc('olli_schedule_temporary_move_v1', contextPayload({
      p_student_id: options.studentId,
      p_source_enrollment_id: options.sourceEnrollmentId,
      p_source_date: options.sourceDate,
      p_source_time: Number(options.sourceTime),
      p_source_group: options.sourceGroup || 'A',
      p_target_date: options.targetDate,
      p_target_time: Number(options.targetTime),
      p_target_group: options.targetGroup || 'A'
    }));
    invalidateAttendanceMonth(options.sourceDate);
    if (clean(options.targetDate).slice(0,7) !== clean(options.sourceDate).slice(0,7)) {
      invalidateAttendanceMonth(options.targetDate);
    }
    return result;
  }

  async function cancelTemporaryMove(options) {
    const result = await rpc('olli_schedule_cancel_temporary_move_v1', contextPayload({
      p_one_time_session_id: options.sessionId,
      p_return_date: options.sourceDate,
      p_return_time: Number(options.sourceTime),
      p_return_group: options.sourceGroup || 'A'
    }));
    invalidateAttendanceMonth(options.sourceDate);
    if (clean(options.targetDate).slice(0,7) !== clean(options.sourceDate).slice(0,7)) {
      invalidateAttendanceMonth(options.targetDate);
    }
    return result;
  }

  async function addWaitlist(options) {
    return executeScheduleAction('add_waitlist', {
      student_id: options.studentId,
      target_weekday: Number(options.targetWeekday),
      target_time_slot: Number(options.targetTimeSlot),
      target_class_group: options.targetClassGroup || 'A',
      effective_date: options.effectiveDate
    });
  }

  async function addGuestEntry(options) {
    if (options.capacityOverride && options.entryType === 'trial') {
      return executeScheduleAction('guest_trial', {
        guest_name: clean(options.guestName), division: clean(options.division),
        session_date: clean(options.sessionDate), time_slot: Number(options.timeSlot),
        class_group: options.classGroup || 'A'
      }, options.capacityOverride);
    }
    return rpc('olli_schedule_add_guest_entry', contextPayload({
      p_guest_name: clean(options.guestName),
      p_division: clean(options.division),
      p_entry_type: clean(options.entryType),
      p_session_date: clean(options.sessionDate),
      p_time_slot: Number(options.timeSlot),
      p_class_group: options.classGroup || 'A'
    }));
  }

  async function updateOneTimeSession(oneTimeSessionId, options) {
    const item = options || {};
    return rpc('olli_schedule_update_one_time_session', contextPayload({
      p_one_time_session_id: oneTimeSessionId,
      p_session_date: clean(item.sessionDate) || null,
      p_time_slot: Number(item.timeSlot) || null,
      p_class_group: clean(item.classGroup) || null
    }));
  }

  async function updateWaitlistTarget(waitlistId, options) {
    const item = options || {};
    return rpc('olli_schedule_update_waitlist_target', contextPayload({
      p_waitlist_id: waitlistId,
      p_target_weekday: Number(item.targetWeekday) || null,
      p_target_time_slot: Number(item.targetTimeSlot) || null,
      p_target_class_group: clean(item.targetClassGroup) || null,
      p_desired_effective_date: clean(item.desiredEffectiveDate) || null
    }));
  }

  async function changeMakeupDate(oneTimeSessionId, sessionDate) {
    return updateOneTimeSession(oneTimeSessionId, { sessionDate });
  }

  async function cancelMakeup(oneTimeSessionId) {
    return executeScheduleAction('cancel_one_time', { one_time_session_id: oneTimeSessionId });
  }

  async function cancelChange(changeId) {
    return executeScheduleAction('cancel_change', { change_id: changeId });
  }

  async function removeEnrollment(studentId, enrollmentId, effectiveDate) {
    return executeScheduleAction('remove_enrollment', {
      student_id: studentId,
      enrollment_id: enrollmentId,
      effective_date: effectiveDate
    });
  }

  async function splitClass(weekday, timeSlot, effectiveDate) {
    return executeScheduleAction('split_class', {
      weekday: Number(weekday),
      time_slot: Number(timeSlot),
      effective_date: clean(effectiveDate)
    });
  }

  async function mergeClass(weekday, timeSlot, effectiveDate) {
    return executeScheduleAction('merge_class', {
      weekday: Number(weekday),
      time_slot: Number(timeSlot),
      effective_date: clean(effectiveDate)
    });
  }

  async function splitKinderClass(weekday, timeSlot) {
    return rpc('olli_schedule_set_kinder_class_split', contextPayload({
      p_weekday: Number(weekday),
      p_time_slot: Number(timeSlot),
      p_split: true
    }));
  }

  async function mergeKinderClass(weekday, timeSlot) {
    return rpc('olli_schedule_set_kinder_class_split', contextPayload({
      p_weekday: Number(weekday),
      p_time_slot: Number(timeSlot),
      p_split: false
    }));
  }

  async function toggleAttendance(options) {
    const shared = global.OlliAttendanceData;
    if (shared && typeof shared.toggleAttendance === 'function') return shared.toggleAttendance(options);
    const result = await executeScheduleAction('toggle_attendance', {
      student_id: options.studentId,
      session_date: options.sessionDate,
      time_slot: Number(options.timeSlot),
      class_group: options.classGroup || 'A',
      session_kind: options.sessionKind || 'regular'
    });
    invalidateAttendanceMonth(options.sessionDate);
    return result;
  }

  async function setAttendance(options) {
    const shared = global.OlliAttendanceData;
    if (shared && typeof shared.setAttendance === 'function') return shared.setAttendance(options);
    const result = await executeScheduleAction('set_attendance', {
      student_id: options.studentId,
      session_date: options.sessionDate,
      time_slot: Number(options.timeSlot),
      class_group: options.classGroup || 'A',
      session_kind: options.sessionKind || 'regular',
      attended: !!options.present
    });
    invalidateAttendanceMonth(options.sessionDate);
    return result;
  }

  async function setAttendanceRegisterStatus(studentId, sessionDate, status) {
    const result = await rpc('olli_schedule_set_attendance_register_status', contextPayload({
      p_student_id: studentId,
      p_session_date: sessionDate,
      p_status: status
    }));
    invalidateAttendanceMonth(sessionDate);
    return result;
  }

  async function setAttendanceSessionStatus(options) {
    const result = await rpc('olli_schedule_set_attendance_session_status_v2', contextPayload({
      p_student_id: options.studentId,
      p_session_date: clean(options.sessionDate),
      p_session_kind: options.sessionKind === 'makeup' ? 'makeup' : 'regular',
      p_time_slot: Number(options.timeSlot),
      p_class_group: clean(options.classGroup || 'A').toUpperCase() === 'B' ? 'B' : 'A',
      p_status: clean(options.status)
    }));
    invalidateAttendanceMonth(options.sessionDate);
    return result;
  }

  async function loadAttendanceOverridesRange(startDate, endDate) {
    const data = await rpc('olli_schedule_attendance_session_overrides_range', contextPayload({
      p_start_date: clean(startDate),
      p_end_date: clean(endDate || startDate)
    }));
    return Array.isArray(data && data.overrides) ? data.overrides : [];
  }

  async function loadAttendanceMonth(yearMonth) {
    const value = /^\d{4}-\d{2}$/.test(clean(yearMonth)) ? `${clean(yearMonth)}-01` : new Date().toISOString().slice(0, 8) + '01';
    const monthDate = new Date(`${value}T00:00:00`);
    const endDate = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
    const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-${String(endDate.getDate()).padStart(2, '0')}`;
    const shared = global.OlliAttendanceData;
    const [baseRows, overrides] = await Promise.all([
      shared && typeof shared.loadMonth === 'function'
        ? shared.loadMonth(yearMonth)
        : rpc('olli_schedule_attendance_month', contextPayload({ p_month: value })).then((data) => Array.isArray(data.attendance) ? data.attendance : []),
      loadAttendanceOverridesRange(value, end)
    ]);
    const rows = (Array.isArray(baseRows) ? baseRows : []).concat(Array.isArray(overrides) ? overrides : []);
    cacheAttendanceMonth(value.slice(0, 7), rows);
    return rows;
  }

  async function savePickup(options) {
    return rpc('olli_schedule_save_pickup_v4', contextPayload({
      p_student_id: options.studentId,
      p_weekday: Number(options.weekday),
      p_class_time: Number(options.classTime),
      p_arrival_label: options.pickupLabel || null,
      p_pickup_time: options.pickupTime || null,
      p_dropoff_label: options.dropoffLabel || null,
      p_dropoff_time: options.dropoffTime || null,
      p_effective_date: options.effectiveDate,
      p_pickup_scope: options.pickupScope === 'daily' ? 'daily' : 'weekly'
    }));
  }

  async function savePickupArrival(pickupId, pickupLabel, pickupTime) {
    return rpc('olli_schedule_save_pickup_arrival', contextPayload({
      p_pickup_id: pickupId,
      p_pickup_label: pickupLabel,
      p_pickup_time: pickupTime
    }));
  }

  async function registerPickupDropoff(pickupId, dropoffLabel, dropoffTime) {
    return rpc('olli_schedule_register_pickup_dropoff_v2', contextPayload({
      p_pickup_id: pickupId,
      p_dropoff_label: dropoffLabel,
      p_dropoff_time: dropoffTime || null
    }));
  }

  async function removePickupArrival(pickupId) {
    return rpc('olli_schedule_remove_pickup_arrival', contextPayload({
      p_pickup_id: pickupId
    }));
  }

  async function removePickupDropoff(pickupId) {
    return rpc('olli_schedule_remove_pickup_dropoff', contextPayload({
      p_pickup_id: pickupId
    }));
  }

  async function updatePickup(pickupId, pickupTime, effectiveDate, mode) {
    return executeScheduleAction('update_pickup', {
      pickup_id: pickupId,
      pickup_time: pickupTime,
      effective_date: effectiveDate || new Date().toISOString().slice(0, 10),
      mode: mode === 'schedule' ? 'schedule' : 'edit'
    });
  }

  async function changePickup(options) {
    return rpc('olli_schedule_change_pickup_v2', contextPayload({
      p_pickup_id: options.pickupId,
      p_expected_from: options.expectedFrom,
      p_expected_to: options.expectedTo || null,
      p_target_date: options.targetDate,
      p_arrival_label: options.pickupLabel || null,
      p_pickup_time: options.pickupTime || null,
      p_dropoff_label: options.dropoffLabel || null,
      p_dropoff_time: options.dropoffTime || null,
      p_mode: options.mode
    }));
  }

  async function movePickup(pickupId, sourceDate, targetDate, targetClassTime) {
    return rpc('olli_schedule_move_pickup_v1', contextPayload({
      p_pickup_id: pickupId,
      p_source_date: sourceDate,
      p_target_date: targetDate,
      p_target_class_time: Number(targetClassTime)
    }));
  }

  async function setPickupDayCancellation(pickupId, pickupDate, direction, cancelled) {
    const result = await rpc('olli_schedule_set_pickup_day_cancelled_v2', contextPayload({
      p_pickup_id:pickupId, p_pickup_date:pickupDate, p_direction:direction, p_cancelled:cancelled === true
    }));
    if (result?.ok !== true) throw new Error('당일 픽업 취소 상태를 확인하지 못했습니다.');
    return result;
  }

  async function removePickup(pickupId, effectiveDate) {
    return executeScheduleAction('remove_pickup', {
      pickup_id: pickupId,
      effective_date: effectiveDate
    });
  }

  async function loadHistory(limit) {
    return rpc('olli_schedule_history_list', contextPayload({
      p_limit: Math.min(Math.max(Number(limit) || 50, 1), 100)
    }));
  }

  async function restoreHistory(transactionId) {
    return rpc('olli_schedule_restore_history', contextPayload({
      p_transaction_id: String(transactionId || '')
    }));
  }

  global.OlliTimetableService = Object.freeze({
    DAYS,
    activeStudents,
    currentAcademyId,
    loadSyncRevision,
    getStudentLifecycle,
    submitStudentLifecycle,
    cancelStudentLifecycle,
    undoStudentPause,
    legacyPairs,
    getCachedWeek,
    getCachedAttendanceMonth,
    loadWeek,
    loadCalendarRange,
    setNormalClassDay,
    setAcademyClosure,
    loadAvailabilityHorizon,
    syncLegacyStudents,
    changeSchedule,
    postponeFirstClass,
    linkTrialFeedback,
    previewTrialFeedback,
    resolveWaitlist,
    addMakeup,
    temporaryMove,
    cancelTemporaryMove,
    addWaitlist,
    addGuestEntry,
    updateOneTimeSession,
    updateWaitlistTarget,
    changeMakeupDate,
    cancelMakeup,
    cancelChange,
    removeEnrollment,
    splitClass,
    mergeClass,
    splitKinderClass,
    mergeKinderClass,
    toggleAttendance,
    setAttendance,
    setAttendanceRegisterStatus,
    setAttendanceSessionStatus,
    loadAttendanceMonth,
    savePickup,
    savePickupArrival,
    registerPickupDropoff,
    removePickupArrival,
    removePickupDropoff,
    updatePickup,
    changePickup,
    movePickup,
    removePickup,
    setPickupDayCancellation,
    loadHistory,
    restoreHistory,
    setSessionOrder,
    setClassTeacher,
    loadTeacherOverridesRange,
    setTeacherOverride,
    loadTeacherWorkDay,
    saveTeacherWorkDay,
    saveCellMemo
  });
})(window);
