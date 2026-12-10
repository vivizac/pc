(function pcStudentClassRouting(global) {
  'use strict';
  if (global.__OLLI_PC_CLASS_ROUTING_V1__) return;
  global.__OLLI_PC_CLASS_ROUTING_V1__ = true;

  const DAYS = ['월','화','수','목','금','토'];
  const DAY_NUM = Object.freeze({ 월:1, 화:2, 수:3, 목:4, 금:5, 토:6 });
  const NUM_DAY = Object.freeze({ 1:'월', 2:'화', 3:'수', 4:'목', 5:'금', 6:'토' });
  const SESSION_KEY = 'olli_account_session_token_v1';
  const registration = {
    division: 'elementary',
    selected: [],
    startDate: '',
    options: [],
    expanded: false,
    loading: false,
    loadToken: 0,
    saving: false,
    installed: false
  };
  let teacherAssignmentsCache = { academyId:'', at:0, rows:[] };
  let teacherRenderTimer = 0;

  function clean(value) { return String(value == null ? '' : value).trim(); }
  function esc(value) {
    if (typeof global.escapeHtml === 'function') return global.escapeHtml(clean(value));
    return clean(value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function academyId() {
    try { if (typeof global.getOlliCurrentAcademyId === 'function') return clean(global.getOlliCurrentAcademyId()); } catch (_) {}
    return clean(localStorage.getItem('olli_current_academy_id'));
  }
  function sessionToken() { return clean(localStorage.getItem(SESSION_KEY)); }
  function unwrapRpc(value) { return Array.isArray(value) && value.length === 1 ? value[0] : value; }
  async function scheduleRpc(name, payload) {
    if (typeof global.supabase !== 'function') throw new Error('시간표 서버 연결을 찾지 못했습니다.');
    const aid = academyId();
    const token = sessionToken();
    if (!aid) throw new Error('현재 학원 정보를 찾지 못했습니다. 다시 로그인해 주세요.');
    if (!token) throw new Error('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.');
    const result = unwrapRpc(await global.supabase('POST', `rpc/${name}`, Object.assign({
      p_session_token: token,
      p_academy_id: aid
    }, payload || {}))) || {};
    if (result && result.ok === false) throw new Error(result.message || '시간표 요청을 처리하지 못했습니다.');
    return result;
  }
  function notify(message) {
    if (typeof global.showPushToast === 'function') global.showPushToast(message);
    else alert(message);
  }
  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }
  function parseDateKey(value) {
    const m = clean(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2])-1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2])-1 && d.getDate() === Number(m[3]) ? d : null;
  }
  function mondayKey(value) {
    const date = value instanceof Date ? new Date(value) : parseDateKey(value);
    if (!date) return '';
    const day = date.getDay() || 7;
    date.setDate(date.getDate() - day + 1);
    return dateKey(date);
  }
  function registrationDate() {
    const year = Number(document.getElementById('studentYearBadge')?.value || 0);
    const month = Number(document.getElementById('studentMonthInput')?.value || 0);
    const day = Number(document.getElementById('studentDayInput')?.value || 0);
    if (!year || year < 1900 || year > 2100 || !month || month < 1 || month > 12 || !day || day < 1 || day > 31) return '';
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return '';
    return dateKey(d);
  }
  function registrationStartDate() { return registration.startDate || registrationDate(); }
  function teacherDisplay(value) {
    const name = clean(value);
    if (!name) return '';
    return /T$/i.test(name) ? name : `${name}T`;
  }
  function classKey(item) { return `${item.weekday}|${item.time_slot}|${item.class_group || 'A'}`; }
  function pairTimeKey(item) { return `${item.weekday}|${item.time_slot}`; }
  function normalizeGroup(value) { return clean(value).toUpperCase() === 'B' ? 'B' : 'A'; }
  function enrollmentEffectiveOn(item, effectiveDate) {
    const from = clean(item && item.effective_from);
    const to = clean(item && item.effective_to);
    const status = clean(item && item.status).toLowerCase();
    if (status && status !== 'active') return false;
    return (!from || from <= effectiveDate) && (!to || to >= effectiveDate);
  }
  function firstOccurrenceOnOrAfter(effectiveDate, weekday) {
    const date = parseDateKey(effectiveDate);
    const target = Number(weekday || 0);
    if (!date || target < 1 || target > 6) return '';
    const current = date.getDay() || 7;
    date.setDate(date.getDate() + ((target - current + 7) % 7));
    return dateKey(date);
  }
  function isElementarySplit(data, weekday, timeSlot, effectiveDate) {
    const targetDate = firstOccurrenceOnOrAfter(effectiveDate, weekday);
    if (!targetDate) return false;
    return (Array.isArray(data && data.class_split_periods) ? data.class_split_periods : []).some((row) => {
      if (Number(row && row.weekday) !== Number(weekday) || Number(row && row.time_slot) !== Number(timeSlot)) return false;
      const from = clean(row && row.effective_from).slice(0, 10);
      const to = clean(row && row.effective_to).slice(0, 10);
      return (!from || from <= targetDate) && (!to || to >= targetDate);
    });
  }
  function isKinderMerged(data, weekday, timeSlot) {
    return (Array.isArray(data && data.kinder_class_merges) ? data.kinder_class_merges : []).some((row) =>
      Number(row && row.weekday) === Number(weekday) && Number(row && row.time_slot) === Number(timeSlot));
  }
  function capacityFor(data, division) {
    const raw = division === 'kinder' ? Number(data && data.kinder_capacity) : Number(data && data.elementary_capacity);
    return Number.isFinite(raw) && raw > 0 ? raw : 5;
  }
  function optionLabel(option) {
    if (option.division === 'kinder' && option.merged) return '합반';
    if (!option.split && option.division === 'elementary') return '기본 클래스';
    return `${option.class_group}반`;
  }

  async function loadWeekForRegistration(effectiveDate) {
    const service = global.OlliTimetableService;
    if (!service || typeof service.loadWeek !== 'function') throw new Error('시간표 서비스를 불러오지 못했습니다.');
    const monday = mondayKey(effectiveDate);
    if (!monday) throw new Error('등록 날짜를 먼저 입력해 주세요.');
    return service.loadWeek(monday);
  }

  function cachedWeekForRegistration(effectiveDate) {
    const service = global.OlliTimetableService;
    const monday = mondayKey(effectiveDate);
    if (!service || !monday || typeof service.getCachedWeek !== 'function') return null;
    try { return service.getCachedWeek(monday); }
    catch (_) { return null; }
  }

  function buildRegistrationOptions(data, division, effectiveDate) {
    const enrollments = Array.isArray(data && data.enrollments) ? data.enrollments : [];
    const assignments = Array.isArray(data && data.class_teachers) ? data.class_teachers : [];
    const slotMap = new Map();
    const addSlot = (weekday, timeSlot) => {
      const w = Number(weekday), t = Number(timeSlot);
      if (!Number.isFinite(w) || w < 1 || w > 6 || !Number.isFinite(t) || t < 1 || t > 12) return;
      slotMap.set(`${w}|${t}`, { weekday:w, time_slot:t });
    };
    assignments.filter((row) => clean(row && row.division) === division).forEach((row) => addSlot(row.weekday, row.time_slot));
    enrollments.filter((row) => clean(row && row.division) === division && enrollmentEffectiveOn(row, effectiveDate)).forEach((row) => addSlot(row.weekday, row.time_slot));
    if (division === 'elementary') {
      // 담임/기존 학생이 없어도 시간표의 기본 수업칸은 학생 등록에서 선택할 수 있습니다.
      for (let weekday = 1; weekday <= 5; weekday += 1) {
        for (let timeSlot = 1; timeSlot <= 6; timeSlot += 1) addSlot(weekday, timeSlot);
      }
      [10, 11, 12].forEach((timeSlot) => addSlot(6, timeSlot));
    } else {
      (Array.isArray(data && data.kinder_class_merges) ? data.kinder_class_merges : []).forEach((row) => addSlot(row.weekday, row.time_slot));
      for (let weekday = 1; weekday <= 6; weekday += 1) {
        [4, 5].forEach((timeSlot) => addSlot(weekday, timeSlot));
      }
    }

    const capacity = capacityFor(data, division);
    const options = [];
    Array.from(slotMap.values()).sort((a,b) => a.weekday-b.weekday || a.time_slot-b.time_slot).forEach((slot) => {
      const split = division === 'kinder' ? !isKinderMerged(data, slot.weekday, slot.time_slot) : isElementarySplit(data, slot.weekday, slot.time_slot, effectiveDate);
      const merged = division === 'kinder' && !split;
      const groups = split ? ['A','B'] : ['A'];
      groups.forEach((group) => {
        const teacher = assignments.find((row) => clean(row && row.division) === division
          && Number(row.weekday) === slot.weekday
          && Number(row.time_slot) === slot.time_slot
          && normalizeGroup(row.class_group) === group);
        const count = enrollments.filter((row) => clean(row && row.division) === division
          && Number(row.weekday) === slot.weekday
          && Number(row.time_slot) === slot.time_slot
          && normalizeGroup(row.class_group) === group
          && enrollmentEffectiveOn(row, effectiveDate)).length;
        const teacherName = teacherDisplay(teacher && teacher.teacher_name);
        options.push({
          division, weekday:slot.weekday, time_slot:slot.time_slot, class_group:group,
          split, merged, teacher_name:teacherName, count, capacity,
          remaining: Math.max(capacity - count, 0),
          full: count >= capacity,
          selectable: count < capacity
        });
      });
    });
    return options;
  }

  function applyRegistrationOptions(data, effectiveDate) {
    registration.options = buildRegistrationOptions(data, registration.division, effectiveDate);
    const validKeys = new Set(registration.options.map(classKey));
    registration.selected = registration.selected.filter((row) => validKeys.has(classKey(row)));
  }

  function ensureRegistrationPickerHost() {
    const modal = document.getElementById('studentModal');
    const card = modal && modal.querySelector('.modalCard');
    if (!card) return null;

    ['elementaryStudentTeacherField','studentTeacherField'].forEach((id) => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    ['elementaryStudentLessonDayField'].forEach((id) => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    ['elementaryStudentLessonTimeToggleRow','studentLessonTimeToggleRow','studentLessonDayToggleRow'].forEach((id) => {
      const el = document.getElementById(id);
      const field = el && (el.closest('.kinderInfoModalField') || el.parentElement);
      if (field) field.style.display = 'none';
    });
    const kinderExtra = document.getElementById('kinderExtraFields');
    if (kinderExtra) kinderExtra.style.display = 'none';
    const group = document.getElementById('elementaryStudentGroupToggleRow');
    const groupField = group && (group.closest('.kinderInfoModalField') || group.parentElement);
    const groupLabel = groupField && groupField.querySelector('.modalLabel');
    if (groupLabel) groupLabel.textContent = '피드백 그룹';

    let host = document.getElementById('pcStudentRegistrationClassPicker');
    if (!host) {
      host = document.createElement('div');
      host.id = 'pcStudentRegistrationClassPicker';
      host.className = 'pcStudentRegistrationClassPicker';
      const dateRow = card.querySelector('.studentPopupDateOnlyRow');
      const elementaryFields = document.getElementById('studentElementaryFields');
      if (elementaryFields && elementaryFields.parentElement === card) card.insertBefore(host, elementaryFields);
      else if (dateRow && dateRow.nextSibling) card.insertBefore(host, dateRow.nextSibling);
      else card.appendChild(host);
      host.addEventListener('click', onRegistrationClassClick);
      host.addEventListener('change', (event) => {
        if (event.target.id !== 'pcStudentRegistrationStartDate') return;
        registration.startDate = parseDateKey(event.target.value) ? event.target.value : '';
        refreshRegistrationOptions();
      });
    }
    return host;
  }

  function renderRegistrationPicker() {
    const host = ensureRegistrationPickerHost();
    if (!host) return;
    host.classList.toggle('expanded', registration.expanded);
    host.classList.toggle('collapsed', !registration.expanded);
    const selectedKeys = new Set(registration.selected.map(classKey));
    const selectedCount = registration.selected.length;
    const header = `<button type="button" class="pcStudentRegistrationClassHead" data-registration-class-toggle="1" aria-expanded="${registration.expanded ? 'true' : 'false'}"><div><strong>수업 클래스 선택</strong></div><span class="pcStudentRegistrationClassHeadRight"><b>${selectedCount} / 2</b><svg class="pcStudentRegistrationClassChevron" aria-hidden="true" viewBox="0 0 24 24"><path d="M7 9.5l5 5 5-5"></path></svg></span></button>`;
    if (!registration.expanded) {
      host.innerHTML = header;
      return;
    }
    const effectiveDate = registrationStartDate();
    const calendar = `<div class="pcStudentRegistrationClassGuide"><label for="pcStudentRegistrationStartDate">수업 시작일</label> <input id="pcStudentRegistrationStartDate" type="date" class="modalInput" min="${dateKey(new Date())}" value="${esc(effectiveDate)}"></div>`;
    if (registration.loading) {
      host.innerHTML = header + '<div class="pcStudentRegistrationClassState">시간표의 클래스와 정원을 확인하고 있어요.</div>' + calendar;
      return;
    }
    if (!effectiveDate) {
      host.innerHTML = header + '<div class="pcStudentRegistrationClassState">수업 시작일을 선택하면 가능한 수업을 확인할 수 있어요.</div>' + calendar;
      return;
    }
    if (!registration.options.length) {
      host.innerHTML = header + '<div class="pcStudentRegistrationClassState">선택 가능한 수업이 없습니다.</div>' + calendar;
      return;
    }
    const groupedByDay = new Map();
    registration.options.forEach((option) => {
      const weekday = Number(option.weekday);
      if (!groupedByDay.has(weekday)) groupedByDay.set(weekday, new Map());
      const timeMap = groupedByDay.get(weekday);
      const timeKey = Number(option.time_slot);
      if (!timeMap.has(timeKey)) timeMap.set(timeKey, []);
      timeMap.get(timeKey).push(option);
    });
    const body = Array.from(groupedByDay.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([weekday, timeMap]) => {
        const dayLabel = `${NUM_DAY[weekday] || ''}요일`;
        const slots = Array.from(timeMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([timeSlot, rows]) => {
            const buttons = rows.map((option) => {
              const key = classKey(option);
              const selected = selectedKeys.has(key);
              const disabled = !option.selectable && !selected;
              const stateText = option.full ? '정원 마감' : `${option.count}/${option.capacity} · ${option.remaining}자리`;
              return `<button type="button" class="pcStudentRegistrationClassBtn ${selected ? 'active' : ''} ${disabled ? 'disabled' : ''}" data-registration-class="${esc(key)}" ${disabled ? 'disabled' : ''}>`
                + `<span><strong>${esc(optionLabel(option))}</strong><em>${esc(option.teacher_name || '담임 미지정')}</em></span><small>${esc(stateText)}</small></button>`;
            }).join('');
            return `<div class="pcStudentRegistrationTimeRow"><div class="pcStudentRegistrationTimeLabel">${timeSlot}시</div><div class="pcStudentRegistrationClassGrid">${buttons}</div></div>`;
          }).join('');
        return `<section class="pcStudentRegistrationDay"><div class="pcStudentRegistrationDayHead"><strong>${esc(dayLabel)}</strong></div><div class="pcStudentRegistrationDaySlots">${slots}</div></section>`;
      }).join('');
    host.innerHTML = header + '<div class="pcStudentRegistrationDays">' + body + '</div><div class="pcStudentRegistrationClassGuide">수업을 아직 정하지 않았다면 선택하지 않고 학생 정보만 등록할 수 있습니다.</div>' + calendar;
  }

  async function refreshRegistrationOptions() {
    const token = ++registration.loadToken;
    const effectiveDate = registrationStartDate();
    if (!effectiveDate) {
      registration.options = [];
      registration.loading = false;
      renderRegistrationPicker();
      return;
    }

    const cached = cachedWeekForRegistration(effectiveDate);
    if (cached) {
      applyRegistrationOptions(cached, effectiveDate);
      registration.loading = false;
      renderRegistrationPicker();
    } else {
      registration.options = [];
      registration.loading = true;
      renderRegistrationPicker();
    }

    try {
      const data = await loadWeekForRegistration(effectiveDate);
      if (token !== registration.loadToken) return;
      applyRegistrationOptions(data, effectiveDate);
    } catch (error) {
      if (token !== registration.loadToken) return;
      if (!cached) registration.options = [];
      console.warn('학생 등록 클래스 조회 실패:', error && (error.message || error));
    } finally {
      if (token === registration.loadToken) {
        registration.loading = false;
        renderRegistrationPicker();
      }
    }
  }

  function onRegistrationClassClick(event) {
    const toggle = event.target.closest('[data-registration-class-toggle]');
    if (toggle) {
      registration.expanded = !registration.expanded;
      renderRegistrationPicker();
      return;
    }
    const button = event.target.closest('[data-registration-class]');
    if (!button || button.disabled) return;
    const option = registration.options.find((row) => classKey(row) === clean(button.dataset.registrationClass));
    if (!option) return;
    const key = classKey(option);
    const existingIndex = registration.selected.findIndex((row) => classKey(row) === key);
    if (existingIndex >= 0) {
      registration.selected.splice(existingIndex, 1);
      renderRegistrationPicker();
      return;
    }
    const sameTimeIndex = registration.selected.findIndex((row) => pairTimeKey(row) === pairTimeKey(option));
    if (sameTimeIndex >= 0) registration.selected.splice(sameTimeIndex, 1);
    if (registration.selected.length >= 2) {
      notify('수업은 주 2회까지 선택할 수 있어요.');
      return;
    }
    registration.selected.push({
      weekday: option.weekday,
      time_slot: option.time_slot,
      class_group: option.class_group,
      division: option.division
    });
    registration.selected.sort((a,b) => a.weekday-b.weekday || a.time_slot-b.time_slot || a.class_group.localeCompare(b.class_group));
    renderRegistrationPicker();
  }

  async function validateRegistrationSelection(effectiveDate, pairs) {
    if (!effectiveDate || effectiveDate < dateKey(new Date())) throw new Error('수업 시작일을 오늘 이후로 지정해 주세요.');
    const data = await loadWeekForRegistration(effectiveDate);
    const fresh = buildRegistrationOptions(data, registration.division, effectiveDate);
    const freshMap = new Map(fresh.map((row) => [classKey(row), row]));
    for (const selected of pairs) {
      const option = freshMap.get(classKey(selected));
      if (!option) throw new Error('선택한 클래스가 시간표에서 변경되었습니다. 다시 선택해 주세요.');
      if (option.full) throw new Error(`${NUM_DAY[option.weekday]}요일 ${option.time_slot}시 ${optionLabel(option)}의 정원이 마감되었습니다.`);
    }
    registration.options = fresh;
    return true;
  }

  async function setRegistrationSchedule(studentId, pairs, effectiveDate) {
    const normalized = (Array.isArray(pairs) ? pairs : []).slice(0,2).map((pair) => ({
      weekday: Number(pair.weekday),
      time_slot: Number(pair.time_slot),
      class_group: normalizeGroup(pair.class_group)
    }));
    const result = await scheduleRpc('olli_schedule_set_student_weekly_schedule', {
      p_student_id: studentId,
      p_pairs: normalized,
      p_effective_date: effectiveDate
    });
    try {
      global.dispatchEvent(new CustomEvent('olli:schedule-changed', { detail:{ studentId:clean(studentId), source:'student_registration_class_picker' } }));
    } catch (_) {}
    return result;
  }

  function hideLegacyRegistrationScheduleFields() {
    ensureRegistrationPickerHost();
  }

  function installRegistrationRouting() {
    if (registration.installed) return;
    registration.installed = true;

    global.olliPcClassRoutingAfterPrepareStudentAdd = function(type) {
      registration.division = type === 'kinder' ? 'kinder' : 'elementary';
      registration.selected = [];
      registration.startDate = '';
      registration.loadToken += 1;
      registration.options = [];
      registration.expanded = false;
      hideLegacyRegistrationScheduleFields();
      renderRegistrationPicker();
      setTimeout(refreshRegistrationOptions, 0);
    };

    global.olliPcClassRoutingFinalizeStudentAddExtra = function(type, base) {
      const next = Object.assign({}, base || {}, { lesson_day:'', lesson_time:'', class_time:'' });
      delete next.teacher;
      delete next.homeroom_teacher;
      return next;
    };

    global.olliPrepareStudentRegistrationRouting = async function(type) {
      if (registration.saving) throw new Error('학생 등록을 저장하고 있습니다.');
      registration.saving = true;
      registration.division = type === 'kinder' ? 'kinder' : 'elementary';
      const effectiveDate = registrationStartDate();
      const pairs = registration.selected.map((row) => ({
        weekday: row.weekday,
        time_slot: row.time_slot,
        class_group: row.class_group
      }));
      try {
        if (pairs.length) await validateRegistrationSelection(effectiveDate, pairs);
        return { handled: true, effectiveDate, pairs };
      } catch (error) {
        registration.saving = false;
        renderRegistrationPicker();
        throw error;
      }
    };

    global.olliCommitStudentRegistrationRouting = async function(savedStudent, context) {
      const studentId = clean(savedStudent && savedStudent.id);
      if (!studentId) throw new Error('등록된 학생 ID를 확인하지 못했습니다.');
      const effectiveDate = clean(context && context.effectiveDate) || registrationStartDate();
      const pairs = Array.isArray(context && context.pairs) ? context.pairs : [];
      if (!pairs.length) return;
      await setRegistrationSchedule(studentId, pairs, effectiveDate);
      if (typeof global.loadStudentsFromSupabase === 'function') {
        await global.loadStudentsFromSupabase({ skipLifecycleSync: true });
      }
      if (global.OlliPcAttendance && typeof global.OlliPcAttendance.renderList === 'function') {
        global.OlliPcAttendance.renderList();
      }
      if (typeof global.olliTtRefreshSchedule === 'function') {
        await global.olliTtRefreshSchedule();
      }
      notify('학생 등록과 수업 클래스를 저장했어요.');
    };

    global.olliReleaseStudentRegistrationRouting = function() {
      registration.saving = false;
    };

    let dateTimer = 0;
    document.addEventListener('input', (event) => {
      if (!event.target || !['studentYearBadge','studentMonthInput','studentDayInput'].includes(event.target.id)) return;
      if (registration.startDate) return;
      clearTimeout(dateTimer);
      dateTimer = setTimeout(refreshRegistrationOptions, 180);
    });
  }

  async function loadTeacherAssignments(force) {
    const aid = academyId();
    const now = Date.now();
    if (!force && teacherAssignmentsCache.academyId === aid && now - teacherAssignmentsCache.at < 10000) return teacherAssignmentsCache.rows;
    const result = await scheduleRpc('olli_schedule_class_teacher_context');
    const rows = Array.isArray(result.assignments) ? result.assignments : [];
    teacherAssignmentsCache = { academyId:aid, at:now, rows };
    return rows;
  }
  function timetableMoveTarget(dialog) {
    if (!dialog || !dialog.classList.contains('olliTtMoveDialog')) return null;
    const sub = clean(dialog.querySelector('.olliTtDialogSub')?.textContent);
    const division = sub.startsWith('유치부') ? 'kinder' : (sub.startsWith('초등부') ? 'elementary' : '');
    const day = dialog.querySelector('[data-tt-target-day].active');
    const time = dialog.querySelector('[data-tt-target-time].active');
    if (!division || !day || !time) return null;
    const group = dialog.querySelector('[data-tt-target-class].active');
    return { division, weekday:Number(day.dataset.ttTargetDay), time_slot:Number(time.dataset.ttTargetTime), class_group:normalizeGroup(group ? group.dataset.ttTargetClass : 'A') };
  }
  function teacherForTarget(assignments, target) {
    if (!target) return '';
    const row = (Array.isArray(assignments) ? assignments : []).find((item) => clean(item && item.division) === target.division
      && Number(item && item.weekday) === target.weekday
      && Number(item && item.time_slot) === target.time_slot
      && normalizeGroup(item && item.class_group) === target.class_group);
    return teacherDisplay(row && row.teacher_name);
  }
  async function renderLockedStudentTeacher() {
    const dialog = document.getElementById('olliTtDialog');
    if (!dialog || !dialog.classList.contains('olliTtMoveDialog')) return;
    const target = timetableMoveTarget(dialog);
    if (!target) return;
    let host = dialog.querySelector('#olliStudentScheduleTeacherLock');
    if (!host) {
      host = document.createElement('div');
      host.id = 'olliStudentScheduleTeacherLock';
      host.className = 'olliTtField olliStudentScheduleTeacherLock';
      const actions = dialog.querySelector('.olliTtDialogActions');
      if (actions) actions.parentElement.insertBefore(host, actions);
      else dialog.querySelector('.olliTtDialogBody')?.appendChild(host);
    }
    host.innerHTML = '<div class="olliTtFieldHead"><span>담임</span><small>학생은 선택한 클래스의 담임만 배정됩니다.</small></div><div class="olliStudentScheduleTeacherValue loading">확인 중...</div>';
    try {
      const assignments = await loadTeacherAssignments(false);
      if (!host.isConnected) return;
      const latest = timetableMoveTarget(dialog);
      if (!latest || classKey(latest) !== classKey(target)) { scheduleTeacherRender(); return; }
      const teacher = teacherForTarget(assignments, target);
      host.innerHTML = '<div class="olliTtFieldHead"><span>담임</span><small>담임 변경은 시간표 설정에서만 가능합니다.</small></div>'
        + `<div class="olliStudentScheduleTeacherValue ${teacher ? '' : 'empty'}">${esc(teacher || '담임 미지정')}</div>`;
    } catch (error) {
      if (host.isConnected) host.innerHTML = '<div class="olliTtFieldHead"><span>담임</span></div><div class="olliStudentScheduleTeacherValue empty">담임 정보를 불러오지 못했습니다.</div>';
    }
  }
  function scheduleTeacherRender() {
    clearTimeout(teacherRenderTimer);
    teacherRenderTimer = setTimeout(renderLockedStudentTeacher, 30);
  }
  function installStudentScheduleTeacherLock() {
    const attach = () => {
      const dialog = document.getElementById('olliTtDialog');
      if (!dialog || dialog.dataset.olliStudentTeacherLockObserved === '1') return false;
      dialog.dataset.olliStudentTeacherLockObserved = '1';
      const observer = new MutationObserver(scheduleTeacherRender);
      observer.observe(dialog, { childList:true, subtree:true, attributes:true, attributeFilter:['class'] });
      scheduleTeacherRender();
      return true;
    };
    if (!attach()) {
      const bodyObserver = new MutationObserver(() => { if (attach()) bodyObserver.disconnect(); });
      bodyObserver.observe(document.body, { childList:true, subtree:true });
    }
    document.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-tt-target-day],[data-tt-target-time],[data-tt-target-class],[data-tt-action-type]');
      if (choice) scheduleTeacherRender();
    }, true);
  }

  function installStyles() {
    if (document.getElementById('olliPcStudentClassRoutingStyle')) return;
    const style = document.createElement('style');
    style.id = 'olliPcStudentClassRoutingStyle';
    style.textContent = `
      #studentModal .modalCard{scrollbar-width:none;-ms-overflow-style:none;}
      #studentModal .modalCard::-webkit-scrollbar{width:0;height:0;display:none;}
      #studentModal .pcStudentRegistrationClassPicker{margin:13px 0 14px;padding:14px;border:1px solid #eceef1;border-radius:18px;background:#fafbfc;}
      #studentModal .pcStudentRegistrationClassHead{width:100%;padding:0;border:0;background:transparent;font:inherit;text-align:left;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0;}
      #studentModal .pcStudentRegistrationClassPicker.expanded .pcStudentRegistrationClassHead{margin-bottom:11px;}
      #studentModal .pcStudentRegistrationClassHead>div{min-width:0;display:flex;align-items:center;}
      #studentModal .pcStudentRegistrationClassHead strong{font-size:15px;font-weight:800;color:#31353a;}
      #studentModal .pcStudentRegistrationClassHeadRight{flex:0 0 auto;display:flex;align-items:center;gap:8px;}
      #studentModal .pcStudentRegistrationClassHeadRight b{min-width:42px;height:24px;padding:0 8px;border-radius:999px;background:#eef1f4;color:#5f6670;font-size:10.5px;font-weight:800;display:flex;align-items:center;justify-content:center;box-sizing:border-box;}
      #studentModal .pcStudentRegistrationClassChevron{width:18px;height:18px;fill:none;stroke:#8f959d;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;transition:transform .18s ease;}
      #studentModal .pcStudentRegistrationClassPicker.expanded .pcStudentRegistrationClassChevron{transform:rotate(180deg);}
      #studentModal .pcStudentRegistrationClassHead:focus-visible{outline:2px solid rgba(22,135,255,.24);outline-offset:5px;border-radius:8px;}
      #studentModal .pcStudentRegistrationClassState{min-height:62px;border-radius:13px;background:#f2f4f6;color:#9298a0;font-size:11px;line-height:1.55;display:flex;align-items:center;justify-content:center;text-align:center;padding:10px;box-sizing:border-box;}
      #studentModal .pcStudentRegistrationDays{display:grid;gap:18px;}
      #studentModal .pcStudentRegistrationDay{padding-top:2px;}
      #studentModal .pcStudentRegistrationDay + .pcStudentRegistrationDay{padding-top:16px;border-top:1px solid #e5e8ec;}
      #studentModal .pcStudentRegistrationDayHead{margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;}
      #studentModal .pcStudentRegistrationDayHead strong{color:#262b31;font-size:13px;font-weight:850;letter-spacing:-.02em;}
      #studentModal .pcStudentRegistrationDaySlots{display:grid;gap:7px;}
      #studentModal .pcStudentRegistrationTimeRow{display:grid;grid-template-columns:48px minmax(0,1fr);gap:9px;align-items:stretch;}
      #studentModal .pcStudentRegistrationTimeLabel{min-height:52px;border-radius:11px;background:#f2f4f6;color:#656d77;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;}
      #studentModal .pcStudentRegistrationClassGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;}
      #studentModal .pcStudentRegistrationClassBtn{min-height:52px;border:1px solid #e4e7ea;border-radius:13px;background:#fff;padding:8px 10px;color:#4d535b;font:inherit;text-align:left;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;}
      #studentModal .pcStudentRegistrationClassBtn>span{min-width:0;display:grid;gap:3px;}
      #studentModal .pcStudentRegistrationClassBtn strong{font-size:11px;font-weight:800;color:inherit;}
      #studentModal .pcStudentRegistrationClassBtn em{font-style:normal;font-size:10px;font-weight:650;color:#858b93;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      #studentModal .pcStudentRegistrationClassBtn small{flex:0 0 auto;font-size:9.5px;font-weight:720;color:#8d939b;white-space:nowrap;}
      #studentModal .pcStudentRegistrationClassBtn.active{border-color:#1687ff;background:#edf6ff;color:#0a73dc;box-shadow:inset 0 0 0 1px rgba(22,135,255,.12);}
      #studentModal .pcStudentRegistrationClassBtn.active em,#studentModal .pcStudentRegistrationClassBtn.active small{color:#4e8ecb;}
      #studentModal .pcStudentRegistrationClassBtn.disabled{background:#f4f5f6;color:#a4a8ae;cursor:not-allowed;opacity:.82;}
      #studentModal .pcStudentRegistrationClassGuide{margin-top:7px;color:#a0a5ad;font-size:9.8px;font-weight:600;line-height:1.45;}
      #olliTtDialog .olliStudentScheduleTeacherValue{height:48px;border:1px solid #dce6f1;border-radius:15px;background:#f5f9fd;color:#35658f;font-size:13px;font-weight:800;display:flex;align-items:center;padding:0 14px;box-sizing:border-box;}
      #olliTtDialog .olliStudentScheduleTeacherValue.empty{border-color:#e4e6e9;background:#f4f5f6;color:#9a9fa6;font-weight:650;}
      #olliTtDialog .olliStudentScheduleTeacherValue.loading{color:#9aa0a8;font-weight:650;}
    `;
    document.head.appendChild(style);
  }

  function installWhenReady(attempt) {
    if (typeof global.confirmStudent !== 'function' || typeof global.olliPrepareStudentAddExtra !== 'function') {
      if ((attempt || 0) < 100) setTimeout(() => installWhenReady((attempt || 0) + 1), 80);
      return;
    }
    installStyles();
    installRegistrationRouting();
    // 하단 담임 박스는 더 이상 생성하지 않습니다. 담임은 현재 정규수업 줄에만 표시합니다.
    hideLegacyRegistrationScheduleFields();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => installWhenReady(0), { once:true });
  else installWhenReady(0);
})(window);
