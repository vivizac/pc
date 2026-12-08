function openKinderTransferModal() {
  const modal = document.getElementById('kinderTransferModal');
  const list = document.getElementById('kinderTransferList');
  if (!modal || !list) return;
  const candidates = getKinderElementaryTransferCandidates();
  list.innerHTML = candidates.length
    ? candidates.map(student => {
        const meta = [student.kindergarten || '', student.age ? `${student.age}세` : '', getStudentTeacherDisplay(student)].filter(Boolean).join(' / ');
        return `<div class="kinderTransferRow">
          <div><div class="kinderTransferName">${escapeHtml(student.name || '')}</div><div class="kinderTransferMeta">${escapeHtml(meta)}</div></div>
          <button type="button" class="kinderTransferMoveBtn" onclick="transferKinderToElementary('${escapeTemplateLiteral(student.id)}')">초등부로 이동</button>
        </div>`;
      }).join('')
    : '<div class="recordEmpty">현재 이관 대상 학생이 없습니다.</div>';
  modal.style.display = 'flex';
}

function closeKinderTransferModal() {
  hideModalOnly('kinderTransferModal');
}

async function transferKinderToElementary(studentId) {
  const student = findStudentById(studentId);
  if (!student || student.type !== 'kinder') return;
  if (!confirm(`${student.name} 학생을 초등부로 이관할까요?\n\n기존 관찰·피드백 기록은 그대로 유지됩니다.`)) return;

  const now = new Date();
  const moved = {
    ...student,
    type: 'elementary',
    previous_division: 'kinder',
    division_changed_at: now.toISOString(),
    grade: '1',
    school_entry_year: String(getOlliAcademicYear(now)),
    age: getElementaryAgeFromGrade('1'),
    birth_year: '',
    school: '',
    className: '',
    group: '',
    group_months: '',
    feedback_months: ''
  };

  try {
    const savedStudent = await ensureStudentSavedToSupabase(moved);
    closeKinderTransferModal();
    showPushToast(`${savedStudent.name} 학생을 초등부로 이관했어요.`);

    currentRecordView = 'elementary';
    currentObservationView = 'elementary';
    updateRecordHeaderUI();
    await loadRecords('');

    // 이관 직후 초등부에서 새로 필요한 학교/반/그룹 정보를 바로 확인합니다.
    studentInfoModalTarget = savedStudent;
    openElementaryInfoModal();
  } catch (err) {
    alert(`초등부 이관에 실패했어요.\n\n${err?.message || err}`);
  }
}

function openStudentInfoById(studentId) {
  const student = typeof findStudentById === 'function' ? findStudentById(String(studentId || '')) : null;
  if (!student) return false;

  if (typeof closeElementaryRecordsMenu === 'function') closeElementaryRecordsMenu();
  studentInfoModalTarget = student;

  if ((student.type || 'elementary') === 'kinder') {
    if (typeof openKinderInfoModal !== 'function') return false;
    openKinderInfoModal();
  } else {
    if (typeof openElementaryInfoModal !== 'function') return false;
    openElementaryInfoModal();
  }
  return true;
}
if (typeof window !== 'undefined') window.openStudentInfoById = openStudentInfoById;

function handleStudentRowClick(event, studentId) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  const student = typeof findStudentById === 'function' ? findStudentById(studentId) : null;
  if (!student) return;

  if (studentSelectionMode) {
    const id = String(student.id || studentId || '');
    if (!id) return;
    if (selectedStudentIds.has(id)) selectedStudentIds.delete(id);
    else selectedStudentIds.add(id);
    const row = event && event.currentTarget;
    if (row && row.classList) row.classList.toggle('studentRowSelected', selectedStudentIds.has(id));
    if (typeof updateRecordHeaderUI === 'function') updateRecordHeaderUI();
    return;
  }

  if (typeof closeElementaryRecordsMenu === 'function') closeElementaryRecordsMenu();
  studentInfoModalTarget = student;
  if ((student.type || 'elementary') === 'kinder') {
    if (typeof openKinderInfoModal === 'function') openKinderInfoModal();
  } else if (typeof openElementaryInfoModal === 'function') {
    openElementaryInfoModal();
  }
}


// Attendance student lifecycle controls live above Cancel/Save in the phone info sheet.
// The click handler resolves the current sheet target, never a stale long-press selection.
function renderPhoneStudentInfoManagementControls(student, division) {
  const type = division === 'kinder' ? 'kinder' : 'elementary';
  const status = typeof getStudentStatus === 'function' ? getStudentStatus(student) : String(student?.status || 'active');
  const actions = [['paused', '휴원'], ['withdrawn', '퇴원'], ['active', '재등록']];
  const statusButtons = actions.map(([action, label]) => {
    const disabled = action === 'active' ? status === 'active'
      : action === 'paused' ? status !== 'active' : status === 'withdrawn';
    return `<button type="button" class="pcStudentInfoManagementBtn"${disabled ? ' disabled' : ''} onclick="handlePhoneStudentInfoManagementAction('${action}','${type}')">${label}</button>`;
  }).join('');
  return `<section class="pcStudentInfoManagement" aria-label="학생 관리">
    <div class="pcStudentInfoManagementLabel">학생 관리</div>
    <div class="pcStudentInfoManagementActions">${statusButtons}</div>
  </section>`;
}
// The destructive action stays after Cancel/Save; retain its original status handler.
function renderPhoneStudentInfoDeleteControl(division) {
  const type = division === 'kinder' ? 'kinder' : 'elementary';
  return `<button type="button" class="pcStudentInfoDeleteBtn" onclick="handlePhoneStudentInfoManagementAction('delete','${type}')">학생 삭제</button>`;
}
let phoneStudentInfoManagementBusy = false;
async function handlePhoneStudentInfoManagementAction(action, division) {
  if (phoneStudentInfoManagementBusy) return false;
  const type = division === 'kinder' ? 'kinder' : 'elementary';
  const modal = document.getElementById(type === 'kinder' ? 'kinderInfoModal' : 'elementaryInfoModal');
  if (!modal || modal.style.display !== 'flex') return false;
  const target = typeof getStudentInfoModalTarget === 'function'
    ? getStudentInfoModalTarget(type)
    : (typeof studentInfoModalTarget !== 'undefined' ? studentInfoModalTarget : null);
  if (!target || (target.type || 'elementary') !== type) return false;
  const student = findStudentById(String(target.id || ''));
  if (!student || (student.type || 'elementary') !== type) return false;
  const status = getStudentStatus(student);
  const allowed = action === 'delete' ||
    (action === 'active' && status !== 'active') ||
    (action === 'paused' && status === 'active') ||
    (action === 'withdrawn' && status !== 'withdrawn');
  if (!allowed) return false;

  const question = action === 'delete'
    ? '삭제 시 통계에서 제외됩니다.\n실제 수업한 학생은 퇴원으로 처리해 주세요.'
    : `${student.name} 학생을 ${action === 'active' ? '재등록' : action === 'paused' ? '휴원' : '퇴원'} 처리할까요?\n저장하지 않은 학생정보 수정은 반영되지 않습니다.`;
  if (!confirm(question)) return false;

  phoneStudentInfoManagementBusy = true;
  try {
    const succeeded = action === 'delete'
      ? await deleteStudentById(String(student.id))
      : await updateStudentStatusById(action, String(student.id));
    if (!succeeded) return false;
    const openTarget = typeof getStudentInfoModalTarget === 'function' ? getStudentInfoModalTarget(type) : target;
    if (openTarget && String(openTarget.id) === String(student.id) && modal.style.display === 'flex') {
      if (type === 'kinder') closeKinderInfoModal();
      else closeElementaryInfoModal();
    }
    return true;
  } catch (error) {
    alert(`학생 상태 변경에 실패했습니다.\n${error?.message || error}`);
    return false;
  } finally {
    phoneStudentInfoManagementBusy = false;
  }
}

async function updateStudentStatusById(status, studentId) {
  const targetId = String(studentId || '').trim();
  if (!targetId) return false;
  const student = findStudentById(targetId);
  if (!student) return;

  const nextStatus = status === 'active' ? 'active' : status;
  const changedAt = new Date().toISOString();
  const statusDates = nextStatus === 'withdrawn'
    ? { withdrawn_at: changedAt, paused_at: '' }
    : (nextStatus === 'paused'
      ? { paused_at: changedAt, withdrawn_at: '' }
      : { withdrawn_at: '', paused_at: '' });

  const nextStudent = normalizeStudentObject({
    ...student,
    status: nextStatus,
    ...statusDates,
    status_changed_at: changedAt,
    updated_at: changedAt
  }, student.type || 'elementary');

  // Persist first: never close the student modal on a merely local status change.
  await updateStudentStatusInSupabase(nextStudent);
  await saveStudent(nextStudent, { skipRemote: true });
  clearPendingStudentStatus(targetId);

  if (nextStudent.type === 'elementary' || nextStudent.type === 'kinder') {
    const sectionState = recordStatusSectionOpenState[nextStudent.type];
    if (sectionState && (nextStatus === 'paused' || nextStatus === 'withdrawn')) {
      sectionState[nextStatus] = true;
    }
  }

  if (currentMemoStudent && String(currentMemoStudent.id) === String(nextStudent.id)) {
    currentMemoStudent = nextStudent;
  }

  const searchValue = document.getElementById('searchName')?.value.trim() || '';

  // 서버를 다시 읽기 전에 로컬 상태를 즉시 반영합니다.
  if (currentRecordView === 'elementary') renderElementaryRecords(searchValue);
  else if (currentRecordView === 'kinder') renderKinderRecords(searchValue);
  else if (currentRecordView === 'academy') renderRecordAcademyManagementDashboard();

  await loadRecords(searchValue);
  if (currentRecordView === 'academy') renderRecordAcademyManagementDashboard();
  return true;
}

async function deleteSelectedStudents() {
  const ids = Array.from(selectedStudentIds);
  if (!ids.length) return;
  const ok = confirm('삭제 시 통계에서 제외됩니다.\n실제 수업한 학생은 퇴원으로 처리해 주세요.');
  if (!ok) return;
  const studentSnapshotMap = new Map(getAllStudents().map(student => [String(student.id || ''), student]));
  const successIds = [];
  const failed = [];
  for (const id of ids) {
    try {
      await deactivateStudentInSupabase(id);
      successIds.push(String(id));
    } catch (err) {
      failed.push({ id: String(id), message: String(err && (err.message || err) || '알 수 없는 오류') });
    }
  }
  if (successIds.length) {
    const successSet = new Set(successIds);
    successIds.forEach(id => backupAndRemoveStudentLocalData(id, studentSnapshotMap.get(String(id)) || null));
    setAllStudents(getAllStudents().filter(item => !successSet.has(String(item.id))));
    successIds.forEach(id => unmarkDeletedStudentId(id));
  }
  if (failed.length) {
    alert(`학생 삭제 서버 저장에 실패했습니다. (${failed.length}명)\n저장 진단의 student_soft_delete 오류를 확인해 주세요.\n${failed[0].message}`);
  }
  studentSelectionMode = false;
  selectedStudentIds.clear();
  updateRecordHeaderUI();
  await loadRecords(document.getElementById('searchName')?.value.trim() || '');
}

async function deactivateStudentInSupabase(studentId) {
  if (!isSupabaseConfigured()) throw new Error('Supabase 설정이 없어 학생 삭제를 서버에 저장할 수 없습니다.');
  const id = String(studentId || '').trim();
  if (!id) throw new Error('학생 삭제 식별값이 없습니다.');
  const academyId = getOlliCurrentAcademyId();
  const deletedAt = new Date().toISOString();
  const deletedBy = String(localStorage.getItem('olli_current_member_id') || localStorage.getItem('olli_current_user_id') || localStorage.getItem('olli_current_member_name') || '').trim();
  try {
    if (typeof saveOlliData === 'function') {
      const result = await saveOlliData('student_soft_delete', {
        academyId,
        studentId: id,
        data: {
          is_deleted: true,
          deleted_at: deletedAt,
          deleted_by: deletedBy || null,
          delete_reason: 'student_deleted'
        },
        forceCommon: true,
        suppressQueue: true
      });
      if (result && result.serverSaved && result.verified) return result;
      if (result && result.pending) throw new Error('학생 삭제가 서버에 반영되지 않아 재전송 대기열에 남았습니다.');
    }
    throw new Error('student_soft_delete 공통 저장 응답을 확인하지 못했습니다. 직접 Supabase PATCH fallback은 사용하지 않습니다.');
  } catch (err) {
    if (typeof recordOlliStorageIssue === 'function') {
      recordOlliStorageIssue({
        feature: 'student_soft_delete',
        resource: 'students',
        operation: 'soft_delete',
        academy_id: academyId || null,
        student_id: id,
        message: err.message || err
      });
    }
    console.warn('student soft delete failed:', err.message || err);
    throw err;
  }
}

async function deleteStudentById(studentId) {
  const student = findStudentById(studentId);
  if (!student) return;
  try {
    await deactivateStudentInSupabase(studentId);
  } catch (err) {
    alert(`학생 삭제 서버 저장에 실패했습니다.\n명단에서 숨기지 않고 그대로 유지합니다.\n저장 진단의 student_soft_delete 오류를 확인해 주세요.\n${String(err && (err.message || err) || '')}`);
    return false;
  }
  setAllStudents(getAllStudents().filter(item => String(item.id) !== String(studentId)));
  unmarkDeletedStudentId(studentId);
  backupAndRemoveStudentLocalData(studentId, student);
  if (currentMemoStudent && currentMemoStudent.id === studentId) {
    currentMemoStudent = null;
    document.getElementById('studentMemoScreen').style.display = 'none';
    document.getElementById('recordRoomScreen').style.display = 'flex';
  }
  selectedStudentIds.delete(studentId);
  updateRecordHeaderUI();
  await loadRecords(document.getElementById('searchName')?.value.trim() || '');
  return true;
}

function isSupabaseConfigured() {
  return /^https?:\/\//.test(String(SUPABASE_URL || '')) && !String(SUPABASE_KEY || '').includes('요기');
}

function getOlliCurrentAcademyId() {
  return localStorage.getItem('olli_current_academy_id') || '';
}

function getOlliCurrentAcademyCode() {
  return localStorage.getItem('olli_current_academy_code') || '';
}

function getOlliCurrentAcademyName() {
  return localStorage.getItem('olli_current_academy_name') || '';
}

function getOlliCurrentAcademyRegion() {
  return localStorage.getItem('olli_current_academy_region') || '';
}

function appendOlliAcademyFilter(path) {
  const academyId = requireOlliAcademyId('학원 데이터 조회');
  return path + (String(path).includes('?') ? '&' : '?') + `academy_id=eq.${encodeURIComponent(academyId)}`;
}

function requireOlliAcademyId(actionLabel = '작업') {
  const academyId = getOlliCurrentAcademyId();
  if (!academyId) {
    throw new Error(`${actionLabel}을 할 수 없습니다. 현재 학원 ID가 없습니다. 다시 로그인해 주세요.`);
  }
  return academyId;
}

function addOlliAcademyToPayload(payload, actionLabel = '저장') {
  const academyId = requireOlliAcademyId(actionLabel);
  return { ...payload, academy_id: academyId };
}

function getOlliScopedAcademyId(actionLabel = '작업') {
  const academyId = (typeof settingsGetAcademyId === 'function' ? settingsGetAcademyId() : '') || getOlliCurrentAcademyId();
  if (!academyId) {
    throw new Error(`${actionLabel}을 할 수 없습니다. 현재 학원 ID가 없습니다. 다시 로그인해 주세요.`);
  }
  return academyId;
}

function buildOlliAcademyMemberPathById(memberId, actionLabel = '선생님 설정') {
  const id = String(memberId || '').trim();
  if (!id) throw new Error(`${actionLabel}을 할 수 없습니다. 선생님 ID가 없습니다.`);
  const academyId = getOlliScopedAcademyId(actionLabel);
  return `academy_members?id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`;
}

function getOlliSettingsRequestById(requestId) {
  const id = String(requestId || '').trim();
  if (!id) return null;
  return (olliSettingsState?.approvalRequests || []).find(request => String(request?.id || '') === id) || null;
}

async function ensureSettingsRequestBelongsToCurrentAcademy(requestId) {
  const id = String(requestId || '').trim();
  if (!id) throw new Error('승인 요청 ID가 없습니다.');
  const academyId = getOlliScopedAcademyId('선생님 승인 요청 확인');
  const academyCode = (typeof getOlliCurrentAcademyCode === 'function' ? getOlliCurrentAcademyCode() : '') || localStorage.getItem('olli_current_academy_code') || olliSettingsState?.academy?.academy_code || '';
  const cached = getOlliSettingsRequestById(id);

  if (cached) {
    const cachedAcademyId = String(cached.academy_id || '').trim();
    const cachedAcademyCode = String(cached.academy_code || cached.requested_academy_code || '').trim();
    if (cachedAcademyId && cachedAcademyId !== academyId) {
      throw new Error('현재 학원의 승인 요청이 아닙니다. 새로고침 후 다시 확인해 주세요.');
    }
    if (!cachedAcademyId && cachedAcademyCode && academyCode && cachedAcademyCode !== academyCode) {
      throw new Error('현재 학원의 승인 요청이 아닙니다. 새로고침 후 다시 확인해 주세요.');
    }
  }

  if (!isSupabaseConfigured()) return true;

  try {
    const rows = await supabase('GET', `teacher_approval_requests?select=id&academy_id=eq.${encodeURIComponent(academyId)}&id=eq.${encodeURIComponent(id)}&limit=1`);
    if (Array.isArray(rows) && rows.length) return true;
    if (cached && !String(cached.academy_id || '').trim()) return true;
    throw new Error('현재 학원의 승인 요청을 찾지 못했습니다.');
  } catch (err) {
    if (cached) return true;
    throw err;
  }
}


function getEnrolledAtFromStudent(student) {
  if (student?.enrolled_at) return student.enrolled_at;
  const y = Number(student?.year || getCurrentYear());
  const m = Number(student?.month || 0);
  const d = Number(student?.day || 0);
  if (!m || !d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function normalizeStudentDateInputValue(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const testDate = new Date(year, month - 1, day);
  if (testDate.getFullYear() !== year || testDate.getMonth() !== month - 1 || testDate.getDate() !== day) return null;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { year, month: mm, day: dd, enrolled_at: `${year}-${mm}-${dd}` };
}

function getStudentInfoDateValue(student) {
  const parsed = normalizeStudentDateInputValue(getEnrolledAtFromStudent(student));
  return parsed ? parsed.enrolled_at : '';
}

function getStudentInfoDatePartInputs(inputId) {
  const map = {
    elementaryInfoEnrolledAtInput: ['elementaryInfoYearInput', 'elementaryInfoMonthInput', 'elementaryInfoDayInput'],
    kinderInfoEnrolledAtInput: ['kinderInfoYearInput', 'kinderInfoMonthInput', 'kinderInfoDayInput']
  };
  const ids = map[inputId];
  if (!ids) return null;
  const [yearInput, monthInput, dayInput] = ids.map(id => document.getElementById(id));
  if (!yearInput || !monthInput || !dayInput) return null;
  return { yearInput, monthInput, dayInput };
}

function setStudentInfoDateInput(inputId, student) {
  const parts = getStudentInfoDatePartInputs(inputId);
  const parsed = normalizeStudentDateInputValue(getEnrolledAtFromStudent(student));
  if (parts) {
    parts.yearInput.value = parsed ? String(parsed.year) : '';
    parts.monthInput.value = parsed ? String(Number(parsed.month)) : '';
    parts.dayInput.value = parsed ? String(Number(parsed.day)) : '';
    return;
  }
  const input = document.getElementById(inputId);
  if (!input) return;
  input.value = parsed ? parsed.enrolled_at : '';
}

function readStudentInfoDateInput(inputId, fallbackStudent) {
  const parts = getStudentInfoDatePartInputs(inputId);
  let raw = '';
  if (parts) {
    const year = parts.yearInput.value.trim();
    const month = parts.monthInput.value.trim();
    const day = parts.dayInput.value.trim();
    raw = year && month && day ? `${year}-${month}-${day}` : '';
  } else {
    const input = document.getElementById(inputId);
    raw = input ? input.value : getEnrolledAtFromStudent(fallbackStudent);
  }
  if (!raw) {
    alert('등록 날짜를 입력해 주세요.');
    return null;
  }
  const parsed = normalizeStudentDateInputValue(raw);
  if (!parsed) {
    alert('등록 날짜를 올바르게 입력해 주세요.');
    return null;
  }
  return parsed;
}


function formatTeacherNameWithT(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const normalized = raw.replace(/\s+/g, ' ');
  return /T$/i.test(normalized) ? normalized : `${normalized}T`;
}

function getStudentTeacherDisplay(student) {
  return formatTeacherNameWithT(student?.__olli_timetable_teacher || '');
}

function normalizeLessonDayDisplay(value) {
  return String(value || '')
    .trim()
    .replace(/\s*,\s*/g, '·')
    .replace(/\s*·\s*/g, '·')
    .replace(/\s+/g, '');
}


function normalizeLessonTimeDisplay(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  const timeOrder = ['1시','2시','3시','4시','5시','6시','10시','11시','12시'];
  const rank = new Map(timeOrder.map((item, index) => [item, index]));
  const normalizeTimes = source => {
    const out = [];
    String(source || '').replace(/(?:오후\s*)?(1[0-2]|[1-9])\s*(?:시|:00)?/g, (_, hour) => {
      const label = `${Number(hour)}시`;
      if (!out.includes(label)) out.push(label);
      return '';
    });
    out.sort((a, b) => (rank.has(a) ? rank.get(a) : 999) - (rank.has(b) ? rank.get(b) : 999));
    return out;
  };
  const segments = raw.split(/[·,\/|\n]+/).map(value => String(value || '').trim()).filter(Boolean);
  const pairs = [];
  segments.forEach(segment => {
    const dayMatch = segment.match(/([월화수목금토일])(?:요일)?/);
    const times = normalizeTimes(segment);
    if (dayMatch && times.length) times.forEach(time => pairs.push(`${dayMatch[1]} ${time}`));
  });
  if (!pairs.length) {
    const compact = raw.replace(/\s+/g, '');
    const re = /([월화수목금토일])(?:요일)?(?:[:：\-~])?(?:오후)?([1-7])(?:시|:00)?/g;
    let match;
    while ((match = re.exec(compact)) !== null) pairs.push(`${match[1]} ${Number(match[2])}시`);
  }
  if (pairs.length) return [...new Set(pairs)].join(' · ');
  return normalizeTimes(raw).join(' · ');
}

function normalizeRecordInfoValue(...values) {
  for (const value of values) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      const joined = value.map(v => String(v || '').trim()).filter(Boolean).join('·');
      if (joined) return joined;
      continue;
    }
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function formatElementaryPersonalityDisplay(student) {
  let raw = normalizeRecordInfoValue(
    student?.personality,
    student?.personalityType,
    student?.personality_type,
    student?.tendency,
    student?.tendencyType,
    student?.tendency_type
  );
  // 성향은 실제 성향 입력값이 있을 때만 표시합니다.
  // 그룹값을 성향으로 대체하면 성향 미선택 학생에게 성향1/성향2처럼 잘못 표시됩니다.
  raw = String(raw || '').trim();
  if (!raw) return '';
  raw = raw.replace(/^성향\s*/g, '').replace(/반$/g, '').trim();
  return raw ? `성향${raw}` : '';
}

function formatElementaryGradeClassDisplay(student) {
  const grade = normalizeRecordInfoValue(student?.grade, student?.school_grade, student?.schoolGrade);
  return grade || '';
}

function formatElementaryLessonDayDisplay(student) {
  const raw = normalizeRecordInfoValue(
    student?.lesson_day,
    student?.lessonDay,
    student?.class_day,
    student?.classDay,
    student?.weekdays,
    student?.days
  );
  return normalizeLessonDayDisplay(raw) || '';
}

function formatElementarySchoolGuideDisplay(student) {
  const raw = normalizeRecordInfoValue(student?.school, student?.school_name, student?.schoolName);
  if (!raw) return '';
  return raw
    .replace(/\s*초등학교\s*$/g, '초')
    .replace(/\s*초등\s*$/g, '초')
    .replace(/\s*초교\s*$/g, '초')
    .trim();
}

function getStudentLessonDayOnlyFromProfile(student) {
  const normalize = value => {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    const days = [];
    raw
      .replace(/월요일/g, '월').replace(/화요일/g, '화').replace(/수요일/g, '수')
      .replace(/목요일/g, '목').replace(/금요일/g, '금').replace(/토요일/g, '토').replace(/일요일/g, '일')
      .replace(/\d{1,2}\s*시/g, ' ').replace(/\d{1,2}:\d{2}/g, ' ')
      .split(/[^월화수목금토일]+/)
      .forEach(part => String(part || '').split('').forEach(ch => {
        if ('월화수목금토일'.includes(ch) && !days.includes(ch)) days.push(ch);
      }));
    const order = ['월','화','수','목','금','토','일'];
    days.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return days.join('·');
  };
  const dayValue = student?.lesson_day || student?.lessonDay || student?.class_day || student?.classDay || student?.weekdays || student?.days || '';
  return normalize(dayValue) || normalize(student?.lesson_time || student?.lessonTime || student?.class_time || student?.classTime || '');
}

function getElementaryMetaText(student) {
  const personality = formatElementaryPersonalityDisplay(student);
  const school = formatElementarySchoolGuideDisplay(student);
  const gradeClass = formatElementaryGradeClassDisplay(student);
  const teacherName = getStudentTeacherDisplay(student) || '담임';
  const lessonDay = getStudentLessonDayOnlyFromProfile(student);
  const feedbackMonth = getElementaryGroupFeedbackMonthDisplay(student?.group, student);
  return [personality, school, gradeClass, teacherName, lessonDay, feedbackMonth].filter(Boolean).join(' / ');
}

function studentToSupabasePayload(student) {
  const academyId = requireOlliAcademyId('학생 저장');
  const academyName = getOlliCurrentAcademyName();
  const academyRegion = getOlliCurrentAcademyRegion();
  const payload = {
    id: student.id,
    academy_id: academyId,
    academy_name: academyName || null,
    academy_region: academyRegion || null,
    name: student.name,
    division: student.type === 'kinder' ? 'kinder' : 'elementary',
    enrolled_at: getEnrolledAtFromStudent(student),
    kindergarten: student.kindergarten || null,
    age: student.age ? Number(student.age) : null,
    birth_year: student.birth_year ? Number(student.birth_year) : null,
    school_entry_year: student.school_entry_year ? Number(student.school_entry_year) : null,
    previous_division: student.previous_division || null,
    division_changed_at: student.division_changed_at || null,
    lesson_day: student.lesson_day || student.lessonDay || null,
    lesson_time: normalizeLessonTimeDisplay(student.lesson_time || student.lessonTime || student.class_time || student.classTime || '') || null,
    group_no: student.group ? Number(student.group) : null,
    group_months: elementaryGroupMonthsToText(student.group_months || student.feedback_months || getElementaryGroupFeedbackMonths(student.group, student)) || null,
    feedback_months: elementaryGroupMonthsToText(student.feedback_months || student.group_months || getElementaryGroupFeedbackMonths(student.group, student)) || null,
    personality: student.personality || null,
    school: student.school || null,
    grade: student.grade ? Number(student.grade) : null,
    class_no: student.className ? Number(student.className) : null,
    status: student.status || 'active',
    withdrawn_at: student.withdrawn_at || null,
    paused_at: student.paused_at || null,
    status_changed_at: student.status_changed_at || null,
  };
  // Omitting this field on ordinary profile saves prevents stale clients from overwriting an assignment.
  if (student.__olli_feedback_teacher_changed === true) {
    payload.feedback_teacher = String(student.feedback_teacher || '').trim() || null;
  }
  return payload;
}

function supabaseRowToStudent(row) {
  const enrolled = row.enrolled_at ? String(row.enrolled_at).split('-') : [];
  return normalizeStudentObject({
    id: row.id,
    academy_id: row.academy_id || getOlliCurrentAcademyId(),
    academy_name: row.academy_name || getOlliCurrentAcademyName(),
    academy_region: row.academy_region || getOlliCurrentAcademyRegion(),
    type: row.division || row.type || 'elementary',
    name: row.name,
    year: enrolled[0] || getCurrentYear(),
    month: enrolled[1] || '',
    day: enrolled[2] || '',
    enrolled_at: row.enrolled_at || '',
    kindergarten: row.kindergarten || '',
    age: row.age || '',
    birth_year: row.birth_year || '',
    school_entry_year: row.school_entry_year || '',
    previous_division: row.previous_division || '',
    division_changed_at: row.division_changed_at || '',
    lesson_day: row.lesson_day || row.lessonDay || row.class_day || '',
    lesson_time: row.lesson_time || row.lessonTime || row.class_time || row.classTime || '',
    class_time: row.class_time || row.classTime || row.lesson_time || row.lessonTime || '',
    group: row.group_no || '',
    group_months: row.group_months || row.feedback_months || '',
    feedback_months: row.feedback_months || row.group_months || '',
    personality: row.personality || '',
    feedback_teacher: row.feedback_teacher || '',
    school: row.school || '',
    grade: row.grade || '',
    className: row.class_no || row.className || '',
    status: row.status || 'active',
    is_stat_only: row.is_stat_only === true,
    is_deleted: row.is_deleted === true || String(row.is_deleted || '').toLowerCase() === 'true',
    deleted_at: row.deleted_at || '',
    deleted_by: row.deleted_by || '',
    delete_reason: row.delete_reason || '',
    withdrawn_at: row.withdrawn_at || row.withdrawal_at || row.quit_at || '',
    paused_at: row.paused_at || row.pause_at || '',
    status_changed_at: row.status_changed_at || '',
    updated_at: row.updated_at || ''
  }, row.division || 'elementary');
}

function getSupabaseMissingColumnName(err) {
  const message = String(err?.message || err || '');
  const match = message.match(/Could not find the ['\"]([^'\"]+)['\"] column/i);
  return match ? match[1] : '';
}

const STUDENT_LEGACY_OPTIONAL_COLUMNS = new Set([
  'academy_name', 'academy_region', 'group_months', 'feedback_months'
]);

async function postStudentWithColumnFallback(student) {
  const payload = studentToSupabasePayload(student);
  const academyId = String(payload.academy_id || '').trim();
  const studentId = String(payload.id || '').trim();
  if (!academyId || !studentId) throw new Error('학생 저장 식별값이 없습니다.');
  if (typeof saveOlliData !== 'function') {
    const error = new Error('학생정보 공통 저장 함수가 준비되지 않았습니다.');
    recordOlliStorageIssue({ feature: 'student_profile', resource: 'students', operation: 'upsert', student_id: studentId, message: error.message });
    throw error;
  }

  const result = await saveOlliData('student_profile', {
    academyId,
    studentId,
    forceCommon: true,
    data: payload,
    serverOptions: { operation: 'upsert' }
  });

  if (isOlliPendingCommonSaveResult(result)) {
    return [makeOlliPendingRow(payload, studentId)];
  }
  if (!result || !result.serverSaved || !result.verified) {
    const error = result && result.error
      ? result.error
      : new Error(`학생정보 서버 저장이 완료되지 않았습니다.${result && result.pending ? ' 재전송 대기열에 기록되었습니다.' : ''}`);
    recordOlliStorageIssue({
      feature: 'student_profile', resource: 'students', operation: 'upsert',
      student_id: studentId, message: String(error && (error.message || error) || '')
    });
    throw error;
  }

  const row = result.serverRow || (Array.isArray(result.serverRows) ? result.serverRows[0] : result.serverRows) || null;
  if (!row || typeof row !== 'object') {
    const error = new Error('학생정보 서버 저장 행을 확인하지 못했습니다.');
    recordOlliStorageIssue({ feature: 'student_profile', resource: 'students', operation: 'verify', student_id: studentId, message: error.message });
    throw error;
  }
  return [row];
}

async function saveStudentToSupabase(student) {
  if (!isSupabaseConfigured()) return null;
  try {
    const academyId = requireOlliAcademyId('학생 저장');
    const rows = await postStudentWithColumnFallback(student);
    return requireSupabaseWriteRow(rows, '학생정보 저장', {
      id: student?.id || '', academy_id: academyId
    });
  } catch (err) {
    recordOlliStorageIssue({ feature: '학생정보', resource: 'students', operation: 'upsert', student_id: student?.id || '', message: err.message || err });
    console.warn('students table sync skipped:', err.message || err);
    return null;
  }
}


const PENDING_STUDENT_STATUS_KEY = 'olli_pending_student_status_v1';

function getPendingStudentStatusStorageKey() {
  const academyId = getOlliCurrentAcademyId ? getOlliCurrentAcademyId() : '';
  return academyId ? `${PENDING_STUDENT_STATUS_KEY}_${academyId}` : PENDING_STUDENT_STATUS_KEY;
}

function getPendingStudentStatusMap() {
  try {
    const raw = localStorage.getItem(getPendingStudentStatusStorageKey());
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function setPendingStudentStatus(student) {
  if (!student?.id) return;
  const map = getPendingStudentStatusMap();
  map[String(student.id)] = {
    status: getStudentStatus(student),
    withdrawn_at: student.withdrawn_at || '',
    paused_at: student.paused_at || '',
    status_changed_at: student.status_changed_at || new Date().toISOString()
  };
  localStorage.setItem(getPendingStudentStatusStorageKey(), JSON.stringify(map));
}

function clearPendingStudentStatus(studentId) {
  const map = getPendingStudentStatusMap();
  delete map[String(studentId || '')];
  localStorage.setItem(getPendingStudentStatusStorageKey(), JSON.stringify(map));
}

async function updateStudentStatusInSupabase(student) {
  if (!isSupabaseConfigured()) return false;
  const academyId = requireOlliAcademyId('학생 상태 저장');
  if (student?.academy_id && String(student.academy_id) !== String(academyId)) throw new Error('학생 소속 학원이 변경되었습니다.');
  const academyContext = window.OlliStorageCore?.AcademyContext;
  const statusToken = academyContext?.captureToken?.();
  const statusContextCurrent = () => academyContext?.isTokenCurrent && statusToken
    ? academyContext.isTokenCurrent(statusToken) && getOlliCurrentAcademyId() === academyId
    : getOlliCurrentAcademyId() === academyId;
  const studentId = String(student?.id || '').trim();
  if (!studentId) throw new Error('학생 ID가 없습니다.');
  if (typeof saveOlliData !== 'function') {
    const error = new Error('학생 상태 공통 저장 함수가 준비되지 않았습니다.');
    recordOlliStorageIssue({ feature: 'student_status', resource: 'students', operation: 'patch', student_id: studentId, message: error.message });
    throw error;
  }

  const payload = {
    academy_id: academyId,
    status: getStudentStatus(student),
    withdrawn_at: student.withdrawn_at || null,
    paused_at: student.paused_at || null,
    status_changed_at: student.status_changed_at || new Date().toISOString()
  };

  const result = await saveOlliData('student_status', {
    academyId,
    studentId,
    forceCommon: true,
    data: payload,
    serverOptions: { operation: 'patch' },
    suppressQueue: true
  });

  if (!statusContextCurrent()) throw new Error('학원 전환으로 이전 학원 상태 저장 결과를 현재 화면에 반영하지 않습니다.');
  if (isOlliPendingCommonSaveResult(result)) {
    throw new Error('학생 상태 변경이 서버에 저장되지 않았습니다. 다시 시도해 주세요.');
  }
  if (!result || !result.serverSaved || !result.verified) {
    const error = result && result.error
      ? result.error
      : new Error(`학생 상태 서버 저장이 완료되지 않았습니다.${result && result.pending ? ' 재전송 대기열에 기록되었습니다.' : ''}`);
    recordOlliStorageIssue({
      feature: 'student_status', resource: 'students', operation: 'patch',
      student_id: studentId, message: String(error && (error.message || error) || '')
    });
    throw error;
  }

  const row = result.serverRow || (Array.isArray(result.serverRows) ? result.serverRows[0] : result.serverRows) || null;
  if (!row || String(row.id || '') !== studentId || getStudentStatus(row) !== payload.status) {
    const error = new Error('학생 상태 서버 검증에 실패했습니다.');
    recordOlliStorageIssue({ feature: 'student_status', resource: 'students', operation: 'verify', student_id: studentId, message: error.message });
    throw error;
  }
  clearPendingStudentStatus(studentId);
  return true;
}

async function flushPendingStudentStatuses() {
  if (!isSupabaseConfigured()) return;
  const academyId = getOlliCurrentAcademyId();
  const academyContext = window.OlliStorageCore?.AcademyContext;
  const flushToken = academyContext?.captureToken?.();
  const pending = getPendingStudentStatusMap();
  const students = getAllStudents();
  for (const [studentId, state] of Object.entries(pending)) {
    if (getOlliCurrentAcademyId() !== academyId || (flushToken && !academyContext.isTokenCurrent(flushToken))) return;
    const student = students.find(item => String(item.id) === String(studentId));
    if (!student) continue;
    try {
      await updateStudentStatusInSupabase({ ...student, ...state });
    } catch (err) {
      console.warn('학생 상태 재동기화 대기:', err.message || err);
    }
  }
}

function mergeStudentInfoPreservingLocal(local = {}, remote = {}) {
  const hasOwn = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  const mutableValue = (remoteSource, localSource, keys, fallback = '') => {
    if (remoteSource && typeof remoteSource === 'object') {
      for (const key of keys) {
        if (hasOwn(remoteSource, key) && remoteSource[key] !== undefined && remoteSource[key] !== null) return remoteSource[key];
      }
    }
    if (localSource && typeof localSource === 'object') {
      for (const key of keys) {
        if (hasOwn(localSource, key) && localSource[key] !== undefined && localSource[key] !== null) return localSource[key];
      }
    }
    return fallback;
  };
  const requiredValue = (primary, fallbackSource, keys, fallback = '') => {
    for (const key of keys) {
      const value = primary && primary[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    for (const key of keys) {
      const value = fallbackSource && fallbackSource[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return fallback;
  };
  const type = requiredValue(remote, local, ['type','division'], 'elementary');
  const merged = {
    ...local,
    ...remote,
    id: requiredValue(remote, local, ['id'], ''),
    academy_id: requiredValue(remote, local, ['academy_id'], (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '')),
    type,
    name: requiredValue(remote, local, ['name','student_name'], ''),
    year: requiredValue(remote, local, ['year'], (typeof getCurrentYear === 'function' ? getCurrentYear() : new Date().getFullYear())),
    month: requiredValue(remote, local, ['month'], ''),
    day: requiredValue(remote, local, ['day'], ''),
    enrolled_at: requiredValue(remote, local, ['enrolled_at'], ''),
    kindergarten: mutableValue(remote, local, ['kindergarten','kindergarten_name','kindergartenName']),
    age: mutableValue(remote, local, ['age','student_age','studentAge']),
    lesson_day: mutableValue(remote, local, ['lesson_day','lessonDay','class_day','classDay']),
    lesson_time: mutableValue(remote, local, ['lesson_time','lessonTime','class_time','classTime']),
    class_time: mutableValue(remote, local, ['class_time','classTime','lesson_time','lessonTime']),
    group: mutableValue(remote, local, ['group','group_no']),
    group_months: mutableValue(remote, local, ['group_months','feedback_months','feedbackMonths','groupFeedbackMonths']),
    feedback_months: mutableValue(remote, local, ['feedback_months','group_months','feedbackMonths','groupFeedbackMonths']),
    personality: mutableValue(remote, local, ['personality','tendency','tendency_type','personality_type']),
    feedback_teacher: mutableValue(remote, local, ['feedback_teacher']),
    school: mutableValue(remote, local, ['school','school_name','schoolName']),
    grade: mutableValue(remote, local, ['grade','school_grade','studentGrade']),
    className: mutableValue(remote, local, ['className','class_no','class','school_class']),
    memoUpdatedAt: mutableValue(remote, local, ['memoUpdatedAt','memo_updated_at']),
    status: requiredValue(local, remote, ['status'], 'active'),
    withdrawn_at: mutableValue(remote, local, ['withdrawn_at','withdrawal_at','quit_at']),
    paused_at: mutableValue(remote, local, ['paused_at','pause_at']),
    status_changed_at: mutableValue(remote, local, ['status_changed_at']),
    updated_at: mutableValue(remote, local, ['updated_at'])
  };
  return typeof normalizeStudentObject === 'function' ? normalizeStudentObject(merged, type) : merged;
}

async function ensureStudentSavedToSupabase(student, options = {}) {
  if (!student?.name) throw new Error('학생 이름이 없습니다.');
  const academyId = requireOlliAcademyId('학생 저장');
  const safeStudent = normalizeStudentObject({
    ...student,
    id: student.id || uid(),
    academy_id: student.academy_id || academyId
  }, student.type || 'elementary');

  safeStudent.__olli_feedback_teacher_changed = student.__olli_feedback_teacher_changed === true;
  const rows = await postStudentWithColumnFallback(safeStudent);
  const savedRow = Array.isArray(rows) && rows.length ? rows[0] : null;
  const pending = !!(savedRow && savedRow.__pending_sync);

  if (pending && options.requireServer) {
    const error = new Error('학생정보가 서버에 아직 저장되지 않았습니다. 네트워크 연결을 확인한 뒤 다시 저장해 주세요.');
    if (typeof recordOlliStorageIssue === 'function') {
      recordOlliStorageIssue({
        feature: 'student_profile', resource: 'students', operation: 'verify',
        student_id: safeStudent.id || '', message: error.message
      });
    }
    throw error;
  }

  const remoteStudent = savedRow && !pending ? supabaseRowToStudent(savedRow) : null;
  if (options.requireServer) {
    if (!remoteStudent) throw new Error('학생정보 서버 저장 결과를 확인하지 못했습니다.');
    const comparableFields = [
      'name', 'enrolled_at', 'kindergarten', 'age', 'birth_year', 'school_entry_year',
      'group', 'group_months', 'feedback_months', 'personality', 'school', 'grade', 'className'
    ];
    if (safeStudent.__olli_feedback_teacher_changed) comparableFields.push('feedback_teacher');
    const comparable = value => String(value == null ? '' : value).trim();
    for (const field of comparableFields) {
      if (comparable(remoteStudent[field]) === comparable(safeStudent[field])) continue;
      const error = new Error(`학생정보 서버 검증 실패: ${field} 값이 저장값과 일치하지 않습니다.`);
      if (typeof recordOlliStorageIssue === 'function') {
        recordOlliStorageIssue({
          feature: 'student_profile', resource: 'students', operation: 'verify',
          student_id: safeStudent.id || '', message: error.message
        });
      }
      throw error;
    }
  }

  const savedStudent = mergeStudentInfoPreservingLocal(safeStudent, remoteStudent);
  savedStudent.id = savedStudent.id || safeStudent.id;
  savedStudent.academy_id = academyId;
  await saveStudent(savedStudent, { skipRemote: true });
  if (pending) savedStudent.__pending_sync = true;
  return savedStudent;
}

async function loadStudentRowsFromSecureServer(academyId) {
  const core = window.OlliStorageCore;
  if (!core?.FeatureRegistry || !core?.ServerAdapter) {
    throw new Error('학생 목록 보호 서버 모듈이 준비되지 않았습니다.');
  }
  const spec = core.FeatureRegistry.require('students_list');
  return core.ServerAdapter.read(spec, { academyId }, { limit: 5000 });
}

async function loadStudentsFromSupabase(options = {}) {
  if (!isSupabaseConfigured()) return { changed: false, skipped: true };
  const academyId = getOlliCurrentAcademyId();
  if (!academyId) return { changed: false, skipped: true };
  const beforeSnapshot = JSON.stringify(getAllStudents({ includeStatOnly: true }));
  const academyContext = window.OlliStorageCore?.AcademyContext;
  const requestToken = academyContext?.captureToken ? academyContext.captureToken() : null;
  const requestIsCurrent = () => academyContext?.isTokenCurrent
    ? academyContext.isTokenCurrent(requestToken)
    : getOlliCurrentAcademyId() === academyId;
  try {
    await flushPendingStudentStatuses();
    if (!requestIsCurrent()) return { changed: false, stale: true };
    const rows = await loadStudentRowsFromSecureServer(academyId);
    const pendingStatusMap = getPendingStudentStatusMap();
    const localById = new Map(getAllStudents({ includeStatOnly: true }).map(s => [String(s.id || ''), s]));
    const byId = new Map();
    if (Array.isArray(rows) && rows.length) {
      rows
        .filter(row => !isOlliSoftDeletedRow(row))
        .map(supabaseRowToStudent)
        .filter(remote => remote.id && !isOlliSoftDeletedRow(remote) && getStudentStatus(remote) !== 'inactive')
        .forEach(remote => {
          unmarkDeletedStudentId(remote.id);
          const old = localById.get(String(remote.id || '')) || {};
          const merged = mergeStudentInfoPreservingLocal({ ...old, academy_id: academyId }, { ...remote, academy_id: academyId });
          const pendingState = pendingStatusMap[String(remote.id || '')] || null;
          if (pendingState) {
            merged.status = pendingState.status || remote.status || 'active';
            merged.withdrawn_at = pendingState.withdrawn_at || '';
            merged.paused_at = pendingState.paused_at || '';
            merged.status_changed_at = pendingState.status_changed_at || '';
          } else {
            merged.status = remote.status || 'active';
            merged.withdrawn_at = remote.withdrawn_at || '';
            merged.paused_at = remote.paused_at || '';
            merged.status_changed_at = remote.status_changed_at || remote.updated_at || '';
          }
          merged.academy_id = academyId;
          byId.set(String(merged.id || remote.id), merged);
        });
    }

    Object.keys(pendingStatusMap).forEach(studentId => {
      if (byId.has(String(studentId))) return;
      const local = localById.get(String(studentId));
      const pendingState = pendingStatusMap[String(studentId)];
      if (!local || !pendingState) return;
      const preserved = normalizeStudentObject({
        ...local,
        ...pendingState,
        academy_id: academyId
      }, local.type || 'elementary');
      byId.set(String(studentId), preserved);
    });

    if (!requestIsCurrent()) return { changed: false, stale: true };
    const nextStudents = Array.from(byId.values())
      .filter(s => s.academy_id === academyId)
      .sort((a,b) => a.name.localeCompare(b.name, 'ko'));
    if (JSON.stringify(nextStudents) !== JSON.stringify(getAllStudents({ includeStatOnly: true }))) setAllStudents(nextStudents, { replaceStatOnly: true });
    if (!options.skipLifecycleSync) {
      await syncOlliStudentLifecycleAfterLoad();
    }
    return { changed: beforeSnapshot !== JSON.stringify(getAllStudents({ includeStatOnly: true })) };
  } catch (err) {
    if (!requestIsCurrent()) return { changed: false, stale: true };
    console.warn('students table load skipped:', err.message || err);
    return { changed: false, error: err };
  }
}
