function setupNotificationOnboardingOnce() {
  if (!('Notification' in window)) return;
  if (localStorage.getItem('olli_notification_onboarding_done') === '1') return;
  if (Notification.permission !== 'default') {
    localStorage.setItem('olli_notification_onboarding_done', '1');
    return;
  }

  const requestOnFirstGesture = async () => {
    document.removeEventListener('click', requestOnFirstGesture, true);
    document.removeEventListener('touchend', requestOnFirstGesture, true);

    try {
      const permission = await Notification.requestPermission();
      localStorage.setItem('olli_notification_onboarding_done', '1');
      if (permission === 'granted') {
        new Notification('올리', { body: '알림 설정이 완료되었습니다.', tag: 'olli-notification-ready' });
      }
    } catch (err) {
      console.warn('notification onboarding skipped:', err);
    }
  };

  document.addEventListener('click', requestOnFirstGesture, true);
  document.addEventListener('touchend', requestOnFirstGesture, true);
}

document.addEventListener('DOMContentLoaded', setupNotificationOnboardingOnce);

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function getCurrentYear() {
  return new Date().getFullYear();
}


function migrateStudentStorageIfNeeded() {
  try {
    const raw = localStorage.getItem(STUDENTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(item => item && item.id)) return;
    }

    const legacyElementaryRaw = localStorage.getItem('olli_elementary_students_v2');
    const legacyKinderRaw = localStorage.getItem('olli_kinder_students_v2');
    const legacyElementary = legacyElementaryRaw ? JSON.parse(legacyElementaryRaw) : [];
    const legacyKinder = legacyKinderRaw ? JSON.parse(legacyKinderRaw) : [];

    const next = [];
    if (Array.isArray(legacyElementary)) {
      legacyElementary.forEach(item => {
        const normalized = normalizeStudentObject(item, 'elementary');
        normalized.id = normalized.id || uid();
        next.push(normalized);
      });
    }
    if (Array.isArray(legacyKinder)) {
      legacyKinder.forEach(item => {
        const normalized = normalizeStudentObject(item, 'kinder');
        normalized.id = normalized.id || uid();
        next.push(normalized);
      });
    }

    if (next.length) {
      localStorage.setItem(STUDENTS_KEY, JSON.stringify(next));
    }
  } catch (e) {
    console.error('student storage migration error:', e);
  }
}

function normalizeStudentObject(item, fallbackType = 'elementary') {
  if (typeof item === 'string') {
    return {
      id: uid(), type: fallbackType, name: item, year: getCurrentYear(), month: '', day: '',
      enrolled_at: '', kindergarten: '', age: '', birth_year: '', school_entry_year: '', previous_division: '', division_changed_at: '', lesson_day: '', lesson_time: '', class_time: '', group: '', group_months: '', feedback_months: '', personality: '', school: '', grade: '', className: '', memoUpdatedAt: '', status: 'active', is_stat_only: false
    };
  }
  return {
    id: item?.id || uid(),
    type: item?.type || item?.division || fallbackType,
    name: item?.name || item?.student_name || '',
    year: Number(item?.year || getCurrentYear()),
    month: String(item?.month ?? '').trim(),
    day: String(item?.day ?? '').trim(),
    enrolled_at: item?.enrolled_at || '',
    kindergarten: item?.kindergarten || '',
    age: item?.age || '',
    birth_year: item?.birth_year || item?.birthYear || '',
    school_entry_year: item?.school_entry_year || item?.schoolEntryYear || '',
    previous_division: item?.previous_division || item?.previousDivision || '',
    division_changed_at: item?.division_changed_at || item?.divisionChangedAt || '',
    lesson_day: item?.lesson_day || item?.lessonDay || item?.class_day || '',
    lesson_time: item?.lesson_time || item?.lessonTime || item?.class_time || item?.classTime || '',
    class_time: item?.class_time || item?.classTime || item?.lesson_time || item?.lessonTime || '',
    group: item?.group || item?.group_no || '',
    group_months: elementaryGroupMonthsToText(item?.group_months || item?.feedback_months || item?.feedbackMonths || item?.groupFeedbackMonths || ''),
    feedback_months: elementaryGroupMonthsToText(item?.feedback_months || item?.group_months || item?.feedbackMonths || item?.groupFeedbackMonths || ''),
    personality: item?.personality || '',
    feedback_teacher: item?.feedback_teacher || '',
    school: item?.school || '',
    grade: item?.grade || '',
    className: item?.className || item?.class_no || '',
    memoUpdatedAt: item?.memoUpdatedAt || '',
    status: item?.status || 'active',
    is_stat_only: item?.is_stat_only === true || String(item?.is_stat_only || '').toLowerCase() === 'true',
    is_deleted: item?.is_deleted === true || String(item?.is_deleted || '').toLowerCase() === 'true',
    deleted_at: item?.deleted_at || '',
    deleted_by: item?.deleted_by || '',
    delete_reason: item?.delete_reason || item?.reason || '',
    withdrawn_at: item?.withdrawn_at || item?.withdrawal_at || item?.quit_at || '',
    paused_at: item?.paused_at || item?.pause_at || '',
    status_changed_at: item?.status_changed_at || '',
    updated_at: item?.updated_at || '',
    academy_id: item?.academy_id || (getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '')
  };
}

// Both platforms derive the displayed class teacher from the authoritative enrollment RPC.
function getOlliStudentScheduleTeacherName(enrollments) {
  const rows = Array.isArray(enrollments) ? enrollments : [];
  const first = rows.slice().sort((a, b) => {
    const aOrder = Number(a?.session_order);
    const bOrder = Number(b?.session_order);
    const aRank = aOrder === 1 ? 0 : (a?.session_order == null ? 1 : 2);
    const bRank = bOrder === 1 ? 0 : (b?.session_order == null ? 1 : 2);
    if (aRank !== bRank) return aRank - bRank;
    if (aRank === 2 && aOrder !== bOrder) return aOrder - bOrder;
    return Number(a?.weekday) - Number(b?.weekday)
      || Number(a?.time_slot) - Number(b?.time_slot)
      || String(a?.class_group || '').localeCompare(String(b?.class_group || ''));
  })[0];
  return String(first?.teacher_name || '').trim();
}

function getStudentsStorageKey() {
  const academyId = getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '';
  return academyId ? `${STUDENTS_KEY}_${academyId}` : STUDENTS_KEY;
}

let verifiedStudentRosterInMemory = null;

function getVerifiedStudentRosterInMemory(storageKey = getStudentsStorageKey()) {
  const snapshot = verifiedStudentRosterInMemory;
  if (!snapshot) return null;
  if (snapshot.storageKey !== storageKey || !window.OlliStorageCore?.AcademyContext?.isTokenCurrent(snapshot.token)) {
    verifiedStudentRosterInMemory = null;
    return null;
  }
  return snapshot.students;
}

function isStudentRosterQuotaError(error) {
  return error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || error?.code === 22 || error?.code === 1014;
}

function getAllStudents(options = {}) {
  try {
    const storageKey = getStudentsStorageKey();
    const memoryRoster = getVerifiedStudentRosterInMemory(storageKey);
    let raw = memoryRoster ? null : localStorage.getItem(storageKey);

    // 기존 단일 학원용 로컬 학생 데이터가 남아 있는 경우, 현재 학원 저장소로 1회 이동합니다.
    if (!memoryRoster && !raw && storageKey !== STUDENTS_KEY) {
      const legacyRaw = localStorage.getItem(STUDENTS_KEY);
      if (legacyRaw) {
        localStorage.setItem(storageKey, legacyRaw);
        raw = legacyRaw;
      }
    }

    const list = memoryRoster || (raw ? JSON.parse(raw) : []);
    if (!Array.isArray(list)) return [];

    const academyId = getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '';
    return list
      .map(item => normalizeStudentObject({ ...item, academy_id: item?.academy_id || academyId }, item?.type || 'elementary'))
      .filter(student => !academyId || !student.academy_id || student.academy_id === academyId)
      .filter(student => !isOlliSoftDeletedRow(student))
      .filter(student => options.includeStatOnly === true || student.is_stat_only !== true);
  } catch {
    return [];
  }
}

function setAllStudents(list, options = {}) {
  const academyId = getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '';
  const normalized = Array.isArray(list)
    ? list
        .map(item => normalizeStudentObject({ ...item, academy_id: item?.academy_id || academyId }, item?.type || 'elementary'))
        .filter(student => !isOlliSoftDeletedRow(student))
    : [];
  // 일반 학생 정보 수정으로 통계 전용 학생이 로컬 캐시에서 사라지지 않게 합니다.
  // 서버 전체 목록을 다시 읽을 때는 replaceStatOnly로 서버 값을 최종 기준으로 사용합니다.
  const preservedStatOnly = options.replaceStatOnly === true
    ? []
    : getAllStudents({ includeStatOnly: true }).filter(student => student.is_stat_only === true);
  const existingIds = new Set(normalized.map(student => String(student.id || '')));
  const safeList = normalized.concat(preservedStatOnly.filter(student => !existingIds.has(String(student.id || ''))));
  const storageKey = getStudentsStorageKey();
  try {
    localStorage.setItem(storageKey, JSON.stringify(safeList));
    verifiedStudentRosterInMemory = null;
  } catch (error) {
    if (options.keepVerifiedRosterInMemory && academyId && isStudentRosterQuotaError(error)) {
      const token = window.OlliStorageCore?.AcademyContext?.captureToken();
      if (token?.academyId === academyId) {
        verifiedStudentRosterInMemory = { storageKey, token, students: safeList };
      }
    }
    throw error;
  }
}

function getStudentsByType(type) {
  return getAllStudents().filter(student => student.type === type);
}

function saveStudent(student, options = {}) {
  const academyId = getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '';
  const safeStudent = normalizeStudentObject({ ...student, academy_id: student?.academy_id || academyId }, student?.type || 'elementary');
  unmarkDeletedStudentId(safeStudent.id);
  const list = getAllStudents();
  const idx = list.findIndex(item => item.id === safeStudent.id);
  if (idx === -1) list.push(safeStudent);
  else list[idx] = safeStudent;
  setAllStudents(list, { keepVerifiedRosterInMemory: options.keepVerifiedRosterInMemory === true });
  if (options.skipRemote) return Promise.resolve(safeStudent);
  return saveStudentToSupabase(safeStudent);
}

function findStudentById(id) {
  return getAllStudents().find(student => student.id === id) || null;
}

function getStudentStatus(student) {
  const raw = String(student?.status || '').trim().toLowerCase();
  if (['paused', 'pause', 'rest', '휴원', '휴원생'].includes(raw)) return 'paused';
  if (['withdrawn', 'withdraw', 'quit', '퇴원', '퇴원생'].includes(raw)) return 'withdrawn';
  if (['inactive', 'deleted', 'removed', '삭제'].includes(raw)) return 'inactive';
  return 'active';
}

function getStudentStatusLabel(student) {
  const status = getStudentStatus(student);
  if (status === 'paused') return '휴원';
  if (status === 'withdrawn') return '퇴원';
  return '';
}

function getStudentStatusRank(student) {
  const status = getStudentStatus(student);
  if (status === 'paused') return 1;
  if (status === 'withdrawn') return 2;
  return 0;
}

function getCurrentMonthNumber() {
  return new Date().getMonth() + 1;
}

function getOlliAcademicYear(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getFullYear();
  return (d.getMonth() + 1) >= 3 ? year : year - 1;
}

function inferOlliBirthYearFromAge(age, date = new Date()) {
  const n = Number(String(age || '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '';
  return date.getFullYear() - n + 1;
}

function inferOlliSchoolEntryYearFromGrade(grade, date = new Date()) {
  const n = Number(String(grade || '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '';
  return getOlliAcademicYear(date) - n + 1;
}

function getElementaryAgeFromGrade(grade) {
  const n = Number(String(grade || '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n < 1 || n > 6) return '';
  return String(n + 7);
}

function normalizeElementaryGradeValue(value) {
  const n = Number(String(value || '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n < 1 || n > 6) return '';
  return String(n);
}

function formatElementaryGradeInputValue(value) {
  const grade = normalizeElementaryGradeValue(value);
  return grade ? `${grade}학년` : '';
}

function formatElementaryAgeInputValue(value) {
  const n = Number(String(value || '').replace(/[^0-9]/g, ''));
  return Number.isFinite(n) && n > 0 ? `${n}살` : '';
}

function focusElementaryGradeInput(input) {
  if (!input) return;
  input.value = normalizeElementaryGradeValue(input.value);
  requestAnimationFrame(() => {
    try { input.select(); } catch(e) {}
  });
}

function blurStudentElementaryGradeInput() {
  const gradeInput = document.getElementById('studentGradeInput');
  const grade = normalizeElementaryGradeValue(gradeInput?.value || '');
  if (gradeInput) gradeInput.value = formatElementaryGradeInputValue(grade);
  const ageInput = document.getElementById('studentElementaryAgeInput');
  if (ageInput) ageInput.value = formatElementaryAgeInputValue(getElementaryAgeFromGrade(grade));
}

function blurElementaryInfoGradeInput() {
  const gradeInput = document.getElementById('elementaryGradeInput');
  const grade = normalizeElementaryGradeValue(gradeInput?.value || '');
  if (gradeInput) gradeInput.value = formatElementaryGradeInputValue(grade);
  const ageInput = document.getElementById('elementaryAgeInput');
  if (ageInput) ageInput.value = formatElementaryAgeInputValue(getElementaryAgeFromGrade(grade));
}

function syncStudentElementaryAgeFromGrade() {
  const gradeInput = document.getElementById('studentGradeInput');
  const ageInput = document.getElementById('studentElementaryAgeInput');
  const grade = normalizeElementaryGradeValue(gradeInput?.value || '');
  if (ageInput) ageInput.value = formatElementaryAgeInputValue(getElementaryAgeFromGrade(grade));
}

function syncElementaryInfoAgeFromGrade() {
  const gradeInput = document.getElementById('elementaryGradeInput');
  const ageInput = document.getElementById('elementaryAgeInput');
  const grade = normalizeElementaryGradeValue(gradeInput?.value || '');
  if (ageInput) ageInput.value = formatElementaryAgeInputValue(getElementaryAgeFromGrade(grade));
}

function applyOlliStudentLifecycle(student, date = new Date()) {
  if (!student) return { student, changed: false };
  const next = { ...student };
  let changed = false;

  let age = Number(String(next.age || '').replace(/[^0-9]/g, ''));
  let grade = Number(String(next.grade || '').replace(/[^0-9]/g, ''));

  // 나이 자동 갱신은 유치부에만 적용합니다.
  if (next.type === 'kinder') {
    let birthYear = Number(next.birth_year);
    if ((!birthYear || !Number.isFinite(birthYear)) && age > 0) {
      birthYear = inferOlliBirthYearFromAge(age, date);
      next.birth_year = String(birthYear);
      changed = true;
    }

    if (birthYear && Number.isFinite(birthYear)) {
      const expectedAge = date.getFullYear() - birthYear + 1;
      if (expectedAge > 0 && expectedAge < 30 && String(next.age || '') !== String(expectedAge)) {
        next.age = String(expectedAge);
        changed = true;
      }
    }
  }

  if (next.type === 'elementary') {
    let entryYear = Number(next.school_entry_year);
    if ((!entryYear || !Number.isFinite(entryYear)) && grade >= 1 && grade <= 6) {
      entryYear = inferOlliSchoolEntryYearFromGrade(grade, date);
      next.school_entry_year = String(entryYear);
      changed = true;
    }
    if (entryYear && Number.isFinite(entryYear)) {
      const expectedGrade = getOlliAcademicYear(date) - entryYear + 1;
      if (expectedGrade >= 1 && expectedGrade <= 6 && String(next.grade || '') !== String(expectedGrade)) {
        next.grade = String(expectedGrade);
        changed = true;
      }
    }

    const expectedAge = getElementaryAgeFromGrade(next.grade);
    if (expectedAge && String(next.age || '') !== expectedAge) {
      next.age = expectedAge;
      changed = true;
    }

    // 초등부의 기존 반 정보는 UI에서 사용하지 않아도 과거 데이터 보존을 위해 유지합니다.
  }

  return { student: next, changed };
}

function getKinderElementaryTransferCandidates(date = new Date()) {
  if ((date.getMonth() + 1) < 3) return [];
  return getStudentsByType('kinder').filter(student => {
    if (getStudentStatus(student) !== 'active') return false;
    const adjusted = applyOlliStudentLifecycle(student, date).student;
    return Number(adjusted?.age) >= 8;
  });
}

let olliStudentLifecycleSyncInFlight = false;
async function syncOlliStudentLifecycleAfterLoad() {
  if (olliStudentLifecycleSyncInFlight) return;
  olliStudentLifecycleSyncInFlight = true;
  try {
    const now = new Date();
    const current = getAllStudents();
    const changed = [];
    const next = current.map(student => {
      const result = applyOlliStudentLifecycle(student, now);
      if (result.changed) changed.push(result.student);
      return result.student;
    });
    if (!changed.length) return;
    setAllStudents(next);

    // 기준값과 갱신된 나이/학년을 서버에도 저장해 다른 기기에서도 동일하게 보이도록 합니다.
    if (isSupabaseConfigured()) {
      for (const student of changed) {
        try {
          await ensureStudentSavedToSupabase(student);
        } catch (err) {
          console.warn('학생 연도 자동 갱신 서버 저장 보류:', student?.name || student?.id || '', err?.message || err);
        }
      }
    }
  } finally {
    olliStudentLifecycleSyncInFlight = false;
  }
}

function getElementaryCycleGroups(students = getStudentsByType('elementary')) {
  const groups = [...new Set(
    students
      .filter(student => getStudentStatus(student) === 'active')
      .map(student => Number(student.group))
      .filter(group => Number.isFinite(group) && group > 0)
  )];
  return groups.sort((a, b) => a - b);
}

function getRotatingElementaryGroupRank(student, groups = null) {
  const groupNumber = Number(student?.group);
  const activeGroups = groups || getElementaryCycleGroups();

  if (!Number.isFinite(groupNumber) || !activeGroups.includes(groupNumber)) return 999;
  if (!activeGroups.length) return 999;

  // 3월을 첫 번째 그룹(A/1그룹)의 기준월로 잡습니다.
  // 예: A,B,C 3개 그룹이면 3월 A → 4월 B → 5월 C → 6월 A 순서입니다.
  const baseMonth = 3;
  const currentMonth = getCurrentMonthNumber();
  const topIndex = ((currentMonth - baseMonth) % activeGroups.length + activeGroups.length) % activeGroups.length;
  const groupIndex = activeGroups.indexOf(groupNumber);

  return (groupIndex - topIndex + activeGroups.length) % activeGroups.length;
}

function getKinderAgeRank(student) {
  const age = Number(student?.age);
  return Number.isFinite(age) && age > 0 ? age : 999;
}

