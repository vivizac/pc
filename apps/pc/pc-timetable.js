(function timetableUiModule(global) {
  'use strict';

  const service = global.OlliTimetableService;
  if (!service) {
    console.warn('OLLI 시간표 서비스를 불러오지 못했습니다.');
    return;
  }

  const DAYS = service.DAYS;
  const TIME_SLOTS = {
    elementary: [1, 2, 3, 4, 5, 6],
    kinder: [4, 5]
  };
  const SATURDAY_ELEMENTARY_TIME_SLOTS = [10, 11, 12];
  // 30분형은 기존 정각 슬롯을 그대로 두고 비어 있던 time_slot을 중간 30분에만 사용합니다.
  // 따라서 정시/30분형을 전환해도 기존 정각 학생·보강·대기·출결 데이터는 같은 슬롯을 유지합니다.
  const HALF_HOUR_SLOTS = Object.freeze({
    elementary: Object.freeze([
      Object.freeze({ time: 1, label: '1시' }),
      Object.freeze({ time: 7, label: '1시 30분' }),
      Object.freeze({ time: 2, label: '2시' }),
      Object.freeze({ time: 8, label: '2시 30분' }),
      Object.freeze({ time: 3, label: '3시' }),
      Object.freeze({ time: 9, label: '3시 30분' }),
      Object.freeze({ time: 4, label: '4시' }),
      Object.freeze({ time: 10, label: '4시 30분' }),
      Object.freeze({ time: 5, label: '5시' }),
      Object.freeze({ time: 11, label: '5시 30분' }),
      Object.freeze({ time: 6, label: '6시' })
    ]),
    kinder: Object.freeze([
      Object.freeze({ time: 7, label: '3시 30분' }),
      Object.freeze({ time: 4, label: '4시' }),
      Object.freeze({ time: 8, label: '4시 30분' }),
      Object.freeze({ time: 5, label: '5시' }),
      Object.freeze({ time: 9, label: '5시 30분' })
    ])
  });

  function normalizeTimetableMode(value) {
    return clean(value) === 'half_hour' ? 'half_hour' : 'hourly';
  }

  function getTimetableMode() {
    if (typeof global.getOlliKinderTimetableMode === 'function') {
      try { return normalizeTimetableMode(global.getOlliKinderTimetableMode()); } catch (_) {}
    }
    try {
      const academyId = clean(localStorage.getItem('olli_current_academy_id')) || 'unscoped';
      const cached = JSON.parse(localStorage.getItem(`olli_settings_cache_v2_${academyId}`) || '{}');
      return normalizeTimetableMode(cached.kinderTimetableMode);
    } catch (_) {
      return 'hourly';
    }
  }

  function isHalfHourMode() {
    return getTimetableMode() === 'half_hour';
  }

  function normalizeTimetableWeekDays(value) {
    return Number(value) === 5 ? 5 : 6;
  }

  function normalizeTimetableStudentColumns(value) {
    return Number(value) === 3 ? 3 : 2;
  }

  function timetableSettingsCache() {
    try {
      const academyId = clean(localStorage.getItem('olli_current_academy_id')) || 'unscoped';
      return JSON.parse(localStorage.getItem(`olli_settings_cache_v2_${academyId}`) || '{}');
    } catch (_) {
      return {};
    }
  }

  function getTimetableWeekDays() {
    if (typeof global.getOlliTimetableWeekDays === 'function') {
      try { return normalizeTimetableWeekDays(global.getOlliTimetableWeekDays()); } catch (_) {}
    }
    return normalizeTimetableWeekDays(timetableSettingsCache().timetableWeekDays);
  }

  function getTimetableStudentColumns() {
    if (typeof global.getOlliTimetableStudentColumns === 'function') {
      try { return normalizeTimetableStudentColumns(global.getOlliTimetableStudentColumns()); } catch (_) {}
    }
    return normalizeTimetableStudentColumns(timetableSettingsCache().timetableStudentColumns);
  }

  function halfHourSlotsFor(division, weekday) {
    if (!isHalfHourMode()) return [];
    if (division === 'elementary' && Number(weekday) === 6) return [];
    return HALF_HOUR_SLOTS[division] || [];
  }

  function halfHourSlot(division, time, weekday) {
    if (division === 'elementary' && Number(weekday) === 6) return null;
    return (HALF_HOUR_SLOTS[division] || []).find((slot) => Number(slot.time) === Number(time)) || null;
  }

  function scheduleSlotLabel(division, time, classGroup, weekday) {
    if (isHalfHourMode()) {
      const slot = halfHourSlot(division, time, weekday);
      if (slot) return slot.label;
    }
    return timeLabel(time);
  }

  function timeOptionsFor(division, weekday) {
    if (division === 'elementary' && Number(weekday) === 6) return SATURDAY_ELEMENTARY_TIME_SLOTS;
    const halfHour = halfHourSlotsFor(division, weekday);
    return halfHour.length ? halfHour.map((slot) => slot.time) : TIME_SLOTS[division];
  }

  function storedTimeForCell(division, date, displayTime) {
    const time = Number(displayTime);
    return division === 'elementary' && date.getDay() === 6 && time >= 1 && time <= 3
      ? time + 9
      : time;
  }
  const state = {
    active: false,
    view: 'schedule',
    weekStart: mondayOf(new Date()),
    data: null,
    dataWeek: '',
    dataAcademyId: '',
    loading: false,
    loadingWeek: '',
    loadToken: 0,
    sidebarFilter: 'all',
    sidebarQuery: '',
    sidebarActionStudentId: '',
    sidebarInactiveOpen: { paused: false, withdrawn: false },
    pane: 'schedule',
    scheduleDivision: 'elementary',
    pickupCollapsed: false,
    saturdayCollapsed: false,
    attendanceDivision: 'elementary',
    attendanceSort: 'grade',
    attendanceMonth: dateKey(new Date()).slice(0, 7),
    attendanceRows: [],
    attendanceRowsMonth: '',
    attendanceLoading: false,
    attendanceLoadToken: 0,
    attendanceSavingCount: 0,
    dialog: null,
    dragSource: null,
    dragHoverTarget: null,
    cardPress: null,
    suppressCardPressClickUntil: 0,
    suppressDraggedClickUntil: 0,
    saving: false,
    historyLoadToken: 0,
    syncRevision: 0,
    syncAcademyId: '',
    syncChecking: false
  };

  function clean(value) { return String(value == null ? '' : value).trim(); }
  const composingStudentSearchInputs = new WeakSet();
  const retiredStudentSearchInputs = new WeakSet();
  function bindImeSafeSearch(input, updateValue, rerender, focusSelector) {
    if (!input) return;
    let endedValue = null;
    const applyValue = () => {
      if (retiredStudentSearchInputs.has(input)) return;
      if (updateValue(clean(input.value)) === false) return;
      rerender();
      if (!focusSelector) return;
      requestAnimationFrame(() => {
        const next = document.querySelector(focusSelector);
        if (next) {
          next.focus();
          next.setSelectionRange(next.value.length, next.value.length);
        }
      });
    };
    input.addEventListener('compositionstart', () => {
      composingStudentSearchInputs.add(input);
      endedValue = null;
    });
    input.addEventListener('compositionend', () => {
      composingStudentSearchInputs.delete(input);
      endedValue = clean(input.value);
      applyValue();
    });
    input.addEventListener('input', (event) => {
      if (composingStudentSearchInputs.has(input) || event.isComposing) return;
      if (endedValue !== null) {
        const duplicate = endedValue === clean(input.value);
        endedValue = null;
        if (duplicate) return;
      }
      applyValue();
    });
  }
  function commitDialogStudentSelection(button) {
    if (!button || !state.dialog) return false;

    let studentId = '';
    let searchSelector = '';
    if (button.matches('[data-tt-add-student]') && state.dialog.kind === 'add') {
      studentId = clean(button.dataset.ttAddStudent);
      searchSelector = '[data-tt-add-search]';
    } else if (button.matches('[data-tt-pickup-student]') && state.dialog.kind === 'pickupAdd') {
      studentId = clean(button.dataset.ttPickupStudent);
      searchSelector = '[data-tt-pickup-search]';
    } else {
      return false;
    }

    const student = studentById(studentId);
    if (!student || (state.dialog.kind === 'add' && divisionOf(student) !== state.dialog.division)) return false;

    const selectedDialog = state.dialog;
    const previousInput = document.getElementById('olliTtDialog')?.querySelector(searchSelector);
    if (previousInput) retiredStudentSearchInputs.add(previousInput);
    state.dialog.studentId = studentId;
    state.dialog.query = clean(student.name);
    if (state.dialog.kind === 'pickupAdd') {
      applyRecurringPickupTemplate(state.dialog, studentId);
    }
    renderDialog();

    requestAnimationFrame(() => {
      if (state.dialog !== selectedDialog || state.dialog.studentId !== studentId || state.dialog.query !== clean(student.name)) return;
      const nextDialog = document.getElementById('olliTtDialog');
      const nextInput = nextDialog && nextDialog.querySelector(searchSelector);
      if (!nextInput || clean(nextInput.value) !== clean(student.name)) return;
      nextInput.value = clean(student.name);
      nextInput.blur();
    });
    return true;
  }

  function handleDialogStudentSearchKeydown(event) {
    const input = event && event.target;
    if (!input || !input.matches || !input.matches('.olliTtStudentSearch[type="search"]')) return;
    if (event.isComposing || event.keyCode === 229 || composingStudentSearchInputs.has(input) || !clean(input.value)) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;

    const field = input.closest('.olliTtField');
    const picker = field && field.querySelector('.olliTtPickerList');
    if (!picker) return;
    const buttons = Array.from(picker.querySelectorAll('.olliTtPickerStudent'));
    if (!buttons.length) return;

    let index = buttons.findIndex((button) => button.classList.contains('keyboardActive'));
    if (event.key === 'Enter') {
      if (index < 0 && buttons.length === 1) index = 0;
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      buttons[index].click();
      return;
    }

    event.preventDefault();
    if (event.key === 'ArrowDown') index = index < 0 ? 0 : Math.min(index + 1, buttons.length - 1);
    else index = index < 0 ? buttons.length - 1 : Math.max(index - 1, 0);

    buttons.forEach((button, buttonIndex) => {
      const active = buttonIndex === index;
      button.classList.toggle('keyboardActive', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    buttons[index].scrollIntoView({ block:'nearest' });
  }

  // Keep the search focused until a real tap/click completes. On iPad a blur
  // can hide the focus-within list before click; pointer capture preserves a
  // touch target even if IME completion replaces the results. Scrolling or a
  // cancelled gesture must never confirm a student.
  function bindAddStudentPointerSelection(dialogElement) {
    let press = null;
    const candidate = (event) => {
      const button = event.target?.closest?.('[data-tt-add-student]');
      return button && state.dialog?.kind === 'add' ? button : null;
    };
    dialogElement.addEventListener('pointerdown', (event) => {
      if (event.isPrimary === false) return;
      press = null;
      const button = candidate(event);
      if (!button || event.button !== 0) return;
      event.preventDefault();
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
      press = { button, draft: state.dialog, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      try { dialogElement.setPointerCapture(event.pointerId); } catch (_) { /* click remains available */ }
    }, true);
    dialogElement.addEventListener('mousedown', (event) => {
      if (event.button === 0 && candidate(event)) event.preventDefault();
    }, true);
    dialogElement.addEventListener('pointermove', (event) => {
      if (press?.pointerId === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press.moved = true;
    }, true);
    dialogElement.addEventListener('pointercancel', (event) => {
      if (press?.pointerId === event.pointerId) press = null;
    }, true);
    dialogElement.addEventListener('lostpointercapture', (event) => {
      if (press?.pointerId === event.pointerId) press = null;
    }, true);
    dialogElement.addEventListener('pointerup', (event) => {
      if (!press || press.pointerId !== event.pointerId) return;
      const pending = press;
      press = null;
      if (pending.draft !== state.dialog || pending.moved || Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 10) return;
      if (!service.activeStudents().some(student => clean(student.id) === clean(pending.button.dataset.ttAddStudent) && divisionOf(student) === pending.draft.division)) return;
      if (commitDialogStudentSelection(pending.button)) event.preventDefault();
    }, true);
  }

  let activeClockPicker = null;

  function clockOptionButtons(type, count, selectedValue) {
    return Array.from({ length: count }, (_, index) => {
      const value = pad(index);
      const selected = value === selectedValue;
      const suffix = type === 'hour' ? '시' : '분';
      return `<button type="button" class="olliTtClockOption${selected ? ' selected' : ''}" data-tt-clock-${type}="${value}" aria-pressed="${selected ? 'true' : 'false'}">${value}<span>${suffix}</span></button>`;
    }).join('');
  }

  function positionClockPicker(popup, input) {
    if (!popup || !input || !popup.isConnected) return;
    const rect = input.getBoundingClientRect();
    const gap = 7;
    const viewportWidth = global.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = global.innerHeight || document.documentElement.clientHeight;
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;
    const left = Math.max(12, Math.min(rect.left, viewportWidth - width - 12));
    const belowTop = rect.bottom + gap;
    const aboveTop = rect.top - height - gap;
    const top = belowTop + height <= viewportHeight - 12 || aboveTop < 12
      ? Math.min(belowTop, viewportHeight - height - 12)
      : aboveTop;
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.max(12, Math.round(top))}px`;
  }

  function closeClockPicker() {
    const current = activeClockPicker;
    if (!current) return;
    activeClockPicker = null;
    document.removeEventListener('pointerdown', current.handleOutside, true);
    document.removeEventListener('keydown', current.handleKeydown, true);
    document.removeEventListener('scroll', current.handleViewportChange, true);
    global.removeEventListener('resize', current.handleViewportChange);
    if (current.input) current.input.setAttribute('aria-expanded', 'false');
    if (current.popup && current.popup.isConnected) current.popup.remove();
  }

  function openClockPicker(input, onChange) {
    if (!input) return;
    if (activeClockPicker && activeClockPicker.input === input) return;
    closeClockPicker();

    const isOptionalDropoffTime = input.matches('[data-tt-pickup-edit-dropoff-time]');
    const match = clean(input.value).match(/^(\d{2}):(\d{2})/);
    const draft = {
      hour: match ? match[1] : '',
      minute: match ? match[2] : ''
    };
    const popup = document.createElement('div');
    popup.className = 'olliTtClockPicker';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '픽업 시간 선택');
    popup.innerHTML = '<div class="olliTtClockPickerColumns">'
      + '<div class="olliTtClockPickerColumn"><div class="olliTtClockPickerLabel">시</div><div class="olliTtClockPickerList" data-tt-clock-hour-list>'
      + clockOptionButtons('hour', 24, draft.hour)
      + '</div></div>'
      + '<div class="olliTtClockPickerColumn"><div class="olliTtClockPickerLabel">분</div><div class="olliTtClockPickerList" data-tt-clock-minute-list>'
      + clockOptionButtons('minute', 60, draft.minute)
      + '</div></div></div>'
      + '<div class="olliTtClockPickerFooter">'
      + (isOptionalDropoffTime ? '<button type="button" class="olliTtClockPickerClear" data-tt-clock-clear>시간 없음</button>' : '')
      + '<button type="button" class="olliTtClockPickerDone" data-tt-clock-done disabled>완료</button></div>';
    document.body.appendChild(popup);
    input.setAttribute('aria-expanded', 'true');

    const doneButton = popup.querySelector('[data-tt-clock-done]');
    const clearButton = popup.querySelector('[data-tt-clock-clear]');
    if (clearButton) clearButton.addEventListener('click', () => {
      input.value = '';
      onChange('');
      closeClockPicker();
      input.blur();
    });
    const syncDraft = () => {
      popup.querySelectorAll('[data-tt-clock-hour]').forEach((button) => {
        const selected = button.dataset.ttClockHour === draft.hour;
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      popup.querySelectorAll('[data-tt-clock-minute]').forEach((button) => {
        const selected = button.dataset.ttClockMinute === draft.minute;
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      doneButton.disabled = !(draft.hour && draft.minute);
    };

    popup.querySelectorAll('[data-tt-clock-hour]').forEach((button) => button.addEventListener('click', () => {
      draft.hour = clean(button.dataset.ttClockHour);
      syncDraft();
    }));
    popup.querySelectorAll('[data-tt-clock-minute]').forEach((button) => button.addEventListener('click', () => {
      draft.minute = clean(button.dataset.ttClockMinute);
      syncDraft();
    }));
    doneButton.addEventListener('click', () => {
      if (!(draft.hour && draft.minute)) return;
      const value = `${draft.hour}:${draft.minute}`;
      input.value = value;
      onChange(value);
      closeClockPicker();
      input.blur();
    });

    const handleOutside = (event) => {
      if (popup.contains(event.target) || event.target === input) return;
      closeClockPicker();
    };
    const handleKeydown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeClockPicker();
      input.blur();
    };
    const handleViewportChange = () => positionClockPicker(popup, input);
    activeClockPicker = { input, popup, handleOutside, handleKeydown, handleViewportChange };
    document.addEventListener('keydown', handleKeydown, true);
    document.addEventListener('scroll', handleViewportChange, true);
    global.addEventListener('resize', handleViewportChange);
    global.setTimeout(() => document.addEventListener('pointerdown', handleOutside, true), 0);
    global.requestAnimationFrame(() => {
      positionClockPicker(popup, input);
      popup.querySelector('.olliTtClockOption.selected')?.scrollIntoView({ block:'center' });
      syncDraft();
    });
  }

  function bindClockOnlyTimeInput(input, onChange) {
    if (!input) return;
    input.readOnly = true;
    input.setAttribute('inputmode', 'none');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-haspopup', 'dialog');
    input.setAttribute('aria-expanded', 'false');
    input.addEventListener('click', (event) => {
      event.preventDefault();
      if (input.disabled) return;
      openClockPicker(input, onChange);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') return;
      if (event.key === 'Escape') {
        closeClockPicker();
        input.blur();
        return;
      }
      event.preventDefault();
      if (!input.disabled && (event.key === 'Enter' || event.key === ' ')) openClockPicker(input, onChange);
    });
    input.addEventListener('paste', (event) => event.preventDefault());
    input.addEventListener('drop', (event) => event.preventDefault());
  }

  function esc(value) {
    return clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(value) { return String(value).padStart(2, '0'); }
  function dateKey(date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
  function parseDate(value) {
    const match = clean(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date();
  }
  function addDays(date, amount) { const next = new Date(date); next.setDate(next.getDate() + amount); return next; }
  function mondayOf(value) {
    const date = value instanceof Date ? new Date(value) : parseDate(value);
    date.setHours(0, 0, 0, 0);
    const day = date.getDay() || 7;
    date.setDate(date.getDate() - day + 1);
    return date;
  }
  function koreanDate(value, withYear) {
    const date = value instanceof Date ? value : parseDate(value);
    return `${withYear ? `${date.getFullYear()}년 ` : ''}${date.getMonth() + 1}월 ${date.getDate()}일`;
  }
  function shortDate(value) {
    const date = value instanceof Date ? value : parseDate(value);
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  function todayKey() { return dateKey(new Date()); }
  function nextWeekStartKey() { return dateKey(addDays(mondayOf(new Date()), 7)); }
  function currentWeekEndDate() { return addDays(mondayOf(new Date()), 5); }
  // Use the roster at the end of the selected card's week for both display and save.
  function sessionOrderReferenceDate(dialog) {
    return addDays(dialog.fromTimetable ? mondayOf(dialog.effectiveDate) : state.weekStart, 5);
  }
  function isReservedMoveDate(value) { return clean(value) >= nextWeekStartKey(); }
  function upcomingDateForWeekday(weekday) {
    const today = parseDate(todayKey());
    let delta = Number(weekday) - today.getDay();
    if (delta < 0) delta += 7;
    return dateKey(addDays(today, delta));
  }
  function alignDateToWeekdayOnOrAfter(value, weekday) {
    const date = parseDate(value || todayKey());
    const wanted = Number(weekday);
    let delta = wanted - date.getDay();
    if (delta < 0) delta += 7;
    return addDays(date, delta);
  }
  function isToday(value) { return dateKey(value instanceof Date ? value : parseDate(value)) === todayKey(); }
  function notify(message) {
    if (typeof global.showPushToast === 'function') global.showPushToast(message);
    else alert(message);
  }
  async function refreshStudentsFromServer(options = {}) {
    if (typeof global.loadStudentsFromSupabase === 'function') {
      try { await global.loadStudentsFromSupabase(options); } catch (error) { console.warn('담임 학생정보 동기화 실패:', error); }
    }
  }
  function managedStudents() {
    const elementary = typeof global.getStudentsByType === 'function' ? global.getStudentsByType('elementary') : [];
    const kinder = typeof global.getStudentsByType === 'function' ? global.getStudentsByType('kinder') : [];
    return [...(Array.isArray(elementary) ? elementary : []), ...(Array.isArray(kinder) ? kinder : [])];
  }
  function studentStatus(student) {
    try {
      if (typeof global.getStudentStatus === 'function') return clean(global.getStudentStatus(student)) || 'active';
    } catch (_) {}
    return clean(student && student.status) || 'active';
  }
  function studentByAnyId(studentId) {
    const id = clean(studentId);
    return managedStudents().find((student) => clean(student.id) === id) || null;
  }
  function studentById(studentId) {
    const id = clean(studentId);
    const active = service.activeStudents().find((student) => clean(student.id) === id);
    if (active) return active;
    const inactive = studentByAnyId(id);
    return inactive && studentStatus(inactive) === 'paused' ? inactive : null;
  }
  function isReservedPausedEnrollment(item) {
    const authoritative = clean(item?.student_status);
    return authoritative ? authoritative === 'paused' : studentStatus(studentByAnyId(item?.student_id)) === 'paused';
  }
  function divisionOf(student) { return clean(student && (student.type || student.division)) === 'kinder' ? 'kinder' : 'elementary'; }
  function divisionLabel(division) { return division === 'kinder' ? '유치부' : '초등부'; }
  function classGroupOf(item, key) {
    const value = clean(item && item[key || 'class_group']).toUpperCase();
    return value === 'B' ? 'B' : 'A';
  }
  function classGroupLabel(division, group) {
    if (isHalfHourMode()) return '';
    if (division !== 'kinder') return '';
    return `${classGroupOf({ class_group: group })}반`;
  }
  function timeLabel(time) { return `${Number(time)}시`; }
  function weekdayLabel(weekday) { return DAYS[Number(weekday) - 1] || ''; }

  let timetableMemoHoverPreview = null;

  function hideTimetableMemoHoverPreview() {
    if (timetableMemoHoverPreview) timetableMemoHoverPreview.remove();
    timetableMemoHoverPreview = null;
  }

  function showTimetableMemoHoverPreview(card) {
    if (!card || !card.isConnected) return;
    const host = card.closest('.olliTtClassLane, .olliTtCell');
    if (!host) return;
    const cardRect = card.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const isClipped = cardRect.bottom > hostRect.bottom + 1 || cardRect.top < hostRect.top - 1;
    if (!isClipped) return;
    const text = clean(card.querySelector('strong')?.textContent);
    if (!text) return;

    hideTimetableMemoHoverPreview();
    const preview = document.createElement('div');
    preview.className = 'olliTtMemoHoverPreview';
    preview.innerHTML = `<span aria-hidden="true">📝</span><strong>${esc(text)}</strong>`;
    document.body.appendChild(preview);
    timetableMemoHoverPreview = preview;

    const width = Math.min(Math.max(cardRect.width, 190), Math.max(190, window.innerWidth - 24));
    preview.style.width = `${width}px`;
    const previewRect = preview.getBoundingClientRect();
    let left = cardRect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - previewRect.width - 8));
    let top = cardRect.top - previewRect.height - 6;
    if (top < 8) top = Math.min(window.innerHeight - previewRect.height - 8, cardRect.bottom + 6);
    preview.style.left = `${left}px`;
    preview.style.top = `${Math.max(8, top)}px`;
  }

  function bindTimetableMemoHoverPreview(root) {
    if (!root || root.__olliMemoHoverPreviewBound) return;
    root.__olliMemoHoverPreviewBound = true;
    root.addEventListener('pointerover', (event) => {
      const card = event.target.closest('.olliTtCellMemoCard');
      if (!card || !root.contains(card)) return;
      if (event.relatedTarget && card.contains(event.relatedTarget)) return;
      showTimetableMemoHoverPreview(card);
    });
    root.addEventListener('pointerout', (event) => {
      const card = event.target.closest('.olliTtCellMemoCard');
      if (!card || !root.contains(card)) return;
      if (event.relatedTarget && card.contains(event.relatedTarget)) return;
      hideTimetableMemoHoverPreview();
    });
    root.addEventListener('scroll', hideTimetableMemoHoverPreview, true);
  }

  function ensureUi() {
    const host = document.getElementById('recordBodyNew');
    if (!host) return null;
    const legacyTabs = document.getElementById('olliTtTabs');
    if (legacyTabs) legacyTabs.remove();
    let root = document.getElementById('olliTtRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'olliTtRoot';
      root.className = 'olliTtRoot';
      root.setAttribute('aria-live', 'polite');
      host.insertBefore(root, document.getElementById('pcAcademyDetailPanel'));
      root.addEventListener('click', onTimetableClick);
      root.addEventListener('pointerdown', onTimetableCardPress, true);
      document.addEventListener('pointermove', onTimetableCardPressMove, true);
      document.addEventListener('pointerup', onTimetableCardPressEnd, true);
      document.addEventListener('pointercancel', onTimetableCardPressEnd, true);
      global.addEventListener('blur', cancelTimetableCardPress);
      root.addEventListener('dragstart', onTimetableDragStart);
      root.addEventListener('dragover', onTimetableDragOver);
      root.addEventListener('dragleave', onTimetableDragLeave);
      root.addEventListener('drop', onTimetableDrop);
      root.addEventListener('dragend', clearTimetableDrag);
    }
    bindTimetableMemoHoverPreview(root);
    ensureDialog();
    return { host, root };
  }

  function ensureDialog() {
    let overlay = document.getElementById('olliTtOverlay');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'olliTtOverlay';
    overlay.tabIndex = -1;
    overlay.innerHTML = '<div id="olliTtDialog" role="dialog" aria-modal="true" aria-labelledby="olliTtDialogTitle"></div>';
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay && !state.saving) closeDialog();
    });
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !state.saving) closeDialog();
    });
    document.body.appendChild(overlay);
    return overlay;
  }

  function setView() {
    state.view = 'schedule';
    const ui = ensureUi();
    if (!ui) return;
    const screen = document.getElementById('recordRoomScreen');
    if (screen) screen.classList.toggle('olliPcAttendanceScheduleView', state.active);
    ui.root.classList.toggle('show', state.active);

    if (!state.active) { clearTimetableDrag(); return; }
    renderWorkspaceHeader();
    renderSidebar();
    if (state.pane === 'attendance') loadAttendanceRegister();
    else loadWeek();
  }

  function syncAttendanceActive() {
    const shell = document.getElementById('olliPcShell');
    const section = shell ? clean(shell.dataset.pcSection) : '';
    state.active = section === 'schedule';
    const ui = ensureUi();
    if (!ui) return;
    if (!state.active) {
      attendanceRegisterRuntime?.stopAttendanceEditing();
      cancelTimetableCardPress();
      ui.root.classList.remove('show');
      const screen = document.getElementById('recordRoomScreen');
      if (screen) screen.classList.remove('olliPcAttendanceScheduleView');
      closeDialog();
      return;
    }
    setView();
  }


  function currentSyncAcademyId() {
    return typeof service.currentAcademyId === 'function' ? clean(service.currentAcademyId()) : '';
  }

  function scheduleEditorOpen() {
    // 실제 시간표 편집 UI만 Realtime 반영을 보류합니다.
    // 다른 화면의 검색/채팅 입력창 포커스는 섹션 전환 뒤에도 남을 수 있으므로 동기화를 막지 않습니다.
    return !!state.dialog || !!state.dragSource || Array.from(document.querySelectorAll('.modalOverlay')).some(el => el.getClientRects().length);
  }

  async function refreshActiveSchedulePane(realtimeContext) {
    if (!state.active || state.view !== 'schedule') return false;
    // 시간표/출석부 Realtime 갱신은 학생 정보를 읽기만 합니다.
    // 연령/학년 자동 보정 저장은 앱 시작 시 별도 경로에서만 수행합니다.
    await refreshStudentsFromServer({ skipLifecycleSync: true });
    if (realtimeContext && (!realtimeContext.isCurrent() || state.saving || scheduleEditorOpen())) return false;
    if (state.pane === 'attendance') return loadAttendanceRegister(realtimeContext);
    return loadWeek(realtimeContext);
  }

  async function readScheduleSyncRevision() {
    if (typeof service.loadSyncRevision !== 'function') return 0;
    const info = await service.loadSyncRevision();
    return Number(info && info.version || 0);
  }

  async function checkLiveScheduleSync(forceRefresh, realtimeContext) {
    if (!state.active || state.view !== 'schedule' || state.saving || state.syncChecking
      || state.loading
      || (state.pane === 'attendance' && state.attendanceLoading)
      || Number(state.attendanceSavingCount || 0) > 0
      || scheduleEditorOpen()) return false;
    if (!forceRefresh && typeof document !== 'undefined' && document.hidden) return false;
    const academyId = currentSyncAcademyId();
    if (!academyId) return false;
    const sessionToken = localStorage.getItem('olli_account_session_token_v1');
    const pane = state.pane;
    const week = dateKey(state.weekStart);
    const month = state.attendanceMonth;
    const isCurrent = () => academyId === currentSyncAcademyId()
      && sessionToken === localStorage.getItem('olli_account_session_token_v1')
      && pane === state.pane && week === dateKey(state.weekStart) && month === state.attendanceMonth
      && (!realtimeContext || realtimeContext.isCurrent());
    if (state.syncAcademyId !== academyId) {
      state.syncAcademyId = academyId;
      state.syncRevision = 0;
    }

    state.syncChecking = true;
    try {
      const version = await readScheduleSyncRevision();
      if (!version || !isCurrent() || state.saving || scheduleEditorOpen()) return false;
      const previous = Number(state.syncRevision || 0);
      const shouldRefresh = (previous > 0 && version !== previous) || (!!realtimeContext && !previous);
      if (shouldRefresh) {
        if (await refreshActiveSchedulePane({ isCurrent }) === false) return false;
      }
      if (!isCurrent()) return false;
      state.syncRevision = version;
      return true;
    } catch (error) {
      console.warn('시간표 실시간 동기화 확인 실패:', error);
      return false;
    } finally {
      state.syncChecking = false;
    }
  }

  async function syncBeforeScheduleMutation() {
    if (typeof service.loadSyncRevision !== 'function') return;
    const academyId = currentSyncAcademyId();
    if (!academyId) return;
    if (state.syncAcademyId !== academyId) {
      state.syncAcademyId = academyId;
      state.syncRevision = 0;
    }
    try {
      const version = await readScheduleSyncRevision();
      if (!version) return;
      const previous = Number(state.syncRevision || 0);
      if (!previous || version !== previous) {
        state.syncRevision = version;
        await refreshActiveSchedulePane();
      }
    } catch (error) {
      console.warn('저장 전 시간표 최신 확인 실패:', error);
    }
  }

  if (!global.__OLLI_KINDER_TIMETABLE_MODE_SYNC_V1__) {
    global.__OLLI_KINDER_TIMETABLE_MODE_SYNC_V1__ = true;
    global.addEventListener('olli:kinder-timetable-mode-changed', () => {
      if (!state.active || state.pane !== 'schedule') return;
      closeDialog();
      renderTimetable();
      renderSidebar();
    });
  }

  if (!global.__OLLI_TIMETABLE_LAYOUT_SETTINGS_SYNC_V1__) {
    global.__OLLI_TIMETABLE_LAYOUT_SETTINGS_SYNC_V1__ = true;
    global.addEventListener('olli:timetable-layout-settings-changed', () => {
      if (!state.active || state.pane !== 'schedule') return;
      closeDialog();
      renderTimetable();
      renderSidebar();
    });
  }

  if (!global.__OLLI_TIMETABLE_LIVE_SYNC_V1__) {
    global.__OLLI_TIMETABLE_LIVE_SYNC_V1__ = true;
    // 시간표와 출석부 모두 Supabase Realtime을 사용합니다.
    // 포커스/화면 복귀 때만 revision을 한 번 확인해 연결 공백을 보완합니다.
    global.addEventListener('focus', () => { checkLiveScheduleSync(true); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) checkLiveScheduleSync(true);
    });
  }

  if (typeof global.OlliRealtime?.watchDomain === 'function') {
    global.OlliRealtime.watchDomain('schedule', (context) => {
      // 시간표와 출석부는 같은 schedule revision 신호를 기준으로
      // 현재 열려 있는 pane의 서버 원본을 다시 읽습니다.
      if (!state.active || state.view !== 'schedule') return false;
      if (state.pane !== 'schedule' && state.pane !== 'attendance') return false;
      return checkLiveScheduleSync(true, context);
    });
  }

  async function loadWeek(realtimeContext, options = {}) {
    if (!state.active || state.view !== 'schedule' || state.pane !== 'schedule') return false;
    const requestedWeek = dateKey(state.weekStart);
    const requestedAcademyId = typeof service.currentAcademyId === 'function' ? service.currentAcademyId() : '';
    const requestedSession = localStorage.getItem('olli_account_session_token_v1');
    const wasShowingRequestedWeek = state.dataWeek === requestedWeek && state.dataAcademyId === requestedAcademyId;
    // A committed save wins over any pre-save Realtime read. The existing
    // loadToken guard will discard the superseded in-flight response.
    if (!options.force && state.loading && state.loadingWeek === requestedWeek && state.dataAcademyId === requestedAcademyId) return false;
    if ((!state.data || state.dataWeek !== requestedWeek || state.dataAcademyId !== requestedAcademyId) && typeof service.getCachedWeek === 'function') {
      const cached = service.getCachedWeek(requestedWeek);
      if (cached) {
        state.data = cached;
        state.dataWeek = requestedWeek;
        state.dataAcademyId = requestedAcademyId;
        renderSidebar();
      } else {
        state.data = null;
        state.dataWeek = '';
        state.dataAcademyId = requestedAcademyId;
      }
    }
    const token = ++state.loadToken;
    state.loading = true;
    state.loadingWeek = requestedWeek;
    const hasRenderedGrid = !!document.querySelector('#olliTtRoot .olliTtGrid');
    if (!wasShowingRequestedWeek || !hasRenderedGrid) renderTimetable();
    try {
      const data = await service.loadWeek(requestedWeek);
      if (token !== state.loadToken) return false;
      if (requestedAcademyId !== currentSyncAcademyId()
        || requestedSession !== localStorage.getItem('olli_account_session_token_v1')
        || requestedWeek !== dateKey(state.weekStart)
        || (realtimeContext && (!realtimeContext.isCurrent() || state.saving || scheduleEditorOpen()))) {
        state.loading = false;
        state.loadingWeek = '';
        return false;
      }
      const changed = state.dataWeek !== requestedWeek || state.dataAcademyId !== requestedAcademyId || JSON.stringify(state.data) !== JSON.stringify(data);
      state.data = data;
      state.dataWeek = requestedWeek;
      state.dataAcademyId = requestedAcademyId;
      state.loading = false;
      state.loadingWeek = '';
      if (changed) {
        renderTimetable();
        renderSidebar();
        refreshOpenStudentInfoPanel();
      }
      return true;
    } catch (error) {
      if (token !== state.loadToken) return false;
      state.loading = false;
      state.loadingWeek = '';
      if (requestedAcademyId !== currentSyncAcademyId()
        || requestedSession !== localStorage.getItem('olli_account_session_token_v1')
        || (realtimeContext && !realtimeContext.isCurrent())) return false;
      if (!state.data || state.dataWeek !== requestedWeek || state.dataAcademyId !== requestedAcademyId) {
        state.data = { error: error && (error.message || error) || '시간표를 불러오지 못했습니다.' };
        state.dataWeek = requestedWeek;
        state.dataAcademyId = requestedAcademyId;
        renderTimetable();
      }
      return false;
    }
  }

  function enrollments() { return Array.isArray(state.data && state.data.enrollments) ? state.data.enrollments : []; }
  function waitlist() { return Array.isArray(state.data && state.data.waitlist) ? state.data.waitlist : []; }
  function oneTimeSessions() { return Array.isArray(state.data && state.data.one_time_sessions) ? state.data.one_time_sessions : []; }
  function changes() { return Array.isArray(state.data && state.data.changes) ? state.data.changes : []; }
  function attendanceMarks() { return Array.isArray(state.data && state.data.attendance) ? state.data.attendance : []; }
  function pickups() { return Array.isArray(state.data && state.data.pickups) ? state.data.pickups : []; }
  function calendarDays() { return Array.isArray(state.data && state.data.calendar_days) ? state.data.calendar_days : []; }
  function calendarInfo(value) {
    const key = value instanceof Date ? dateKey(value) : clean(value).slice(0, 10);
    return calendarDays().find((item) => clean(item && item.session_date).slice(0, 10) === key) || null;
  }
  function isHolidayDate(value) { const info = calendarInfo(value); return !!(info && info.is_holiday === true); }
  function holidayName(value) { return clean(calendarInfo(value)?.name); }
  function classSplitPeriods() { return Array.isArray(state.data && state.data.class_split_periods) ? state.data.class_split_periods : []; }
  function kinderClassMerges() { return Array.isArray(state.data && state.data.kinder_class_merges) ? state.data.kinder_class_merges : []; }
  function cellMemos() { return Array.isArray(state.data && state.data.cell_memos) ? state.data.cell_memos : []; }
  function classTeachers() { return Array.isArray(state.data && state.data.class_teachers) ? state.data.class_teachers : []; }
  function teacherOverrides() { return Array.isArray(state.data && state.data.teacher_overrides) ? state.data.teacher_overrides : []; }
  function teacherMembers() { return Array.isArray(state.data && state.data.teacher_members) ? state.data.teacher_members : []; }
  function teacherDisplayName(value) {
    const name = clean(value);
    if (!name) return '';
    return /T$/i.test(name) ? name : `${name}T`;
  }
  function teacherMemberById(memberId) {
    const id = clean(memberId);
    return teacherMembers().find((item) => clean(item && item.id) === id) || null;
  }
  function classTeacherFor(division, weekday, time, classGroup) {
    const group = classGroupOf({ class_group: classGroup });
    return classTeachers().find((item) => clean(item && item.division) === clean(division)
      && Number(item.weekday) === Number(weekday)
      && Number(item.time_slot) === Number(time)
      && classGroupOf(item) === group) || null;
  }
  function classTeacherLabel(division, weekday, time, classGroup) {
    const item = classTeacherFor(division, weekday, time, classGroup);
    return item ? teacherDisplayName(item.teacher_name) : '';
  }
  function teacherOverrideFor(division, sessionDate, time, classGroup) {
    const keyDate = sessionDate instanceof Date ? dateKey(sessionDate) : clean(sessionDate).slice(0, 10);
    const group = classGroupOf({ class_group: classGroup });
    return teacherOverrides().find((item) => clean(item && item.division) === clean(division)
      && clean(item && item.session_date).slice(0, 10) === keyDate
      && Number(item && item.time_slot) === Number(time)
      && classGroupOf(item) === group) || null;
  }
  function effectiveClassTeacherLabel(division, sessionDate, time, classGroup) {
    const override = teacherOverrideFor(division, sessionDate, time, classGroup);
    if (override && clean(override.teacher_name)) return `${teacherDisplayName(override.teacher_name)} · 대체`;
    const date = sessionDate instanceof Date ? sessionDate : parseDate(sessionDate);
    return classTeacherLabel(division, date.getDay(), time, classGroup);
  }
  function isClassSplit(division, weekday, time, targetDate) {
    if (division === 'kinder') {
      return !kinderClassMerges().some((item) => Number(item.weekday) === Number(weekday) && Number(item.time_slot) === Number(time));
    }
    const key = targetDate instanceof Date ? dateKey(targetDate) : clean(targetDate).slice(0, 10);
    if (!key) return false;
    return classSplitPeriods().some((item) => {
      if (Number(item && item.weekday) !== Number(weekday) || Number(item && item.time_slot) !== Number(time)) return false;
      const from = clean(item && item.effective_from).slice(0, 10);
      const to = clean(item && item.effective_to).slice(0, 10);
      return (!from || from <= key) && (!to || to >= key);
    });
  }
  function enrollmentEffectiveOn(enrollment, date) {
    const key = dateKey(date);
    return clean(enrollment.effective_from) <= key
      && (!clean(enrollment.effective_to) || clean(enrollment.effective_to) >= key);
  }
  function enrollmentActiveOn(enrollment, date) {
    return Number(enrollment.weekday) === date.getDay() && enrollmentEffectiveOn(enrollment, date);
  }
  function timeSlotMatches(division, date, displayedTime, storedTime) {
    const expected = Number(displayedTime);
    const legacySaturdayTime = division === 'elementary' && date.getDay() === 6 && expected >= 10 && expected <= 12
      ? expected - 9
      : null;
    return Number(storedTime) === expected || Number(storedTime) === legacySaturdayTime;
  }
  function enrollmentSessionKey(item) {
    if (!item) return '';
    return `${Number(item.weekday)}|${Number(item.time_slot)}|${classGroupOf(item)}`;
  }

  function activeWeeklySessions(studentId, date) {
    return enrollments().filter((candidate) => clean(candidate.student_id) === clean(studentId)
      && enrollmentEffectiveOn(candidate, date))
      .sort((a, b) => Number(a.weekday) - Number(b.weekday)
        || Number(a.time_slot) - Number(b.time_slot)
        || classGroupOf(a).localeCompare(classGroupOf(b)));
  }

  function secondWeeklySession(studentId, date) {
    const weeklySessions = activeWeeklySessions(studentId, date);
    if (weeklySessions.length !== 2) return null;
    return weeklySessions.find((item) => Number(item.session_order) === 2) || weeklySessions[1];
  }

  function isSecondWeeklySession(item, date) {
    if (!item) return false;
    // Week RPC has already resolved the saved order for the displayed week.
    // A later-starting companion lesson must not hide an explicitly ranked card.
    const order = Number(item.session_order);
    if (order === 1 || order === 2) return order === 2;
    // Preserve the historical fallback only for unranked legacy enrollments.
    const second = secondWeeklySession(item.student_id, date);
    return !!second && clean(second.id) === clean(item.id);
  }

  async function setWeeklySessionOrder(dialog, enrollmentId, order) {
    const studentId = dialog.studentId;
    const date = sessionOrderReferenceDate(dialog);
    const weeklySessions = activeWeeklySessions(studentId, date);
    if (typeof service.setSessionOrder !== 'function') throw new Error('수업 회차 저장 기능을 불러오지 못했습니다.');
    if (weeklySessions.length !== 2) throw new Error('해당 주에 유효한 정규수업이 2개인지 확인해 주세요. 시간표를 새로고침한 후 다시 시도해 주세요.');
    const selected = weeklySessions.find((item) => clean(item.id) === clean(enrollmentId));
    if (!selected) throw new Error('선택한 수업이 해당 주에 유효하지 않습니다. 시간표를 새로고침해 주세요.');
    if (![1, 2].includes(Number(order))) throw new Error('1회차 또는 2회차를 선택해 주세요.');
    await service.setSessionOrder(studentId, enrollmentId, Number(order), dateKey(mondayOf(date)));
    await refreshStudentsFromServer();
    await loadWeek(undefined, { force: true });
    return true;
  }

  function cellMemoInfo(division, date, time) {
    const keyDate = date instanceof Date ? dateKey(date) : clean(date);
    return cellMemos().find((item) => clean(item.division) === clean(division)
      && clean(item.session_date) === keyDate
      && Number(item.time_slot) === Number(time)) || null;
  }

  function cellMemoText(division, date, time) {
    return clean(cellMemoInfo(division, date, time)?.note);
  }

  function cellMemoClassGroup(division, date, time) {
    const raw = clean(cellMemoInfo(division, date, time)?.class_group).toUpperCase();
    return raw === 'B' ? 'B' : 'A';
  }

  async function saveCellMemoText(division, date, time, note, classGroup, memoId) {
    if (typeof service.saveCellMemo !== 'function') throw new Error('시간표 메모 서버 연결을 찾지 못했습니다.');
    const keyDate = date instanceof Date ? dateKey(date) : clean(date);
    return service.saveCellMemo(clean(division), keyDate, Number(time), clean(note), classGroupOf({ class_group: classGroup }), clean(memoId) || null);
  }


  // Movement styling and capacity projection are scoped to one calendar week.
  function isMoveTransitionWeek(effectiveDate, sessionDate) {
    const key = clean(effectiveDate).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(key)
      && dateKey(mondayOf(key)) === dateKey(mondayOf(sessionDate));
  }
  function regularMoveInWeek(enrollmentId, sessionDate, side, changeRows) {
    const id = clean(enrollmentId);
    const key = side === 'target' ? 'target_enrollment_id' : 'source_enrollment_id';
    return !!id && (Array.isArray(changeRows) ? changeRows : changes()).some((change) =>
      clean(change.change_type) === 'move'
      && (change.status === 'scheduled' || change.status === 'applied')
      && clean(change[key]) === id
      && isMoveTransitionWeek(change.effective_date, sessionDate));
  }
  function scheduledMoveRows(studentId) {
    return changes().filter((change) => clean(change.student_id) === clean(studentId)
      && clean(change.change_type) === 'move' && change.status === 'scheduled'
      && clean(change.effective_date) > todayKey());
  }
  function moveReservationEnrollment(change, side) {
    const id = clean(change[side === 'source' ? 'source_enrollment_id' : 'target_enrollment_id']);
    if (!id) return null;
    const week = capacityWeekData(parseDate(change.effective_date));
    const candidates = [week, state.data].flatMap((data) =>
      (Array.isArray(data?.move_source_enrollments) ? data.move_source_enrollments : [])
        .concat(Array.isArray(data?.enrollments) ? data.enrollments : []));
    return candidates.find((row) => clean(row.id) === id
      && clean(row.student_id) === clean(change.student_id)) || null;
  }
  function scheduledMoveForReturn(source, target) {
    if (source.kind !== 'regular') return null;
    return scheduledMoveRows(source.row.student_id).find((change) => {
      if (clean(change.target_enrollment_id) !== source.id
        || !isMoveTransitionWeek(change.effective_date, source.date)
        || !isMoveTransitionWeek(change.effective_date, target.date)) return false;
      const original = moveReservationEnrollment(change, 'source');
      return !!original && clean(original.division) === target.division
        && Number(original.weekday) === target.weekday
        && timeSlotMatches(target.division, parseDate(target.date), target.time, original.time_slot)
        && (isHalfHourMode() || !isClassSplit(target.division, target.weekday, target.time, target.date)
          || classGroupOf(original) === target.classGroup);
    }) || null;
  }
  function moveReservationSlotText(change, row, division) {
    if (!row) return '일정 확인 중';
    const date = addDays(mondayOf(change.effective_date), Number(row.weekday) - 1);
    const time = storedTimeForCell(division, date, row.time_slot);
    const group = !isHalfHourMode() && isClassSplit(division, Number(row.weekday), time, date)
      ? ' ' + classGroupOf(row) + '반' : '';
    return shortDate(date) + ' ' + weekdayLabel(row.weekday) + ' ' + scheduleSlotLabel(division, time, row.class_group, row.weekday) + group;
  }
  // Resolve the actual net move of a single enrollment lineage for this week.
  // Intermediate moves are audit history, not additional source cards.
  function netRegularMoveFor(enrollmentId, date, side) {
    const id = clean(enrollmentId);
    const rows = changes().filter((c) => clean(c.change_type) === 'move'
      && (c.status === 'scheduled' || c.status === 'applied')
      && isMoveTransitionWeek(c.effective_date, date));
    const bySource = (key) => rows.filter(c => clean(c.source_enrollment_id) === key);
    const byTarget = (key) => rows.filter(c => clean(c.target_enrollment_id) === key);
    const first = side === 'source' ? bySource(id) : byTarget(id);
    if (first.length !== 1) return null;
    if (side === 'source' && byTarget(id).length) return null;
    if (side === 'target' && bySource(id).length) return null;
    let root = first[0], leaf = first[0];
    const seen = new Set([clean(first[0].id)]);
    for (;;) {
      const previous = byTarget(clean(root.source_enrollment_id));
      if (!previous.length) break;
      if (previous.length !== 1 || seen.has(clean(previous[0].id))
        || clean(previous[0].student_id) !== clean(root.student_id)) return null;
      root = previous[0]; seen.add(clean(root.id));
    }
    for (;;) {
      const next = bySource(clean(leaf.target_enrollment_id));
      if (!next.length) break;
      if (next.length !== 1 || seen.has(clean(next[0].id))
        || clean(next[0].student_id) !== clean(leaf.student_id)) return null;
      leaf = next[0]; seen.add(clean(leaf.id));
    }
    const original = moveReservationEnrollment(root, 'source');
    const final = moveReservationEnrollment(leaf, 'target');
    if (!original || !final) return { ...root, target_enrollment_id:leaf.target_enrollment_id };
    if (Number(original.weekday) === Number(final.weekday)
      && Number(original.time_slot) === Number(final.time_slot)
      && clean(original.division) === clean(final.division)
      && (isHalfHourMode() || classGroupOf(original) === classGroupOf(final))) return null;
    return { ...root, target_enrollment_id:leaf.target_enrollment_id };
  }

  function appliedMoveForReturn(source, target) {
    if (source.kind !== 'regular' || !isMoveTransitionWeek(todayKey(), source.date)
      || !isMoveTransitionWeek(todayKey(), target.date)) return null;
    const rows = changes().filter((c) => clean(c.student_id) === clean(source.row.student_id)
      && clean(c.change_type) === 'move' && c.status === 'applied'
      && isMoveTransitionWeek(c.effective_date, target.date));
    let cursor = source.id;
    const seen = new Set();
    for (;;) {
      const links = rows.filter(c => clean(c.target_enrollment_id) === cursor);
      if (links.length !== 1 || seen.has(clean(links[0].id))) return null;
      const change = links[0];
      seen.add(clean(change.id));
      const original = moveReservationEnrollment(change, 'source');
      if (!original) return null;
      if (clean(original.division) === target.division && Number(original.weekday) === target.weekday
        && timeSlotMatches(target.division, parseDate(target.date), target.time, original.time_slot)
        && (isHalfHourMode() || !isClassSplit(target.division, target.weekday, target.time, target.date)
          || classGroupOf(original) === target.classGroup)) return change;
      cursor = clean(change.source_enrollment_id);
    }
  }

  function movedSourceEnrollments(division, date, time, classGroup) {
    const sources = (Array.isArray(state.data?.move_source_enrollments) ? state.data.move_source_enrollments : []).concat(enrollments());
    const seen = new Set();
    return sources.filter((item) => {
      const id = clean(item.id);
      if (!id || seen.has(id) || clean(item.division) !== division
        || Number(item.weekday) !== date.getDay()
        || !timeSlotMatches(division, date, time, item.time_slot)
        || (classGroup && classGroupOf(item) !== classGroupOf({class_group:classGroup}))
        || !netRegularMoveFor(id, date, 'source')) return false;
      seen.add(id);
      return true;
    });
  }
  function movedSourcePickups(date, classTime) {
    const sources = Array.isArray(state.data?.move_source_pickups) ? state.data.move_source_pickups : [];
    return sources.filter((item) => Number(item.weekday) === date.getDay()
      && Number(item.class_time) === Number(classTime)
      && isMoveTransitionWeek(item.move_effective_date, date));
  }
  function slotRegulars(division, date, time, classGroup) {
    return enrollments().filter((item) => clean(item.division) === division && timeSlotMatches(division, date, time, item.time_slot) && enrollmentActiveOn(item, date)
      && !regularMoveInWeek(item.id, date, 'source')
      && (!classGroup || classGroupOf(item) === classGroupOf({ class_group: classGroup })))
      .sort((a, b) => Number(isSecondWeeklySession(b, date)) - Number(isSecondWeeklySession(a, date)));
  }
  function waitRequestedDate(item) {
    const requestedAt = new Date(clean(item && item.requested_at));
    if (Number.isNaN(requestedAt.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(requestedAt);
    const value = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${value('year')}-${value('month')}-${value('day')}`;
  }
  function slotWaitlist(division, date, time, classGroup) {
    const dayKey = dateKey(date);
    return waitlist().filter((item) => clean(item.division) === division && Number(item.target_weekday) === Number(date.getDay()) && timeSlotMatches(division, date, time, item.target_time_slot)
      // The desired start date takes precedence over when the request was created.
      && (!clean(item.desired_effective_date).slice(0, 10)
        ? (!waitRequestedDate(item) || waitRequestedDate(item) <= dayKey)
        : clean(item.desired_effective_date).slice(0, 10) <= dayKey)
      && (!classGroup || classGroupOf(item, 'target_class_group') === classGroupOf({ class_group: classGroup })));
  }
  function slotMakeups(division, date, time, classGroup) {
    const key = dateKey(date);
    return oneTimeSessions().filter((item) => clean(item.division) === division && clean(item.session_date) === key && timeSlotMatches(division, date, time, item.time_slot)
      && (!classGroup || classGroupOf(item) === classGroupOf({ class_group: classGroup })));
  }
  function capacityFor(division) {
    return division === 'kinder'
      ? 5
      : Number(state.data && state.data.elementary_capacity || 5);
  }
  function attendanceMarked(studentId, date, time, classGroup, sessionKind) {
    const key = dateKey(date);
    return attendanceMarks().some((item) => clean(item.student_id) === clean(studentId)
      && clean(item.session_date) === key
      && Number(item.time_slot) === Number(time)
      && classGroupOf(item) === classGroupOf({ class_group: classGroup })
      && clean(item.session_kind) === clean(sessionKind));
  }

  function attendanceOverrideMarks() {
    return Array.isArray(state.data && state.data.attendance_overrides) ? state.data.attendance_overrides : [];
  }

  function attendanceMarkTime(item) {
    const value = Date.parse(clean(item && (item.marked_at || item.updated_at)));
    return Number.isFinite(value) ? value : 0;
  }

  function timetableAttendanceSessionStatus(studentId, date, time, classGroup, sessionKind) {
    const key = dateKey(date);
    const group = classGroupOf({ class_group: classGroup });
    const kind = clean(sessionKind) === 'makeup' ? 'makeup' : 'regular';
    const actual = attendanceMarks()
      .filter((item) => clean(item.student_id) === clean(studentId)
        && clean(item.session_date) === key
        && Number(item.time_slot) === Number(time)
        && classGroupOf(item) === group
        && clean(item.session_kind) === kind)
      .sort((a, b) => attendanceMarkTime(b) - attendanceMarkTime(a))[0] || null;
    const override = attendanceOverrideMarks()
      .filter((item) => clean(item.student_id) === clean(studentId)
        && clean(item.session_date) === key
        && Number(item.time_slot) === Number(time)
        && classGroupOf(item) === group
        && clean(item.register_session_kind || item.session_kind) === kind)
      .sort((a, b) => attendanceMarkTime(b) - attendanceMarkTime(a))[0] || null;
    if (override && (!actual || attendanceMarkTime(override) >= attendanceMarkTime(actual))) {
      return clean(override.register_status || override.status);
    }
    if (actual) return kind === 'makeup' ? 'makeup' : 'present';
    return '';
  }
  function pickupEffectiveOn(item, date) {
    const key = dateKey(date);
    return clean(item.effective_from) <= key
      && (!clean(item.effective_to) || clean(item.effective_to) >= key);
  }
  function pickupActiveOn(item, date) {
    return Number(item.weekday) === date.getDay() && pickupEffectiveOn(item, date);
  }
  function pickupScope(item) {
    return clean(item && item.pickup_scope) === 'daily' ? 'daily' : 'weekly';
  }
  function slotPickups(date, classTime) {
    const rows = pickups().filter((item) => Number(item.class_time) === Number(classTime) && pickupActiveOn(item, date));
    const dailyStudentIds = new Set(
      rows.filter((item) => pickupScope(item) === 'daily').map((item) => clean(item.student_id)).filter(Boolean)
    );
    const effectiveRows = rows.filter((item) => pickupScope(item) === 'daily' || !dailyStudentIds.has(clean(item.student_id)));
    // Order the visible cards by earliest pickup time, then group matching locations.
    // Dropoff-only cards use their dropoff time/location; missing times appear last.
    const pickupMinutes = (item) => {
      const value = clean(item.is_dropoff === true ? item.dropoff_time : item.pickup_time);
      const match = value.match(/^(\d{1,2}):(\d{2})/);
      if (!match) return Infinity;
      const hour = Number(match[1]);
      const minute = Number(match[2]);
      return hour < 24 && minute < 60 ? hour * 60 + minute : Infinity;
    };
    const locationKey = (item) => clean(item.is_dropoff === true
      ? (clean(item.dropoff_label) || item.pickup_label) : item.pickup_label)
      .replace(/\s+/g, ' ').toLocaleLowerCase('ko');
    return effectiveRows.map((item, index) => ({
      item, index, minutes: pickupMinutes(item), location: locationKey(item)
    }))
      .sort((a, b) => a.minutes - b.minutes
        || (!a.location) - (!b.location)
        || a.location.localeCompare(b.location, 'ko')
        || a.index - b.index)
      .map(({ item }) => item);
  }
  function recurringPickupTemplateForStudent(studentId, dialog) {
    const id = clean(studentId);
    if (!id || !dialog) return null;
    const date = parseDate(dialog.date);
    const candidates = pickups().filter((item) =>
      clean(item.student_id) === id
      && pickupScope(item) === 'weekly'
      && pickupEffectiveOn(item, date)
    );
    if (!candidates.length) return null;
    const exact = candidates.find((item) =>
      Number(item.weekday) === Number(dialog.weekday)
      && Number(item.class_time) === Number(dialog.classTime)
    );
    if (exact) return exact;
    const sameClassTime = candidates.filter((item) => Number(item.class_time) === Number(dialog.classTime));
    if (sameClassTime.length === 1) return sameClassTime[0];
    const sameWeekday = candidates.filter((item) => Number(item.weekday) === Number(dialog.weekday));
    if (sameWeekday.length === 1) return sameWeekday[0];
    return candidates.length === 1 ? candidates[0] : null;
  }
  function applyRecurringPickupTemplate(dialog, studentId) {
    const template = recurringPickupTemplateForStudent(studentId, dialog);
    dialog.loadedPickupTemplateId = template ? clean(template.id) : '';
    if (!template) {
      dialog.pickupLabel = '';
      dialog.pickupTime = '';
      dialog.dropoffLabel = '';
      dialog.dropoffTime = '';
      return false;
    }
    dialog.pickupLabel = template.is_dropoff === true ? '' : clean(template.pickup_label);
    dialog.pickupTime = template.is_dropoff === true ? '' : pickupTimeInputValue(template.pickup_time);
    dialog.dropoffLabel = clean(template.dropoff_label) || (template.is_dropoff === true ? clean(template.pickup_label) : '');
    dialog.dropoffTime = pickupTimeInputValue(template.dropoff_time);
    return true;
  }
  function pickupTimeLabel(value) {
    const match = clean(value).match(/^(\d{1,2}):(\d{2})/);
    if (!match) return clean(value);
    const hour = Number(match[1]);
    return `${hour > 12 ? hour - 12 : hour}:${match[2]}`;
  }
  function pickupTimeInputValue(value) {
    const match = clean(value).match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    return `${pad(Number(match[1]))}:${match[2]}`;
  }
  // Capacity must be calculated from the requested week, never an unrelated
  // currently visible week. Future weeks are read-only snapshots.
  const capacityWeeks = new Map();
  const capacityRequests = new Map();
  let capacityAcademyId = '';
  function capacityWeekData(date) {
    const academyId = currentSyncAcademyId();
    if (capacityAcademyId !== academyId) {
      capacityWeeks.clear();
      capacityRequests.clear();
      capacityAcademyId = academyId;
    }
    const week = dateKey(mondayOf(date));
    if (state.data && state.dataWeek === week && state.dataAcademyId === academyId) return state.data;
    return capacityWeeks.get(week) || null;
  }
  function fetchCapacityWeek(dateKeyValue) {
    const date = parseDate(dateKeyValue);
    const week = dateKey(mondayOf(date));
    if (capacityWeekData(date) || capacityRequests.has(week)) return;
    const academyId = currentSyncAcademyId();
    const request = service.loadWeek(week).then((data) => {
      if (currentSyncAcademyId() !== academyId || capacityAcademyId !== academyId) return;
      capacityWeeks.set(week, data);
      if (state.dialog && state.dialog.kind === 'regularSettings'
        && (dateKey(mondayOf(state.dialog.effectiveDate)) === week
          || scheduledMoveRows(state.dialog.studentId).some((change) => dateKey(mondayOf(change.effective_date)) === week))) renderDialog();
    }).catch((error) => {
      console.warn('미래 수업 정원 확인 실패:', error);
    }).finally(() => {
      if (capacityRequests.get(week) === request) capacityRequests.delete(week);
    });
    capacityRequests.set(week, request);
  }
  function countAt(division, weekday, time, targetDate, classGroup, includeAbsenceVacancy) {
    const date = parseDate(targetDate || todayKey());
    const wantedDay = Number(weekday);
    if (date.getDay() !== wantedDay) {
      const delta = (wantedDay - date.getDay() + 7) % 7;
      date.setDate(date.getDate() + delta);
    }
    const data = capacityWeekData(date);
    if (!data) return null;
    const regular = (Array.isArray(data.enrollments) ? data.enrollments : []).filter((item) =>
      clean(item.division) === division && timeSlotMatches(division, date, time, item.time_slot)
      && enrollmentActiveOn(item, date)
      && !regularMoveInWeek(item.id, date, 'source', data.changes)
      && (!classGroup || classGroupOf(item) === classGroupOf({ class_group: classGroup })));
    const sessionKey = dateKey(date);
    const absenceRows = Array.isArray(data.attendance_overrides) ? data.attendance_overrides : [];
    const absentRegularCount = includeAbsenceVacancy ? regular.filter((item) =>
      !isReservedPausedEnrollment(item) && absenceRows.some((mark) => clean(mark.student_id) === clean(item.student_id)
        && clean(mark.session_date) === sessionKey
        && Number(mark.time_slot) === Number(item.time_slot)
        && classGroupOf(mark) === classGroupOf(item)
        && clean(mark.register_session_kind || mark.session_kind) === 'regular'
        && clean(mark.register_status || mark.status) === 'absent')
    ).length : 0;
    const makeupCount = (Array.isArray(data.one_time_sessions) ? data.one_time_sessions : []).filter((item) =>
      clean(item.division) === division && clean(item.session_date) === sessionKey
      && timeSlotMatches(division, date, time, item.time_slot)
      && (!classGroup || classGroupOf(item) === classGroupOf({ class_group: classGroup }))).length;
    return Math.max(0, regular.length - absentRegularCount) + makeupCount;
  }

  function weekRangeText() {
    const end = addDays(state.weekStart, 5);
    if (state.weekStart.getMonth() === end.getMonth()) return `${state.weekStart.getMonth() + 1}월 ${state.weekStart.getDate()}일 – ${end.getDate()}일`;
    return `${state.weekStart.getMonth() + 1}월 ${state.weekStart.getDate()}일 – ${end.getMonth() + 1}월 ${end.getDate()}일`;
  }

  let attendanceRegisterRuntime = null;
  function attendanceRegisterRuntimeApi() {
    if (!attendanceRegisterRuntime) {
      const module = global.OlliTimetableAttendanceRegisterModule;
      if (!module || typeof module.create !== 'function') throw new Error('시간표 출석부 모듈을 불러오지 못했습니다.');
      attendanceRegisterRuntime = module.create({
        state, service, clean, pad, divisionOf, esc, todayKey,
        notify, divisionLabel, ensureUi, renderAttendanceHeader
      });
    }
    return attendanceRegisterRuntime;
  }

  function monthLabel(value) { return attendanceRegisterRuntimeApi().monthLabel(value); }
  function shiftAttendanceMonth(amount) { return attendanceRegisterRuntimeApi().shiftAttendanceMonth(amount); }
  async function loadAttendanceRegister(realtimeContext) { return attendanceRegisterRuntimeApi().loadAttendanceRegister(realtimeContext); }
  function attendanceStudents() { return attendanceRegisterRuntimeApi().attendanceStudents(); }
  function attendanceRosterMeta(student) { return attendanceRegisterRuntimeApi().attendanceRosterMeta(student); }
  function sortedAttendanceStudents() { return attendanceRegisterRuntimeApi().sortedAttendanceStudents(); }
  function linkedAttendanceRegisterHtml() { return attendanceRegisterRuntimeApi().linkedAttendanceRegisterHtml(); }
  function renderAttendanceRegister() { return attendanceRegisterRuntimeApi().renderAttendanceRegister(); }

  // Student N follows the viewed class date: only the first week after
  // the first scheduled lesson. Pickup N uses seven days from creation.
  function isTimetableNewCard(kind, cardId, sessionDate, nowMs = Date.now()) {
    const rows = state.data?.recent_card_badges?.[kind];
    if (!clean(cardId) || !Array.isArray(rows)) return false;
    return rows.some((row) => {
      if (clean(row?.id) !== clean(cardId)) return false;
      const createdMs = Date.parse(clean(row?.created_at));
      // A newly committed server timestamp can lead the device clock slightly.
      // Do not hide an authoritative NEW result for a harmless clock offset.
      const clockSkewMs = 2 * 60 * 1000;
      if (!Number.isFinite(createdMs) || createdMs > nowMs + clockSkewMs) return false;
      if (kind === 'enrollments') {
        const sessionKey = sessionDate instanceof Date ? dateKey(sessionDate) : clean(sessionDate).slice(0, 10);
        const weekday = Number(row?.weekday);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionKey)
          || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return false;
        // South Korea has no daylight saving time for modern lesson dates.
        const createdOn = new Date(createdMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const effectiveFrom = clean(row?.effective_from).slice(0, 10);
        const firstEligibleDay = /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) && effectiveFrom > createdOn
          ? effectiveFrom : createdOn;
        const firstLesson = alignDateToWeekdayOnOrAfter(firstEligibleDay, weekday);
        return sessionKey >= dateKey(firstLesson) && sessionKey < dateKey(addDays(firstLesson, 7));
      }
      const ageMs = nowMs - createdMs;
      return ageMs >= -clockSkewMs && ageMs < 7 * 24 * 60 * 60 * 1000;
    });
  }

  function temporaryMoveOrigin(item) {
    if (clean(item?.session_type) !== 'makeup') return null;
    const m = clean(item.note).match(/^일시변경 \[olli:temporary-move-v([12]):([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})(?::(blank|keep))?\]$/i);
    if (!m || (m[1] === '1' && m[4]) || (m[1] === '2' && !m[4])) return null;
    return { enrollmentId:m[2], date:m[3] };
  }
  // The exact dated enrollment marker distinguishes temporary moves from ordinary absences.
  function temporaryMoveSource(item, date, sessions) {
    const id = clean(item.id);
    const studentId = clean(item.student_id);
    const day = dateKey(date);
    if (!id || !studentId) return null;
    return (Array.isArray(sessions) ? sessions : []).find((session) => {
      if (clean(session.status) === 'cancelled' || clean(session.student_id) !== studentId
        || clean(session.division) !== clean(item.division)) return false;
      const origin = temporaryMoveOrigin(session);
      return origin && clean(origin.enrollmentId) === id && origin.date === day;
    }) || null;
  }
  function isTemporaryMoveSession(item) {
    return Boolean(temporaryMoveOrigin(item));
  }
  function temporaryMoveForReturn(source, target) {
    if (source.kind !== 'makeup') return null;
    const origin = temporaryMoveOrigin(source.row);
    if (!origin || origin.date !== target.date || origin.date < todayKey()
      || !isMoveTransitionWeek(source.date, target.date)) return null;
    const original = enrollments().find(row => clean(row.id) === origin.enrollmentId
      && clean(row.student_id) === clean(source.row.student_id));
    if (!original || clean(original.division) !== target.division
      || !enrollmentActiveOn(original, parseDate(target.date))
      || Number(original.weekday) !== target.weekday
      || !timeSlotMatches(target.division, parseDate(target.date), target.time, original.time_slot)
      || (!isHalfHourMode() && isClassSplit(target.division, target.weekday, target.time, target.date)
        && classGroupOf(original) !== target.classGroup)) return null;
    return { origin, original };
  }

  function cellContentsHtml(division, date, time, classGroup, memoText) {
    const regular = slotRegulars(division, date, time, classGroup);
    const movedSources = movedSourceEnrollments(division, date, time, classGroup);
    const waits = slotWaitlist(division, date, time, classGroup);
    const makeups = slotMakeups(division, date, time, classGroup);
    const regularHtml = regular.map((item) => {
      if (temporaryMoveSource(item, date, oneTimeSessions())) {
        // A temporary move keeps the enrollment and attendance record unchanged.
        // The original card is a read-only moved-source indicator, not an absence card.
        return `<div class="olliTtStudent regular ${division} olliTtMovedSource" data-tt-move-source-ghost="1" aria-label="${esc(item.student_name)} 일시변경"><span class="olliTtAttendanceBtn">${esc(item.student_name)}<span class="olliTtMoveGuide">일시변경</span></span><span class="olliTtStudentMore" aria-hidden="true">☰</span></div>`;
      }
      const movedTarget = Boolean(netRegularMoveFor(item.id, date, 'target'));
      const attendanceTime = Number(item.time_slot);
      const entryClassGroup = classGroup ? classGroupOf({ class_group: classGroup }) : classGroupOf(item);
      const attendanceStatus = timetableAttendanceSessionStatus(item.student_id, date, attendanceTime, entryClassGroup, 'regular');
      const sessionKey = dateKey(date);
      const currentDayKey = todayKey();
      const rosterStudent = studentByAnyId(item.student_id);
      const pausedFrom = lifecycleDateKey(item.paused_at || (rosterStudent && rosterStudent.paused_at));
      const pausedStudent = isReservedPausedEnrollment(item) && (!pausedFrom || sessionKey >= pausedFrom);
      const absent = sessionKey === currentDayKey && attendanceStatus === 'absent';
      const mutedAbsence = sessionKey !== currentDayKey && attendanceStatus === 'absent';
      const attended = isToday(date) && attendanceStatus === 'present';
      const secondSessionMark = isSecondWeeklySession(item, date) ? '<strong class="olliTtSecondSessionMark" aria-label="주 2회차">▲</strong>' : '';
      const pendingLabel = clean(item.lifecycle_effective_date) && sessionKey >= clean(item.lifecycle_effective_date) ? ({paused:'휴원 예정',withdrawn:'퇴원 예정',active:'재등록 예정'})[clean(item.lifecycle_pending_status)] : '';
      const pauseBadge = pendingLabel ? `<span class="olliTtPauseBadge">${esc(pendingLabel)}</span>` : (pausedStudent ? '<span class="olliTtPauseBadge">휴원</span>' : '');
      const newCardClass = isTimetableNewCard('enrollments', item.id, date) ? ' olliTtNewCard' : '';
      // The corner N badge is painted by the card itself, not inside the name.
      const studentNameHtml = movedTarget ? `<span class="olliTtMovedTargetName">${esc(item.student_name)}</span>` : esc(item.student_name);
      return `<div draggable="true" data-tt-drag-kind="regular" data-tt-drag-id="${esc(item.id)}" data-tt-drag-date="${sessionKey}" class="olliTtStudent regular ${division}${newCardClass}${movedTarget ? ' olliTtMovedTarget' : ''}${attended ? ' attended' : ''}${absent ? ' absent' : ''}${mutedAbsence ? ' absenceUpcoming' : ''}${pausedStudent ? ' pausedStudent' : ''}"><button type="button" class="olliTtAttendanceBtn" data-tt-attendance="regular" data-student-id="${esc(item.student_id)}" data-session-date="${sessionKey}" data-time="${attendanceTime}" data-class-group="${esc(entryClassGroup)}"${pausedStudent ? ' disabled aria-disabled="true"' : ''}>${studentNameHtml}${pauseBadge}${secondSessionMark}</button><button type="button" class="olliTtStudentMore" data-tt-entry="regular" data-student-id="${esc(item.student_id)}" data-enrollment-id="${esc(item.id)}" data-session-date="${sessionKey}" aria-label="${esc(item.student_name)} 수업 설정">☰</button></div>`;
    }).join('');
    const movedSourceHtml = movedSources.map((item) => {
      const sessionKey = dateKey(date);
      const linkedMove = netRegularMoveFor(item.id, date, 'source');
      const targetId = clean(linkedMove && linkedMove.target_enrollment_id);
      // Never fall back to an arbitrary other weekly enrollment (e.g. for
      // a student enrolled twice). Link only to the actual moved destination.
      const availableTarget = targetId && currentStudentEnrollments(item.student_id)
        .some((row) => clean(row.id) === targetId);
      const menu = availableTarget
        ? `<button type="button" class="olliTtStudentMore" data-tt-entry="regular" data-student-id="${esc(item.student_id)}" data-enrollment-id="${esc(targetId)}" data-session-date="${sessionKey}" aria-label="${esc(item.student_name)} 이동된 수업 설정">☰</button>`
        : '<span class="olliTtStudentMore" aria-hidden="true">☰</span>';
      // Visual-only source: no drag, no attendance toggle, no capacity impact.
      return `<div class="olliTtStudent regular ${division} olliTtMovedSource" data-tt-move-source-ghost="1" aria-label="${esc(item.student_name)} 수업이동"><span class="olliTtAttendanceBtn">${esc(item.student_name)}<span class="olliTtMoveGuide">수업이동</span></span>${menu}</div>`;
    }).join('');
    const waitHtml = waits.map((item) => {
      const displayName = `${item.student_name}${item.is_guest === true ? ' (비)' : ''}`;
      return `<div draggable="true" data-tt-drag-kind="wait" data-tt-drag-id="${esc(item.id)}" data-tt-drag-date="${dateKey(date)}" class="olliTtStudent wait"><button type="button" class="olliTtAttendanceBtn" data-tt-entry="wait" data-waitlist-id="${esc(item.id)}" data-session-date="${dateKey(date)}">${esc(displayName)}</button><button type="button" class="olliTtStudentTag" data-tt-entry="wait" data-waitlist-id="${esc(item.id)}" data-session-date="${dateKey(date)}">대기</button></div>`;
    }).join('');
    const makeupHtml = makeups.map((item) => {
      const trial = clean(item.session_type) === 'trial';
      const displayName = `${item.student_name}${item.is_guest === true ? ' (비)' : ''}`;
      const attendanceTime = Number(item.time_slot);
      const entryClassGroup = classGroup ? classGroupOf({ class_group: classGroup }) : classGroupOf(item);
      if (trial) {
        return `<div draggable="true" data-tt-drag-kind="trial" data-tt-drag-id="${esc(item.id)}" data-tt-drag-date="${dateKey(date)}" class="olliTtStudent trial"><button type="button" class="olliTtAttendanceBtn" data-tt-entry="makeup" data-makeup-id="${esc(item.id)}">${esc(displayName)}</button><button type="button" class="olliTtStudentTag" data-tt-entry="makeup" data-makeup-id="${esc(item.id)}">체험</button></div>`;
      }
      const attended = isToday(date) && attendanceMarked(item.student_id, date, attendanceTime, entryClassGroup, 'makeup');
      const temporary = isTemporaryMoveSession(item);
      return `<div draggable="true" data-tt-drag-kind="makeup" data-tt-drag-id="${esc(item.id)}" data-tt-drag-date="${dateKey(date)}" class="olliTtStudent makeup${temporary ? ' olliTtTemporaryMove' : ''}${attended ? ' attended' : ''}"><button type="button" class="olliTtAttendanceBtn" data-tt-attendance="makeup" data-student-id="${esc(item.student_id)}" data-session-date="${dateKey(date)}" data-time="${attendanceTime}" data-class-group="${esc(entryClassGroup)}">${esc(displayName)}</button><button type="button" class="olliTtStudentTag" data-tt-entry="makeup" data-makeup-id="${esc(item.id)}">${temporary ? '일시변경' : '보강'}</button></div>`;
    }).join('');
    const memoGroup = classGroup ? classGroupOf({ class_group: classGroup }) : '';
    const memoHtml = cellMemos().filter((item) => clean(item.division) === clean(division)
      && clean(item.session_date) === dateKey(date)
      && Number(item.time_slot) === Number(time)
      && (!memoGroup || classGroupOf(item) === memoGroup))
      .map((item) => `<button type="button" class="olliTtCellMemoCard" data-tt-memo-card="1" data-memo-id="${esc(item.id)}" data-division="${esc(division)}" data-date="${dateKey(date)}" data-time="${Number(time)}" data-class-group="${esc(classGroupOf(item))}" aria-label="시간표 메모 관리"><span aria-hidden="true">📝</span><strong>${esc(item.note)}</strong></button>`).join('');
    const pickupMemoHtml = pickupCancellationMemoHtml(date, regular, makeups);
    return `<div class="olliTtEntries">${regularHtml}${movedSourceHtml}${waitHtml}${makeupHtml}${memoHtml}${pickupMemoHtml}</div>`;
  }

  function cellHtml(division, date, displayTime) {
    if (division === 'elementary' && date.getDay() === 6 && Number(displayTime) > 3) {
      return '<div class="olliTtCell saturdayUnavailable" aria-hidden="true"></div>';
    }
    const time = storedTimeForCell(division, date, displayTime);
    const holiday = isHolidayDate(date);
    const attrs = `data-tt-cell="1" data-division="${division}" data-date="${dateKey(date)}" data-weekday="${date.getDay()}" data-time="${time}"${holiday ? ' data-holiday="1" aria-disabled="true"' : ''}`;
    const memo = cellMemoText(division, date, time);
    if (!isClassSplit(division, date.getDay(), time, date)) {
      const teacherLabel = effectiveClassTeacherLabel(division, date, time, 'A');
      const mergedLabel = teacherLabel || (division === 'kinder' ? 'A반' : '');
      const mergedClassHead = mergedLabel
        ? `<div class="olliTtClassLaneHead olliTtMergedClassHead"><strong>${esc(mergedLabel)}</strong></div>`
        : '';
      return `<div class="olliTtCell${division === 'kinder' ? ' kinder merged' : ''}${holiday ? ' holiday' : ''}" ${attrs}>${mergedClassHead}${cellContentsHtml(division, date, time, '', memo)}</div>`;
    }
    const memoGroup = cellMemoClassGroup(division, date, time);
    return `<div class="olliTtCell ${division} split${holiday ? ' holiday' : ''}" ${attrs}><div class="olliTtClassLanes ${division}">${['A', 'B'].map((group) => {
      const teacherLabel = effectiveClassTeacherLabel(division, date, time, group);
      const laneLabel = teacherLabel || (division === 'kinder' ? `${group}반` : '');
      const laneHead = laneLabel ? `<div class="olliTtClassLaneHead"><strong>${esc(laneLabel)}</strong></div>` : '';
      return `<div class="olliTtClassLane ${division}" ${attrs} data-class-group="${group}">${laneHead}${cellContentsHtml(division, date, time, group, memo && group === memoGroup ? memo : '')}</div>`;
    }).join('')}</div></div>`;
  }

  function halfHourCellHtml(division, date, slot) {
    const time = Number(slot.time);
    if (division === 'elementary' && date.getDay() === 6) {
      const saturdayStoredTime = ({ 1: 10, 2: 11, 3: 12 })[time];
      if (!saturdayStoredTime) {
        return '<div class="olliTtCell saturdayUnavailable" aria-hidden="true"></div>';
      }
      const html = cellHtml('elementary', date, time);
      return html.replace('>', `><div class="olliTtSaturdayTimeLabel">${saturdayStoredTime}시</div>`);
    }
    const holiday = isHolidayDate(date);
    const attrs = `data-tt-cell="1" data-division="${division}" data-date="${dateKey(date)}" data-weekday="${date.getDay()}" data-time="${time}"${holiday ? ' data-holiday="1" aria-disabled="true"' : ''}`;
    const memo = cellMemoText(division, date, time);
    const teacherLabel = effectiveClassTeacherLabel(division, date, time, 'A');
    const teacherHead = teacherLabel ? `<div class="olliTtClassLaneHead olliTtMergedClassHead"><strong>${esc(teacherLabel)}</strong></div>` : '';
    return `<div class="olliTtCell ${division} merged halfHour${holiday ? ' holiday' : ''}" ${attrs}>${teacherHead}${cellContentsHtml(division, date, time, '', memo)}</div>`;
  }

  function isPickupCancelledOn(item, date) {
    const status = pickupDirectionStatus(item, date);
    return !item.pickup_direction_unknown && (status.hasArrival || status.hasDropoff)
      && (!status.hasArrival || status.arrivalCancelled)
      && (!status.hasDropoff || status.dropoffCancelled);
  }

  function pickupDirectionStatus(item, date) {
    const hasArrival = item.is_dropoff !== true && Boolean(clean(item.pickup_label)) && Boolean(item.pickup_time);
    const hasDropoff = item.is_dropoff === true || Boolean(clean(item.dropoff_label));
    const row = clean(item.student_id) && (Array.isArray(state.data?.pickup_day_cancellations) ? state.data.pickup_day_cancellations : [])
      .find(row => clean(row.student_id) === clean(item.student_id)
        && clean(row.pickup_date) === dateKey(date)
        && Number(row.class_time) === Number(item.class_time));
    // Old cached records had no direction flags and meant cancellation of both.
    return { hasArrival, hasDropoff,
      arrivalCancelled: Boolean(row && row.arrival_cancelled !== false),
      dropoffCancelled: Boolean(row && row.dropoff_cancelled !== false) };
  }

  // Read-only system memo, derived from the saved dated cancellation; never
  // writes, edits or deletes the teacher's independent cell memo records.
  function pickupCancellationMemoHtml(date, regular, makeups) {
    if (!state.data?.pickup_day_cancellations?.some(row => clean(row.pickup_date) === dateKey(date))) return '';
    const lessons = [...regular.filter(row => !temporaryMoveSource(row, date, oneTimeSessions())),
      ...makeups.filter(row => clean(row.status) !== 'cancelled')];
    const seen = new Set();
    const notes = [];
    for (const lesson of lessons) {
      const time = Number(lesson.time_slot);
      const studentId = clean(lesson.student_id);
      if (!studentId) continue;
      for (const pickup of slotPickups(date, time)) {
        if (clean(pickup.student_id) !== studentId || Number(pickup.class_time) !== time) continue;
        const status = pickupDirectionStatus(pickup, date);
        if (!status.hasArrival || !status.hasDropoff || status.arrivalCancelled === status.dropoffCancelled
          || pickupExclusionReason(pickup, date, time)) continue;
        const key = studentId + '|' + time;
        if (seen.has(key)) continue;
        seen.add(key);
        const note = clean(lesson.student_name) || clean(pickup.student_name);
        const label = status.arrivalCancelled ? '등원만 픽업 취소' : '하원만 픽업 취소';
        notes.push(`<div class="olliTtCellMemoCard olliTtPickupSystemMemo" data-tt-pickup-system-memo="1"><span aria-hidden="true">📝</span><strong>${esc(note + ' ' + label)}</strong></div>`);
      }
    }
    return notes.join('');
  }

  function pickupExclusionReason(item, date, classTime) {
    if (isPickupCancelledOn(item, date)) return '당일 픽업 취소';
    // The displayed occurrence, not today's date, determines transport need.
    if (!clean(item.student_id)) return '';
    const matchesStudent = (row) => clean(row.student_id) === clean(item.student_id);
    const divisions = ['elementary', 'kinder'];
    const regular = divisions.flatMap((division) => slotRegulars(division, date, classTime, '')).filter(matchesStudent);
    if (!regular.length) return '';
    // A real makeup or trial at this slot still needs its transport.
    if (divisions.some((division) => slotMakeups(division, date, classTime, '').some(row =>
      matchesStudent(row) && clean(row.status) !== 'cancelled'))) return '';
    let moved = false;
    const allExcluded = regular.every(row => {
      const move = temporaryMoveSource(row, date, oneTimeSessions());
      if (move) {
        if (clean(move.session_date) === dateKey(date)) return false;
        if (!clean(move.session_date)) return false;
        moved = true;
        return true;
      }
      return timetableAttendanceSessionStatus(
        row.student_id, date, Number(row.time_slot), classGroupOf(row), 'regular'
      ) === 'absent';
    });
    const dayPrefix = isToday(date) ? '오늘 ' : '';
    return allExcluded ? dayPrefix + (moved ? '수업 일시변경 · 픽업 제외' : '결석 · 픽업 제외') : '';
  }

  function pickupCellHtml(date, classTime) {
    // Do not show both a real source card and a ghost on earlier weekdays
    // within the same transition week.
    const sourceGhosts = movedSourcePickups(date, classTime);
    const ghostIds = new Set(sourceGhosts.map((item) => clean(item.id)));
    const rows = slotPickups(date, classTime).filter((item) => !ghostIds.has(clean(item.id)));
    const holiday = isHolidayDate(date);
    const cards = rows.map((item) => {
      const directions = pickupDirectionStatus(item, date);
      const exclusionReason = pickupExclusionReason(item, date, classTime);
      const pickupAbsent = Boolean(exclusionReason);
      // A partially cancelled trip must still show the remaining active direction.
      const partial = !pickupAbsent && !item.pickup_direction_unknown && directions.hasArrival && directions.hasDropoff;
      const arrivalOnlyCancelled = partial && directions.arrivalCancelled && !directions.dropoffCancelled;
      const dropoffOnlyCancelled = partial && directions.dropoffCancelled && !directions.arrivalCancelled;
      const dropoffMark = directions.hasDropoff
        ? (dropoffOnlyCancelled
          ? '<span class="olliTtPickupDropoffMark olliTtPickupDirectionCancelled" aria-label="하원 취소" title="하원만 픽업 취소">하×</span>'
          : '<span class="olliTtPickupDropoffMark" aria-label="하원">하</span>')
        : '';
      const onlyDropoff = item.is_dropoff === true;
      const pickupPlace = onlyDropoff ? (clean(item.dropoff_label) || clean(item.pickup_label)) : clean(item.pickup_label);
      const pickupTime = onlyDropoff ? pickupTimeLabel(item.dropoff_time) : pickupTimeLabel(item.pickup_time);
      const pickupKind = onlyDropoff ? '하원 · ' : '';
      const movedTarget = (Array.isArray(state.data?.move_source_pickups) ? state.data.move_source_pickups : [])
        .some((source) => clean(source.target_pickup_id) === clean(item.id)
          && isMoveTransitionWeek(source.move_effective_date, date));
      const newCardClass = isTimetableNewCard('pickups', item.id) ? ' olliTtNewCard' : '';
      const partialReason = arrivalOnlyCancelled ? '등원만 픽업 취소' : (dropoffOnlyCancelled ? '하원만 픽업 취소' : '');
      const pickupDetails = (pickupKind + pickupPlace + ' ' + pickupTime).trim();
      const cardTitle = exclusionReason || (partialReason ? partialReason + ' · ' + pickupDetails : '');
      const pickupDetailsHtml = arrivalOnlyCancelled
        ? '<span class="olliTtPickupDirectionCancelled">등원 취소</span>'
        : `<span>${esc(pickupDetails)}</span>`;
      return `<div draggable="true" data-tt-drag-kind="pickup" data-tt-drag-id="${esc(item.id)}" data-tt-drag-date="${dateKey(date)}" class="olliTtPickupCard${newCardClass}${movedTarget ? ' olliTtMovedTarget' : ''}${pickupAbsent ? ' olliTtPickupAbsent' : ''}"${cardTitle ? ` title="${esc(cardTitle)}"` : ''} data-tt-pickup-manage="${esc(item.id)}" data-tt-pickup-date="${dateKey(date)}"><strong class="olliTtPickupStudentName"><span>${esc(item.student_name)}</span>${dropoffMark}</strong>${pickupDetailsHtml}</div>`;
    }).join('');
    const movedSourceHtml = sourceGhosts.map((item) => {
      const onlyDropoff = item.is_dropoff === true;
      const place = onlyDropoff ? (clean(item.dropoff_label) || clean(item.pickup_label)) : clean(item.pickup_label);
      const timeLabel = onlyDropoff ? pickupTimeLabel(item.dropoff_time) : pickupTimeLabel(item.pickup_time);
      const dropoffMark = item.is_dropoff === true || Boolean(clean(item.dropoff_label))
        ? '<span class="olliTtPickupDropoffMark" aria-label="하원">하</span>' : '';
      return `<div class="olliTtPickupCard olliTtMovedSource" data-tt-move-source-ghost="1" aria-label="${esc(item.student_name)} 수업이동"><strong class="olliTtPickupStudentName"><span>${esc(item.student_name)}</span>${dropoffMark}<span class="olliTtMoveGuide">수업이동</span></strong><span>${esc((onlyDropoff ? '하원 · ' : '') + place)} ${esc(timeLabel)}</span></div>`;
    }).join('');
    return `<div class="olliTtPickupCell${holiday ? ' holiday' : ''}" data-tt-pickup-cell="1" data-date="${dateKey(date)}" data-weekday="${date.getDay()}" data-class-time="${classTime}"${holiday ? ' data-holiday="1" aria-disabled="true"' : ''}><div class="olliTtPickupEntries">${cards}${movedSourceHtml}</div></div>`;
  }

  function pickupGridHtml(dates) {
    const halfHour = isHalfHourMode();
    const slots = halfHour
      ? HALF_HOUR_SLOTS.kinder
      : TIME_SLOTS.kinder.map((time) => ({ time, label:`${time}시` }));
    let grid = `<div class="olliTtPickupGrid${halfHour ? ' halfHour' : ''}"><div class="olliTtPickupTitle">픽업 시간표${state.data?.pickup_day_cancellations_unavailable ? ' · 취소 상태 조회 실패' : ''}</div>`;
    slots.forEach((slot) => {
      const label = clean(slot.label);
      const labelParts = label.match(/^(\d+)시(?:\s+(30분))?$/);
      const labelHtml = labelParts
        ? `<span>${labelParts[1]}시</span>${labelParts[2] ? `<small>${labelParts[2]}</small>` : ''}`
        : esc(label);
      grid += `<div class="olliTtPickupTime${labelParts && labelParts[2] ? ' halfHourLabel' : ''}">${labelHtml}</div>`;
      dates.forEach((date) => { grid += pickupCellHtml(date, Number(slot.time)); });
    });
    return `${grid}</div>`;
  }

  function canSetTeacherWorkDay() {
    try { return clean(global.getOlliCurrentRole?.() || localStorage.getItem('olli_current_member_role')) === 'owner'; }
    catch (_) { return false; }
  }

  function sectionHtml(division) {
    const halfHour = isHalfHourMode();
    const rows = halfHour ? (HALF_HOUR_SLOTS[division] || []) : TIME_SLOTS[division];
    const weekDays = getTimetableWeekDays();
    const dates = DAYS.slice(0, weekDays).map((_, index) => addDays(state.weekStart, index));
    const adaptiveClass = division === 'elementary' && !halfHour ? ' olliTtAdaptiveEdgeRows' : '';
    let grid = `<div class="olliTtGrid${adaptiveClass}${halfHour ? ' olliTtHalfHourGrid' : ''}" style="--olli-tt-rows:${rows.length}"><div class="olliTtCorner"></div>`;
    dates.forEach((date, index) => {
      const info = calendarInfo(date);
      const holiday = !!(info && info.is_holiday === true);
      const defaultHoliday = !!(info && info.default_holiday === true);
      const academyClosure = ['vacation','temporary_closure'].includes(info?.closure_kind);
      const toggle = defaultHoliday && !academyClosure
        ? `<button type="button" class="olliTtNormalClassBtn${holiday ? '' : ' active'}" data-tt-normal-class-date="${dateKey(date)}" data-tt-make-normal="${holiday ? '1' : '0'}">${holiday ? '정상수업' : '공휴일'}</button>`
        : '';
      const confirmedName = academyClosure ? (info.closure_kind === 'vacation' ? '방학' : '임시 휴원') : (defaultHoliday ? holidayName(date) : '');
      const substitute = confirmedName.match(/^대체공휴일\s*\((.+)\)$/);
      let holidayTitle = substitute ? substitute[1].trim() : confirmedName;
      if (/^1\s*월\s*1\s*일$/.test(holidayTitle)) holidayTitle = '신정';
      if (holidayTitle === '기독탄신일' || holidayTitle === '성탄절') holidayTitle = '크리스마스';
      const displayName = substitute ? `${holidayTitle}(대체공휴일)` : holidayTitle;
      const dayText = `${DAYS[index]}요일`;
      const dateText = `${date.getMonth() + 1}월 ${date.getDate()}일${isToday(date) ? ' · 오늘' : ''}`;
      const dateHeading = `<span class="olliTtDayDate">${esc(displayName ? `${dateText} ${displayName}` : dateText)}</span>`;
      const owner = canSetTeacherWorkDay();
      const dayHeading = `<strong>${dayText}</strong>`;
      const saturdayToggle = index === 5
        ? `<button type="button" class="olliTtSaturdayToggle${owner ? ' iconOnly' : ''}" data-tt-saturday-toggle${owner ? ' data-tt-saturday-icon-only' : ''} aria-expanded="${state.saturdayCollapsed ? 'false' : 'true'}" aria-label="${state.saturdayCollapsed ? '토요일 펼치기' : '토요일 접기'}">${state.saturdayCollapsed
          ? '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.5 10 7.5l5 5" /></svg>'
          : '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>'}${owner ? '' : dayHeading}</button>`
        : '';
      const heading = owner
        ? `<button type="button" class="olliTtWorkDayHeader" data-tt-work-day="${dateKey(date)}" aria-label="${dateText} 수업일 및 선생님 출근 설정">${dayHeading}${dateHeading}</button>`
        : (index === 5 ? '' : dayHeading) + dateHeading;
      grid += `<div class="olliTtDay ${index === 5 ? 'olliTtSaturdayDay ' : ''}${isToday(date) ? 'today ' : ''}${holiday ? 'holiday' : ''}"${displayName ? ` title="${esc(displayName)}"` : ''}>${saturdayToggle}${heading}${toggle}</div>`;
    });
    rows.forEach((row) => {
      if (halfHour) {
        const timeLabelParts = clean(row.label).match(/^(\d+)시(?:\s+(30분))?$/);
        const timeLabelHtml = timeLabelParts
          ? `<span>${timeLabelParts[1]}시</span>${timeLabelParts[2] ? `<small>${timeLabelParts[2]}</small>` : ''}`
          : esc(row.label);
        grid += `<div class="olliTtTime${timeLabelParts && timeLabelParts[2] ? ' halfHourLabel' : ''}">${timeLabelHtml}</div>`;
        dates.forEach((date) => { grid += halfHourCellHtml(division, date, row); });
        return;
      }
      const time = Number(row);
      grid += `<div class="olliTtTime">${time}시</div>`;
      dates.forEach((date) => { grid += cellHtml(division, date, time); });
    });
    grid += '</div>';
    const pickupToggle = division === 'kinder'
      ? `<button type="button" class="olliTtPickupToggle" data-tt-pickup-toggle aria-expanded="${state.pickupCollapsed ? 'false' : 'true'}" aria-label="${state.pickupCollapsed ? '픽업 시간표 펼치기' : '픽업 시간표 접기'}">${state.pickupCollapsed
        ? '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.5 10 7.5l5 5" /></svg>'
        : '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>'}<strong>${state.pickupCollapsed ? '픽업 펼치기' : '픽업 접기'}</strong></button>`
      : '';
    const fiveDayClass = weekDays === 5 ? ' fiveDay' : '';
    const studentColumns = getTimetableStudentColumns();
    const studentColumnClass = studentColumns === 3 ? ' threeStudentColumns' : '';
    const saturdayClass = weekDays === 6 && state.saturdayCollapsed ? ' saturdayCollapsed' : '';
    return `<section class="olliTtSection ${division}${division === 'kinder' && state.pickupCollapsed ? ' pickupCollapsed' : ''}${fiveDayClass}${studentColumnClass}${saturdayClass}"><div class="olliTtScroll">${grid}${division === 'kinder' ? pickupGridHtml(dates) : ''}</div>${pickupToggle}</section>`;
  }

  function renderTimetable() {
    const ui = ensureUi();
    if (!ui || state.view !== 'schedule') return;
    if (state.pane === 'attendance') {
      renderAttendanceRegister();
      return;
    }
    if (state.loading && !state.data) {
      ui.root.innerHTML = '<div class="olliTtLoading">주간 시간표를 불러오고 있어요.</div>';
      return;
    }
    if (state.data && state.data.error) {
      ui.root.innerHTML = `<div class="olliTtError">${esc(state.data.error)}<br>로그인 상태를 확인한 후 다시 열어주세요.</div>`;
      return;
    }
    const week = dateKey(state.weekStart);
    const previousScroll = ui.root.querySelector('.olliTtSection.elementary .olliTtScroll');
    const previousTop = state.scheduleDivision === 'elementary' && ui.root.dataset.ttRenderedWeek === week
      ? previousScroll?.scrollTop || 0 : 0;
    renderScheduleHeader();
    if (state.cardPress) cancelTimetableCardPress(true);
    ui.root.innerHTML = sectionHtml(state.scheduleDivision);
    ui.root.dataset.ttRenderedWeek = week;
    if (previousTop) {
      const scroll = ui.root.querySelector('.olliTtSection.elementary .olliTtScroll');
      if (scroll) scroll.scrollTop = previousTop;
    }
  }

  function handleScheduleControl(event) {
    const normalClassButton = event.target.closest('[data-tt-normal-class-date]');
    if (normalClassButton) {
      const sessionDate = normalClassButton.dataset.ttNormalClassDate;
      const makeNormal = normalClassButton.dataset.ttMakeNormal === '1';
      normalClassButton.disabled = true;
      service.setNormalClassDay(sessionDate, makeNormal).then(async () => {
        state.data = null;
        state.dataWeek = '';
        state.attendanceCalendarMonth = '';
        state.attendanceCalendarDays = [];
        await loadWeek();
        notify(makeNormal ? '공휴일을 정상수업일로 변경했어요.' : '다시 공휴일로 설정했어요.');
      }).catch((error) => {
        normalClassButton.disabled = false;
        notify(error && (error.message || error) || '수업일 설정을 변경하지 못했습니다.');
      });
      return true;
    }
    const attendanceEdit = event.target.closest('[data-tt-attendance-edit]');
    if (attendanceEdit) {
      attendanceRegisterRuntimeApi().toggleAttendanceEditing();
      return true;
    }
    const attendanceDivision = event.target.closest('[data-tt-attendance-division]');
    if (attendanceDivision) {
      attendanceRegisterRuntimeApi().stopAttendanceEditing();
      state.attendanceDivision = attendanceDivision.dataset.ttAttendanceDivision === 'combined' ? 'combined' : (attendanceDivision.dataset.ttAttendanceDivision === 'kinder' ? 'kinder' : 'elementary');
      renderAttendanceRegister();
      renderAttendanceHeader();
      return true;
    }
    const attendanceMonth = event.target.closest('[data-tt-attendance-month]');
    if (attendanceMonth) {
      attendanceRegisterRuntimeApi().stopAttendanceEditing();
      if (attendanceMonth.dataset.ttAttendanceMonth === 'prev') shiftAttendanceMonth(-1);
      else if (attendanceMonth.dataset.ttAttendanceMonth === 'next') shiftAttendanceMonth(1);
      else {
        state.attendanceMonth = dateKey(new Date()).slice(0, 7);
        state.attendanceRowsMonth = '';
        loadAttendanceRegister();
      }
      return true;
    }
    const historyButton = event.target.closest('[data-tt-history]');
    if (historyButton) {
      openHistory();
      return true;
    }
    const divisionTab = event.target.closest('[data-tt-division]');
    if (divisionTab) {
      state.scheduleDivision = divisionTab.dataset.ttDivision === 'kinder' ? 'kinder' : 'elementary';
      renderTimetable();
      return true;
    }
    const weekButton = event.target.closest('[data-tt-week]');
    if (weekButton) {
      if (weekButton.dataset.ttWeek === 'prev') state.weekStart = addDays(state.weekStart, -7);
      if (weekButton.dataset.ttWeek === 'next') state.weekStart = addDays(state.weekStart, 7);
      if (weekButton.dataset.ttWeek === 'today') state.weekStart = mondayOf(new Date());
      state.data = null;
      state.dataWeek = '';
      state.dataAcademyId = '';
      loadWeek();
      return true;
    }
    return false;
  }

  function renderScheduleHeader() {
    const title = document.getElementById('olliPcTopbarTitle');
    if (!title) return;
    title.classList.add('olliTtTopbarSchedule');
    title.innerHTML = '<div class="olliTtDivisionTabs olliTtAttendanceDivisionTabs" role="tablist" aria-label="시간표 반 선택">'
      + `<button type="button" class="olliTtDivisionTab ${state.scheduleDivision === 'elementary' ? 'active' : ''}" data-tt-division="elementary" role="tab" aria-selected="${state.scheduleDivision === 'elementary'}">초등부</button>`
      + `<button type="button" class="olliTtDivisionTab ${state.scheduleDivision === 'kinder' ? 'active' : ''}" data-tt-division="kinder" role="tab" aria-selected="${state.scheduleDivision === 'kinder'}">유치부</button></div>`
      + '<div class="olliTtWeekNav"><button type="button" class="olliTtWeekBtn icon" data-tt-week="prev" aria-label="이전 주">‹</button>'
      + `<button type="button" class="olliTtWeekBtn range">${weekRangeText()}</button>`
      + '<button type="button" class="olliTtWeekBtn icon" data-tt-week="next" aria-label="다음 주">›</button><button type="button" class="olliTtWeekBtn today" data-tt-week="today">이번 주</button>'
      + '<button type="button" class="olliTtHistoryBtn" data-tt-history><span aria-hidden="true">↶</span> 변경 이력</button></div>';
    if (!title.__olliTtScheduleHeaderBound) {
      title.__olliTtScheduleHeaderBound = true;
      title.addEventListener('click', (event) => { handleScheduleControl(event); });
    }
  }

  function renderAttendanceHeader() {
    const title = document.getElementById('olliPcTopbarTitle');
    if (!title) return;
    title.classList.add('olliTtTopbarSchedule');
    title.innerHTML = '<div class="olliTtDivisionTabs olliTtAttendanceDivisionTabs" role="tablist" aria-label="출석부 부서 선택">'
      + ['combined', 'elementary', 'kinder'].map((division) => `<button type="button" class="olliTtDivisionTab ${state.attendanceDivision === division ? 'active' : ''}" data-tt-attendance-division="${division}">${division === 'combined' ? '전체' : (division === 'elementary' ? '초등부' : '유치부')}</button>`).join('') + '</div>'
      + '<div class="olliTtWeekNav"><button type="button" class="olliTtWeekBtn icon" data-tt-attendance-month="prev" aria-label="이전 달">‹</button>'
      + `<button type="button" class="olliTtWeekBtn range">${esc(monthLabel(state.attendanceMonth))}</button>`
      + '<button type="button" class="olliTtWeekBtn icon" data-tt-attendance-month="next" aria-label="다음 달">›</button><button type="button" class="olliTtWeekBtn today" data-tt-attendance-month="today">이번 달</button>'
      + `<button type="button" class="olliTtWeekBtn${attendanceRegisterRuntimeApi().isAttendanceEditing() ? ' today' : ''}" data-tt-attendance-edit aria-pressed="${attendanceRegisterRuntimeApi().isAttendanceEditing()}">${attendanceRegisterRuntimeApi().isAttendanceEditing() ? '수정 완료' : '수정'}</button></div>`;
    if (!title.__olliTtScheduleHeaderBound) {
      title.__olliTtScheduleHeaderBound = true;
      title.addEventListener('click', (event) => { handleScheduleControl(event); });
    }
  }

  function renderWorkspaceHeader() {
    if (state.pane === 'attendance') renderAttendanceHeader();
    else renderScheduleHeader();
  }


  // Native PC drag-and-drop is an additional input route into the existing
  // schedule RPCs. Never move DOM cards optimistically: the server commits first.
  const TIMETABLE_CARD_HOLD_MS = 250;
  const TIMETABLE_CARD_HOLD_SLOP = 6;

  function cancelTimetableCardPress(suppressClick = false) {
    const press = state.cardPress;
    if (!press) return;
    global.clearTimeout(press.timer);
    press.card.classList.remove('olliTtDragReady');
    state.cardPress = null;
    if (suppressClick === true && (press.ready || press.rejected)) {
      state.suppressCardPressClickUntil = Date.now() + 350;
    }
  }

  function onTimetableCardPress(event) {
    // Mouse only: retain the existing native touch/pen and pickup drag behavior.
    cancelTimetableCardPress();
    state.suppressCardPressClickUntil = 0;
    // Card settings and tags are controls, even if the pointer stays down.
    if (event.target?.closest('.olliTtStudentMore[data-tt-entry],.olliTtStudentTag[data-tt-entry]')) return;
    const card = event.target?.closest('.olliTtStudent[data-tt-drag-kind]');
    if (!card || event.pointerType !== 'mouse' || event.button !== 0
      || state.saving || state.dialog || !state.active || state.pane !== 'schedule'
      || card.closest('[data-holiday="1"]') || !dragSourceForCard(card)) return;
    const press = {card, pointerId:event.pointerId, x:event.clientX, y:event.clientY, ready:false, rejected:false, timer:0};
    state.cardPress = press;
    press.timer = global.setTimeout(() => {
      if (state.cardPress !== press || press.rejected || !card.isConnected
        || state.saving || state.dialog || !state.active || state.pane !== 'schedule'
        || !dragSourceForCard(card)) return;
      press.ready = true;
      card.classList.add('olliTtDragReady');
    }, TIMETABLE_CARD_HOLD_MS);
  }

  function onTimetableCardPressMove(event) {
    const press = state.cardPress;
    if (!press || event.pointerId !== press.pointerId) return;
    if (!(event.buttons & 1)) { cancelTimetableCardPress(true); return; }
    if (!press.ready && Math.hypot(event.clientX-press.x,event.clientY-press.y)>TIMETABLE_CARD_HOLD_SLOP) {
      press.rejected = true;
      global.clearTimeout(press.timer);
    }
  }

  function onTimetableCardPressEnd(event) {
    if (state.cardPress?.pointerId === event.pointerId) cancelTimetableCardPress(true);
  }

  function clearTimetableDrag() {
    cancelTimetableCardPress();
    if (state.dragHoverTarget && state.dragHoverTarget.isConnected) {
      state.dragHoverTarget.classList.remove('olliTtDragTarget');
    }
    if (state.dragSource && state.dragSource.card && state.dragSource.card.isConnected) {
      state.dragSource.card.classList.remove('olliTtDragging');
    }
    state.dragHoverTarget = null;
    state.dragSource = null;
  }

  function dragSourceForCard(card) {
    if (!card || !state.data) return null;
    const kind = clean(card.dataset.ttDragKind);
    const id = clean(card.dataset.ttDragId);
    const date = clean(card.dataset.ttDragDate);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    let row = null;
    if (kind === 'regular') row = enrollments().find((item) => clean(item.id) === id);
    if (kind === 'wait') row = waitlist().find((item) => clean(item.id) === id);
    if (kind === 'makeup' || kind === 'trial') row = oneTimeSessions().find((item) => clean(item.id) === id && clean(item.session_type) === (kind === 'trial' ? 'trial' : 'makeup'));
    if (kind === 'pickup') row = pickups().find((item) => clean(item.id) === id);
    if (!row) return null;
    const division = kind === 'pickup' ? 'kinder' : clean(row.division);
    if (division !== state.scheduleDivision) return null;
    const day = parseDate(date);
    const active = kind === 'regular' ? enrollmentActiveOn(row, day)
      : kind === 'pickup' ? pickupActiveOn(row, day)
      : kind === 'wait' ? Number(row.target_weekday) === day.getDay()
      : clean(row.session_date) === date;
    if (!active) return null;
    // A completed one-time lesson or expired daily pickup must remain in history.
    if (date < todayKey() && (kind === 'makeup' || kind === 'trial'
      || (kind === 'pickup' && pickupScope(row) === 'daily'))) return null;
    return {
      kind, id, date, card, row, division,
      academyId: currentSyncAcademyId(),
      weekStart: dateKey(state.weekStart),
      weekday: kind === 'wait' ? Number(row.target_weekday) : Number(row.weekday || day.getDay()),
      time: kind === 'pickup' ? Number(row.class_time) : Number(kind === 'wait' ? row.target_time_slot : row.time_slot),
      classGroup: kind === 'wait' ? classGroupOf(row, 'target_class_group') : classGroupOf(row),
      name: clean(row.student_name) || '학생'
    };
  }

  function timetableDragDestination(event, source) {
    if (!source || state.saving || state.dialog || !state.active || state.pane !== 'schedule'
      || currentSyncAcademyId() !== source.academyId
      || dateKey(state.weekStart) !== source.weekStart) return null;
    const isPickup = source.kind === 'pickup';
    let cell = event.target && event.target.closest(isPickup ? '[data-tt-pickup-cell="1"]' : '[data-tt-cell="1"]');
    if (!cell || !document.getElementById('olliTtRoot')?.contains(cell) || cell.closest('[data-holiday="1"]')) return null;
    // On split rows, the A/B lane (not its container or divider) is mandatory.
    if (!isPickup && cell.classList.contains('split')) return null;
    const date = clean(cell.dataset.date);
    const weekday = Number(cell.dataset.weekday);
    const time = Number(isPickup ? cell.dataset.classTime : cell.dataset.time);
    const division = isPickup ? 'kinder' : clean(cell.dataset.division);
    if (division !== source.division || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || date < todayKey() || weekday !== parseDate(date).getDay()
      || !timeOptionsFor(division, weekday).includes(time)) return null;
    const split = !isPickup && !isHalfHourMode() && isClassSplit(division, weekday, time, date);
    if (split && !cell.classList.contains('olliTtClassLane')) return null;
    return {
      cell, date, weekday, time, division,
      classGroup: split ? classGroupOf({ class_group: cell.dataset.classGroup }) : 'A'
    };
  }

  function onTimetableDragStart(event) {
    const card = event.target && event.target.closest('[data-tt-drag-kind]');
    if (!card || state.saving || state.dialog || !state.active || state.pane !== 'schedule'
      || card.closest('[data-holiday="1"]')) {
      event.preventDefault();
      return;
    }
    const press = state.cardPress;
    if (press && press.card === card && !press.ready) {
      press.rejected = true;
      global.clearTimeout(press.timer);
      state.suppressCardPressClickUntil = Date.now() + 350;
      event.preventDefault();
      return;
    }
    const source = dragSourceForCard(card);
    if (!source || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    clearTimetableDrag();
    state.dragSource = source;
    state.suppressDraggedClickUntil = Date.now() + 300;
    card.classList.add('olliTtDragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', source.kind + ':' + source.id);
  }

  function onTimetableDragOver(event) {
    if (!state.dragSource) return;
    const target = timetableDragDestination(event, state.dragSource);
    if (state.dragHoverTarget && state.dragHoverTarget !== (target && target.cell)) {
      state.dragHoverTarget.classList.remove('olliTtDragTarget');
      state.dragHoverTarget = null;
    }
    if (!target) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    target.cell.classList.add('olliTtDragTarget');
    state.dragHoverTarget = target.cell;
  }

  function onTimetableDragLeave(event) {
    if (!state.dragHoverTarget || !event.relatedTarget) return;
    if (!state.dragHoverTarget.contains(event.relatedTarget)) {
      state.dragHoverTarget.classList.remove('olliTtDragTarget');
      state.dragHoverTarget = null;
    }
  }

  async function saveDraggedTimetableMove(source, target, mode) {
    if (state.saving) return;
    const temporaryReturn = temporaryMoveForReturn(source, target);
    if (temporaryReturn) {
      const result = await withSaving(async () => {
        if (source.academyId !== currentSyncAcademyId()) throw new Error('학원이 변경되었습니다. 다시 시도해 주세요.');
        const fresh = oneTimeSessions().find(row => clean(row.id) === source.id);
        const verified = fresh && temporaryMoveForReturn({ ...source, row:fresh, date:clean(fresh.session_date) }, target);
        if (!verified || clean(fresh.session_date) !== source.date
          || Number(fresh.time_slot) !== Number(source.time) || classGroupOf(fresh) !== source.classGroup) {
          throw new Error('일시변경 일정이 변경되었습니다. 다시 확인해 주세요.');
        }
        return service.cancelTemporaryMove({
          sessionId:source.id, sourceDate:verified.origin.date,
          sourceTime:verified.original.time_slot, sourceGroup:classGroupOf(verified.original),
          targetDate:source.date
        });
      });
      if (result) notify(source.name + (result.absence_preserved
        ? ' 학생의 일시변경을 취소했어요. 별도로 등록된 결석은 유지했어요.'
        : ' 학생의 일시변경을 취소하고 원래 수업으로 복원했어요.'));
      return;
    }
    const reservation = scheduledMoveForReturn(source, target);
    if (reservation) {
      await cancelScheduledChange(reservation.id, { source, target });
      return;
    }
    // Applied moves within this week are also reversible. The server
    // revalidates and atomically cancels the exact lineage before writing.
    const appliedReturn = appliedMoveForReturn(source, target);
    if (appliedReturn) mode = 'permanent';
    const sameGroup = source.classGroup === target.classGroup;
    const sameDayTime = source.weekday === target.weekday && source.time === target.time;
    const recurring = source.kind === 'regular' || (source.kind === 'pickup' && pickupScope(source.row) === 'weekly');
    if ((sameDayTime && source.kind === 'regular' && sameGroup)
      || (sameDayTime && source.kind === 'pickup' && (recurring || source.date === target.date))
      || (!recurring && source.kind !== 'pickup' && source.date === target.date && sameDayTime && sameGroup)) {
      notify('이미 같은 일정에 등록되어 있어요.');
      return;
    }
    const kindLabel = { regular:'정규수업', makeup:'보강', trial:'체험', wait:'대기', pickup:'픽업' }[source.kind];
    const fromLabel = shortDate(source.date) + ' ' + scheduleSlotLabel(source.division, source.time, source.classGroup, source.weekday)
      + (source.kind !== 'pickup' && isClassSplit(source.division, source.weekday, source.time, source.date) ? ' ' + source.classGroup + '반' : '');
    const toLabel = shortDate(target.date) + ' ' + scheduleSlotLabel(target.division, target.time, target.classGroup, target.weekday)
      + (source.kind !== 'pickup' && isClassSplit(target.division, target.weekday, target.time, target.date) ? ' ' + target.classGroup + '반' : '');
    if (source.kind === 'regular') {
      if (!mode) {
        state.dialog = { kind:'dragMoveChoice', source, target, fromLabel, toLabel };
        openOverlay();
        return;
      }
      if (mode !== 'temporary' && mode !== 'permanent') return;
    } else {
      const repeatingGuide = recurring ? '\n정규수업/매주 픽업의 변경은 적용 날짜부터 이후 일정에도 반영됩니다.' : '';
      if (!global.confirm(source.name + ' 학생의 ' + kindLabel + '을(를) 이동할까요?\n'
        + fromLabel + ' → ' + toLabel + repeatingGuide)) return;
    }

    // withSaving refreshes server state before mutation and again after a commit.
    const result = await withSaving(async () => {
      if (source.academyId !== currentSyncAcademyId()) throw new Error('학원이 변경되었습니다. 다시 시도해 주세요.');
      if (source.kind === 'regular') {
        if (mode === 'temporary') {
          if (!isMoveTransitionWeek(source.date, target.date) || target.date < todayKey()
            || source.date < dateKey(mondayOf(todayKey()))) {
            throw new Error('한 주만 이동은 같은 주의 오늘 이후 수업으로만 할 수 있습니다.');
          }
          return service.temporaryMove({
            studentId:source.row.student_id, sourceEnrollmentId:source.id,
            sourceDate:source.date, sourceTime:source.time, sourceGroup:source.classGroup,
            targetDate:target.date, targetTime:target.time, targetGroup:target.classGroup
          });
        }
        if (appliedReturn && clean(appliedMoveForReturn(source, target)?.id) !== clean(appliedReturn.id)) {
          throw new Error('원래 수업 일정이 변경되었습니다. 다시 확인해 주세요.');
        }
        const response = await service.changeSchedule({
          studentId:source.row.student_id, sourceEnrollmentId:source.id,
          targetWeekday:target.weekday, targetTimeSlot:target.time,
          targetClassGroup:target.classGroup, effectiveDate:target.date,
          changeType:'move', allowWait:false
        });
        if (response && response.result !== 'scheduled' && response.result !== 'waitlisted') {
          await refreshStudentsFromServer();
        }
        return response;
      }
      if (source.kind === 'wait') {
        return service.updateWaitlistTarget(source.id, {
          targetWeekday:target.weekday, targetTimeSlot:target.time,
          targetClassGroup:target.classGroup, desiredEffectiveDate:target.date
        });
      }
      if (source.kind === 'makeup' || source.kind === 'trial') {
        return service.updateOneTimeSession(source.id, {
          sessionDate:target.date, timeSlot:target.time, classGroup:target.classGroup
        });
      }
      if (source.kind === 'pickup') {
        return service.movePickup(source.id, source.date, target.date, target.time);
      }
      throw new Error('이동할 카드 종류를 확인해 주세요.');
    });
    if (result) {
      if (source.kind === 'regular' && mode === 'temporary') {
        notify(source.name + ' 학생의 수업을 해당 주만 일시변경했어요.');
        return;
      }
      if (source.kind === 'regular' && result.result === 'cancelled') {
        notify(source.name + ' 학생의 수업 이동을 취소하고 기존 수업으로 복원했어요.');
        return;
      }
      const storedEffectiveDate = clean(result.effective_date) || target.date;
      const reserved = (source.kind === 'regular' && result.result === 'scheduled')
        || (source.kind === 'pickup' && pickupScope(source.row) === 'weekly'
          && storedEffectiveDate > todayKey());
      notify(reserved
        ? source.name + ' 학생의 ' + kindLabel + ' 이동을 ' + shortDate(target.date) + '부터 예약했어요.'
        : source.name + ' 학생의 ' + kindLabel + ' 일정을 이동했어요.');
    }
  }

  function onTimetableDrop(event) {
    if (!state.dragSource) return;
    const source = state.dragSource;
    const target = timetableDragDestination(event, source);
    if (target) event.preventDefault();
    clearTimetableDrag();
    state.suppressDraggedClickUntil = Date.now() + 350;
    if (!target) return;
    void saveDraggedTimetableMove(source, target);
  }

  function timetableCardClickAction(event) {
    const card = event.target.closest('.olliTtStudent');
    if (!card || card.closest('[data-holiday="1"]') || card.hasAttribute('data-tt-move-source-ghost')
      || event.target.closest('[data-tt-attendance],[data-tt-entry]')) return null;
    const primary = card.querySelector('.olliTtAttendanceBtn:is([data-tt-attendance],[data-tt-entry])');
    const secondary = card.querySelector('.olliTtStudentMore[data-tt-entry],.olliTtStudentTag[data-tt-entry]');
    if (secondary && (event.clientX >= secondary.getBoundingClientRect().left || !primary)) return secondary;
    return primary || secondary || null;
  }

  function onTimetableClick(event) {
    if (event.detail > 0 && Date.now() < state.suppressCardPressClickUntil) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    if (Date.now() < state.suppressDraggedClickUntil && event.target.closest('[data-tt-drag-kind]')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (handleScheduleControl(event)) return;
    const saturdayToggle = event.target.closest('[data-tt-saturday-toggle]');
    if (saturdayToggle) {
      state.saturdayCollapsed = !state.saturdayCollapsed;
      const section = saturdayToggle.closest('.olliTtSection');
      if (section) section.classList.toggle('saturdayCollapsed', state.saturdayCollapsed);
      saturdayToggle.setAttribute('aria-expanded', state.saturdayCollapsed ? 'false' : 'true');
      saturdayToggle.setAttribute('aria-label', state.saturdayCollapsed ? '토요일 펼치기' : '토요일 접기');
      saturdayToggle.innerHTML = `${state.saturdayCollapsed
        ? '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.5 10 7.5l5 5" /></svg>'
        : '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>'}${saturdayToggle.hasAttribute('data-tt-saturday-icon-only') ? '' : '<strong>토요일</strong>'}`;
      return;
    }
    const workDay = event.target.closest('[data-tt-work-day]');
    if (workDay) {
      event.stopPropagation();
      void openTeacherWorkDay(workDay.dataset.ttWorkDay);
      return;
    }
    const pickupToggle = event.target.closest('[data-tt-pickup-toggle]');
    if (pickupToggle) {
      state.pickupCollapsed = !state.pickupCollapsed;
      const section = pickupToggle.closest('.olliTtSection.kinder');
      if (section) section.classList.toggle('pickupCollapsed', state.pickupCollapsed);
      pickupToggle.setAttribute('aria-expanded', state.pickupCollapsed ? 'false' : 'true');
      pickupToggle.setAttribute('aria-label', state.pickupCollapsed ? '픽업 시간표 펼치기' : '픽업 시간표 접기');
      pickupToggle.innerHTML = `${state.pickupCollapsed
        ? '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.5 10 7.5l5 5" /></svg>'
        : '<svg class="olliTtPickupToggleIcon" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>'}<strong>${state.pickupCollapsed ? '픽업 펼치기' : '픽업 접기'}</strong>`;
      return;
    }
    const holidayTarget = event.target.closest('[data-holiday="1"]');
    if (holidayTarget) {
      event.preventDefault();
      event.stopPropagation();
      notify(`${holidayName(holidayTarget.dataset.date) || '공휴일'}에는 시간표 작업을 할 수 없습니다. 정상수업으로 변경한 뒤 이용해 주세요.`);
      return;
    }
    // A visual-only moved source must not open the empty-slot registration popup.
    const ghost = event.target.closest('[data-tt-move-source-ghost="1"]');
    if (ghost && !event.target.closest('[data-tt-entry="regular"]')) {
      event.stopPropagation();
      return;
    }
    if (event.target.closest('[data-tt-pickup-system-memo]')) { event.stopPropagation(); return; }
    // The painted card includes its padding and border. Route those pixels to
    // the corresponding existing action instead of the surrounding empty cell.
    const cardAction = timetableCardClickAction(event);
    const attendanceButton = event.target.closest('[data-tt-attendance]') || cardAction?.closest('[data-tt-attendance]');
    if (attendanceButton) {
      event.stopPropagation();
      toggleAttendance(attendanceButton);
      return;
    }
    const pickupManage = event.target.closest('[data-tt-pickup-manage]');
    if (pickupManage) {
      event.stopPropagation();
      openPickupManage(pickupManage.dataset.ttPickupManage, pickupManage.dataset.ttPickupDate);
      return;
    }
    const entry = event.target.closest('[data-tt-entry]') || cardAction?.closest('[data-tt-entry]');
    if (entry) {
      event.stopPropagation();
      if (entry.dataset.ttEntry === 'regular') openRegularCardSettings(entry.dataset.studentId, entry.dataset.enrollmentId, entry.dataset.sessionDate);
      else if (entry.dataset.ttEntry === 'wait') openWait(entry.dataset.waitlistId, entry.dataset.sessionDate);
      else if (entry.dataset.ttEntry === 'makeup') openMakeup(entry.dataset.makeupId);
      return;
    }
    if (event.target.closest('.olliTtStudent')) { event.stopPropagation(); return; }
    const pickupCell = event.target.closest('[data-tt-pickup-cell]');
    if (pickupCell) {
      openPickupAdd(pickupCell.dataset);
      return;
    }
    const memoCard = event.target.closest('[data-tt-memo-card]');
    if (memoCard) {
      event.stopPropagation();
      openMemoManage(memoCard.dataset);
      return;
    }
    const cell = event.target.closest('[data-tt-cell]');
    if (cell) openAdd(cell.dataset);
  }

  function studentScheduleText(studentId) {
    const referenceDate = currentWeekEndDate();
    const rows = enrollments().filter((item) => clean(item.student_id) === clean(studentId) && enrollmentEffectiveOn(item, referenceDate));
    if (!rows.length) return '';
    const student = studentByAnyId(studentId) || studentById(studentId);
    return rows.sort((a, b) => Number(a.weekday) - Number(b.weekday) || Number(a.time_slot) - Number(b.time_slot))
      .map((item) => `${weekdayLabel(item.weekday)} ${scheduleSlotLabel(divisionOf(student), item.time_slot, item.class_group, item.weekday)}${classGroupLabel(divisionOf(student), item.class_group) ? ` ${classGroupLabel(divisionOf(student), item.class_group)}` : ''}`).join(' · ');
  }

  function setPane(pane) {
    const next = pane === 'attendance' ? 'attendance' : 'schedule';
    if (state.pane === next) return;
    attendanceRegisterRuntime?.stopAttendanceEditing();
    state.pane = next;
    clearTimetableDrag();
    closeDialog();
    // 탭/헤더 상태를 먼저 반영하고, 큰 시간표·출석부 DOM 생성은 다음 프레임에서 실행합니다.
    // 클릭 이벤트 안에서 표 전체를 만들지 않아 버튼 피드백이 즉시 보입니다.
    renderSidebar();
    renderWorkspaceHeader();
    requestAnimationFrame(() => {
      if (!state.active || state.pane !== next) return;
      if (next === 'attendance') loadAttendanceRegister();
      else loadWeek();
    });
  }

  function renderSidebar() {
    if (!state.active || state.view !== 'schedule') return;
    const title = document.getElementById('olliPcContextTitle');
    const body = document.getElementById('olliPcContextBody');
    if (!title || !body) return;
    title.textContent = '시간표 • 출석부';
    // 한글 IME 조합이 끊기지 않도록 검색창은 유지하고 결과 영역만 갱신합니다.
    let input = body.querySelector('#olliTtQuickSearch');
    let results = body.querySelector('[data-tt-sidebar-results]');
    if (!input || !results) {
      body.innerHTML = `<div class="olliTtQuickFilter olliTtPaneTabs"><button type="button" class="olliTtQuickFilterBtn" data-tt-pane="schedule">시간표</button><button type="button" class="olliTtQuickFilterBtn" data-tt-pane="attendance">출석부</button></div>`
        + `<input type="search" class="olliTtQuickSearch" id="olliTtQuickSearch" value="${esc(state.sidebarQuery)}" placeholder="학생 검색" aria-label="시간표 학생 검색">`
        + '<div data-tt-sidebar-results></div>';
      input = body.querySelector('#olliTtQuickSearch');
      results = body.querySelector('[data-tt-sidebar-results]');
      body.querySelectorAll('[data-tt-pane]').forEach((button) => button.addEventListener('click', () => {
        setPane(button.dataset.ttPane);
      }));
      bindImeSafeSearch(
        input,
        (value) => { state.sidebarQuery = value; },
        () => { renderSidebarResults(body); if (state.pane === 'attendance') renderAttendanceRegister(); },
        null
      );
    } else if (document.activeElement !== input && input.value !== state.sidebarQuery) {
      input.value = state.sidebarQuery;
    }
    body.querySelectorAll('[data-tt-pane]').forEach((button) => button.classList.toggle('active', button.dataset.ttPane === state.pane));
    renderSidebarResults(body);
  }

  let sidebarStudentActionAnchor = null;

  function positionSidebarStudentActionMenu() {
    const overlay = document.getElementById('olliTtStudentActionOverlay');
    if (!overlay?.classList.contains('show') || !sidebarStudentActionAnchor) return;
    if (!sidebarStudentActionAnchor.isConnected) {
      closeSidebarStudentActionMenu();
      return;
    }
    const card = overlay.querySelector('.olliTtStudentActionCard');
    if (!card) return;
    const anchor = sidebarStudentActionAnchor.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    const margin = 8;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const top = anchor.top + rect.height <= viewportHeight - margin
      ? anchor.top : anchor.bottom - rect.height;
    const left = Math.max(margin, Math.min(anchor.right + margin, viewportWidth - rect.width - margin));
    card.style.left = left + 'px';
    card.style.top = Math.max(margin, Math.min(top, viewportHeight - rect.height - margin)) + 'px';
  }

  let lifecycleDraft = null;
  let lifecycleBusy = false;
  const lifecycleLabels = { active:'재등록', paused:'휴원', withdrawn:'퇴원', undo_pause:'휴원 취소' };
  function validLifecycleDate(value) {
    const key = clean(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKey(parseDate(key)) === key;
  }
  function lifecycleDateKey(value) {
    const str = clean(value);
    if (!str) return '';
    if (validLifecycleDate(str)) return str;
    const date = new Date(str);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const val = type => parts.find(p=>p.type===type)?.value||'';
    return val('year')+'-'+val('month')+'-'+val('day');
  }

  function ensureSidebarStudentActionMenu() {
    let overlay = document.getElementById('olliTtStudentActionOverlay');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'olliTtStudentActionOverlay';
    overlay.className = 'olliTtStudentActionOverlay';
    overlay.setAttribute('aria-hidden','true');
    overlay.innerHTML = '<div class="olliTtStudentActionCard" role="dialog" aria-modal="true" aria-labelledby="olliTtStudentActionTitle"><div data-tt-lifecycle-body></div></div>';
    overlay.addEventListener('click',event => {
      if (lifecycleBusy) return;
      if (event.target===overlay || event.target.closest('[data-tt-student-action-close]')) {closeSidebarStudentActionMenu();return;}
      const back=event.target.closest('[data-tt-lifecycle-back]');
      if(back){lifecycleDraft.action='';renderSidebarLifecycle();return;}
      const action=event.target.closest('[data-tt-student-action]');
      if(action&&!action.disabled){runSidebarStudentAction(action.dataset.ttStudentAction);return;}
      const scope=event.target.closest('[data-tt-pause-schedule]');
      if(scope&&!scope.disabled){saveDatedStudentStatus(scope.dataset.ttPauseSchedule==='remove');return;}
      const save=event.target.closest('[data-tt-lifecycle-save]');
      if(save&&!save.disabled){saveDatedStudentStatus(lifecycleDraft?.action==='withdrawn');return;}
      const cancel=event.target.closest('[data-tt-lifecycle-cancel]');
      if(cancel&&!cancel.disabled)cancelDatedStudentStatus();
    });
    overlay.addEventListener('input',event=>{
      if(event.target.matches('[data-tt-lifecycle-date]')&&lifecycleDraft) lifecycleDraft.date=event.target.value;
    });
    overlay.addEventListener('keydown',event=>{if(event.key==='Escape'&&!lifecycleBusy)closeSidebarStudentActionMenu();});
    document.body.appendChild(overlay);
    global.addEventListener('resize',positionSidebarStudentActionMenu);
    document.addEventListener('scroll',event=>{if(!overlay.contains(event.target))positionSidebarStudentActionMenu();},true);
    if(typeof ResizeObserver!=='undefined')new ResizeObserver(positionSidebarStudentActionMenu).observe(overlay.querySelector('.olliTtStudentActionCard'));
    return overlay;
  }

  function renderSidebarLifecycle() {
    const draft=lifecycleDraft;
    const overlay=ensureSidebarStudentActionMenu();
    const host=overlay.querySelector('[data-tt-lifecycle-body]');
    if(!draft||!host)return;
    const title=`<div class="olliTtStudentActionTitle" id="olliTtStudentActionTitle">${esc(draft.name)} ${esc(lifecycleLabels[draft.action]||'관리')}</div>`;
    const close='<button type="button" class="olliTtStudentActionCancelBtn" data-tt-student-action-close>닫기</button>';
    const disabled=lifecycleBusy?' disabled':'';
    if(!draft.server){
      host.innerHTML=title+`<div class="olliTtPauseChoiceGuide">${esc(draft.error||'서버 학생 상태 확인 중…')}</div>`+close;
    }else if(draft.server.pending){
      const p=draft.server.pending;
      const undo=draft.server.status==='paused'&&p.target_status==='active'?`<button type="button" class="olliTtStudentActionBtn" data-tt-student-action="undo_pause"${disabled}>휴원 취소</button>`:'';
      host.innerHTML=title+`<div class="olliTtPauseChoiceGuide"><strong>${esc(lifecycleLabels[p.target_status])} ${p.state==='blocked'?'처리 보류':'예약'}</strong><br>${esc(p.effective_date)}${p.target_status==='paused'?(p.release_seats?' · 자리 비우기':' · 자리 유지'):''}${p.message?'<br>'+esc(p.message):''}${draft.error?'<br>'+esc(draft.error):''}</div><button type="button" class="olliTtStudentActionBtn danger" data-tt-lifecycle-cancel${disabled}>예약 취소</button>`+undo+close;
    }else if(!draft.action){
      const status=draft.server.status;
      const choices=[['paused','휴원'],['withdrawn','퇴원'],['active','재등록']];
      if(status==='paused')choices.push(['undo_pause','휴원 취소']);
      const actions=choices.map(([target,label])=>`<button type="button" class="olliTtStudentActionBtn${target==='withdrawn'?' danger':''}" data-tt-student-action="${target}"${lifecycleBusy||status===target||(status==='withdrawn'&&target==='paused')?' disabled':''}>${label}</button>`).join('');
      host.innerHTML=title+actions+(draft.cardAction?'':'<button type="button" class="olliTtStudentActionBtn danger" data-tt-student-action="delete">삭제</button>')+close;
    }else if(draft.action==='undo_pause'){
      host.innerHTML=title+`<div class="olliTtPauseChoiceGuide">잘못 처리한 휴원을 취소합니다. 기존 수업 자리와 기록은 그대로 유지하고 재등록 이력은 만들지 않습니다.${draft.error?'<br>'+esc(draft.error):''}</div><button type="button" class="olliTtStudentActionBtn" data-tt-student-action="undo_pause"${disabled}>휴원 취소</button>`+close;
    }else{
      const action=draft.action;
      const guide=action==='paused'?'휴원 시작일을 선택하고 정규수업 자리를 유지할지 선택해 주세요.':action==='withdrawn'?'퇴원 시작일부터 정규수업 자리를 비웁니다. 기존 수업·출석·피드백 기록은 삭제하지 않습니다.':'재등록일부터 재원으로 전환합니다. 휴원 중 유지한 정규수업 자리는 그대로 사용하고, 퇴원 또는 자리 제거 후에는 수업칸에서 새로 등록합니다.';
      const buttons=action==='paused'?`<button type="button" class="olliTtPauseChoiceBtn" data-tt-pause-schedule="keep"${disabled}><strong>시간표 유지</strong><span>현재 정규수업 자리를 유지합니다.</span></button><button type="button" class="olliTtPauseChoiceBtn remove" data-tt-pause-schedule="remove"${disabled}><strong>시간표에서 삭제</strong><span>선택한 날짜부터 정규수업 자리를 비웁니다.</span></button>`:`<button type="button" class="olliTtStudentActionBtn${action==='withdrawn'?' danger':''}" data-tt-lifecycle-save${disabled}>${esc(lifecycleLabels[action])} 저장</button>`;
      const dateField=action==='active'&&draft.fixedDate?`<div class="olliTtPauseChoiceGuide"><strong>${esc(draft.date)} 재등록</strong></div>`:`<label class="olliTtLifecycleDate"><span>${esc(lifecycleLabels[action])} 적용일</span><input type="date" data-tt-lifecycle-date value="${esc(draft.date)}"${disabled}></label>`;
      host.innerHTML=title+dateField+`<div class="olliTtPauseChoiceGuide">${guide}<br>미래 날짜는 예약으로 저장되며 그 날짜가 되기 전에는 상태와 자리를 변경하지 않습니다.</div>`+(draft.error?`<div class="olliTtPauseChoiceGuide" role="alert">${esc(draft.error)}</div>`:'')+buttons+'<button type="button" class="olliTtStudentActionCancelBtn" data-tt-lifecycle-back>뒤로</button>'+close;
    }
    positionSidebarStudentActionMenu();
  }

  function closeSidebarStudentActionMenu() {
    if(lifecycleBusy)return;
    lifecycleDraft=null;
    state.sidebarActionStudentId='';
    sidebarStudentActionAnchor=null;
    const overlay=document.getElementById('olliTtStudentActionOverlay');
    if(!overlay)return;
    overlay.classList.remove('show','anchored');
    overlay.setAttribute('aria-hidden','true');
    document.querySelectorAll('[data-tt-roster-actions][aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));
  }

  async function openSidebarStudentActionMenu(studentId,event,options={}) {
    event?.preventDefault?.();event?.stopPropagation?.();
    if(lifecycleBusy)return;
    const student=studentByAnyId(studentId);
    if(!student)return;
    state.sidebarActionStudentId=clean(studentId);
    const draft={studentId:clean(studentId),name:clean(student.name),academyId:currentSyncAcademyId(),date:validLifecycleDate(options.date)?options.date:todayKey(),action:lifecycleLabels[options.action]?options.action:'',cardAction:Boolean(options.action),fixedDate:options.fromTimetable===true&&validLifecycleDate(options.date),server:null,error:''};
    lifecycleDraft=draft;
    const overlay=ensureSidebarStudentActionMenu();
    sidebarStudentActionAnchor=event?.target?.closest?.('[data-tt-roster-actions]')||null;
    overlay.classList.toggle('anchored',!!sidebarStudentActionAnchor);
    overlay.classList.add('show');overlay.setAttribute('aria-hidden','false');
    if(sidebarStudentActionAnchor)sidebarStudentActionAnchor.setAttribute('aria-expanded','true');
    renderSidebarLifecycle();
    try {
      const data=await service.getStudentLifecycle(draft.studentId);
      if(lifecycleDraft!==draft||draft.academyId!==currentSyncAcademyId())return;
      draft.server=data;
      if(draft.action===data.status||(data.status==='withdrawn'&&draft.action==='paused')||(draft.action==='undo_pause'&&data.status!=='paused'))draft.action='';
      if(draft.action==='undo_pause'&&data.status==='paused'&&(!data.pending||data.pending.target_status==='active')){await undoPausedStudent();return;}
      if(draft.fixedDate&&draft.action==='active'&&!data.pending){await saveDatedStudentStatus(false,{closeOnCancel:true});return;}
    }catch(error){if(lifecycleDraft===draft)draft.error=clean(error?.message||error)||'학생 상태 조회 실패';}
    if(lifecycleDraft===draft)renderSidebarLifecycle();
  }

  async function refreshAfterDatedStatus() {
    await refreshStudentsFromServer({skipLifecycleSync:true});
    if(global.OlliPcCore?.state?.section==='attendance'){global.OlliPcAttendance?.renderList?.();global.OlliPcAttendance?.refreshSelected?.();}
    if(state.active&&state.view==='schedule'){
      if(state.pane==='attendance')await loadAttendanceRegister();
      else {capacityWeeks.clear();await refreshWeekAfterMutation();}
    }
  }

  async function saveDatedStudentStatus(releaseSeats,options={}) {
    const draft=lifecycleDraft;
    if(lifecycleBusy||!draft?.server||!['active','paused','withdrawn'].includes(draft.action)||draft.server.pending)return;
    if(!validLifecycleDate(draft.date)){draft.error='유효한 적용 날짜를 선택해 주세요.';renderSidebarLifecycle();return;}
    if(draft.academyId!==currentSyncAcademyId()){closeSidebarStudentActionMenu();alert('학원이 변경되었습니다. 다시 열어 주세요.');return;}
    if(typeof global.getPendingStudentStatusMap==='function'&&global.getPendingStudentStatusMap()[draft.studentId]){
      draft.error='이 학생의 이전 상태 저장이 아직 동기화되지 않았습니다. 동기화 완료 후 다시 시도해 주세요.';renderSidebarLifecycle();return;
    }
    if(!global.confirm(`${draft.name} 학생을 ${draft.date}부터 ${lifecycleLabels[draft.action]} 처리${draft.date>lifecycleDateKey(new Date().toISOString())?' 예약':''}할까요?`)){if(options.closeOnCancel)closeSidebarStudentActionMenu();return;}
    lifecycleBusy=true;draft.error='';renderSidebarLifecycle();
    try {
      const result=await service.submitStudentLifecycle({studentId:draft.studentId,targetStatus:draft.action,effectiveDate:draft.date,releaseSeats,expectedStatus:draft.server.status,expectedChangedAt:draft.server.status_changed_at||null});
      if(draft.academyId!==currentSyncAcademyId())return;
      if(result.state==='blocked'){
        draft.server=await service.getStudentLifecycle(draft.studentId);
        return;
      }
      const label=lifecycleLabels[draft.action];
      lifecycleBusy=false;closeSidebarStudentActionMenu();
      await refreshAfterDatedStatus();
      notify(`${draft.name} 학생 ${label}${result.state==='pending'?' 예약':' 처리'}가 저장되었습니다.`);
    }catch(error){if(lifecycleDraft===draft)draft.error=clean(error?.message||error)||'학생 상태 저장 실패';else alert(clean(error?.message||error));}
    finally{lifecycleBusy=false;if(lifecycleDraft===draft)renderSidebarLifecycle();}
  }

  async function undoPausedStudent() {
    const draft=lifecycleDraft;
    if(lifecycleBusy||!draft?.server||draft.server.status!=='paused'||draft.academyId!==currentSyncAcademyId())return;
    if(draft.server.pending&&draft.server.pending.target_status!=='active'){draft.error='다른 상태 변경 예약을 먼저 확인해 주세요.';renderSidebarLifecycle();return;}
    draft.action='undo_pause';
    if(typeof global.getPendingStudentStatusMap==='function'&&global.getPendingStudentStatusMap()[draft.studentId]){
      draft.error='이전 상태 저장이 아직 동기화되지 않았습니다. 동기화 완료 후 다시 시도해 주세요.';renderSidebarLifecycle();return;
    }
    if(!global.confirm(`${draft.name} 학생의 휴원을 취소하고 원래 재원 상태로 되돌릴까요?${draft.server.pending?' 기존 재등록 예약도 함께 취소됩니다.':''}`)){closeSidebarStudentActionMenu();return;}
    lifecycleBusy=true;draft.error='';renderSidebarLifecycle();
    try{
      await service.undoStudentPause(draft.studentId,draft.server.status_changed_at||null);
      if(draft.academyId!==currentSyncAcademyId())return;
      lifecycleBusy=false;closeSidebarStudentActionMenu();
      await refreshAfterDatedStatus();
      notify(`${draft.name} 학생의 휴원을 취소했습니다.`);
    }catch(error){if(lifecycleDraft===draft)draft.error=clean(error?.message||error)||'휴원 취소 실패';else alert(clean(error?.message||error));}
    finally{lifecycleBusy=false;if(lifecycleDraft===draft)renderSidebarLifecycle();}
  }

  async function cancelDatedStudentStatus() {
    const draft=lifecycleDraft;
    if(lifecycleBusy||!draft?.server?.pending||draft.academyId!==currentSyncAcademyId())return;
    if(!global.confirm('학생 상태 변경 예약을 취소할까요?'))return;
    lifecycleBusy=true;renderSidebarLifecycle();
    try{
      await service.cancelStudentLifecycle(draft.studentId,draft.server.pending.id);
      if(lifecycleDraft===draft&&draft.academyId===currentSyncAcademyId()){
        draft.server=await service.getStudentLifecycle(draft.studentId);draft.action='';draft.error='';
      }
      notify('학생 상태 변경 예약을 취소했습니다.');
      await refreshAfterDatedStatus();
    }catch(error){if(lifecycleDraft===draft)draft.error=clean(error?.message||error);}
    finally{lifecycleBusy=false;if(lifecycleDraft===draft)renderSidebarLifecycle();}
  }

  async function runSidebarStudentAction(action) {
    const draft=lifecycleDraft;
    if(!draft?.server||lifecycleBusy||draft.academyId!==currentSyncAcademyId())return;
    if(action==='delete'){
      if(draft.server.pending){alert('학생 상태 예약을 먼저 취소해 주세요.');return;}
      if(!global.confirm('삭제 시 통계에서 제외됩니다.\n실제 수업한 학생은 퇴원으로 처리해 주세요.'))return;
      const deleteFn=typeof global.deleteStudentById==='function'?global.deleteStudentById:null;
      if(!deleteFn){alert('학생 삭제 기능을 불러오지 못했습니다.');return;}
      closeSidebarStudentActionMenu();
      try{await deleteFn(draft.studentId);await refreshAfterDatedStatus();}
      catch(error){alert(clean(error?.message||error)||'학생 삭제 실패');}
      return;
    }
    if(action==='undo_pause'){await undoPausedStudent();return;}
    if(!lifecycleLabels[action]||draft.server.pending||draft.server.status===action||(draft.server.status==='withdrawn'&&action==='paused'))return;
    draft.action=action;draft.error='';
    if(action==='active'&&draft.fixedDate){await saveDatedStudentStatus(false,{closeOnCancel:true});return;}
    renderSidebarLifecycle();
  }

  function activateSidebarStudentCard(card) {
    if (!card) return;
    const student = studentByAnyId(card.dataset.ttSidebarStudent);
    if (!student) return;
    if (state.pane === 'schedule') {
      if (studentStatus(student) !== 'active') { openSidebarStudentActionMenu(student.id); return; }
      openRegularCardSettings(card.dataset.ttSidebarStudent);
      return;
    }
    state.sidebarQuery = clean(student.name);
    const body = document.getElementById('olliPcContextBody');
    const input = body?.querySelector('#olliTtQuickSearch');
    if (input) input.value = state.sidebarQuery;
    renderSidebarResults(body);
    renderAttendanceRegister();
  }

  function sidebarStudentCardHtml(student, inactive = false) {
    return `<div class="olliTtQuickStudent${inactive ? ' isInactive' : ''}" data-tt-sidebar-student="${esc(student.id)}" data-tt-sidebar-status="${esc(studentStatus(student))}" role="button" tabindex="0"><span class="olliTtQuickStudentMain"><span class="olliTtQuickStudentName">${esc(student.name)}</span><span class="olliTtQuickStudentSchedule">${esc(studentScheduleText(student.id))}</span></span></div>`;
  }

  function sidebarInactiveSectionHtml(status, label, students) {
    const open = Boolean(state.sidebarInactiveOpen[status]);
    const body = students.length
      ? students.map((student) => sidebarStudentCardHtml(student, true)).join('')
      : `<div class="olliTtQuickStatusEmpty">${label} 학생이 없습니다.</div>`;
    return `<div class="olliTtQuickStatusSection${open ? ' open' : ''}" data-tt-sidebar-status-section="${status}"><button type="button" class="olliTtQuickStatusToggle" data-tt-sidebar-status-toggle="${status}" aria-expanded="${open ? 'true' : 'false'}"><span>${label}</span><small>${students.length}명</small><span class="olliTtQuickStatusTriangle" aria-hidden="true"></span></button><div class="olliTtQuickStatusBody">${body}</div></div>`;
  }

  function renderSidebarResults(body) {
    if (!body || !state.active || state.view !== 'schedule') return;
    const results = body.querySelector('[data-tt-sidebar-results]');
    if (!results) return;

    const query = clean(state.sidebarQuery);
    const activeStudents = service.activeStudents().filter((student) => !query || clean(student.name).includes(query));
    const allStudents = managedStudents().filter((student) => !query || clean(student.name).includes(query));
    const elementary = activeStudents.filter((student) => divisionOf(student) === 'elementary');
    const kinder = activeStudents.filter((student) => divisionOf(student) === 'kinder');
    const paused = allStudents.filter((student) => studentStatus(student) === 'paused')
      .sort((a, b) => clean(a.name).localeCompare(clean(b.name), 'ko'));
    const withdrawn = allStudents.filter((student) => {
      if (studentStatus(student) !== 'withdrawn') return false;
      try {
        return typeof global.isWithdrawnVisibleInAttendance !== 'function' || global.isWithdrawnVisibleInAttendance(student);
      } catch (_) {
        return true;
      }
    }).sort((a, b) => clean(a.name).localeCompare(clean(b.name), 'ko'));

    const groupHtml = (list, division) => list.length
      ? `<div class="olliTtQuickGroup"><div class="olliTtQuickGroupTitle">${divisionLabel(division)} · ${list.length}명</div>${list.map((student) => sidebarStudentCardHtml(student)).join('')}</div>`
      : '';
    const activeHtml = groupHtml(elementary, 'elementary') + groupHtml(kinder, 'kinder');
    results.innerHTML = (activeHtml || '<div class="olliTtQuickEmpty">조건에 맞는 재원생이 없습니다.</div>')
      + '<div class="olliTtQuickInactiveSections">'
      + sidebarInactiveSectionHtml('paused', '휴원', paused)
      + sidebarInactiveSectionHtml('withdrawn', '퇴원', withdrawn)
      + '</div>';

    results.querySelectorAll('[data-tt-sidebar-status-toggle]').forEach((button) => button.addEventListener('click', () => {
      const status = clean(button.dataset.ttSidebarStatusToggle);
      if (status !== 'paused' && status !== 'withdrawn') return;
      state.sidebarInactiveOpen[status] = !state.sidebarInactiveOpen[status];
      renderSidebarResults(body);
    }));
    results.querySelectorAll('[data-tt-sidebar-student]').forEach((card) => {
      card.addEventListener('click', (event) => {

        activateSidebarStudentCard(card);
      });
      card.addEventListener('keydown', (event) => {

        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        activateSidebarStudentCard(card);
      });
    });
  }

  function closeDialog() {
    if (state.saving) return;
    const overlay = document.getElementById('olliTtOverlay');
    if (overlay) overlay.classList.remove('show');
    state.dialog = null;
  }

  function openOverlay() {
    const overlay = ensureDialog();
    renderDialog();
    overlay.classList.add('show');
    requestAnimationFrame(() => overlay.focus());
  }

  async function openTeacherWorkDay(date) {
    if (!canSetTeacherWorkDay() || state.saving) return;
    const draft = {kind:'teacherWorkDay',date,academyId:service.currentAcademyId(),loading:true,rows:[],changes:{},extraChanges:{},added:[],revision:'',holiday:false,closureKind:'',calendar:null,error:''};
    state.dialog=draft;
    openOverlay();
    try {
      const [data, days]=await Promise.all([service.loadTeacherWorkDay(date),service.loadCalendarRange(date,date)]);
      if(state.dialog!==draft || service.currentAcademyId()!==draft.academyId) return;
      draft.calendar=days.find(row=>clean(row.session_date).slice(0,10)===date)||null;
      draft.closureKind=['vacation','temporary_closure'].includes(draft.calendar?.closure_kind)?draft.calendar.closure_kind:'';
      draft.rows=Array.isArray(data.rows)?data.rows:[];
      draft.revision=data.revision;
      draft.holiday=data.holiday===true;
    } catch(error) {
      if(state.dialog!==draft) return;
      draft.error=error?.message || '출근 설정을 불러오지 못했습니다.';
    } finally {
      if(state.dialog===draft){draft.loading=false;renderDialog();}
    }
  }

  function teacherWorkDayHtml(draft) {
    const locked=Boolean(state.saving||draft.holiday||draft.loading||draft.error);
    const statusNames={teaching:'수업',management:'관리',absent:'결근'};
    const rows=draft.rows.filter(row=>row.status || Number(row.extra_minutes||0)>0 || draft.added.includes(row.id) || draft.changes[row.id] || Object.hasOwn(draft.extraChanges,row.id));
    const available=draft.rows.filter(row=>!rows.includes(row)&&!row.locked);
    const html=rows.map(row=>{
      const change=draft.changes[row.id];
      const status=change?change.status:row.status;
      const scope=change?.scope || 'once';
      const disabled=locked||row.locked?' disabled':'';
      const extra=Number(draft.extraChanges[row.id]??row.extra_minutes??0);
      const buttons=Object.entries(statusNames).map(([value,label])=>'<button type="button" class="olliTtWorkStatus '+value+(status===value?' active':'')+'" data-work-status="'+value+'" data-work-id="'+esc(row.id)+'" aria-pressed="'+(status===value)+'"'+disabled+'>'+label+'</button>').join('');
      const extraBox='<label class="olliTtExtraWork'+(extra>0?' active':'')+'"><span>추가근무</span><input type="number" inputmode="decimal" min="0" max="24" step="0.5" value="'+(extra/60)+'" data-work-extra="'+esc(row.id)+'" aria-label="추가근무 시간"'+disabled+'><span>시간</span></label>';
      const detail=row.locked?'급여 확정':change?.status==='auto'?'설정 취소 예정':row.scope==='weekly'&&row.rule_status!=='auto'?'매주 정기 근무':row.scope==='once'?'해당 날짜만 근무':row.automatic?'시간표 자동 등록':'';
      const scopeField=change&&change.status!=='absent'&&!row.locked
        ? '<select data-work-scope="'+esc(row.id)+'" aria-label="근무 형태"'+disabled+'><option value="once"'+(scope==='once'?' selected':'')+'>해당 날짜만 근무</option><option value="weekly"'+(scope==='weekly'?' selected':'')+'>매주 정기적으로 근무</option></select>':'';
      const cancel=(!row.locked&&(row.rule_status&&row.rule_status!=='auto'||change))
        ? '<button type="button" class="olliTtWorkReset" data-work-reset="'+esc(row.id)+'"'+disabled+'>설정 취소</button>':'';
      return '<div class="olliTtWorkRow"><div class="olliTtWorkLine"><strong>'+esc(row.name||'선생님')+'</strong><div class="olliTtWorkStatusGroup">'+buttons+extraBox+'</div></div>'
        +'<div class="olliTtWorkMeta"><small>'+esc(detail)+'</small>'+scopeField+cancel+'</div></div>';
    }).join('');
    const selector=available.length?'<select data-work-add aria-label="선생님 선택"'+(locked?' disabled':'')+'><option value="">+ 선생님 추가</option>'+available.map(row=>'<option value="'+esc(row.id)+'">'+esc(row.name||'선생님')+'</option>').join('')+'</select>':'';
    const closureLabel=draft.closureKind==='vacation'?'방학':draft.closureKind==='temporary_closure'?'임시 휴원':'';
    const closureLocked=Boolean(state.saving||draft.loading||draft.error||draft.date<todayKey()||draft.calendar?.normal_class_override||draft.rows.some(row=>row.locked));
    const closureControls='<section class="olliTtAcademyClosure"><strong>학원 수업 휴원</strong><p>해당 날짜에만 적용되며 기존 학생 수업 및 근무 기록은 보존됩니다.</p>'
      +'<div class="olliTtClosureOptions">'+[['vacation','방학'],['temporary_closure','임시 휴원'],['','휴원 해제']].map(([value,label])=>'<button type="button" data-work-closure="'+value+'" aria-pressed="'+(draft.closureKind===value&&!!value)+'"'+(closureLocked||draft.closureKind===value?' disabled':'')+'>'+label+'</button>').join('')+'</div>'
      +(draft.calendar?.normal_class_override?'<small>공휴일 정상수업 설정을 먼저 해제해 주세요.</small>':draft.date<todayKey()?'<small>지난 날짜는 변경할 수 없습니다.</small>':'')+'</section>';
    return dialogHead('✓','수업일 및 선생님 출근 설정',koreanDate(parseDate(draft.date),true)+' '+weekdayLabel(parseDate(draft.date).getDay())+'요일')
      +'<div class="olliTtDialogBody olliTtWorkBody">'
      +(draft.loading?'<div class="olliTtStatusNotice">불러오는 중입니다.</div>':'')
      +(draft.error?'<div class="olliTtStatusNotice" role="alert">'+esc(draft.error)+'</div>':'')
      + (draft.holiday?'<div class="olliTtStatusNotice">'+esc(closureLabel||'공휴일')+'입니다. 정상수업으로 변경한 뒤 출근을 설정해 주세요.</div>':'')
      +html+(!rows.length&&!draft.loading&&!draft.error?'<div class="olliTtStatusNotice">등록된 선생님이 없습니다.</div>':'')+selector+closureControls
      +'<div class="olliTtDialogActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close'+(state.saving?' disabled':'')+'>닫기</button>'
      +'<button type="button" class="olliTtDialogPrimary" data-work-save'+(locked||(!Object.keys(draft.changes).length&&!Object.keys(draft.extraChanges).length)?' disabled':'')+'>'+(state.saving?'저장 중':'저장')+'</button></div></div>';
  }

  function bindTeacherWorkDay(dialog) {
    const draft=state.dialog;
    if(!draft||draft.kind!=='teacherWorkDay') return;
    dialog.querySelectorAll('[data-work-closure]').forEach(button=>button.addEventListener('click',async()=>{
      if(state.saving||button.disabled||service.currentAcademyId()!==draft.academyId)return;
      if(Object.keys(draft.changes).length||Object.keys(draft.extraChanges).length){alert('변경 중인 출근 설정을 먼저 저장하거나 취소해 주세요.');return;}
      const kind=button.dataset.workClosure;
      const label=kind==='vacation'?'방학':kind==='temporary_closure'?'임시 휴원':'휴원 해제';
      if(!global.confirm(draft.date+' '+label+'을 적용할까요? 기존 학생 및 근무 기록은 유지됩니다.'))return;
      state.saving=true;renderDialog();
      try {
        await service.setAcademyClosure(draft.date,kind,draft.closureKind);
      }catch(error){
        state.saving=false;renderDialog();alert(error?.message||'휴원 설정을 저장하지 못했습니다.');return;
      }
      state.saving=false;closeDialog();
      if(service.currentAcademyId()!==draft.academyId)return;
      state.attendanceCalendarMonth='';state.attendanceCalendarDays=[];
      const refreshed=await loadWeek(null,{force:true});
      notify(refreshed?label+' 설정을 저장했어요.':label+' 설정은 저장됐어요. 최신 시간표를 다시 불러와 주세요.');
    }));
    dialog.querySelector('[data-work-add]')?.addEventListener('change',event=>{
      const id=event.target.value;
      if(!id||state.saving)return;
      draft.added.push(id);draft.changes[id]={id,status:'management',scope:'once'};renderDialog();
    });
    dialog.querySelectorAll('[data-work-extra]').forEach(input=>input.addEventListener('input',()=>{
      if(state.saving||input.disabled)return;
      const id=input.dataset.workExtra,row=draft.rows.find(r=>r.id===id);
      if(!row)return;
      const n=Number(input.value);
      if(input.value===''||!Number.isFinite(n)||n<0||n>24||!Number.isInteger(n*2)){input.setCustomValidity('0~24시간을 30분 단위로 입력해 주세요.');}
      else {
        input.setCustomValidity('');
        const minutes=n*60;
        if(minutes===Number(row.extra_minutes||0))delete draft.extraChanges[id];
        else draft.extraChanges[id]=minutes;
        input.closest('.olliTtExtraWork')?.classList.toggle('active',minutes>0);
      }
      const save=dialog.querySelector('[data-work-save]');
      if(save)save.disabled=Boolean(state.saving||draft.holiday||[...dialog.querySelectorAll('[data-work-extra]')].some(el=>!el.validity.valid)||(!Object.keys(draft.changes).length&&!Object.keys(draft.extraChanges).length));
    }));
    dialog.querySelectorAll('[data-work-status]').forEach(button=>button.addEventListener('click',()=>{
      if(state.saving||button.disabled)return;
      const id=button.dataset.workId,status=button.dataset.workStatus;
      const existing=draft.changes[id];
      draft.changes[id]={id,status,scope:status==='absent'?'once':existing?.scope||'once'};
      renderDialog();
    }));
    dialog.querySelectorAll('[data-work-scope]').forEach(select=>select.addEventListener('change',()=>{
      if(state.saving)return;
      const change=draft.changes[select.dataset.workScope];
      if(change)change.scope=select.value;
      renderDialog();
    }));
    dialog.querySelectorAll('[data-work-reset]').forEach(button=>button.addEventListener('click',()=>{
      if(state.saving||button.disabled)return;
      const id=button.dataset.workReset,row=draft.rows.find(r=>r.id===id);
      if(!row)return;
      if(!row.rule_status||row.rule_status==='auto'){
        delete draft.changes[id];draft.added=draft.added.filter(x=>x!==id);
      } else {
        draft.changes[id]={id,status:'auto',scope:row.scope==='weekly'?'weekly':'once'};
      }
      renderDialog();
    }));
    dialog.querySelector('[data-work-save]')?.addEventListener('click',async()=>{
      if(state.saving||draft.holiday||(!Object.keys(draft.changes).length&&!Object.keys(draft.extraChanges).length))return;
      if([...dialog.querySelectorAll('[data-work-extra]')].some(el=>!el.validity.valid))return;
      if(draft.rows.some(row=>(draft.changes[row.id]?.status||row.status)==='absent'&&Number(draft.extraChanges[row.id]??row.extra_minutes??0)>0)){alert('결근과 추가근무는 동시에 설정할 수 없습니다. 추가근무를 0시간으로 변경해 주세요.');return;}
      state.saving=true;renderDialog();
      try {
        await service.saveTeacherWorkDay(draft.date,draft.revision,[...Object.values(draft.changes),...Object.entries(draft.extraChanges).map(([id,minutes])=>({id,scope:'extra',minutes}))]);
        state.saving=false;closeDialog();notify('선생님 출근 설정을 저장했어요.');
      }catch(error){
        state.saving=false;renderDialog();alert(error?.message||'출근 설정 저장에 실패했습니다.');
      }
    });
  }

  function studentEnrollments(studentId) {
    return enrollments().filter((item) => clean(item.student_id) === clean(studentId));
  }

  function currentStudentEnrollments(studentId) {
    const today = todayKey();
    return studentEnrollments(studentId).filter((item) => !clean(item.effective_to) || clean(item.effective_to) >= today);
  }

  function regularCardEnrollment(dialog) {
    if (!dialog || dialog.kind !== 'regularSettings') return null;
    return enrollments().find((item) => clean(item.id) === clean(dialog.sourceEnrollmentId)) || null;
  }

  function syncRegularCardAbsenceState(dialog) {
    const source = regularCardEnrollment(dialog);
    if (!source || !validLifecycleDate(dialog.effectiveDate) || !enrollmentActiveOn(source,parseDate(dialog.effectiveDate))) {
      dialog.absenceSelected = false;
      dialog.originalAbsenceSelected = false;
      return;
    }
    const status = timetableAttendanceSessionStatus(
      dialog.studentId,
      parseDate(dialog.effectiveDate),
      Number(source.time_slot),
      classGroupOf(source),
      'regular'
    );
    dialog.absenceSelected = status === 'absent';
    dialog.originalAbsenceSelected = status === 'absent';
  }

  async function openRegularCardSettings(studentId, enrollmentId, clickedDate) {
    const needsStudent = !(studentByAnyId(studentId) || studentById(studentId));
    const rows = currentStudentEnrollments(studentId);
    const source = enrollmentId
      ? studentEnrollments(studentId).find(item => clean(item.id) === clean(enrollmentId))
      : rows.find(item => enrollmentEffectiveOn(item, currentWeekEndDate())) || rows[0];
    const requestedDate = clean(clickedDate);
    const effectiveDate = validLifecycleDate(requestedDate)
      ? requestedDate : (source ? upcomingDateForWeekday(source.weekday) : todayKey());
    const draft = {
      kind: 'regularSettings', studentId: clean(studentId),
      sourceEnrollmentId: source ? clean(source.id) : '', effectiveDate, fromTimetable:validLifecycleDate(requestedDate),
      note: '', absenceSelected: false, originalAbsenceSelected: false, loadingStudent: needsStudent
    };
    state.dialog = draft;
    if (needsStudent) {
      const academyId = currentSyncAcademyId();
      const sessionToken = localStorage.getItem('olli_account_session_token_v1');
      openOverlay();
      await refreshStudentsFromServer({ skipLifecycleSync: true });
      if (state.dialog !== draft) return;
      if (academyId !== currentSyncAcademyId() || sessionToken !== localStorage.getItem('olli_account_session_token_v1')) {
        closeDialog();
        return;
      }
      draft.loadingStudent = false;
      if (!(studentByAnyId(studentId) || studentById(studentId))) {
        renderDialog();
        return;
      }
    }

    syncRegularCardAbsenceState(draft);
    if (needsStudent) renderDialog();
    else openOverlay();
    scheduledMoveRows(studentId).forEach(change => fetchCapacityWeek(change.effective_date));
  }

  function openAdd(dataset) {
    const targetDate = clean(dataset.date);
    const division = clean(dataset.division);
    const time = Number(dataset.time);
    const targetClassGroup = classGroupOf({ class_group: dataset.classGroup });
    const teacher = classTeacherFor(division, Number(dataset.weekday), time, targetClassGroup);
    const teacherMemberId = clean(teacher && teacher.teacher_member_id);
    const dayOverride = teacherOverrideFor(division, targetDate, time, targetClassGroup);
    const overrideTeacherMemberId = clean(dayOverride && dayOverride.teacher_member_id);
    state.dialog = {
      kind: 'add', division, date: targetDate,
      weekday: Number(dataset.weekday), time, studentId: '',
      query: '', guestName: '', note: '', originalNote: '', originalMemoGroup: '', addType: 'regular', targetClassGroup,
      teacherMemberId, originalTeacherMemberId: teacherMemberId,
      overrideTeacherMemberId, originalOverrideTeacherMemberId: overrideTeacherMemberId,
      pendingKinderMerge: false, pendingKinderSplit: false
    };
    openOverlay();
  }

  function openMemoManage(dataset) {
    const memoId = clean(dataset && dataset.memoId);
    const item = cellMemos().find((row) => clean(row.id) === memoId);
    if (!item) return;
    const division = clean(item.division);
    const date = clean(item.session_date);
    const time = Number(item.time_slot);
    const memo = clean(item.note);
    if (!division || !date || !time || !memo) return;
    state.dialog = { kind: 'memoManage', memoId, division, date, time, classGroup: classGroupOf(item), memo, originalMemo: memo };
    openOverlay();
  }

  function openWait(waitlistId, clickedDate) {
    const item = waitlist().find((row) => clean(row.id) === clean(waitlistId));
    if (!item) return;
    const clicked = clean(clickedDate);
    const desired = clean(item.desired_effective_date);
    const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(clicked)
      ? clicked
      : (/^\d{4}-\d{2}-\d{2}$/.test(desired) ? desired : todayKey());
    const targetDate = selectedDate >= todayKey() ? selectedDate : todayKey();
    state.dialog = {
      kind: 'wait',
      waitlistId: clean(waitlistId),
      effectiveDate: todayKey(),
      cancelDate: selectedDate,
      cancelNote: '',
      targetDate,
      targetWeekday: Number(item.target_weekday),
      targetTime: Number(item.target_time_slot),
      targetClassGroup: classGroupOf(item, 'target_class_group')
    };
    openOverlay();
  }

  function openMakeup(makeupId) {
    const item = oneTimeSessions().find((row) => clean(row.id) === clean(makeupId));
    if (!item) return;
    const makeupDate = clean(item.session_date);
    const parsedDate = parseDate(makeupDate);
    state.dialog = {
      kind: 'makeup',
      makeupId: clean(makeupId),
      makeupDate,
      targetWeekday: parsedDate.getDay(),
      targetTime: Number(item.time_slot),
      targetClassGroup: classGroupOf(item),
      cancelNote: ''
    };
    openOverlay();
  }

  function openTrialRegularRegistration() {
    const current = state.dialog;
    if (!current || current.kind !== 'makeup') return;
    const item = oneTimeSessions().find(row => clean(row.id) === clean(current.makeupId));
    if (!item || clean(item.session_type) !== 'trial' || clean(item.student_id)) return;
    const division = clean(item.division || item.guest_division);
    const name = clean(item.guest_name || item.student_name);
    if (!name || !['kinder','elementary'].includes(division)) {
      alert('체험 학생 이름과 학부를 확인해 주세요.'); return;
    }
    if (typeof window.openStudentModal !== 'function') {
      alert('학생추가 화면을 열 수 없습니다.'); return;
    }
    closeDialog();
    currentRecordView = division;
    currentObservationView = division;
    window.openStudentModal();
    const input = document.getElementById('studentNameInput');
    if (input) input.value = name;
    if (typeof window.olliBeginTrialRegistration !== 'function'
        || !window.olliBeginTrialRegistration({trialSessionId:clean(item.id),name,division})) {
      alert('체험 피드백 조회 화면을 열지 못했습니다. 학생추가 팝업을 다시 열어 주세요.');
      window.closeStudentModal();
    }
  }

  function openPickupAdd(dataset) {
    const date = clean(dataset.date);
    state.dialog = {
      kind: 'pickupAdd', date, weekday: Number(dataset.weekday), classTime: Number(dataset.classTime),
      studentId: '', query: '', pickupLabel: '', pickupTime: '', dropoffLabel: '', dropoffTime: '',
      loadedPickupTemplateId: ''
    };
    openOverlay();
  }

  function openPickupManage(pickupId, clickedDate) {
    const item = pickups().find((row) => clean(row.id) === clean(pickupId));
    if (!item) return;
    const currentDayKey = todayKey();
    const requestedDate = clean(clickedDate);
    const start = clean(item.effective_from);
    // A future-start card defaults to its actual first pickup, even when
    // opened from a later week. An active card defaults to its own weekday.
    const dateBase = start > currentDayKey ? start
      : (/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && requestedDate >= currentDayKey ? requestedDate : currentDayKey);
    const baseDate = parseDate(dateBase);
    const initialEffectiveDate = dateKey(addDays(baseDate, (Number(item.weekday) - baseDate.getDay() + 7) % 7));
    const initialPickupLabel = item.is_dropoff === true ? '' : clean(item.pickup_label);
    const initialPickupTime = item.is_dropoff === true ? '' : pickupTimeInputValue(item.pickup_time);
    const initialDropoffLabel = clean(item.dropoff_label) || (item.is_dropoff === true ? clean(item.pickup_label) : '');
    const initialDropoffTime = pickupTimeInputValue(item.dropoff_time);
    state.dialog = {
      kind: 'pickupManage',
      pickupId: clean(pickupId),
      pickupDate: requestedDate,
      pickupLabel: initialPickupLabel,
      pickupTime: initialPickupTime,
      dropoffLabel: initialDropoffLabel,
      dropoffTime: initialDropoffTime,
      originalDropoffTime: initialDropoffTime,
      originalPickupLabel: initialPickupLabel,
      originalPickupTime: initialPickupTime,
      originalDropoffLabel: initialDropoffLabel,
      originalEffectiveFrom: start,
      originalEffectiveTo: clean(item.effective_to),
      effectiveDate: initialEffectiveDate
    };
    openOverlay();
  }

  function dialogHead(icon, title, sub) {
    const subHtml = clean(sub) ? `<div class="olliTtDialogSub">${esc(sub)}</div>` : '';
    return `<div class="olliTtDialogHead"><div class="olliTtDialogIcon" aria-hidden="true">${icon}</div><div><div class="olliTtDialogTitle" id="olliTtDialogTitle">${esc(title)}</div>${subHtml}</div><button type="button" class="olliTtDialogClose" data-tt-dialog-close aria-label="닫기">×</button></div>`;
  }

  function classGroupChoiceHtml(division, selectedGroup, weekday, time, targetDate, hideGuide, includeKinderLayoutControl) {
    if (isHalfHourMode()) return '';
    const split = isClassSplit(division, weekday, time, targetDate);
    const selected = classGroupOf({ class_group: selectedGroup });
    const pendingKinderMerge = Boolean(state.dialog && state.dialog.kind === 'add' && state.dialog.division === 'kinder' && state.dialog.pendingKinderMerge);
    const pendingKinderSplit = Boolean(state.dialog && state.dialog.kind === 'add' && state.dialog.division === 'kinder' && state.dialog.pendingKinderSplit);

    if (division === 'kinder' && includeKinderLayoutControl) {
      if (!split) {
        return '<div class="olliTtField"><div class="olliTtFieldHead"><span>수업 반</span><small>현재 A반·B반을 합반으로 운영하고 있습니다.</small></div>'
          + `<button type="button" class="olliTtSplitClassBtn ${pendingKinderSplit ? 'active' : ''}" data-tt-split-kinder-class>${pendingKinderSplit ? '클래스 분반 선택됨' : '클래스 분반'}</button></div>`;
      }
      return '<div class="olliTtField"><div class="olliTtFieldHead"><span>수업 반</span><small>반을 선택하거나 두 반을 합반할 수 있습니다.</small></div>'
        + '<div class="olliTtClassChoiceGrid kinderLayout">'
        + ['A', 'B'].map((group) => `<button type="button" class="olliTtChoice ${!pendingKinderMerge && selected === group ? 'active' : ''}" data-tt-target-class="${group}">${group}반</button>`).join('')
        + `<button type="button" class="olliTtChoice olliTtKinderMergeChoice ${pendingKinderMerge ? 'active' : ''}" data-tt-merge-kinder-class>클래스 합반</button>`
        + '</div></div>';
    }

    if (!split) return '';
    const guide = division === 'kinder' ? '유치부는 시간별로 A반·B반을 운영합니다.' : '분리된 수업의 반을 선택합니다.';
    return `<div class="olliTtField"><div class="olliTtFieldHead"><span>수업 반</span>${hideGuide ? '' : `<small>${guide}</small>`}</div><div class="olliTtClassChoiceGrid">`
      + ['A', 'B'].map((group) => `<button type="button" class="olliTtChoice ${selected === group ? 'active' : ''}" data-tt-target-class="${group}">${group}반</button>`).join('')
      + '</div></div>';
  }

  function teacherToggleHtml(options) {
    const label = clean(options && options.label);
    const sub = clean(options && options.sub);
    const selectedLabel = clean(options && options.selectedLabel) || '선택';
    const menuClass = clean(options && options.menuClass);
    const items = Array.isArray(options && options.items) ? options.items : [];
    const compactLabel = sub ? `${label} · ${sub}` : label;
    return `<details class="olliTtTeacherToggle ${esc(menuClass)}"><summary><span><small>${esc(compactLabel)}</small><strong>${esc(selectedLabel)}</strong></span><i aria-hidden="true">⌃</i></summary><div class="olliTtTeacherToggleMenu">`
      + items.join('')
      + '</div></details>';
  }

  function teacherChoiceHtml(dialog) {
    const selected = clean(dialog.teacherMemberId);
    const teachers = teacherMembers();
    const group = classGroupOf({ class_group: dialog.targetClassGroup });
    const groupLabel = isClassSplit(dialog.division, dialog.weekday, dialog.time, dialog.date) || dialog.division === 'kinder' ? `${group}반` : '이 수업';
    if (!teachers.length) {
      return '<div class="olliTtTeacherToggleEmpty"><span>클래스 담임</span><small>설정에 등록된 선생님이 없습니다.</small></div>';
    }
    const selectedTeacher = teacherMemberById(selected);
    const selectedLabel = selectedTeacher ? teacherDisplayName(selectedTeacher.display_name) : '미지정';
    const items = [
      `<button type="button" class="olliTtChoice ${selected ? '' : 'active'}" data-tt-class-teacher="">미지정</button>`,
      ...teachers.map((teacher) => `<button type="button" class="olliTtChoice ${selected === clean(teacher.id) ? 'active' : ''}" data-tt-class-teacher="${esc(teacher.id)}">${esc(teacherDisplayName(teacher.display_name))}</button>`)
    ];
    return teacherToggleHtml({
      label: '클래스 담임',
      sub: `${groupLabel} 담당`,
      selectedLabel,
      menuClass: 'regular',
      items
    });
  }

  function dailyTeacherChoiceHtml(dialog) {
    const selected = clean(dialog.overrideTeacherMemberId);
    const regularId = clean(dialog.teacherMemberId);
    const teachers = teacherMembers().filter((teacher) => clean(teacher && teacher.id) !== regularId);
    const dateLabel = koreanDate(parseDate(dialog.date), true);
    const selectedTeacher = teacherMemberById(selected);
    const selectedLabel = selectedTeacher ? teacherDisplayName(selectedTeacher.display_name) : '정규 담임';
    const items = [
      `<button type="button" class="olliTtChoice ${selected ? '' : 'active'}" data-tt-daily-teacher="">정규 담임</button>`,
      ...teachers.map((teacher) => `<button type="button" class="olliTtChoice ${selected === clean(teacher.id) ? 'active' : ''}" data-tt-daily-teacher="${esc(teacher.id)}">${esc(teacherDisplayName(teacher.display_name))}</button>`)
    ];
    return teacherToggleHtml({
      label: '당일 담당',
      sub: `${dateLabel} 하루만`,
      selectedLabel,
      menuClass: 'daily',
      items
    });
  }

  function teacherControlsHtml(dialog) {
    return `<div class="olliTtTeacherToggleRow">${teacherChoiceHtml(dialog)}${dailyTeacherChoiceHtml(dialog)}</div>`;
  }

  function regularCardSettingsHtml(dialog) {
    const student = studentByAnyId(dialog.studentId) || studentById(dialog.studentId);
    if (dialog.loadingStudent || !student) {
      const title = dialog.loadingStudent ? '학생 정보를 불러오는 중입니다.' : '학생 정보를 불러오지 못했습니다.';
      return dialogHead(dialog.loadingStudent ? '…' : '!', title, '')
        + '<div class="olliTtDialogActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>닫기</button></div>';
    }
    const division = divisionOf(student);
    const status = studentStatus(student);
    const weekReferenceDate = sessionOrderReferenceDate(dialog);
    const currentRows = activeWeeklySessions(dialog.studentId, weekReferenceDate);
    const currentIds = new Set(currentRows.map(item => item.id));
    const editableRows = currentStudentEnrollments(dialog.studentId);
    const editableIds = new Set(editableRows.map(item => item.id));
    const rows = [...editableRows, ...currentRows.filter(item => !editableIds.has(item.id))]
      .sort((a,b) => Number(a.weekday)-Number(b.weekday) || Number(a.time_slot)-Number(b.time_slot));
    const orderStartLabel = currentRows.length === 2
      ? `<small>회차 변경은 ${koreanDate(mondayOf(weekReferenceDate),true)} 주부터 적용됩니다.</small>` : '';
    const source = regularCardEnrollment(dialog);
    const statusChoices = [['paused','휴원'], ['withdrawn','퇴원'], ['active','재등록']];
    if(status==='paused')statusChoices.push(['undo_pause','휴원 취소']);
    const currentStatusButtons = statusChoices.map(([target,label]) => `<button type="button" class="olliTtChoice olliTtLifecycleChoice" data-tt-lifecycle-action="${target}"${status === target || (status === 'withdrawn' && target === 'paused') ? ' disabled' : ''}>${label}</button>`).join('');
    const sourceHtml = rows.length ? rows.map(item => {
      const current = currentIds.has(item.id);
      const selected = clean(item.id) === clean(dialog.sourceEnrollmentId);
      const schedule = `${weekdayLabel(item.weekday)}요일 · ${scheduleSlotLabel(division,item.time_slot,item.class_group,item.weekday)}${classGroupLabel(division,item.class_group) ? ' · '+classGroupLabel(division,item.class_group) : ''}`;
      const order = currentRows.length === 2 && current ? (isSecondWeeklySession(item,weekReferenceDate) ? 2 : 1) : 0;
      const orderHtml = order ? `<div class="olliTtSessionOrder" role="group" aria-label="${esc(schedule)} 회차 설정"><button type="button" class="${order===1?'active':''}" data-tt-session-order="1" data-enrollment-id="${esc(item.id)}">1회차</button><button type="button" class="${order===2?'active':''}" data-tt-session-order="2" data-enrollment-id="${esc(item.id)}">2회차</button></div>` : '';
      const deleteHtml = editableIds.has(item.id) ? `<button type="button" class="olliTtEnrollmentDelete" data-tt-remove-enrollment="${esc(item.id)}" aria-label="${esc(schedule)} 삭제">삭제</button>` : '';
      return `<div class="olliTtEnrollmentRow${order?' hasSessionOrder':''}"><div class="olliTtEnrollmentChoice${selected?' active':''}"><strong>${esc(schedule)}</strong></div>${orderHtml}${deleteHtml}</div>`;
    }).join('') : '<div class="olliTtStatusNotice">현재 등록된 정규 수업이 없습니다.</div>';
    const moveRows = scheduledMoveRows(dialog.studentId);
    const moveStatusHtml = moveRows.length ? `<div class="olliTtField"><div class="olliTtFieldHead"><span>수업 이동 예약</span></div><div class="olliTtEnrollmentList">${moveRows.map(item => {
      const sourceText = moveReservationSlotText(item, moveReservationEnrollment(item,'source'), division);
      const targetText = moveReservationSlotText(item, moveReservationEnrollment(item,'target'), division);
      return `<div class="olliTtMoveReservationRow"><span class="olliTtMoveReservationSlot"><small>이동 전</small><strong>${esc(sourceText)}</strong></span><span aria-hidden="true">→</span><span class="olliTtMoveReservationSlot"><small>이동 후</small><strong>${esc(targetText)}</strong></span><button type="button" class="olliTtEnrollmentDelete" data-tt-cancel-change="${esc(item.id)}">이동 예약 취소</button></div>`;
    }).join('')}</div></div>` : '';
    const legacyDeleteRows = changes().filter(item => clean(item.student_id) === clean(dialog.studentId) && item.status === 'scheduled' && clean(item.change_type) === 'remove' && rows.some(row => clean(row.id) === clean(item.source_enrollment_id)));
    const legacyDeleteHtml = legacyDeleteRows.length ? `<div class="olliTtField"><div class="olliTtFieldHead"><span>삭제 예약</span></div><div class="olliTtEnrollmentList">${legacyDeleteRows.map(item=>`<button type="button" class="olliTtEnrollmentChoice" data-tt-cancel-change="${esc(item.id)}"><strong>${shortDate(item.effective_date)} · 삭제 예약</strong><span>예약 취소</span></button>`).join('')}</div></div>` : '';
    const showMemo = status === 'active' && source && validLifecycleDate(dialog.effectiveDate) && enrollmentActiveOn(source,parseDate(dialog.effectiveDate)) && !regularMoveInWeek(source.id,parseDate(dialog.effectiveDate),'source') && !temporaryMoveSource(source,parseDate(dialog.effectiveDate),oneTimeSessions());
    const changed = Boolean(dialog.absenceSelected) !== Boolean(dialog.originalAbsenceSelected);
    const saveLabel = changed ? (dialog.absenceSelected?'결석 저장':'결석 취소') : '메모 저장';
    const memoHtml = showMemo ? `<div class="olliTtAbsenceRow"><label class="olliTtAddMemo olliTtMoveMemo"><span>${esc(koreanDate(dialog.effectiveDate,true))} 메모</span><textarea data-tt-move-note maxlength="500" placeholder="메모를 입력하세요">${esc(dialog.note||'')}</textarea></label><button type="button" class="olliTtAbsenceBtn${dialog.absenceSelected?' active':''}" data-tt-absence-toggle aria-pressed="${dialog.absenceSelected?'true':'false'}">결석</button></div>` : '';
    return dialogHead('☰', `${student.name} 학생 관리`, `${divisionLabel(division)} · ${koreanDate(dialog.effectiveDate,true)}`)
      + '<div class="olliTtDialogBody"><div class="olliTtField"><div class="olliTtFieldHead"><span>학생 상태</span><small>선택한 수업 날짜가 기본 적용일입니다.</small></div><div class="olliTtLifecycleButtons">'+currentStatusButtons+'</div></div>'
      + '<div class="olliTtCurrentLessons"><div class="olliTtCurrentLessonsHead"><span>정규수업</span>'+orderStartLabel+'</div><div class="olliTtEnrollmentList">'+sourceHtml+'</div></div>'
      + moveStatusHtml + legacyDeleteHtml + memoHtml
      + '<div class="olliTtDialogActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>닫기</button>'
      + (showMemo ? `<button type="button" class="olliTtDialogPrimary" data-tt-save-regular-memo${changed||clean(dialog.note)?'':' disabled'}>${saveLabel}</button>` : '') + '</div></div>';
  }

  function isGuestAddType(addType) {
    return addType === 'guest_wait' || addType === 'trial';
  }

  function hasAddRegistrationTarget(dialog) {
    if (!dialog) return false;
    return isGuestAddType(dialog.addType) ? Boolean(clean(dialog.guestName)) : Boolean(dialog.studentId);
  }
  // Registering a different A/B group for an existing makeup is a MOVE, not a
  // second makeup. Only an explicitly selected student and one unique source
  // session may be updated; never infer a student's identity from a class slot.
  function existingMakeupForGroupChange(dialog) {
    if (!dialog || dialog.kind !== 'add' || dialog.addType !== 'makeup' || !clean(dialog.studentId)) return null;
    const sessions = oneTimeSessions().filter(item =>
      clean(item.student_id) === clean(dialog.studentId)
      && clean(item.division) === clean(dialog.division)
      && clean(item.session_date) === clean(dialog.date)
      && Number(item.time_slot) === Number(dialog.time)
      && clean(item.session_type) !== 'trial');
    if (sessions.length !== 1) return null;
    const source = sessions[0];
    return classGroupOf(source) !== classGroupOf({class_group:dialog.targetClassGroup}) ? source : null;
  }

  function addPickerHtml(dialog) {
    const students = service.activeStudents().filter((student) => divisionOf(student) === dialog.division && (!dialog.query || clean(student.name).includes(dialog.query)));
    const soleCandidate = Boolean(clean(dialog.query) && students.length === 1 && !dialog.studentId);
    return students.length ? students.map((student) => `<button type="button" class="olliTtPickerStudent ${clean(student.id) === dialog.studentId ? 'active' : (soleCandidate ? 'keyboardActive' : '')}" data-tt-add-student="${esc(student.id)}"><strong>${esc(student.name)}</strong><span>${esc(studentScheduleText(student.id)) || '수업 없음'}</span></button>`).join('') : '<div class="olliTtQuickEmpty">학생을 찾지 못했습니다.</div>';
  }

  function addStudentFieldHtml(dialog) {
    if (isGuestAddType(dialog.addType)) {
      return '<div class="olliTtField"><div class="olliTtFieldHead"><span>학생 이름</span><small>학생명단에 등록되지 않은 학생 이름을 직접 입력하세요.</small></div>'
        + `<input type="text" class="olliTtStudentSearch" data-tt-add-guest-name maxlength="60" value="${esc(dialog.guestName)}" placeholder="학생 이름 입력"></div>`;
    }
    return '<div class="olliTtField"><div class="olliTtFieldHead"><span>학생 선택</span></div>'
      + `<input type="search" class="olliTtStudentSearch" data-tt-add-search value="${esc(dialog.query)}" placeholder="학생 검색"><div class="olliTtPickerList" data-tt-add-picker>`
      + addPickerHtml(dialog)
      + '</div></div>';
  }

  function syncAddSaveButton(dialogElement) {
    const saveButton = dialogElement && dialogElement.querySelector('[data-tt-save-add]');
    if (!saveButton || !state.dialog || state.dialog.kind !== 'add') return;
    const hasSelectedStudent = hasAddRegistrationTarget(state.dialog);
    const hasNote = Boolean(clean(state.dialog.note));
    const hadMemo = Boolean(clean(state.dialog.originalNote));
    const pendingKinderMerge = Boolean(state.dialog.pendingKinderMerge);
    const pendingKinderSplit = Boolean(state.dialog.pendingKinderSplit);
    const teacherChanged = clean(state.dialog.teacherMemberId) !== clean(state.dialog.originalTeacherMemberId);
    const overrideChanged = clean(state.dialog.overrideTeacherMemberId) !== clean(state.dialog.originalOverrideTeacherMemberId);
    saveButton.disabled = !(hasSelectedStudent || hasNote || hadMemo || pendingKinderMerge || pendingKinderSplit || teacherChanged || overrideChanged);
    saveButton.textContent = (pendingKinderMerge || pendingKinderSplit)
      ? '등록'
      : (hasSelectedStudent ? (existingMakeupForGroupChange(state.dialog) ? '반 변경' : '등록') : (hasNote ? '메모 저장' : (hadMemo ? '메모 삭제' : (teacherChanged ? '담임 저장' : (overrideChanged ? '당일 담당 저장' : '등록')))));
  }

  function renderAddPickerResults(dialogElement) {
    const picker = dialogElement && dialogElement.querySelector('[data-tt-add-picker]');
    if (!picker || !state.dialog || state.dialog.kind !== 'add') return;
    picker.innerHTML = addPickerHtml(state.dialog);
    picker.querySelectorAll('[data-tt-add-student]').forEach((button) => button.addEventListener('click', () => {
      commitDialogStudentSelection(button);
    }));
  }

  function bindAddStudentField(dialogElement) {
    if (!dialogElement || !state.dialog || state.dialog.kind !== 'add') return;
    const input = dialogElement.querySelector('[data-tt-add-search]');
    const draft = state.dialog;
    const isCurrentInput = () => state.dialog === draft && dialogElement.querySelector('[data-tt-add-search]') === input && !retiredStudentSearchInputs.has(input);
    const clearEditedSelection = (value) => {
      if (!draft.studentId) return false;
      const selected = studentById(draft.studentId);
      if (selected && clean(selected.name) === value) return false;
      draft.studentId = '';
      syncAddSaveButton(dialogElement);
      return true;
    };
    if (input) {
      // Invalidate stale IDs immediately, including during Korean composition.
      input.addEventListener('input', () => {
        if (isCurrentInput()) clearEditedSelection(clean(input.value));
      });
      bindImeSafeSearch(input, (value) => {
        if (!isCurrentInput()) return false;
        const cleared = clearEditedSelection(value);
        if (!cleared && draft.query === value) return false;
        draft.query = value;
        return true;
      }, () => renderAddPickerResults(dialogElement), null);
    }
    dialogElement.querySelectorAll('[data-tt-add-student]').forEach((button) => button.addEventListener('click', () => {
      commitDialogStudentSelection(button);
    }));
    const guestNameInput = dialogElement.querySelector('[data-tt-add-guest-name]');
    if (guestNameInput) guestNameInput.addEventListener('input', () => {
      if (!state.dialog || state.dialog.kind !== 'add') return;
      state.dialog.guestName = guestNameInput.value;
      syncAddSaveButton(dialogElement);
    });
  }

  function addDialogHtml(dialog) {
    const division = dialog.division;
    const selected = studentById(dialog.studentId);
    const guestMode = isGuestAddType(dialog.addType);
    const guestName = clean(dialog.guestName);
    const hasRegistrationTarget = guestMode ? Boolean(guestName) : Boolean(selected);
    const note = clean(dialog.note);
    const hadMemo = Boolean(clean(dialog.originalNote));
    const teacherChanged = clean(dialog.teacherMemberId) !== clean(dialog.originalTeacherMemberId);
    const overrideChanged = clean(dialog.overrideTeacherMemberId) !== clean(dialog.originalOverrideTeacherMemberId);
    const canRegister = Boolean(hasRegistrationTarget || note || hadMemo || dialog.pendingKinderMerge || dialog.pendingKinderSplit || teacherChanged || overrideChanged);
    const primaryLabel = (dialog.pendingKinderMerge || dialog.pendingKinderSplit)
      ? '등록'
      : (hasRegistrationTarget ? (existingMakeupForGroupChange(dialog) ? '반 변경' : '등록') : (note ? '메모 저장' : (hadMemo ? '메모 삭제' : (teacherChanged ? '담임 저장' : (overrideChanged ? '당일 담당 저장' : '등록')))));
    const studentField = addStudentFieldHtml(dialog);
    return dialogHead('+', '이 시간에 학생 추가', `${koreanDate(parseDate(dialog.date), true)} ${weekdayLabel(dialog.weekday)}요일 · ${scheduleSlotLabel(dialog.division, dialog.time, dialog.targetClassGroup, dialog.weekday)}`)
      + '<div class="olliTtDialogBody">'
      + '<div class="olliTtField"><div class="olliTtFieldHead"><span>추가 유형</span></div><div class="olliTtTypeGrid">'
      + `<button type="button" class="olliTtTypeBtn ${dialog.addType === 'regular' ? 'active' : ''}" data-tt-add-type="regular">시간표 등록</button>`
      + `<button type="button" class="olliTtTypeBtn ${dialog.addType === 'wait' ? 'active' : ''}" data-tt-add-type="wait">대기 등록</button>`
      + `<button type="button" class="olliTtTypeBtn ${dialog.addType === 'makeup' ? 'active' : ''}" data-tt-add-type="makeup">보강 등록</button>`
      + `<button type="button" class="olliTtTypeBtn ${dialog.addType === 'guest_wait' ? 'active' : ''}" data-tt-add-type="guest_wait">대기등록(비재원)</button>`
      + `<button type="button" class="olliTtTypeBtn ${dialog.addType === 'trial' ? 'active' : ''}" data-tt-add-type="trial">체험수업</button></div></div>`
      + `<div data-tt-add-student-field>${studentField}</div>`
      + (division === 'elementary' && !isHalfHourMode() ? `<div class="olliTtField olliTtSplitClassField"><div class="olliTtFieldHead"><span>클래스 운영</span><small>${isClassSplit(division, dialog.weekday, dialog.time, dialog.date) ? '분리된 A반·B반을 하나의 칸으로 통합합니다.' : '현재 칸을 위·아래 A반·B반으로 나눕니다.'}</small></div><button type="button" class="olliTtSplitClassBtn" ${isClassSplit(division, dialog.weekday, dialog.time, dialog.date) ? 'data-tt-merge-class' : 'data-tt-split-class'}>${isClassSplit(division, dialog.weekday, dialog.time, dialog.date) ? '클래스 통합' : '클래스 분리'}</button></div>` : '')
      + classGroupChoiceHtml(division, dialog.targetClassGroup, dialog.weekday, dialog.time, dialog.date, false, true)
      + (dialog.addType === 'makeup' && !hasRegistrationTarget
        ? '<div class="olliTtStatusNotice">A반·B반 변경은 먼저 위에서 해당 학생을 선택해 주세요. 기존 보강이 있으면 중복 등록하지 않고 반을 변경합니다.</div>' : '')
      + teacherControlsHtml(dialog)
      + `<label class="olliTtAddMemo"><span>메모</span><textarea data-tt-add-note maxlength="500" placeholder="메모를 입력하세요">${esc(dialog.note)}</textarea></label>`
      + `<div class="olliTtDialogActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>취소</button><button type="button" class="olliTtDialogPrimary" data-tt-save-add ${canRegister ? '' : 'disabled'}>${primaryLabel}</button></div></div>`;
  }

  function memoManageDialogHtml(dialog) {
    const date = parseDate(dialog.date);
    const day = weekdayLabel(date.getDay());
    return dialogHead('📝', '메모 관리', `${koreanDate(date, true)} ${day}요일 · ${scheduleSlotLabel(dialog.division, dialog.time, dialog.classGroup, date.getDay())}`)
      + '<div class="olliTtDialogBody">'
      + `<label class="olliTtAddMemo"><span>메모</span><textarea data-tt-memo-edit maxlength="500" placeholder="메모를 입력하세요">${esc(dialog.memo)}</textarea></label>`
      + '<div class="olliTtStatusNotice">메모 내용을 수정한 뒤 저장하거나, 더 이상 필요하지 않으면 삭제할 수 있습니다.</div>'
      + '<div class="olliTtDialogActions"><button type="button" class="olliTtDialogPrimary" data-tt-save-memo>저장</button><button type="button" class="olliTtDialogPrimary danger" data-tt-delete-memo>메모 삭제</button></div></div>';
  }

  function managedScheduleTimeChoicesHtml(division, targetDate, targetWeekday, selectedTime) {
    const weekday = Number(targetWeekday);
    if (weekday < 1 || weekday > 6) {
      return '<div class="olliTtStatusNotice">월요일부터 토요일 사이의 날짜를 선택해 주세요.</div>';
    }
    const options = timeOptionsFor(division, weekday);
    if (!options.length) return '<div class="olliTtStatusNotice">선택한 날짜에 사용할 수 있는 수업 시간이 없습니다.</div>';
    return options.map((time) => {
      const active = Number(selectedTime) === Number(time);
      return `<button type="button" class="olliTtChoice ${active ? 'active' : ''}" data-tt-managed-time="${Number(time)}">${esc(scheduleSlotLabel(division, time, '', weekday))}</button>`;
    }).join('');
  }

  function managedScheduleGroupHtml(division, targetDate, targetWeekday, targetTime, targetClassGroup) {
    if (!targetDate || Number(targetWeekday) < 1 || Number(targetWeekday) > 6 || !Number(targetTime)) return '';
    return classGroupChoiceHtml(
      division,
      targetClassGroup,
      Number(targetWeekday),
      Number(targetTime),
      targetDate,
      true,
      false
    );
  }

  function managedDialogScheduleItem(dialog) {
    if (!dialog) return null;
    if (dialog.kind === 'makeup') {
      return oneTimeSessions().find((row) => clean(row.id) === clean(dialog.makeupId)) || null;
    }
    if (dialog.kind === 'wait') {
      return waitlist().find((row) => clean(row.id) === clean(dialog.waitlistId)) || null;
    }
    return null;
  }

  function waitDialogHtml(dialog) {
    const item = waitlist().find((row) => clean(row.id) === clean(dialog.waitlistId));
    if (!item) return '';
    const guest = item.is_guest === true;
    const displayName = `${item.student_name}${guest ? ' (비)' : ''}`;
    const division = clean(item.division);
    const targetDate = clean(dialog.targetDate) || todayKey();
    const targetWeekday = Number(dialog.targetWeekday);
    const targetTime = Number(dialog.targetTime);
    const targetGroup = classGroupOf({ class_group: dialog.targetClassGroup });
    const timeHtml = managedScheduleTimeChoicesHtml(division, targetDate, targetWeekday, targetTime);
    const groupHtml = managedScheduleGroupHtml(division, targetDate, targetWeekday, targetTime, targetGroup);
    const scheduleChangeHtml = '<div class="olliTtField"><div class="olliTtFieldHead"><span>대기 일정 변경</span><small>날짜를 바꾸면 해당 날짜의 요일로 대기 요일도 함께 변경됩니다.</small></div>'
      + `<input type="date" class="olliTtDateInput" data-tt-managed-date min="${todayKey()}" value="${esc(targetDate)}"></div>`
      + '<div class="olliTtField"><div class="olliTtFieldHead"><span>대기 시간</span></div><div class="olliTtChoiceGrid times">'
      + timeHtml + '</div></div>' + groupHtml;
    const capacity = capacityFor(division);
    const occupied = countAt(division, item.target_weekday, item.target_time_slot, dialog.effectiveDate, item.target_class_group);
    const canEnter = !guest && (!capacity || occupied < capacity);
    const currentSub = `${weekdayLabel(item.target_weekday)}요일 · ${scheduleSlotLabel(division, item.target_time_slot, item.target_class_group, item.target_weekday)}${classGroupLabel(division, item.target_class_group) ? ` · ${classGroupLabel(division, item.target_class_group)}` : ''}`;
    if (guest) {
      return dialogHead('⌛', `${displayName} 대기 관리`, currentSub)
        + '<div class="olliTtDialogBody">'
        + scheduleChangeHtml
        + '<div class="olliTtCurrentBox"><strong>비재원 학생 대기입니다.</strong>현재 학생명단에는 등록하지 않고 대기 이름만 시간표에 보관합니다.</div>'
        + `<label class="olliTtAddMemo olliTtCancelMemo"><span>취소 사유</span><textarea data-tt-cancel-note maxlength="500" placeholder="취소 사유를 입력하세요">${esc(dialog.cancelNote || '')}</textarea></label>`
        + '<div class="olliTtDialogActions olliTtMakeupManageActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>닫기</button><button type="button" class="olliTtDialogPrimary secondary" data-tt-change-wait-schedule>일정 변경</button><button type="button" class="olliTtDialogPrimary danger" data-tt-cancel-wait>대기 취소</button></div></div>';
    }
    return dialogHead('⌛', `${item.student_name} 대기 관리`, currentSub)
      + '<div class="olliTtDialogBody">'
      + scheduleChangeHtml
      + `<div class="olliTtField"><div class="olliTtFieldHead"><span>입장 적용 날짜</span><small>자리가 있는 날짜를 선택하세요</small></div><input type="date" class="olliTtDateInput" data-tt-wait-date min="${todayKey()}" value="${esc(dialog.effectiveDate)}"></div>`
      + `<label class="olliTtAddMemo olliTtCancelMemo"><span>취소 사유</span><textarea data-tt-cancel-note maxlength="500" placeholder="취소 사유를 입력하세요">${esc(dialog.cancelNote || '')}</textarea></label>`
      + '<div class="olliTtStatusNotice">입장시키기 직전에 정원을 다시 확인합니다. 대기를 취소해도 기존 수업은 그대로 유지됩니다.</div>'
      + `<div class="olliTtDialogActions olliTtMakeupManageActions"><button type="button" class="olliTtDialogPrimary secondary" data-tt-change-wait-schedule>일정 변경</button><button type="button" class="olliTtDialogCancel" data-tt-cancel-wait>대기 취소</button><button type="button" class="olliTtDialogPrimary" data-tt-accept-wait ${canEnter ? '' : 'disabled'}>입장시키기</button></div></div>`;
  }

  function makeupDialogHtml(dialog) {
    const item = oneTimeSessions().find((row) => clean(row.id) === clean(dialog.makeupId));
    if (!item) return '';
    const date = parseDate(item.session_date);
    const trial = clean(item.session_type) === 'trial';
    const displayName = `${item.student_name}${item.is_guest === true ? ' (비)' : ''}`;
    const typeLabel = trial ? '체험' : (isTemporaryMoveSession(item) ? '일시변경' : '보강');
    const division = clean(item.division);
    const targetDate = clean(dialog.makeupDate) || clean(item.session_date);
    const targetWeekday = Number(dialog.targetWeekday) || parseDate(targetDate).getDay();
    const targetTime = Number(dialog.targetTime) || Number(item.time_slot);
    const targetGroup = classGroupOf({ class_group: dialog.targetClassGroup || item.class_group });
    const timeHtml = managedScheduleTimeChoicesHtml(division, targetDate, targetWeekday, targetTime);
    const groupHtml = managedScheduleGroupHtml(division, targetDate, targetWeekday, targetTime, targetGroup);
    const scheduleChangeHtml = `<div class="olliTtField"><div class="olliTtFieldHead"><span>${typeLabel} 날짜</span><small>날짜·시간·반을 각각 또는 함께 변경할 수 있습니다.</small></div><input type="date" class="olliTtDateInput" data-tt-managed-date min="${todayKey()}" value="${esc(targetDate)}"></div>`
      + `<div class="olliTtField"><div class="olliTtFieldHead"><span>${typeLabel} 시간</span></div><div class="olliTtChoiceGrid times">${timeHtml}</div></div>`
      + groupHtml;
    const actionsHtml = `<div class="olliTtDialogActions olliTtMakeupManageActions${trial ? ' is-trial' : ''}"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>닫기</button>${trial && !item.student_id ? '<button type="button" class="olliTtDialogPrimary" data-tt-register-trial>정규등록</button>' : ''}<button type="button" class="olliTtDialogPrimary secondary" data-tt-change-makeup-schedule>일정 변경</button><button type="button" class="olliTtDialogPrimary danger" data-tt-cancel-makeup>${typeLabel} 취소</button></div>`;
    return dialogHead(trial ? '★' : '✓', `${displayName} ${typeLabel}`, `${koreanDate(date)} ${DAYS[date.getDay() - 1]}요일 · ${scheduleSlotLabel(division, item.time_slot, item.class_group, date.getDay())}`)
      + '<div class="olliTtDialogBody">'
      + scheduleChangeHtml
      + `<label class="olliTtAddMemo olliTtCancelMemo"><span>취소 사유</span><textarea data-tt-cancel-note maxlength="500" placeholder="취소 사유를 입력하세요">${esc(dialog.cancelNote || '')}</textarea></label>`
      + actionsHtml + '</div>';
  }

  function pickupPickerHtml(dialog) {
    const query = clean(dialog.query);
    const students = service.activeStudents().filter((student) => divisionOf(student) === 'kinder' && (!query || clean(student.name).includes(query)));
    if (!clean(dialog.studentId) && query) {
      const exactMatches = students.filter((student) => clean(student.name) === query);
      if (exactMatches.length === 1) dialog.studentId = clean(exactMatches[0].id);
    }
    return students.length ? students.map((student) => `<button type="button" class="olliTtPickerStudent ${clean(student.id) === clean(dialog.studentId) ? 'active' : ''}" data-tt-pickup-student="${esc(student.id)}"><strong>${esc(student.name)}</strong><span>${esc(studentScheduleText(student.id)) || '수업 없음'}</span></button>`).join('') : '<div class="olliTtQuickEmpty">학생을 찾지 못했습니다.</div>';
  }

  function renderPickupPickerResults(dialogElement) {
    const picker = dialogElement && dialogElement.querySelector('[data-tt-pickup-picker]');
    if (!picker || !state.dialog || state.dialog.kind !== 'pickupAdd') return;
    picker.innerHTML = pickupPickerHtml(state.dialog);
    picker.querySelectorAll('[data-tt-pickup-student]').forEach((button) => button.addEventListener('click', () => {
      commitDialogStudentSelection(button);
    }));
  }

  function pickupAddDialogHtml(dialog) {
    const selected = studentById(dialog.studentId);
    const classTimeLabel = scheduleSlotLabel('kinder', dialog.classTime, '', dialog.weekday);
    return '<div class="olliTtPickupManageHead"><div><div class="olliTtDialogTitle" id="olliTtDialogTitle">픽업 학생 추가</div>'
      + `<div class="olliTtDialogSub">${koreanDate(dialog.date)} ${weekdayLabel(dialog.weekday)}요일 · ${classTimeLabel} 수업</div></div>`
      + '<button type="button" class="olliTtDialogClose" data-tt-dialog-close aria-label="닫기">×</button></div>'
      + '<div class="olliTtDialogBody olliTtPickupAddBody">'
      + '<div class="olliTtField"><div class="olliTtFieldHead"><span>학생 선택</span><small>유치부 학생을 검색하세요</small></div>'
      + `<input type="search" class="olliTtStudentSearch" data-tt-pickup-search value="${esc(dialog.query)}" placeholder="학생 검색"><div class="olliTtPickerList" data-tt-pickup-picker>${pickupPickerHtml(dialog)}</div></div>`
      + '<section class="olliTtPickupAddSection arrival">'
      + '<div class="olliTtPickupManageSectionHead"><strong>등원 설정</strong><span>등원 픽업을 이용할 때만 장소와 시간을 입력합니다.</span></div>'
      + '<div class="olliTtPickupAddArrivalGrid">'
      + `<label><span>등원 장소</span><input type="text" maxlength="80" data-tt-pickup-label value="${esc(dialog.pickupLabel)}" placeholder="예: 리슈빌"></label>`
      + `<label><span>등원 시간</span><input type="text" class="olliTtClockOnlyTime" data-tt-pickup-time value="${esc(dialog.pickupTime)}" placeholder="시간 선택" readonly aria-label="등원 픽업 시간 선택"></label>`
      + '</div></section>'
      + '<section class="olliTtPickupAddSection dropoff">'
      + '<div class="olliTtPickupManageSectionHead"><strong>하원 설정</strong><span>하원만 등록하거나 등원과 함께 등록할 수 있습니다.</span></div>'
      + '<div class="olliTtPickupAddDropoffGrid">'
      + `<label><span>하원 장소</span><input type="text" maxlength="80" data-tt-pickup-dropoff-label value="${esc(dialog.dropoffLabel)}" placeholder="예: 집 앞, 리슈빌 정문"></label>`
      + `<label><span>하원 시간</span><input type="text" class="olliTtClockOnlyTime" data-tt-pickup-dropoff-time value="${esc(dialog.dropoffTime || '')}" placeholder="시간 선택" readonly aria-label="하원 시간 선택"></label>`
      + '</div></section>'
      + (selected ? `<div class="olliTtStatusNotice">${dialog.loadedPickupTemplateId ? '기존 매주 픽업 설정을 불러왔습니다. ' : ''}${esc(selected.name)} 학생은 등원 또는 하원 중 하나만 입력해도 등록할 수 있습니다.</div>` : '')
      + '<div class="olliTtDialogActions olliTtPickupApplyActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>취소</button><button type="button" class="olliTtDialogPrimary secondary" data-tt-save-pickup-scope="daily">당일 설정</button><button type="button" class="olliTtDialogPrimary" data-tt-save-pickup-scope="weekly">매주 적용</button></div></div>';
  }

  function pickupManageDirtyState(dialog) {
    const arrivalLabel = clean(dialog && dialog.pickupLabel);
    const arrivalTime = clean(dialog && dialog.pickupTime);
    const dropoffLabel = clean(dialog && dialog.dropoffLabel);
    const dropoffTime = clean(dialog && dialog.dropoffTime);
    return {
      arrivalChanged: Boolean(arrivalLabel && arrivalTime)
        && (arrivalLabel !== clean(dialog && dialog.originalPickupLabel)
          || arrivalTime !== clean(dialog && dialog.originalPickupTime)),
      dropoffChanged: Boolean(dropoffLabel)
        && (dropoffLabel !== clean(dialog && dialog.originalDropoffLabel)
          || dropoffTime !== clean(dialog && dialog.originalDropoffTime))
    };
  }

  function refreshPickupManageActionState(root) {
    const dialog = state.dialog;
    if (!root || !dialog || dialog.kind !== 'pickupManage') return;
    const dirty = pickupManageDirtyState(dialog);
    const arrivalButton = root.querySelector('[data-tt-save-arrival]');
    const dropoffButton = root.querySelector('[data-tt-register-dropoff]');
    if (arrivalButton) arrivalButton.disabled = !dirty.arrivalChanged;
    if (dropoffButton) dropoffButton.disabled = !dirty.dropoffChanged;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    const valid = Boolean(item && (!clean(item.effective_to) || clean(item.effective_to) >= todayKey())
      && (clean(dialog.pickupLabel) || clean(dialog.dropoffLabel))
      && (!clean(dialog.pickupLabel) === !clean(dialog.pickupTime))
      && (!clean(dialog.dropoffTime) || clean(dialog.dropoffLabel))
      && /^\d{4}-\d{2}-\d{2}$/.test(clean(dialog.effectiveDate))
      && dialog.effectiveDate >= todayKey() && parseDate(dialog.effectiveDate).getDay() !== 0);
    const immediate = root.querySelector('[data-tt-update-pickup]');
    const scheduled = root.querySelector('[data-tt-schedule-pickup]');
    if (immediate) immediate.disabled = !valid;
    if (scheduled) scheduled.disabled = !valid || pickupScope(item) === 'daily'
      || !isReservedMoveDate(dialog.effectiveDate);
  }

  function pickupManageDialogHtml(dialog) {
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item) return '';
    const classTimeLabel = scheduleSlotLabel('kinder', item.class_time, '', item.weekday);
    const todayOccurrence = dialog.pickupDate === todayKey() && pickupActiveOn(item, parseDate(dialog.pickupDate));
    const directions = pickupDirectionStatus(item, parseDate(dialog.pickupDate || todayKey()));
    const { hasArrival, hasDropoff } = directions;
    const dirty = pickupManageDirtyState(dialog);
    const dayAction = (direction, hasDirection, cancelled) => {
      if (!todayOccurrence || !hasDirection) return '';
      const label = direction === 'arrival' ? '등원' : '하원';
      return `<button type="button" class="olliTtDialogPrimary ${cancelled ? 'secondary' : 'danger'} olliTtPickupInlineAction" data-tt-pickup-day-direction="${direction}" data-tt-pickup-day-cancel="${cancelled ? 'restore' : 'cancel'}"${state.data?.pickup_day_cancellations_unavailable ? ' disabled' : ''}>${cancelled ? '오늘 ' + label + ' 다시 이용' : '오늘만 ' + label + ' 취소'}</button>`;
    };
    const arrivalDayAction = dayAction('arrival', hasArrival, directions.arrivalCancelled);
    const dropoffDayAction = dayAction('dropoff', hasDropoff, directions.dropoffCancelled);
    const arrivalActionLabel = hasArrival ? '등원 수정' : '등원등록';
    const dropoffActionLabel = hasDropoff ? '하원 수정' : '하원등록';
    const arrivalStatus = hasArrival
      ? `<div class="olliTtPickupCurrentLine"><span>현재 등원 픽업</span><strong>${esc(item.pickup_label)} ${esc(pickupTimeLabel(item.pickup_time))}</strong></div>`
      : '<div class="olliTtPickupCurrentLine empty"><span>현재 등원 픽업</span><strong>등록 없음</strong></div>';
    const arrivalDelete = hasArrival
      ? '<button type="button" class="olliTtDialogPrimary danger olliTtPickupInlineAction" data-tt-remove-arrival>등원삭제</button>'
      : '';
    const dropoffDelete = hasDropoff
      ? '<button type="button" class="olliTtDialogPrimary danger olliTtPickupInlineAction" data-tt-remove-dropoff>하원삭제</button>'
      : '';

    return '<div class="olliTtPickupManageHead">'
      + '<div><div class="olliTtDialogTitle" id="olliTtDialogTitle">' + esc(item.student_name) + ' 픽업</div>'
      + '<div class="olliTtDialogSub">' + esc(weekdayLabel(item.weekday)) + '요일 · ' + esc(classTimeLabel) + ' 수업</div></div>'
      + '<button type="button" class="olliTtDialogClose" data-tt-dialog-close aria-label="닫기">×</button></div>'
      + '<div class="olliTtDialogBody olliTtPickupManageBody">'
      + '<section class="olliTtPickupManageSection arrival">'
      + '<div class="olliTtPickupManageSectionHead"><strong>등원 설정</strong><span>하원만 등록된 학생도 여기에서 등원 픽업을 추가할 수 있습니다.</span></div>'
      + arrivalStatus
      + `<div class="olliTtPickupManageArrivalGrid${hasArrival ? ' hasArrival' : ''}${arrivalDayAction ? ' hasDayAction' : ''}">`
      + `<label><span>등원 장소</span><input type="text" maxlength="80" data-tt-pickup-arrival-label value="${esc(dialog.pickupLabel)}" placeholder="예: 리슈빌"></label>`
      + `<label><span>등원 시간</span><input type="text" class="olliTtDateInput olliTtClockOnlyTime" data-tt-pickup-edit-time value="${esc(dialog.pickupTime)}" placeholder="선택" readonly aria-label="등원 픽업 시간 선택"></label>`
      + `<button type="button" class="olliTtDialogPrimary olliTtPickupInlineAction" data-tt-save-arrival ${dirty.arrivalChanged ? '' : 'disabled'}>${arrivalActionLabel}</button>`
      + arrivalDelete
      + arrivalDayAction
      + '</div></section>'
      + '<section class="olliTtPickupManageSection dropoff">'
      + '<div class="olliTtPickupManageSectionHead"><strong>하원 설정</strong><span>등원 픽업과 별도로 하원 장소를 등록하거나 수정합니다.</span></div>'
      + `<div class="olliTtPickupManageDropoffGrid${hasDropoff ? ' hasDropoff' : ''}${dropoffDayAction ? ' hasDayAction' : ''}">`
      + `<label><span>하원 장소</span><input type="text" maxlength="80" data-tt-pickup-dropoff-label value="${esc(dialog.dropoffLabel)}" placeholder="예: 집 앞, 리슈빌 정문"></label>`
      + `<label><span>하원 시간</span><input type="text" class="olliTtDateInput olliTtClockOnlyTime" data-tt-pickup-edit-dropoff-time value="${esc(dialog.dropoffTime || '')}" placeholder="선택" readonly aria-label="하원 시간 선택 (선택사항)"></label>`
      + `<button type="button" class="olliTtDialogPrimary olliTtPickupInlineAction" data-tt-register-dropoff ${dirty.dropoffChanged ? '' : 'disabled'}>${dropoffActionLabel}</button>`
      + dropoffDelete
      + dropoffDayAction
      + '</div></section>'
      + '<section class="olliTtPickupManageSection effective">'
      + '<div class="olliTtPickupManageSectionHead"><strong>변경·삭제 적용일</strong></div>'
      + '<div class="olliTtPickupEffectiveGuide">즉시변경은 지금부터, 변경예약은 선택한 날짜가 포함된 주부터 적용됩니다. 아직 시작하지 않은 픽업은 즉시변경으로 시작일을 수정할 수 있습니다.</div>'
      + '<div class="olliTtPickupManageFieldRow effectiveRow">'
      + `<label><span>적용일 / 변경 요일</span><input type="date" class="olliTtDateInput" data-tt-pickup-effective-date min="${todayKey()}" value="${esc(dialog.effectiveDate)}"></label>`
      + '<button type="button" class="olliTtDialogPrimary secondary" data-tt-update-pickup>즉시변경</button>'
      + '<button type="button" class="olliTtDialogPrimary" data-tt-schedule-pickup' + (pickupScope(item) === 'daily' ? ' disabled' : '') + '>변경예약</button>'
      + '</div></section>'
      + '<div class="olliTtDialogActions olliTtPickupDeleteActions"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>닫기</button><button type="button" class="olliTtDialogPrimary danger" data-tt-remove-pickup>픽업 삭제</button></div>'
      + '</div>';
  }

  let timetableHistoryRuntime = null;
  function timetableHistoryRuntimeApi() {
    if (!timetableHistoryRuntime) {
      const module = global.OlliTimetableHistoryModule;
      if (!module || typeof module.create !== 'function') throw new Error('시간표 변경 이력 모듈을 불러오지 못했습니다.');
      timetableHistoryRuntime = module.create({
        state, service, clean, weekdayLabel, timeLabel, shortDate, esc,
        dialogHead, openOverlay, renderDialog, loadWeek, notify
      });
    }
    return timetableHistoryRuntime;
  }

  function historyActionLabel(item) { return timetableHistoryRuntimeApi().historyActionLabel(item); }
  function historyStatusLabel(data, tableName) { return timetableHistoryRuntimeApi().historyStatusLabel(data, tableName); }
  function historyPoint(data, tableName) { return timetableHistoryRuntimeApi().historyPoint(data, tableName); }
  function historyComparison(item) { return timetableHistoryRuntimeApi().historyComparison(item); }
  function historyDateTime(value) { return timetableHistoryRuntimeApi().historyDateTime(value); }
  function historyItemHtml(item) { return timetableHistoryRuntimeApi().historyItemHtml(item); }
  function historyDialogHtml(dialog) { return timetableHistoryRuntimeApi().historyDialogHtml(dialog); }
  function restoreConfirmDialogHtml(dialog) { return timetableHistoryRuntimeApi().restoreConfirmDialogHtml(dialog); }
  function openHistory() { return timetableHistoryRuntimeApi().openHistory(); }
  async function loadHistoryIntoDialog() { return timetableHistoryRuntimeApi().loadHistoryIntoDialog(); }
  function prepareHistoryRestore(transactionId) { return timetableHistoryRuntimeApi().prepareHistoryRestore(transactionId); }
  function backToHistory() { return timetableHistoryRuntimeApi().backToHistory(); }
  async function restoreHistoryAction() { return timetableHistoryRuntimeApi().restoreHistoryAction(); }

  function dragMoveChoiceHtml(dialog) {
    const { source, target } = dialog;
    const oneWeek = isMoveTransitionWeek(source.date, target.date)
      && source.date >= dateKey(mondayOf(todayKey())) && target.date >= todayKey();
    return dialogHead('↗', source.name + ' 수업 이동', dialog.fromLabel + ' → ' + dialog.toLabel)
      + '<div class="olliTtDialogBody"><div class="olliTtField"><div class="olliTtFieldHead"><span>이동 방식 선택</span></div>'
      + '<div class="olliTtDragMoveChoices">'
      + '<button type="button" class="olliTtChoice" data-tt-drag-move-mode="temporary"' + (oneWeek ? '' : ' disabled') + '><strong>한 주만 이동</strong><small>기존 수업은 파란색 점선, 옮긴 수업은 일시변경으로 표시됩니다.</small></button>'
      + '<button type="button" class="olliTtChoice" data-tt-drag-move-mode="permanent"><strong>완전 이동</strong><small>기존처럼 정규수업 요일·시간을 변경합니다.</small></button></div></div>'
      + '<div class="olliTtDialogActions olliTtDragMoveCancel"><button type="button" class="olliTtDialogCancel" data-tt-dialog-close>취소</button></div></div>';
  }

  function renderDialog() {
    const dialog = document.getElementById('olliTtDialog');
    if (!dialog || !state.dialog) return;
    dialog.classList.toggle('olliTtHistoryDialog', state.dialog.kind === 'history');
    dialog.classList.toggle('olliTtRestoreDialog', state.dialog.kind === 'restoreConfirm');
    dialog.classList.toggle('olliTtMoveDialog', state.dialog.kind === 'regularSettings');
    dialog.classList.toggle('olliTtMemoManageDialog', state.dialog.kind === 'memoManage');
    dialog.classList.toggle('olliTtAddDialog', state.dialog.kind === 'add');
    dialog.classList.toggle('olliTtPickupDialog', state.dialog.kind === 'pickupAdd');
    dialog.classList.toggle('olliTtPickupManageDialog', state.dialog.kind === 'pickupManage');
    dialog.classList.toggle('olliTtWorkDialog', state.dialog.kind === 'teacherWorkDay');
    if (state.dialog.kind === 'teacherWorkDay') dialog.innerHTML = teacherWorkDayHtml(state.dialog);
    else if (state.dialog.kind === 'dragMoveChoice') dialog.innerHTML = dragMoveChoiceHtml(state.dialog);
    else if (state.dialog.kind === 'regularSettings') dialog.innerHTML = regularCardSettingsHtml(state.dialog);
    else if (state.dialog.kind === 'add') dialog.innerHTML = addDialogHtml(state.dialog);
    else if (state.dialog.kind === 'memoManage') dialog.innerHTML = memoManageDialogHtml(state.dialog);
    else if (state.dialog.kind === 'wait') dialog.innerHTML = waitDialogHtml(state.dialog);
    else if (state.dialog.kind === 'makeup') dialog.innerHTML = makeupDialogHtml(state.dialog);
    else if (state.dialog.kind === 'pickupAdd') dialog.innerHTML = pickupAddDialogHtml(state.dialog);
    else if (state.dialog.kind === 'pickupManage') dialog.innerHTML = pickupManageDialogHtml(state.dialog);
    else if (state.dialog.kind === 'history') dialog.innerHTML = historyDialogHtml(state.dialog);
    else dialog.innerHTML = restoreConfirmDialogHtml(state.dialog);
    bindDialog();
  }

  function bindDialog() {
    const dialog = document.getElementById('olliTtDialog');
    if (!dialog || !state.dialog) return;
    dialog.querySelectorAll('[data-tt-dialog-close]').forEach((button) => button.addEventListener('click', closeDialog));
    if (state.dialog.kind === 'teacherWorkDay') { bindTeacherWorkDay(dialog); return; }
    dialog.querySelectorAll('[data-tt-drag-move-mode]').forEach((button) => button.addEventListener('click', () => {
      const choice = state.dialog;
      if (!choice || choice.kind !== 'dragMoveChoice' || state.saving || button.disabled) return;
      void saveDraggedTimetableMove(choice.source, choice.target, button.dataset.ttDragMoveMode);
    }));
    if (!dialog.__olliStudentSearchKeyboardBound) {
      dialog.__olliStudentSearchKeyboardBound = true;
      dialog.addEventListener('keydown', handleDialogStudentSearchKeydown);
      bindAddStudentPointerSelection(dialog);
    }
    dialog.querySelectorAll('[data-tt-lifecycle-action]').forEach(button => button.addEventListener('click', () => {
      const draft = state.dialog;
      if (!draft || draft.kind !== 'regularSettings' || state.saving || button.disabled) return;
      const action = clean(button.dataset.ttLifecycleAction);
      closeDialog();
      openSidebarStudentActionMenu(draft.studentId, null, { date:draft.effectiveDate, action, fromTimetable:draft.fromTimetable });
    }));

    dialog.querySelectorAll('[data-tt-session-order]').forEach((button) => button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!state.dialog || state.dialog.kind !== 'regularSettings') return;
      const draft = state.dialog;
      const enrollmentId = button.dataset.enrollmentId;
      const sessionOrder = Number(button.dataset.ttSessionOrder);
      const buttons = Array.from(dialog.querySelectorAll('[data-tt-session-order]'));
      buttons.forEach((item) => { item.disabled = true; });
      try {
        if (await setWeeklySessionOrder(draft, enrollmentId, sessionOrder)) {
          renderTimetable();
          if (state.dialog && state.dialog.kind === 'regularSettings') renderDialog();
        }
      } catch (error) {
        alert(error && (error.message || error) || '수업 회차 저장에 실패했습니다.');
        if (state.dialog && state.dialog.kind === 'regularSettings') renderDialog();
      }
    }));
    dialog.querySelectorAll('[data-tt-target-class]').forEach((button) => button.addEventListener('click', () => {
      state.dialog.targetClassGroup = button.dataset.ttTargetClass;
      if (state.dialog.kind === 'add') {
        state.dialog.pendingKinderMerge = false;
        state.dialog.pendingKinderSplit = false;
        const teacher = classTeacherFor(state.dialog.division, state.dialog.weekday, state.dialog.time, state.dialog.targetClassGroup);
        const teacherMemberId = clean(teacher && teacher.teacher_member_id);
        state.dialog.teacherMemberId = teacherMemberId;
        state.dialog.originalTeacherMemberId = teacherMemberId;
        const dayOverride = teacherOverrideFor(state.dialog.division, state.dialog.date, state.dialog.time, state.dialog.targetClassGroup);
        const overrideTeacherMemberId = clean(dayOverride && dayOverride.teacher_member_id);
        state.dialog.overrideTeacherMemberId = overrideTeacherMemberId;
        state.dialog.originalOverrideTeacherMemberId = overrideTeacherMemberId;
      }
      renderDialog();
    }));
    dialog.querySelectorAll('[data-tt-class-teacher]').forEach((button) => button.addEventListener('click', () => {
      if (!state.dialog || state.dialog.kind !== 'add') return;
      state.dialog.teacherMemberId = clean(button.dataset.ttClassTeacher);
      if (clean(state.dialog.overrideTeacherMemberId) === clean(state.dialog.teacherMemberId)) state.dialog.overrideTeacherMemberId = '';
      renderDialog();
    }));
    dialog.querySelectorAll('[data-tt-daily-teacher]').forEach((button) => button.addEventListener('click', () => {
      if (!state.dialog || state.dialog.kind !== 'add') return;
      state.dialog.overrideTeacherMemberId = clean(button.dataset.ttDailyTeacher);
      renderDialog();
    }));
    bindAddStudentField(dialog);
    dialog.querySelectorAll('[data-tt-add-type]').forEach((button) => button.addEventListener('click', () => {
      if (!state.dialog || state.dialog.kind !== 'add') return;
      const previousGuestMode = isGuestAddType(state.dialog.addType);
      const nextType = button.dataset.ttAddType;
      const nextGuestMode = isGuestAddType(nextType);
      if (nextType === state.dialog.addType) return;
      state.dialog.addType = nextType;
      if (nextGuestMode && !previousGuestMode) {
        state.dialog.studentId = '';
        state.dialog.query = '';
      } else if (!nextGuestMode && previousGuestMode) {
        state.dialog.guestName = '';
      }
      dialog.querySelectorAll('[data-tt-add-type]').forEach((typeButton) => {
        typeButton.classList.toggle('active', typeButton.dataset.ttAddType === nextType);
      });
      if (nextGuestMode !== previousGuestMode) {
        const fieldHost = dialog.querySelector('[data-tt-add-student-field]');
        if (fieldHost) {
          fieldHost.innerHTML = addStudentFieldHtml(state.dialog);
          bindAddStudentField(dialog);
        }
      }
      syncAddSaveButton(dialog);
    }));
    const addNote = dialog.querySelector('[data-tt-add-note]');
    if (addNote) addNote.addEventListener('input', () => {
      if (!state.dialog || state.dialog.kind !== 'add') return;
      state.dialog.note = addNote.value;
      syncAddSaveButton(dialog);
    });
    bindImeSafeSearch(
      dialog.querySelector('[data-tt-pickup-search]'),
      (value) => { if (state.dialog && state.dialog.kind === 'pickupAdd') state.dialog.query = value; },
      () => renderPickupPickerResults(dialog),
      null
    );
    if (!dialog.__olliPickupPointerBound) {
      dialog.__olliPickupPointerBound = true;
      dialog.addEventListener('pointerdown', (event) => {
        const button = event.target.closest('[data-tt-pickup-student]');
        if (!button || !state.dialog || state.dialog.kind !== 'pickupAdd') return;
        // 한글 검색창이 blur/compositionend로 결과 목록을 다시 그리기 전에 학생 ID를 먼저 보존합니다.
        state.dialog.studentId = clean(button.dataset.ttPickupStudent);
      }, true);
    }
    dialog.querySelectorAll('[data-tt-pickup-student]').forEach((button) => button.addEventListener('click', () => { commitDialogStudentSelection(button); }));
    const pickupLabel = dialog.querySelector('[data-tt-pickup-label]');
    if (pickupLabel) pickupLabel.addEventListener('input', () => { if (state.dialog && state.dialog.kind === 'pickupAdd') state.dialog.pickupLabel = pickupLabel.value; });
    const pickupTime = dialog.querySelector('[data-tt-pickup-time]');
    bindClockOnlyTimeInput(pickupTime, (value) => {
      if (state.dialog && state.dialog.kind === 'pickupAdd') state.dialog.pickupTime = value;
    });
    const pickupDropoffLabel = dialog.querySelector('[data-tt-pickup-dropoff-label]');
    if (pickupDropoffLabel) pickupDropoffLabel.addEventListener('input', () => {
      if (!state.dialog) return;
      if (state.dialog.kind === 'pickupManage' || state.dialog.kind === 'pickupAdd') state.dialog.dropoffLabel = pickupDropoffLabel.value;
      if (state.dialog.kind === 'pickupManage') refreshPickupManageActionState(dialog);
    });
    const pickupDropoffTime = dialog.querySelector('[data-tt-pickup-dropoff-time]');
    bindClockOnlyTimeInput(pickupDropoffTime, (value) => {
      if (state.dialog && state.dialog.kind === 'pickupAdd') state.dialog.dropoffTime = value;
    });
    const pickupArrivalLabel = dialog.querySelector('[data-tt-pickup-arrival-label]');
    if (pickupArrivalLabel) pickupArrivalLabel.addEventListener('input', () => {
      if (state.dialog && state.dialog.kind === 'pickupManage') {
        state.dialog.pickupLabel = pickupArrivalLabel.value;
        refreshPickupManageActionState(dialog);
      }
    });
    const pickupEditTime = dialog.querySelector('[data-tt-pickup-edit-time]');
    bindClockOnlyTimeInput(pickupEditTime, (value) => {
      if (state.dialog && state.dialog.kind === 'pickupManage') {
        state.dialog.pickupTime = value;
        refreshPickupManageActionState(dialog);
      }
    });
    const pickupManageDropoffTime = dialog.querySelector('[data-tt-pickup-edit-dropoff-time]');
    bindClockOnlyTimeInput(pickupManageDropoffTime, (value) => {
      if (state.dialog && state.dialog.kind === 'pickupManage') {
        state.dialog.dropoffTime = value;
        refreshPickupManageActionState(dialog);
      }
    });
    const pickupEffectiveDate = dialog.querySelector('[data-tt-pickup-effective-date]');
    if (pickupEffectiveDate) pickupEffectiveDate.addEventListener('change', () => {
      if (state.dialog && state.dialog.kind === 'pickupManage') {
        state.dialog.effectiveDate = pickupEffectiveDate.value;
        refreshPickupManageActionState(dialog);
      }
    });
    if (state.dialog.kind === 'pickupManage') refreshPickupManageActionState(dialog);
    const waitDate = dialog.querySelector('[data-tt-wait-date]');
    if (waitDate) waitDate.addEventListener('change', () => { state.dialog.effectiveDate = waitDate.value || todayKey(); renderDialog(); });
    const managedDate = dialog.querySelector('[data-tt-managed-date]');
    if (managedDate) managedDate.addEventListener('change', () => {
      if (!state.dialog || (state.dialog.kind !== 'makeup' && state.dialog.kind !== 'wait')) return;
      const targetDate = clean(managedDate.value);
      const parsed = parseDate(targetDate);
      const weekday = parsed.getDay();
      const item = managedDialogScheduleItem(state.dialog);
      const division = clean(item && item.division);
      if (state.dialog.kind === 'makeup') state.dialog.makeupDate = targetDate;
      else state.dialog.targetDate = targetDate;
      state.dialog.targetWeekday = weekday;
      const options = weekday >= 1 && weekday <= 6 ? timeOptionsFor(division, weekday) : [];
      if (!options.includes(Number(state.dialog.targetTime))) state.dialog.targetTime = Number(options[0] || 0);
      if (isHalfHourMode() || !state.dialog.targetTime || !isClassSplit(division, weekday, state.dialog.targetTime, targetDate)) {
        state.dialog.targetClassGroup = 'A';
      }
      renderDialog();
    });
    dialog.querySelectorAll('[data-tt-managed-time]').forEach((button) => button.addEventListener('click', () => {
      if (!state.dialog || (state.dialog.kind !== 'makeup' && state.dialog.kind !== 'wait')) return;
      state.dialog.targetTime = Number(button.dataset.ttManagedTime);
      const item = managedDialogScheduleItem(state.dialog);
      const division = clean(item && item.division);
      const targetDate = state.dialog.kind === 'makeup' ? clean(state.dialog.makeupDate) : clean(state.dialog.targetDate);
      if (isHalfHourMode() || !isClassSplit(division, state.dialog.targetWeekday, state.dialog.targetTime, targetDate)) {
        state.dialog.targetClassGroup = 'A';
      }
      renderDialog();
    }));
    const moveNote = dialog.querySelector('[data-tt-move-note]');
    const saveRegularMemoButton = dialog.querySelector('[data-tt-save-regular-memo]');
    const syncRegularMemoButton = () => {
      if (!saveRegularMemoButton || state.dialog?.kind !== 'regularSettings') return;
      const changed = Boolean(state.dialog.absenceSelected) !== Boolean(state.dialog.originalAbsenceSelected);
      saveRegularMemoButton.disabled = !changed && !clean(state.dialog.note);
      saveRegularMemoButton.textContent = changed ? (state.dialog.absenceSelected ? '결석 저장' : '결석 취소') : '메모 저장';
    };
    if (moveNote) moveNote.addEventListener('input', () => {
      if (state.dialog?.kind !== 'regularSettings') return;
      state.dialog.note = moveNote.value;
      syncRegularMemoButton();
    });
    const absenceToggle = dialog.querySelector('[data-tt-absence-toggle]');
    if (absenceToggle) absenceToggle.addEventListener('click', () => {
      if (state.dialog?.kind !== 'regularSettings') return;
      state.dialog.absenceSelected = !state.dialog.absenceSelected;
      absenceToggle.classList.toggle('active', state.dialog.absenceSelected);
      absenceToggle.setAttribute('aria-pressed', state.dialog.absenceSelected ? 'true' : 'false');
      syncRegularMemoButton();
    });
    if (saveRegularMemoButton) saveRegularMemoButton.addEventListener('click', saveRegularCardMemo);
    const memoEdit = dialog.querySelector('[data-tt-memo-edit]');
    if (memoEdit) memoEdit.addEventListener('input', () => { if (state.dialog && state.dialog.kind === 'memoManage') state.dialog.memo = memoEdit.value; });
    const saveMemoButton = dialog.querySelector('[data-tt-save-memo]');
    if (saveMemoButton) saveMemoButton.addEventListener('click', saveManagedMemo);
    const deleteMemoButton = dialog.querySelector('[data-tt-delete-memo]');
    if (deleteMemoButton) deleteMemoButton.addEventListener('click', deleteCellMemo);
    const saveAddButton = dialog.querySelector('[data-tt-save-add]');
    if (saveAddButton) saveAddButton.addEventListener('click', saveAdd);
    const splitClassButton = dialog.querySelector('[data-tt-split-class]');
    if (splitClassButton) splitClassButton.addEventListener('click', splitClass);
    const mergeClassButton = dialog.querySelector('[data-tt-merge-class]');
    if (mergeClassButton) mergeClassButton.addEventListener('click', mergeClass);
    const splitKinderClassButton = dialog.querySelector('[data-tt-split-kinder-class]');
    if (splitKinderClassButton) splitKinderClassButton.addEventListener('click', splitKinderClass);
    const mergeKinderClassButton = dialog.querySelector('[data-tt-merge-kinder-class]');
    if (mergeKinderClassButton) mergeKinderClassButton.addEventListener('click', mergeKinderClass);
    dialog.querySelectorAll('[data-tt-save-pickup-scope]').forEach((button) => {
      button.addEventListener('click', () => savePickup(button.dataset.ttSavePickupScope));
    });
    const saveArrivalButton = dialog.querySelector('[data-tt-save-arrival]');
    if (saveArrivalButton) saveArrivalButton.addEventListener('click', savePickupArrival);
    const registerDropoffButton = dialog.querySelector('[data-tt-register-dropoff]');
    if (registerDropoffButton) registerDropoffButton.addEventListener('click', registerPickupDropoff);
    const removeArrivalButton = dialog.querySelector('[data-tt-remove-arrival]');
    if (removeArrivalButton) removeArrivalButton.addEventListener('click', removePickupArrival);
    const removeDropoffButton = dialog.querySelector('[data-tt-remove-dropoff]');
    if (removeDropoffButton) removeDropoffButton.addEventListener('click', removePickupDropoff);
    const updatePickupButton = dialog.querySelector('[data-tt-update-pickup]');
    if (updatePickupButton) updatePickupButton.addEventListener('click', updatePickupNow);
    const schedulePickupButton = dialog.querySelector('[data-tt-schedule-pickup]');
    if (schedulePickupButton) schedulePickupButton.addEventListener('click', schedulePickupChange);
    dialog.querySelectorAll('[data-tt-pickup-day-cancel]').forEach((button) => {
      button.addEventListener('click', () => setPickupDayCancellation(button.dataset.ttPickupDayDirection, button.dataset.ttPickupDayCancel === 'cancel'));
    });
    const removePickupButton = dialog.querySelector('[data-tt-remove-pickup]');
    if (removePickupButton) removePickupButton.addEventListener('click', removePickup);
    const acceptWait = dialog.querySelector('[data-tt-accept-wait]');
    if (acceptWait) acceptWait.addEventListener('click', () => resolveWait('accept'));
    const cancelWait = dialog.querySelector('[data-tt-cancel-wait]');
    if (cancelWait) cancelWait.addEventListener('click', () => resolveWait('cancel'));
    const cancelNote = dialog.querySelector('[data-tt-cancel-note]');
    if (cancelNote) cancelNote.addEventListener('input', () => {
      if (state.dialog && (state.dialog.kind === 'makeup' || state.dialog.kind === 'wait')) state.dialog.cancelNote = cancelNote.value;
    });
    const changeWaitScheduleButton = dialog.querySelector('[data-tt-change-wait-schedule]');
    if (changeWaitScheduleButton) changeWaitScheduleButton.addEventListener('click', changeWaitSchedule);
    const changeMakeupScheduleButton = dialog.querySelector('[data-tt-change-makeup-schedule]');
    if (changeMakeupScheduleButton) changeMakeupScheduleButton.addEventListener('click', changeMakeupSessionSchedule);
    const registerTrial = dialog.querySelector('[data-tt-register-trial]');
    if (registerTrial) registerTrial.addEventListener('click', openTrialRegularRegistration);
    const cancelMakeup = dialog.querySelector('[data-tt-cancel-makeup]');
    if (cancelMakeup) cancelMakeup.addEventListener('click', cancelMakeupSession);
    dialog.querySelectorAll('[data-tt-history-refresh]').forEach((button) => button.addEventListener('click', loadHistoryIntoDialog));
    dialog.querySelectorAll('[data-tt-prepare-restore]').forEach((button) => button.addEventListener('click', () => prepareHistoryRestore(button.dataset.ttPrepareRestore)));
    const restoreCheck = dialog.querySelector('[data-tt-restore-check]');
    const confirmRestore = dialog.querySelector('[data-tt-confirm-restore]');
    if (restoreCheck && confirmRestore) restoreCheck.addEventListener('change', () => { confirmRestore.disabled = !restoreCheck.checked; });
    if (confirmRestore) confirmRestore.addEventListener('click', restoreHistoryAction);
    const backHistory = dialog.querySelector('[data-tt-back-history]');
    if (backHistory) backHistory.addEventListener('click', backToHistory);
    dialog.querySelectorAll('[data-tt-remove-enrollment]').forEach((button) => button.addEventListener('click', (event) => {
      event.stopPropagation();
      removeSelectedEnrollment(button.dataset.ttRemoveEnrollment);
    }));
    dialog.querySelectorAll('[data-tt-cancel-change]').forEach((button) => button.addEventListener('click', () => cancelScheduledChange(button.dataset.ttCancelChange)));
  }

  async function toggleAttendance(button) {
    if (!button || button.disabled) return;
    const sessionDate = clean(button.dataset.sessionDate);
    if (sessionDate > todayKey()) {
      alert('아직 수업하지 않은 날짜는 출석 체크할 수 없습니다.');
      return;
    }
    const card = button.closest('.olliTtStudent');
    const wasAttended = !!(card && card.classList.contains('attended'));
    const wasAbsent = !!(card && card.classList.contains('absent'));
    if (wasAttended) {
      const student = studentById(button.dataset.studentId);
      const studentName = clean(student && student.name) || clean(button.textContent) || '학생';
      if (!global.confirm(`${studentName} 학생의 출석 체크를 해제할까요?\n\n확인을 누르면 출석 표시가 취소됩니다.`)) return;
    }
    if (card) card.classList.toggle('attended', !wasAttended);
    button.disabled = true;
    try {
      if (typeof service.setAttendance !== 'function') {
        throw new Error('출석 안전 저장 모듈을 찾지 못했습니다. 페이지를 새로고침해 주세요.');
      }
      const result = await service.setAttendance({
        studentId: button.dataset.studentId,
        sessionDate,
        timeSlot: Number(button.dataset.time),
        classGroup: button.dataset.classGroup,
        sessionKind: button.dataset.ttAttendance,
        present: !wasAttended
      });
      const next = attendanceMarks().filter((item) => !(clean(item.student_id) === clean(button.dataset.studentId)
        && clean(item.session_date) === sessionDate
        && Number(item.time_slot) === Number(button.dataset.time)
        && classGroupOf(item) === classGroupOf({ class_group: button.dataset.classGroup })
        && clean(item.session_kind) === clean(button.dataset.ttAttendance)));
      if (result.attended) next.push({
        student_id: button.dataset.studentId,
        session_date: sessionDate,
        time_slot: Number(button.dataset.time),
        class_group: classGroupOf({ class_group: button.dataset.classGroup }),
        session_kind: button.dataset.ttAttendance,
        marked_at: result.marked_at || new Date().toISOString()
      });
      state.data.attendance = next;
      if (card) {
        const resolvedStatus = timetableAttendanceSessionStatus(
          button.dataset.studentId,
          parseDate(sessionDate),
          Number(button.dataset.time),
          button.dataset.classGroup,
          button.dataset.ttAttendance
        );
        card.classList.toggle('attended', resolvedStatus === 'present' || resolvedStatus === 'makeup');
        card.classList.toggle('absent', resolvedStatus === 'absent');
        if (wasAbsent !== (resolvedStatus === 'absent')) renderTimetable();
      }
    } catch (error) {
      if (card) {
        card.classList.toggle('attended', wasAttended);
        card.classList.toggle('absent', timetableAttendanceSessionStatus(
          button.dataset.studentId,
          parseDate(sessionDate),
          Number(button.dataset.time),
          button.dataset.classGroup,
          button.dataset.ttAttendance
        ) === 'absent');
      }
      alert(error && (error.message || error) || '출석 체크를 저장하지 못했습니다.');
    } finally {
      button.disabled = false;
    }
  }

  async function refreshWeekAfterMutation() {
    // After the server commit, refresh the selected week even if an older read
    // is already running. loadWeek owns context checks, render and cache.
    return loadWeek(null, { force: true });
  }

  async function withSaving(task) {
    if (state.saving) return;
    state.saving = true;
    const primary = document.querySelector('#olliTtDialog .olliTtDialogPrimary');
    if (primary) { primary.disabled = true; primary.textContent = '저장 중…'; }
    try {
      await syncBeforeScheduleMutation();
      const result = await task();
      state.saving = false;
      closeDialog();
      state.data = null;
      capacityWeeks.clear();
      await refreshWeekAfterMutation();
      return result;
    } catch (error) {
      state.saving = false;
      // A preceding step may already be committed on the server. Refresh the
      // authoritative week before showing the error; do not discard dialog edits.
      try {
        await refreshWeekAfterMutation();
      } catch (refreshError) {
        console.warn('시간표 저장 실패 후 서버 재조회 실패:', refreshError);
      }
      if (state.dialog) renderDialog();
      if (error?.capacityCancelled) {
        if (error.settingsAlreadySaved) alert('학생 등록은 취소했지만 함께 변경한 반 또는 담당 선생님 설정은 이미 저장되었습니다.');
        return null;
      }
      alert((error && (error.message || error) || '시간표 저장에 실패했습니다.')
        + '\n일부 변경은 저장되었을 수 있습니다. 새로고침된 시간표를 확인해 주세요.');
      return null;
    }
  }

  async function saveRegularCardMemo() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'regularSettings') return;
    const student = studentById(dialog.studentId);
    const source = regularCardEnrollment(dialog);
    const selectedDate = clean(dialog.effectiveDate);
    if (!student || studentStatus(student) !== 'active' || !source || !validLifecycleDate(selectedDate)
      || !enrollmentActiveOn(source,parseDate(selectedDate))
      || regularMoveInWeek(source.id,parseDate(selectedDate),'source')
      || temporaryMoveSource(source,parseDate(selectedDate),oneTimeSessions())) {
      alert('선택한 날짜의 실제 정규수업을 다시 확인해 주세요.');
      return;
    }
    const rawNote = clean(dialog.note);
    const studentName = clean(student.name);
    const statusPrefix = studentName && dialog.absenceSelected ? `[${studentName}][결석] : ` : '';
    const note = rawNote ? (statusPrefix ? (rawNote.startsWith(statusPrefix)?rawNote:statusPrefix+rawNote) : (studentName&&!rawNote.startsWith(studentName)?studentName+' '+rawNote:rawNote)) : '';
    const absenceChanged = Boolean(dialog.absenceSelected) !== Boolean(dialog.originalAbsenceSelected);
    if (!note && !absenceChanged) return;
    const result = await withSaving(async () => {
      const errors = [];
      let memoSaved=false, absenceSaved=false;
      if (note) try {
        await saveCellMemoText(divisionOf(student),dialog.effectiveDate,Number(source.time_slot),note,classGroupOf(source),null);
        memoSaved=true;
      } catch(error) { errors.push(clean(error?.message||error)||'시간표 메모 저장 실패'); }
      if (absenceChanged) try {
        await service.setAttendanceSessionStatus({studentId:dialog.studentId,sessionDate:selectedDate,sessionKind:'regular',timeSlot:Number(source.time_slot),classGroup:classGroupOf(source),status: dialog.absenceSelected ? 'absent' : 'blank'});
        absenceSaved=true;
      } catch(error) { errors.push(clean(error?.message||error)||'결석 상태 저장 실패'); }
      if (!memoSaved && !absenceSaved) throw new Error(errors.join('\n'));
      return {memoSaved,absenceSaved,errors};
    });
    if (!result) return;
    notify(result.absenceSaved ? `${student.name} 학생의 결석 상태를 저장했어요.` : '시간표 메모를 저장했어요.');
    if (result.errors.length) alert('일부 내용은 저장됐지만 다음 항목은 저장하지 못했습니다.\n'+result.errors.join('\n'));
  }

  async function withOpenDialogSaving(task) {
    if (state.saving) return null;
    state.saving = true;
    const layoutButtons = document.querySelectorAll('#olliTtDialog [data-tt-split-kinder-class], #olliTtDialog [data-tt-merge-kinder-class]');
    layoutButtons.forEach((button) => { button.disabled = true; });
    try {
      await syncBeforeScheduleMutation();
      const result = await task();
      const requestedWeek = dateKey(state.weekStart);
      const requestedAcademyId = typeof service.currentAcademyId === 'function' ? service.currentAcademyId() : '';
      const data = await service.loadWeek(requestedWeek);
      state.data = data;
      state.dataWeek = requestedWeek;
      state.dataAcademyId = requestedAcademyId;
      state.loading = false;
      state.loadingWeek = '';
      state.saving = false;
      renderTimetable();
      renderSidebar();
      refreshOpenStudentInfoPanel();
      renderDialog();
      return result;
    } catch (error) {
      state.saving = false;
      renderDialog();
      alert(error && (error.message || error) || '시간표 저장에 실패했습니다.');
      return null;
    }
  }

  async function splitClass() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'add' || dialog.division !== 'elementary') return;
    if (!confirm(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 수업을 A반·B반으로 분리할까요?\n기존 학생은 A반에 그대로 유지됩니다.`)) return;
    const result = await withSaving(() => service.splitClass(dialog.weekday, dialog.time, dialog.date));
    if (result) notify(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 수업을 위·아래 두 반으로 분리했어요.`);
  }

  async function mergeClass() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'add' || dialog.division !== 'elementary') return;
    if (!confirm(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 수업을 하나의 칸으로 통합할까요?`)) return;
    const result = await withSaving(() => service.mergeClass(dialog.weekday, dialog.time, dialog.date));
    if (result) notify(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 수업을 통합했어요.`);
  }

  async function splitKinderClass() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'add' || dialog.division !== 'kinder') return;
    dialog.targetClassGroup = 'A';
    dialog.pendingKinderMerge = false;
    dialog.pendingKinderSplit = true;
    renderDialog();
  }

  async function mergeKinderClass() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'add' || dialog.division !== 'kinder') return;
    dialog.targetClassGroup = 'A';
    dialog.pendingKinderSplit = false;
    dialog.pendingKinderMerge = true;
    renderDialog();
  }

  async function persistDialogCellMemo(dialog) {
    if (!dialog || dialog.kind !== 'add') return null;
    const note = clean(dialog.note);
    if (!note) return null;
    return saveCellMemoText(dialog.division, dialog.date, dialog.time, note, dialog.targetClassGroup, null);
  }

  async function saveManagedMemo() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'memoManage') return;
    const memo = clean(dialog.memo);
    if (!memo) {
      alert('메모 내용을 입력해 주세요. 삭제하려면 메모 삭제 버튼을 이용해 주세요.');
      return;
    }
    const result = await withSaving(() => saveCellMemoText(dialog.division, dialog.date, dialog.time, dialog.memo, dialog.classGroup, dialog.memoId));
    if (result) notify(memo === clean(dialog.originalMemo) ? '메모를 저장했어요.' : '메모 수정 내용을 저장했어요.');
  }

  async function deleteCellMemo() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'memoManage') return;
    const result = await withSaving(() => saveCellMemoText(dialog.division, dialog.date, dialog.time, '', dialog.classGroup, dialog.memoId));
    if (result) notify('시간표 메모를 삭제했어요.');
  }

  function confirmCapacityException(dialog, capacity, occupied) {
    return new Promise((resolve) => {
      const prompt = document.createElement('dialog');
      prompt.className = 'olliTtCapacityPrompt';
      prompt.setAttribute('aria-labelledby', 'olliTtCapacityPromptTitle');
      const scope = dialog.addType === 'regular' ? '이 정규수업에 계속 등록됩니다.' : '해당 날짜의 수업에만 등록됩니다.';
      prompt.innerHTML = '<h2 id="olliTtCapacityPromptTitle">정원 초과 등록</h2>'
        + '<p>현재 수업 정원이 가득 찼습니다.</p>'
        + '<div class="olliTtCapacityCount"><span>현재 인원 / 정원</span><strong>' + occupied + ' / ' + capacity + '명</strong></div>'
        + '<p>예외 등록 시 ' + (occupied + 1) + '명이 수업에 참여하게 됩니다. ' + scope + '</p>'
        + '<div class="olliTtCapacityActions"><button type="button" data-capacity-cancel>취소</button><button type="button" data-capacity-approve>예외 등록</button></div>';
      const finish = (approved) => { prompt.remove(); resolve(approved); };
      prompt.querySelector('[data-capacity-cancel]').addEventListener('click', () => finish(false), { once:true });
      prompt.querySelector('[data-capacity-approve]').addEventListener('click', () => finish(true), { once:true });
      prompt.addEventListener('cancel', (event) => { event.preventDefault(); finish(false); }, { once:true });
      document.body.appendChild(prompt);
      try { prompt.showModal(); prompt.querySelector('[data-capacity-cancel]').focus(); }
      catch (_) { finish(false); }
    });
  }

  async function registerWithCapacityConfirmation(dialog, register) {
    const academyId = currentSyncAcademyId();
    try { return await register(null); }
    catch (error) {
      if (error?.capacityFull !== true || error.canOverride !== true
          || !Number.isInteger(error.capacity) || !Number.isInteger(error.occupied)
          || error.capacity < 1 || error.occupied < error.capacity
          || !['regular','makeup','trial'].includes(dialog.addType)) throw error;
      if (state.dialog !== dialog || currentSyncAcademyId() !== academyId) throw error;
      const approved = await confirmCapacityException(dialog, error.capacity, error.occupied);
      if (!approved) {
        const cancelled = new Error('예외 등록을 취소했습니다.');
        cancelled.capacityCancelled = true;
        cancelled.settingsAlreadySaved = Boolean(dialog.pendingKinderMerge || dialog.pendingKinderSplit
          || clean(dialog.teacherMemberId) !== clean(dialog.originalTeacherMemberId)
          || clean(dialog.overrideTeacherMemberId) !== clean(dialog.originalOverrideTeacherMemberId));
        throw cancelled;
      }
      if (state.dialog !== dialog || currentSyncAcademyId() !== academyId)
        throw new Error('등록 대상 또는 학원이 변경되었습니다. 다시 시도해 주세요.');
      // Exact count approved by the user. Server rechecks under the existing lock.
      return register({ capacity: error.capacity, occupied: error.occupied });
    }
  }

  async function saveAdd() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'add') return;
    const guestMode = isGuestAddType(dialog.addType);
    const guestName = clean(dialog.guestName);
    const hasStudent = Boolean(dialog.studentId);
    const hasRegistrationTarget = guestMode ? Boolean(guestName) : hasStudent;
    const note = clean(dialog.note);
    const hadMemo = Boolean(clean(dialog.originalNote));
    const pendingKinderMerge = Boolean(dialog.pendingKinderMerge && dialog.division === 'kinder');
    const pendingKinderSplit = Boolean(dialog.pendingKinderSplit && dialog.division === 'kinder');
    const teacherChanged = clean(dialog.teacherMemberId) !== clean(dialog.originalTeacherMemberId);
    const overrideChanged = clean(dialog.overrideTeacherMemberId) !== clean(dialog.originalOverrideTeacherMemberId);
    if (!hasRegistrationTarget && !note && !hadMemo && !pendingKinderMerge && !pendingKinderSplit && !teacherChanged && !overrideChanged) return;

    if (!hasRegistrationTarget) {
      const result = await withSaving(async () => {
        if (pendingKinderMerge) await service.mergeKinderClass(dialog.weekday, dialog.time);
        if (pendingKinderSplit) await service.splitKinderClass(dialog.weekday, dialog.time);
        if (teacherChanged) await service.setClassTeacher(dialog.division, dialog.weekday, dialog.time, dialog.targetClassGroup, dialog.teacherMemberId);
        if (overrideChanged) await service.setTeacherOverride(dialog.date, dialog.division, dialog.time, dialog.targetClassGroup, dialog.overrideTeacherMemberId, 'teacher_absence');
        if (note || hadMemo) await persistDialogCellMemo(dialog);
        if (teacherChanged) await refreshStudentsFromServer();
        return { merged: pendingKinderMerge, split: pendingKinderSplit, memoChanged: note || hadMemo, teacherChanged, overrideChanged };
      });
      if (result) {
        if (pendingKinderMerge) notify(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 유치부 수업을 합반했어요.`);
        else if (pendingKinderSplit) notify(`${weekdayLabel(dialog.weekday)}요일 ${timeLabel(dialog.time)} 유치부 수업을 A반·B반으로 분반했어요.`);
        else if (teacherChanged) {
          const teacher = teacherMemberById(dialog.teacherMemberId);
          notify(teacher ? `${teacherDisplayName(teacher.display_name)} 담임으로 설정했어요.` : '담임 지정을 해제했어요.');
        }
        else if (overrideChanged) {
          const teacher = teacherMemberById(dialog.overrideTeacherMemberId);
          notify(teacher ? `${teacherDisplayName(teacher.display_name)} 선생님으로 당일 담당을 변경했어요.` : '당일 담당 변경을 해제했어요.');
        }
        else notify(note ? '시간표 메모를 저장했어요.' : '시간표 메모를 삭제했어요.');
      }
      return;
    }

    if (dialog.date < todayKey()) {
      alert('지난 날짜에는 학생을 추가할 수 없습니다.');
      return;
    }

    // The server's locked capacity calculation is authoritative for regular,
    // makeup and trial registrations, including future weeks and vacancies.
    const combined = await withSaving(async () => {
      if (pendingKinderMerge) await service.mergeKinderClass(dialog.weekday, dialog.time);
      if (pendingKinderSplit) await service.splitKinderClass(dialog.weekday, dialog.time);
      if (teacherChanged) await service.setClassTeacher(dialog.division, dialog.weekday, dialog.time, dialog.targetClassGroup, dialog.teacherMemberId);
      if (overrideChanged) await service.setTeacherOverride(dialog.date, dialog.division, dialog.time, dialog.targetClassGroup, dialog.overrideTeacherMemberId, 'teacher_absence');
      let actionResult;
      let changedMakeupGroup = false;
      if (guestMode) {
        const registerGuest = (capacityOverride) => service.addGuestEntry({
          guestName,
          division: dialog.division,
          entryType: dialog.addType === 'trial' ? 'trial' : 'wait',
          sessionDate: dialog.date,
          timeSlot: dialog.time,
          classGroup: dialog.targetClassGroup,
          ...(capacityOverride ? {capacityOverride} : {})
        });
        actionResult = dialog.addType === 'trial'
          ? await registerWithCapacityConfirmation(dialog, registerGuest)
          : await registerGuest(null);
      } else if (dialog.addType === 'makeup') {
        const existing = existingMakeupForGroupChange(dialog);
        if (existing) {
          changedMakeupGroup = true;
          actionResult = await service.updateOneTimeSession(existing.id, {
            sessionDate: dialog.date, timeSlot: dialog.time, classGroup: dialog.targetClassGroup
          });
        } else {
          actionResult = await registerWithCapacityConfirmation(dialog, (capacityOverride) => service.addMakeup(dialog.studentId, dialog.date, dialog.time, note, dialog.targetClassGroup, capacityOverride));
        }
      } else if (dialog.addType === 'regular') {
        actionResult = await registerWithCapacityConfirmation(dialog, (capacityOverride) => service.changeSchedule({
          studentId: dialog.studentId,
          sourceEnrollmentId: null,
          targetWeekday: dialog.weekday,
          targetTimeSlot: dialog.time,
          targetClassGroup: dialog.targetClassGroup,
          effectiveDate: dialog.date,
          changeType: 'add',
          allowWait: false,
          ...(capacityOverride ? {capacityOverride} : {})
        }));
        if (actionResult && actionResult.result !== 'scheduled') await refreshStudentsFromServer();
      } else {
        actionResult = await service.addWaitlist({
          studentId: dialog.studentId,
          targetWeekday: dialog.weekday,
          targetTimeSlot: dialog.time,
          targetClassGroup: dialog.targetClassGroup,
          effectiveDate: dialog.date
        });
      }

      let memoError = '';
      try {
        await persistDialogCellMemo(dialog);
      } catch (error) {
        memoError = clean(error && (error.message || error)) || '메모 저장 실패';
      }
      if (teacherChanged) await refreshStudentsFromServer();
      return { actionResult, memoError, changedMakeupGroup };
    });

    if (!combined || !combined.actionResult) return;
    if (guestMode) {
      notify(dialog.addType === 'trial'
        ? `${guestName} (비) 체험수업을 등록했어요.`
        : `${guestName} (비) 학생을 대기로 등록했어요.`);
    } else {
      const student = studentById(dialog.studentId);
      if (dialog.addType === 'makeup') notify(combined.changedMakeupGroup ? `${student.name} 학생의 보강을 ${dialog.targetClassGroup}반으로 변경했어요.` : `${student.name} 학생의 보강을 등록했어요.`);
      else if (dialog.addType === 'regular') notify(`${student.name} 학생을 정규 시간표에 등록했어요.`);
      else notify(`${student.name} 학생을 대기로 등록했어요.`);
    }
    if (combined.memoError) {
      alert(`학생 등록은 완료됐지만 시간표 메모는 저장하지 못했습니다.
${combined.memoError}`);
    }
  }

  async function savePickup(scope) {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupAdd') return;
    const pickupScope = scope === 'daily' ? 'daily' : 'weekly';
    const root = document.getElementById('olliTtDialog');
    const pickupLabelInput = root && root.querySelector('[data-tt-pickup-label]');
    const pickupTimeInput = root && root.querySelector('[data-tt-pickup-time]');
    const dropoffLabelInput = root && root.querySelector('[data-tt-pickup-dropoff-label]');
    const dropoffTimeInput = root && root.querySelector('[data-tt-pickup-dropoff-time]');
    dialog.pickupLabel = clean(pickupLabelInput ? pickupLabelInput.value : dialog.pickupLabel);
    dialog.pickupTime = clean(pickupTimeInput ? pickupTimeInput.value : dialog.pickupTime);
    dialog.dropoffLabel = clean(dropoffLabelInput ? dropoffLabelInput.value : dialog.dropoffLabel);
    dialog.dropoffTime = clean(dropoffTimeInput ? dropoffTimeInput.value : dialog.dropoffTime);
    if (!clean(dialog.studentId)) {
      const activeButton = root && root.querySelector('[data-tt-pickup-student].active');
      if (activeButton) dialog.studentId = clean(activeButton.dataset.ttPickupStudent);
    }
    if (!clean(dialog.studentId)) {
      const visibleButtons = root ? Array.from(root.querySelectorAll('[data-tt-pickup-student]')) : [];
      if (visibleButtons.length === 1) dialog.studentId = clean(visibleButtons[0].dataset.ttPickupStudent);
    }
    if (!clean(dialog.studentId)) {
      const query = clean(root && root.querySelector('[data-tt-pickup-search]')?.value || dialog.query);
      const exactMatches = service.activeStudents().filter((student) => divisionOf(student) === 'kinder' && clean(student.name) === query);
      if (exactMatches.length === 1) dialog.studentId = clean(exactMatches[0].id);
    }
    if (!clean(dialog.studentId)) { alert('픽업할 학생을 선택해 주세요.'); return; }
    const hasArrivalInput = Boolean(dialog.pickupLabel || dialog.pickupTime);
    const hasDropoffInput = Boolean(dialog.dropoffLabel || dialog.dropoffTime);
    if (hasArrivalInput && (!dialog.pickupLabel || !dialog.pickupTime)) { alert('등원 픽업은 장소와 시간을 모두 입력해 주세요.'); return; }
    if (dialog.dropoffTime && !dialog.dropoffLabel) { alert('하원 시간을 입력하려면 하원 장소도 입력해 주세요.'); return; }
    if (!hasArrivalInput && !hasDropoffInput) { alert('등원 또는 하원 중 하나 이상을 입력해 주세요.'); return; }
    const student = studentById(dialog.studentId);
    const result = await withSaving(() => service.savePickup({
      studentId: dialog.studentId,
      weekday: dialog.weekday,
      classTime: dialog.classTime,
      pickupLabel: hasArrivalInput ? dialog.pickupLabel : '',
      pickupTime: hasArrivalInput ? dialog.pickupTime : null,
      dropoffLabel: hasDropoffInput ? dialog.dropoffLabel : '',
      dropoffTime: hasDropoffInput ? dialog.dropoffTime : null,
      effectiveDate: dialog.date,
      pickupScope
    }));
    if (result) {
      notify(pickupScope === 'daily'
        ? `${student.name} 학생의 ${koreanDate(dialog.date)} 당일 픽업을 등록했어요.`
        : `${student.name} 학생의 매주 픽업 정보를 등록했어요.`);
    }
  }

  async function savePickupArrival() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage') return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item) return;
    const root = document.getElementById('olliTtDialog');
    const location = clean(root && root.querySelector('[data-tt-pickup-arrival-label]')?.value || dialog.pickupLabel);
    const time = clean(root && root.querySelector('[data-tt-pickup-edit-time]')?.value || dialog.pickupTime);
    if (!location || !time) { alert('등원 장소와 시간을 모두 입력해 주세요.'); return; }
    dialog.pickupLabel = location;
    dialog.pickupTime = time;
    const result = await withSaving(() => service.savePickupArrival(dialog.pickupId, location, time));
    if (result) notify(`${item.student_name} 학생의 등원 픽업을 저장했어요.`);
  }

  async function registerPickupDropoff() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage') return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item) return;
    const root = document.getElementById('olliTtDialog');
    const location = clean(root?.querySelector('[data-tt-pickup-dropoff-label]')?.value ?? dialog.dropoffLabel);
    const time = clean(root?.querySelector('[data-tt-pickup-edit-dropoff-time]')?.value ?? dialog.dropoffTime);
    if (!location) { alert('하원 장소를 입력해 주세요.'); return; }
    dialog.dropoffLabel = location;
    dialog.dropoffTime = time;
    const result = await withSaving(() => service.registerPickupDropoff(dialog.pickupId, location, time || null));
    if (result) notify(`${item.student_name} 학생의 하원 설정을 저장했어요.`);
  }

  async function removePickupArrival() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage') return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item || item.is_dropoff === true || !clean(item.pickup_label) || !item.pickup_time) return;
    const hasDropoff = Boolean(clean(item.dropoff_label));
    const effectiveDate = clean(dialog.effectiveDate) || todayKey();
    const guide = hasDropoff
      ? '하원 픽업은 그대로 유지됩니다.'
      : '하원 설정이 없어 픽업카드 전체가 삭제됩니다.';
    if (!global.confirm(`${item.student_name} 학생의 등원 픽업을 삭제할까요?\n${guide}`)) return;
    if (!hasDropoff && effectiveDate < todayKey()) {
      alert('픽업 삭제는 오늘부터 설정할 수 있습니다.');
      return;
    }
    const result = await withSaving(() => hasDropoff
      ? service.removePickupArrival(dialog.pickupId)
      : service.removePickup(dialog.pickupId, effectiveDate));
    if (result) notify(`${item.student_name} 학생의 등원 픽업을 삭제했어요.`);
  }

  async function removePickupDropoff() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage') return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    const hasDropoff = item && (item.is_dropoff === true || Boolean(clean(item.dropoff_label)));
    if (!item || !hasDropoff) return;
    const guide = item.is_dropoff === true
      ? '하원 설정을 삭제하면 이 픽업카드는 사라집니다.'
      : '기존 등원 픽업은 그대로 유지됩니다.';
    if (!global.confirm(`${item.student_name} 학생의 하원 설정을 삭제할까요?\n${guide}`)) return;
    const result = await withSaving(() => service.removePickupDropoff(dialog.pickupId));
    if (result) notify(`${item.student_name} 학생의 하원 설정을 삭제했어요.`);
  }

  async function applyPickupChange(mode) {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage' || state.saving) return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item) return;
    const date = clean(dialog.effectiveDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < todayKey() || parseDate(date).getDay() === 0) {
      alert('오늘 이후 월요일부터 토요일까지의 날짜를 선택해 주세요.');
      return;
    }
    if (mode === 'schedule' && (pickupScope(item) === 'daily' || !isReservedMoveDate(date))) {
      alert('이번 주 및 당일 픽업은 즉시변경을 이용해 주세요.');
      return;
    }
    const arrival = clean(dialog.pickupLabel), arrivalTime = clean(dialog.pickupTime);
    const dropoff = clean(dialog.dropoffLabel), dropoffTime = clean(dialog.dropoffTime);
    if ((!arrival && !dropoff) || Boolean(arrival) !== Boolean(arrivalTime) || (dropoffTime && !dropoff)) {
      alert('등원 장소·시간 또는 하원 장소를 올바르게 입력해 주세요.');
      return;
    }
    const result = await withSaving(() => service.changePickup({
      pickupId:dialog.pickupId, expectedFrom:dialog.originalEffectiveFrom,
      expectedTo:dialog.originalEffectiveTo, targetDate:date,
      pickupLabel:arrival,pickupTime:arrivalTime,dropoffLabel:dropoff,dropoffTime,
      mode
    }));
    if (result) notify(mode === 'schedule'
      ? `${item.student_name} 학생의 픽업 변경을 ${shortDate(result.week_start || date)} 주부터 예약했어요.`
      : `${item.student_name} 학생의 픽업 일정을 즉시 수정했어요.`);
  }

  async function updatePickupNow() {
    return applyPickupChange('immediate');
  }

  async function schedulePickupChange() {
    return applyPickupChange('schedule');
  }

  async function setPickupDayCancellation(direction, cancelled) {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage' || state.saving
      || dialog.pickupDate !== todayKey() || state.data?.pickup_day_cancellations_unavailable) return;
    const item = pickups().find(row => clean(row.id) === clean(dialog.pickupId));
    if (!item || !pickupActiveOn(item, parseDate(dialog.pickupDate))) return;
    const status = pickupDirectionStatus(item, parseDate(dialog.pickupDate));
    if (direction !== 'arrival' && direction !== 'dropoff') return;
    if (direction === 'arrival' ? !status.hasArrival : !status.hasDropoff) return;
    const label = direction === 'arrival' ? '등원' : '하원';
    const academyId = service.currentAcademyId();
    const session = localStorage.getItem('olli_account_session_token_v1');
    const date = dialog.pickupDate;
    if (!global.confirm(cancelled
      ? `${item.student_name} 학생의 오늘 ${label} 픽업만 취소할까요?\n출석 및 매주 픽업 설정은 그대로 유지됩니다.`
      : `${item.student_name} 학생의 오늘 ${label} 픽업 취소를 해제할까요?`)) return;
    const result = await withSaving(() => {
      if (academyId !== service.currentAcademyId() || session !== localStorage.getItem('olli_account_session_token_v1') || date !== todayKey()) throw new Error('학원, 로그인 또는 날짜가 변경되었습니다.');
      return service.setPickupDayCancellation(item.id, date, direction, cancelled);
    });
    if (result) notify(cancelled ? `오늘 ${label} 픽업만 취소했어요.` : `오늘 ${label} 픽업 취소를 해제했어요.`);
  }

  async function removePickup() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'pickupManage') return;
    const item = pickups().find((row) => clean(row.id) === clean(dialog.pickupId));
    if (!item) return;
    const effectiveDate = clean(dialog.effectiveDate) || todayKey();
    if (effectiveDate < todayKey()) {
      alert('픽업 삭제는 오늘부터 설정할 수 있습니다.');
      return;
    }
    if (!global.confirm(`${item.student_name} 학생의 픽업 일정을 ${koreanDate(effectiveDate, true)}부터 삭제할까요?`)) return;
    const result = await withSaving(() => service.removePickup(dialog.pickupId, effectiveDate));
    if (result) notify(`${item.student_name} 학생의 픽업 일정을 삭제했어요.`);
  }

  async function changeWaitSchedule() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'wait') return;
    const item = waitlist().find((row) => clean(row.id) === clean(dialog.waitlistId));
    if (!item) return;

    const targetDate = clean(dialog.targetDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || targetDate < todayKey()) {
      alert('변경할 대기 날짜를 확인해 주세요.');
      return;
    }
    const parsed = parseDate(targetDate);
    const targetWeekday = parsed.getDay();
    if (targetWeekday < 1 || targetWeekday > 6) {
      alert('대기는 월요일부터 토요일 수업으로만 변경할 수 있습니다.');
      return;
    }
    const division = clean(item.division);
    const targetTime = Number(dialog.targetTime);
    if (!timeOptionsFor(division, targetWeekday).includes(targetTime)) {
      alert('변경할 대기 시간을 선택해 주세요.');
      return;
    }
    const split = !isHalfHourMode() && isClassSplit(division, targetWeekday, targetTime, targetDate);
    const targetGroup = split ? classGroupOf({ class_group: dialog.targetClassGroup }) : 'A';
    const currentGroup = classGroupOf(item, 'target_class_group');
    const currentDesiredDate = clean(item.desired_effective_date);
    if (Number(item.target_weekday) === targetWeekday
      && Number(item.target_time_slot) === targetTime
      && currentGroup === targetGroup
      && currentDesiredDate === targetDate) {
      notify('현재 대기 일정과 같은 일정이에요.');
      return;
    }

    const result = await withSaving(() => service.updateWaitlistTarget(dialog.waitlistId, {
      targetWeekday,
      targetTimeSlot: targetTime,
      targetClassGroup: targetGroup,
      desiredEffectiveDate: targetDate
    }));
    if (result) {
      const groupText = split ? ` ${targetGroup}반` : '';
      notify(`${item.student_name}${item.is_guest === true ? ' (비)' : ''} 학생의 대기를 ${shortDate(targetDate)} ${scheduleSlotLabel(division, targetTime, targetGroup, targetWeekday)}${groupText}로 변경했어요.`);
    }
  }

  async function resolveWait(action) {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'wait') return;
    const item = waitlist().find((row) => clean(row.id) === clean(dialog.waitlistId));
    if (!item) return;
    const cancelNote = action === 'cancel' ? clean(dialog.cancelNote) : '';
    const combined = await withSaving(async () => {
      const actionResult = await service.resolveWaitlist(dialog.waitlistId, action, dialog.effectiveDate);
      let memoError = '';
      if (action === 'cancel' && cancelNote) {
        try {
          const memoText = `[${clean(item.student_name)}][취소] : ${cancelNote}`;
          await saveCellMemoText(clean(item.division), clean(dialog.cancelDate) || todayKey(), Number(item.target_time_slot), memoText, classGroupOf(item, 'target_class_group'), null);
        } catch (error) {
          memoError = clean(error && (error.message || error)) || '취소 사유 메모 저장 실패';
        }
      }
      return { actionResult, memoError };
    });
    if (!combined || !combined.actionResult) return;
    notify(action === 'accept' ? `${item.student_name} 학생을 수업에 입장시켰어요.` : `${item.student_name} 학생의 대기를 취소했어요.`);
    if (combined.memoError) {
      alert(`대기 취소는 완료됐지만 취소 사유 메모는 저장하지 못했습니다.
${combined.memoError}`);
    }
  }

  async function changeMakeupSessionSchedule() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'makeup') return;
    const item = oneTimeSessions().find((row) => clean(row.id) === clean(dialog.makeupId));
    if (!item) return;
    const trial = clean(item.session_type) === 'trial';
    const typeLabel = trial ? '체험' : (isTemporaryMoveSession(item) ? '일시변경' : '보강');
    const targetDate = clean(dialog.makeupDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || targetDate < todayKey()) {
      alert(`변경할 ${typeLabel} 날짜를 확인해 주세요.`);
      return;
    }
    const parsed = parseDate(targetDate);
    const targetWeekday = parsed.getDay();
    if (targetWeekday < 1 || targetWeekday > 6) {
      alert(`${typeLabel}은 월요일부터 토요일 수업으로만 변경할 수 있습니다.`);
      return;
    }
    const division = clean(item.division);
    const targetTime = Number(dialog.targetTime);
    if (!timeOptionsFor(division, targetWeekday).includes(targetTime)) {
      alert(`변경할 ${typeLabel} 시간을 선택해 주세요.`);
      return;
    }
    const split = !isHalfHourMode() && isClassSplit(division, targetWeekday, targetTime, targetDate);
    const targetGroup = split ? classGroupOf({ class_group: dialog.targetClassGroup }) : 'A';
    const currentGroup = classGroupOf(item);
    if (targetDate === clean(item.session_date)
      && targetTime === Number(item.time_slot)
      && targetGroup === currentGroup) {
      notify(`현재 ${typeLabel} 일정과 같은 일정이에요.`);
      return;
    }
    const studentName = clean(item.student_name) || '학생';
    const result = await withSaving(() => service.updateOneTimeSession(dialog.makeupId, {
      sessionDate: targetDate,
      timeSlot: targetTime,
      classGroup: targetGroup
    }));
    if (result) {
      const groupText = split ? ` ${targetGroup}반` : '';
      notify(`${studentName}${item.is_guest === true ? ' (비)' : ''} 학생의 ${typeLabel}을 ${shortDate(targetDate)} ${scheduleSlotLabel(division, targetTime, targetGroup, targetWeekday)}${groupText}로 변경했어요.`);
    }
  }

  async function cancelMakeupSession() {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'makeup') return;
    const item = oneTimeSessions().find((row) => clean(row.id) === clean(dialog.makeupId));
    if (!item) return;
    const cancelNote = clean(dialog.cancelNote);
    const combined = await withSaving(async () => {
      const actionResult = await service.cancelMakeup(dialog.makeupId);
      let memoError = '';
      if (cancelNote) {
        try {
          const memoText = `[${clean(item.student_name)}][취소] : ${cancelNote}`;
          await saveCellMemoText(item.division, item.session_date, item.time_slot, memoText, classGroupOf(item), null);
        } catch (error) {
          memoError = clean(error && (error.message || error)) || '취소 사유 메모 저장 실패';
        }
      }
      return { actionResult, memoError };
    });
    if (!combined || !combined.actionResult) return;
    notify(`${item.student_name}${item.is_guest === true ? ' (비)' : ''} 학생의 ${clean(item.session_type) === 'trial' ? '체험수업' : (isTemporaryMoveSession(item) ? '일시변경' : '보강')}을 취소했어요.`);
    if (combined.memoError) {
      alert(`수업 취소는 완료됐지만 취소 사유 메모는 저장하지 못했습니다.
${combined.memoError}`);
    }
  }

  async function cancelScheduledChange(changeId, dragContext) {
    const item = changes().find((row) => clean(row.id) === clean(changeId));
    if (!item || item.status !== 'scheduled' || clean(item.effective_date) <= todayKey()) return;
    const academyId = currentSyncAcademyId();
    const result = await withSaving(async () => {
      if (academyId !== currentSyncAcademyId()) throw new Error('학원이 변경되었습니다. 다시 시도해 주세요.');
      const fresh = changes().find((row) => clean(row.id) === clean(changeId)
        && row.status === 'scheduled' && clean(row.effective_date) > todayKey());
      if (!fresh) throw new Error('이동 예약이 변경되었거나 이미 처리되었습니다.');
      if (dragContext && clean(scheduledMoveForReturn(dragContext.source, dragContext.target)?.id) !== clean(changeId)) {
        throw new Error('원래 수업 일정이 변경되었습니다. 다시 확인해 주세요.');
      }
      // Do not cancel an enrollment that another still-pending move depends on.
      if (clean(fresh.change_type) === 'move' && scheduledMoveRows(fresh.student_id).some((other) =>
        clean(other.id) !== clean(fresh.id) && (clean(other.source_enrollment_id) === clean(fresh.target_enrollment_id)
          || clean(other.source_enrollment_id) === clean(fresh.source_enrollment_id)))) {
        throw new Error('연결된 다른 이동 예약을 먼저 취소해 주세요.');
      }
      return service.cancelChange(changeId);
    });
    if (result) notify(`${item.student_name} 학생의 시간표 변경 예약을 취소했어요.`);
  }

  async function removeSelectedEnrollment(enrollmentId) {
    const dialog = state.dialog;
    if (!dialog || dialog.kind !== 'regularSettings' || state.saving) return;
    const selectedEnrollmentId = clean(enrollmentId || dialog.sourceEnrollmentId);
    if (!selectedEnrollmentId) return;
    const student = studentById(dialog.studentId);
    const source = studentEnrollments(dialog.studentId).find((item) => clean(item.id) === selectedEnrollmentId);
    const today = todayKey();
    const sourceStart = clean(source && source.effective_from);
    const sourceEnd = clean(source && source.effective_to);
    if (!student || !source || !validLifecycleDate(sourceStart)) {
      alert('삭제할 현재 또는 예정 수업을 선택해 주세요.');
      return;
    }
    // Timetable card actions always use the selected calendar date. The
    // sidebar has no selected calendar date; keep its existing today/start behavior.
    const removalDate = dialog.fromTimetable ? clean(dialog.effectiveDate) : (sourceStart > today ? sourceStart : today);
    if (!validLifecycleDate(removalDate) || removalDate < today) {
      alert('지난 날짜부터 수업을 삭제할 수 없습니다. 오늘 이후의 날짜를 선택해 주세요.');
      return;
    }
    if (removalDate < sourceStart || (sourceEnd && removalDate > sourceEnd)) {
      alert('선택한 날짜에 적용되는 정규수업이 아닙니다. 해당 수업 날짜 또는 변경 예약을 확인해 주세요.');
      return;
    }

    const schedule = `${weekdayLabel(source.weekday)}요일 ${scheduleSlotLabel(divisionOf(student), source.time_slot, source.class_group, source.weekday)}`;
    const linkedTargetChange = changes().find((item) => item.status === 'scheduled'
      && clean(item.target_enrollment_id) === selectedEnrollmentId);
    const linkedSourceChange = changes().find((item) => item.status === 'scheduled'
      && clean(item.source_enrollment_id) === selectedEnrollmentId);

    // Never implicitly cancel a different pending change before a dated removal.
    // Cancellation can restore another enrollment and change earlier dates.
    if (linkedSourceChange) {
      alert('이 수업에 이동 또는 삭제 예약이 연결되어 있습니다. 기존 예약을 먼저 확인해 주세요.');
      return;
    }
    const academyId = currentSyncAcademyId();
    if (sourceStart > today && linkedTargetChange) {
      if (removalDate !== sourceStart) {
        alert('시작 예정인 수업에 변경 예약이 연결되어 있습니다. 기존 예약을 먼저 확인해 주세요.');
        return;
      }
      const guide = clean(linkedTargetChange.change_type) === 'move'
        ? '예정된 수업 이동이 취소되고 기존 수업으로 돌아갑니다.'
        : '예정된 수업이 바로 취소됩니다.';
      if (!global.confirm(`${student.name} 학생의 예정 ${schedule} 수업을 취소할까요?\\n적용일: ${koreanDate(removalDate,true)}\\n${guide}`)) return;
      const result = await withSaving(async () => {
        if (academyId !== currentSyncAcademyId()) throw new Error('학원이 변경되었습니다. 다시 시도해 주세요.');
        const fresh = changes().find(item => clean(item.id) === clean(linkedTargetChange.id) && item.status === 'scheduled'
          && clean(item.target_enrollment_id) === selectedEnrollmentId && clean(item.effective_date) > todayKey());
        if (!fresh || changes().some(item => item.status === 'scheduled' && clean(item.source_enrollment_id) === selectedEnrollmentId)) {
          throw new Error('연결된 변경 예약이 달라졌습니다. 다시 확인해 주세요.');
        }
        return service.cancelChange(fresh.id);
      });
      if (result) notify(`${student.name} 학생의 예정 ${schedule} 수업을 취소했어요.`);
      return;
    }

    const future = removalDate > today;
    const dateLabel = koreanDate(removalDate,true);
    if (!global.confirm(`${student.name} 학생의 ${schedule} 수업을 ${dateLabel}부터 ${future?'삭제 예약':'삭제'}할까요?\\n선택일 이전 시간표와 기존 출석·피드백 기록은 유지됩니다.`)) return;
    const result = await withSaving(async () => {
      if (academyId !== currentSyncAcademyId()) throw new Error('학원이 변경되었습니다. 다시 시도해 주세요.');
      if (removalDate < todayKey()) throw new Error('삭제 적용일이 지났습니다. 날짜를 다시 선택해 주세요.');
      if (changes().some(item => item.status === 'scheduled' && (clean(item.source_enrollment_id) === selectedEnrollmentId || clean(item.target_enrollment_id) === selectedEnrollmentId))) {
        throw new Error('연결된 변경 예약이 있습니다. 먼저 확인해 주세요.');
      }
      return service.removeEnrollment(dialog.studentId, selectedEnrollmentId, removalDate);
    });
    if (result) notify(`${student.name} 학생의 ${schedule} 수업을 ${dateLabel}부터 ${future?'삭제 예약했어요.':'삭제했어요.'}`);
  }

  function studentInfoPanelHtml(student) {
    const rows = studentEnrollments(student.id).filter((item) => enrollmentEffectiveOn(item, currentWeekEndDate()));
    const waits = waitlist().filter((item) => clean(item.student_id) === clean(student.id));
    const legacyDeletes = changes().filter((item) => clean(item.student_id) === clean(student.id)
      && item.status === 'scheduled'
      && clean(item.change_type) === 'remove'
      && studentEnrollments(student.id).some((row) => clean(row.id) === clean(item.source_enrollment_id)));
    const regularText = rows.length ? rows.map((item) => `${weekdayLabel(item.weekday)}요일 ${scheduleSlotLabel(divisionOf(student), item.time_slot, item.class_group, item.weekday)}`).join(' · ') : '등록된 수업 없음';
    const statusRows = [
      `<div><strong>정규 수업</strong>　${esc(regularText)}</div>`,
      waits.length ? `<div><strong>대기</strong>　${waits.map((item) => `${weekdayLabel(item.target_weekday)} ${scheduleSlotLabel(divisionOf(student), item.target_time_slot, item.target_class_group, item.target_weekday)}`).join(' · ')}</div>` : '',
      legacyDeletes.length ? `<div><strong>삭제 예약</strong>　${legacyDeletes.map((item) => shortDate(item.effective_date)).join(' · ')}</div>` : ''
    ].filter(Boolean).join('');
    return `<div class="olliTtStudentInfoPanel" data-tt-info-student="${esc(student.id)}"><div class="olliTtStudentInfoPanelHead"><div class="olliTtStudentInfoPanelTitle">수업 시간표</div><button type="button" class="olliTtStudentInfoManage">수업·대기 설정</button></div><div class="olliTtStudentInfoRows">${statusRows}</div></div>`;
  }

  function injectStudentInfoPanel(student) {
    if (!student || !state.data) return;
    const modalId = divisionOf(student) === 'kinder' ? 'kinderInfoModal' : 'elementaryInfoModal';
    const card = document.querySelector(`#${modalId} .modalCard`);
    const actions = card && card.querySelector('.modalActions');
    if (!card || !actions) return;
    const legacyScheduleIds = divisionOf(student) === 'kinder'
      ? ['kinderLessonDayToggleRow', 'kinderLessonTimeToggleRow']
      : ['elementaryLessonDayToggleRow', 'elementaryLessonTimeToggleRow'];
    legacyScheduleIds.forEach((id) => {
      const control = document.getElementById(id);
      const field = control && control.closest('.kinderInfoModalField');
      if (field) field.hidden = true;
    });
    const old = card.querySelector('.olliTtStudentInfoPanel');
    if (old) old.remove();
    actions.insertAdjacentHTML('beforebegin', studentInfoPanelHtml(student));
    const panel = card.querySelector('.olliTtStudentInfoPanel');
    const button = panel && panel.querySelector('.olliTtStudentInfoManage');
    if (button) button.addEventListener('click', () => openRegularCardSettings(student.id));
  }

  function refreshOpenStudentInfoPanel() {
    const target = typeof global.studentInfoModalTarget !== 'undefined' ? global.studentInfoModalTarget : null;
    if (target) injectStudentInfoPanel(target);
  }

  function handlePreparedStudentInfo(type, student) {
    if (!student) return;
    if (state.data) setTimeout(() => injectStudentInfoPanel(student), 0);
    else {
      service.loadWeek(dateKey(mondayOf(new Date()))).then((data) => {
        state.data = data;
        injectStudentInfoPanel(student);
      }).catch((error) => console.warn('학생정보 시간표를 불러오지 못했습니다:', error));
    }
  }

  function installStudentInfoBridge() {
    global.olliTimetableAfterPrepareStudentInfo = handlePreparedStudentInfo;
  }

  async function refreshScheduleFromServer() {
    state.data = null;
    state.dataWeek = '';
    state.dataAcademyId = '';
    if (state.active && state.view === 'schedule' && state.pane === 'schedule') await loadWeek();
  }

  function install() {
    ensureUi();
    installStudentInfoBridge();
    const shell = document.getElementById('olliPcShell');
    if (shell && !shell.__olliTimetableObserver) {
      shell.__olliTimetableObserver = new MutationObserver(syncAttendanceActive);
      shell.__olliTimetableObserver.observe(shell, { attributes: true, attributeFilter: ['data-pc-section'] });
    }
    const originalSearch = global.pcHandleTopSearch;
    if (typeof originalSearch === 'function' && !originalSearch.__olliTimetableWrapped) {
      const wrappedSearch = function(value) {
        if (state.active && state.view === 'schedule') {
          state.sidebarQuery = clean(value);
          renderSidebar();
          if (state.pane === 'attendance') renderAttendanceRegister();
          return;
        }
        return originalSearch.apply(this, arguments);
      };
      wrappedSearch.__olliTimetableWrapped = true;
      global.pcHandleTopSearch = wrappedSearch;
    }
    global.olliPcSetAttendanceView = setView;
    global.olliTtRenderScheduleHeader = renderWorkspaceHeader;
    global.olliTtOpenStudentSchedule = openRegularCardSettings;
    global.olliTtOpenStudentActions = openSidebarStudentActionMenu;
    global.olliTtOpenDatedStudentAction = (studentId, action, date) => openSidebarStudentActionMenu(studentId,null,{action,date});
    global.olliTtShowSchedulePane = () => setPane('schedule');
    global.olliTtRefreshSchedule = refreshScheduleFromServer;
    syncAttendanceActive();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
  else install();
})(window);
